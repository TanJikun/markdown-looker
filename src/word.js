// =========================================================
// Word 导出窗口主入口
// 流程：读取选项 → 向主窗口索取当前预览渲染结果 →
//       按页面内容区宽度离屏排版（样式固化 / 公式 OMML / Mermaid PNG）→
//       块级拆分 → docx 打包 → Rust 写盘
// 页面尺寸/方向/页边距与 PDF 导出窗口同一套参数与校验（page-layout.js）。
// =========================================================
import 'katex/dist/katex.min.css';
import {
    resolvePageSize,
    computePageBoxes,
    mmToTwips,
} from './pdf/page-layout.js';
import {
    prepareWordClone,
    splitWordDocument,
    htmlToDocxBase64,
} from './word-export.js';
import { log, setLogLevel } from './core/logger.js';
import { normalizeAccentHex, getAccentColor, applyAccent } from './core/accent.js';

const tauri = window.__TAURI__;
const invoke = tauri?.core?.invoke;
const isTauri = !!tauri;

// ---------- UI 引用 ----------
const sizeSelect = document.getElementById('word-size');
const customSizeField = document.getElementById('word-custom-size-field');
const customWidthInput = document.getElementById('word-custom-width');
const customHeightInput = document.getElementById('word-custom-height');
const landscapeCheckbox = document.getElementById('word-landscape');
const marginTopInput = document.getElementById('word-margin-top');
const marginBottomInput = document.getElementById('word-margin-bottom');
const marginLeftInput = document.getElementById('word-margin-left');
const marginRightInput = document.getElementById('word-margin-right');
const exportBtn = document.getElementById('word-export-btn');
const statusEl = document.getElementById('word-status');

function setStatus(text, kind = '') {
    statusEl.textContent = text;
    statusEl.className = `pdf-status${kind ? ' ' + kind : ''}`;
    statusEl.hidden = !text;
}

function showStatusError(msg) {
    console.error('[word-export]', msg);
    setStatus(msg, 'error');
}

// ---------- 主题（对话框跟随全局配置；导出内容固定浅色，见 word-export.js） ----------
// accentHex：配置里的强调色（#rrggbb），空串 = 默认蓝
let accentHex = '';

async function initTheme() {
    let theme = 'system';
    if (invoke) {
        try {
            const cfg = await invoke('load_config');
            if (cfg && cfg.theme) theme = cfg.theme;
            if (cfg && cfg.log_level) setLogLevel(cfg.log_level);
            accentHex = normalizeAccentHex(cfg && cfg.accent_color);
        } catch (e) {
            console.warn('[word-export] 读取主题失败:', e);
        }
    }
    const dark = theme === 'dark'
        || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('light', !dark);
    applyAccent(accentHex);
}

// ---------- 表单读取与校验（与 PDF 导出窗口一致） ----------
function readNumber(input) {
    const v = Number(input.value);
    return Number.isFinite(v) ? v : NaN;
}

function readSettings() {
    const sizeKey = sizeSelect.value;
    const landscape = landscapeCheckbox.checked;

    const size = resolvePageSize(
        sizeKey,
        readNumber(customWidthInput),
        readNumber(customHeightInput),
        landscape,
    );
    if (size.error) return { error: size.error };

    const margins = {
        top: readNumber(marginTopInput),
        bottom: readNumber(marginBottomInput),
        left: readNumber(marginLeftInput),
        right: readNumber(marginRightInput),
    };
    for (const [k, v] of Object.entries(margins)) {
        if (!Number.isFinite(v) || v < 0) {
            return { error: `页边距（${k === 'top' ? '上' : k === 'bottom' ? '下' : k === 'left' ? '左' : '右'}）必须是不小于 0 的数字` };
        }
    }

    const boxes = computePageBoxes(size.pageW, size.pageH, margins);
    if (boxes.error) return { error: boxes.error };

    return { size, margins, boxes, landscape };
}

// ---------- 与主窗口交互 ----------
// 复用 PDF 导出窗口的内容回传事件；src: 'word' 让主窗口把远程图片也一并内嵌
function requestContent(timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
        let unlisten = null;
        const finish = (err, payload) => {
            clearTimeout(timer);
            if (unlisten) unlisten();
            err ? reject(err) : resolve(payload);
        };
        const timer = setTimeout(
            () => finish(new Error('获取预览内容超时，请重试')),
            timeoutMs,
        );
        tauri.event.listen('pdf-export:content', (event) => finish(null, event.payload))
            .then((u) => {
                unlisten = u;
                return tauri.event.emit('pdf-export:request-content', { theme: 'light', src: 'word' });
            })
            .catch((e) => finish(e));
    });
}

// 页面参数 → OOXML twips（pgSz/pgMar/表格列宽共用）
function buildPageOptions(size, margins, landscape) {
    return {
        pgSz: {
            w: mmToTwips(size.pageW),
            h: mmToTwips(size.pageH),
            orient: landscape ? 'landscape' : 'portrait',
        },
        margins: {
            top: mmToTwips(margins.top),
            right: mmToTwips(margins.right),
            bottom: mmToTwips(margins.bottom),
            left: mmToTwips(margins.left),
            header: 720,
            footer: 720,
            gutter: 0,
        },
        contentWtw: mmToTwips(size.pageW - margins.left - margins.right),
    };
}

// ---------- 导出主流程 ----------
async function runExport() {
    if (!isTauri) {
        alert('导出功能需要在桌面版中使用');
        return;
    }

    const settings = readSettings();
    if (settings.error) {
        showStatusError(settings.error);
        return;
    }
    const { size, margins, boxes, landscape } = settings;

    exportBtn.disabled = true;
    const startTime = performance.now();
    log.info('export', `Word 导出开始: ${size.pageW}x${size.pageH}mm ${landscape ? '横向' : '纵向'}，` +
        `边距 上${margins.top}/下${margins.bottom}/左${margins.left}/右${margins.right}mm`);
    try {
        setStatus('正在获取预览内容…');
        const payload = await requestContent();
        if (!payload || payload.error) {
            throw new Error(payload?.error || '未获取到预览内容');
        }

        setStatus('正在准备保存位置…');
        const path = await invoke('save_word_dialog', {
            defaultName: `${payload.title}.docx`,
        });
        if (!path) {
            log.info('export', 'Word 导出已取消（未选择保存位置）');
            return; // 用户取消
        }

        setStatus('正在排版渲染…');
        // 按页面内容区宽度排版：表格/图片等固定宽度都按此计算并固化，
        // Mermaid 图拉伸为内容区宽度，保证 Word 里不超出纸张
        const host = document.getElementById('word-sandbox-host');
        host.innerHTML = '';
        const layout = document.createElement('div');
        layout.style.cssText = `width:${boxes.contentWpx}px;`;
        const output = document.createElement('div');
        output.id = 'output';
        output.innerHTML = payload.bodyHtml;
        layout.appendChild(output);
        host.appendChild(layout);

        try {
            await document.fonts.ready;
            await prepareWordClone(output, {
                contentWpx: boxes.contentWpx,
                accentHex: getAccentColor(accentHex, 'light'),
            });
            output.removeAttribute('id');

            const page = buildPageOptions(size, margins, landscape);
            const { segments, links, images } = splitWordDocument(output, page);

            setStatus('正在生成 docx 文件…');
            const data = await htmlToDocxBase64(segments, links, payload.title, images, page);
            await invoke('save_file_base64', { path, data });

            setStatus(`已导出: ${path}`, 'success');
            log.info('export', `Word 导出成功: ${path}（${Math.round(performance.now() - startTime)}ms）`);
        } finally {
            host.innerHTML = '';
        }
    } catch (e) {
        log.error('export', `Word 导出失败: ${e}`);
        showStatusError(`导出失败: ${String(e)}`);
    } finally {
        exportBtn.disabled = false;
    }
}

// ---------- 事件绑定 ----------
function bindUi() {
    sizeSelect.addEventListener('change', () => {
        customSizeField.hidden = sizeSelect.value !== 'custom';
    });

    exportBtn.addEventListener('click', runExport);

    document.querySelector('.pdf-titlebar-close')?.addEventListener('click', () => {
        try {
            tauri?.window?.getCurrentWindow?.()?.close();
        } catch (e) {
            console.warn('[word-export] 关闭窗口失败:', e);
        }
    });
}

async function init() {
    bindUi();
    await initTheme();
}

init().catch((e) => showStatusError(`初始化失败: ${e}`));
