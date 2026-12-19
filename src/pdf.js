// =========================================================
// PDF 导出窗口主入口
// 流程：读取选项 → 向主窗口索取当前预览渲染结果 →
//       按页面尺寸离屏排版 → modern-screenshot 逐页截图 →
//       jsPDF 组装 → Rust 写盘
// =========================================================
import 'katex/dist/katex.min.css';
import { jsPDF } from 'jspdf';
import { domToCanvas } from 'modern-screenshot';
import {
    MM_TO_PX,
    resolvePageSize,
    computePageBoxes,
    computePageCount,
} from './pdf/page-layout.js';
import { log, setLogLevel } from './core/logger.js';
import { normalizeAccentHex, getAccentColor, applyAccent, hexToRgbTriplet } from './core/accent.js';

const tauri = window.__TAURI__;
const invoke = tauri?.core?.invoke;
const isTauri = !!tauri;

// 截图倍率：96dpi × 3 = 288dpi，接近打印质量
const CAPTURE_SCALE = 3;

// ---------- UI 引用 ----------
const sizeSelect = document.getElementById('pdf-size');
const customSizeField = document.getElementById('pdf-custom-size-field');
const customWidthInput = document.getElementById('pdf-custom-width');
const customHeightInput = document.getElementById('pdf-custom-height');
const landscapeCheckbox = document.getElementById('pdf-landscape');
const themeRadios = document.querySelectorAll('input[name="pdf-theme"]');
const marginTopInput = document.getElementById('pdf-margin-top');
const marginBottomInput = document.getElementById('pdf-margin-bottom');
const marginLeftInput = document.getElementById('pdf-margin-left');
const marginRightInput = document.getElementById('pdf-margin-right');
const exportBtn = document.getElementById('pdf-export-btn');
const statusEl = document.getElementById('pdf-status');

function setStatus(text, kind = '') {
    statusEl.textContent = text;
    statusEl.className = `pdf-status${kind ? ' ' + kind : ''}`;
    statusEl.hidden = !text;
}

function showStatusError(msg) {
    console.error('[pdf-export]', msg);
    setStatus(msg, 'error');
}

// ---------- 主题（对话框跟随全局配置；导出主题由单选决定，默认同全局） ----------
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
            console.warn('[pdf-export] 读取主题失败:', e);
        }
    }
    const dark = theme === 'dark'
        || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('light', !dark);
    applyAccent(accentHex);

    // 导出主题默认跟随当前软件主题
    const defaultRadio = document.querySelector(
        `input[name="pdf-theme"][value="${dark ? 'dark' : 'light'}"]`,
    );
    if (defaultRadio) defaultRadio.checked = true;
}

// ---------- 表单读取与校验 ----------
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

    const theme = document.querySelector('input[name="pdf-theme"]:checked')?.value === 'dark'
        ? 'dark'
        : 'light';

    return { size, margins, boxes, landscape, theme };
}

// ---------- 与主窗口交互 ----------
// theme: 当前选中的导出主题，主窗口据此重渲染 Mermaid（颜色渲染时固化）
function requestContent(theme, timeoutMs = 60000) {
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
                return tauri.event.emit('pdf-export:request-content', { theme });
            })
            .catch((e) => finish(e));
    });
}

// ---------- 离屏渲染 ----------
async function mountCaptureHost(payload, contentWpx, contentHpx, theme) {
    // 主窗口已把交互按钮/锚点清掉、本地图片转成 data URL
    const host = document.getElementById('pdf-capture-host');
    host.innerHTML = '';

    // 主题变量作用在截图容器上（见 pdf.css），不影响对话框自身外观
    const viewport = document.createElement('div');
    viewport.className = 'pdf-capture-viewport' + (theme === 'light' ? ' theme-light' : '');
    viewport.style.width = `${contentWpx}px`;
    viewport.style.height = `${contentHpx}px`;
    // 容器上的变量定义会盖过根元素继承，强调色需在此按导出主题写入
    const accentColor = getAccentColor(accentHex, theme === 'light' ? 'light' : 'dark');
    viewport.style.setProperty('--accent', accentColor);
    viewport.style.setProperty('--accent-rgb', hexToRgbTriplet(accentColor));

    const output = document.createElement('div');
    output.id = 'output';
    output.innerHTML = payload.bodyHtml;
    viewport.appendChild(output);
    host.appendChild(viewport);

    // 字体与图片就绪后再测量/截图
    await document.fonts.ready;
    const imgs = [...output.querySelectorAll('img')];
    await Promise.all(imgs.map(img =>
        img.decode ? img.decode().catch(() => { /* 失败按原样截 */ }) : Promise.resolve()
    ));

    return { host, viewport, output };
}

/** 内容墨迹高度：最后一个元素的底边，避免末尾下外边距多撑出一页 */
function measureInkHeight(output) {
    const outputTop = output.getBoundingClientRect().top;
    const last = output.lastElementChild;
    if (!last) return output.getBoundingClientRect().height;
    return last.getBoundingClientRect().bottom - outputTop;
}

/**
 * 收集可点击链接（http/https/mailto）：用 Range 取每行渲染矩形，
 * 换算成所在页内的 mm 坐标（原点左上），供 jsPDF link 注记使用。
 */
function collectLinks(output, boxes, margins) {
    const base = output.getBoundingClientRect();
    const links = [];
    output.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        if (!/^(https?:|mailto:)/i.test(href)) return;
        const range = document.createRange();
        range.selectNodeContents(a);
        for (const r of range.getClientRects()) {
            if (r.width <= 0 || r.height <= 0) continue;
            const relY = r.top - base.top;
            if (relY < 0) continue;
            const page = Math.floor(relY / boxes.contentHpx);
            const yInPage = relY - page * boxes.contentHpx;
            // 单行矩形可能恰好压在页边界：截断到本页底部
            const hPx = Math.min(r.height, boxes.contentHpx - yInPage);
            const relX = r.left - base.left;
            const wPx = Math.min(r.width, boxes.contentWpx - relX);
            if (hPx <= 0 || wPx <= 0) continue;
            links.push({
                page,
                x: margins.left + relX / MM_TO_PX,
                y: margins.top + yInPage / MM_TO_PX,
                w: wPx / MM_TO_PX,
                h: hPx / MM_TO_PX,
                url: href,
            });
        }
    });
    return links;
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
    const { size, margins, boxes, landscape, theme } = settings;

    exportBtn.disabled = true;
    const startTime = performance.now();
    log.info('export', `PDF 导出开始: ${size.pageW}x${size.pageH}mm ${landscape ? '横向' : '纵向'}，` +
        `边距 上${margins.top}/下${margins.bottom}/左${margins.left}/右${margins.right}mm，主题 ${theme}`);
    try {
        setStatus('正在获取预览内容…');
        const payload = await requestContent(theme);
        if (!payload || payload.error) {
            throw new Error(payload?.error || '未获取到预览内容');
        }

        setStatus('正在准备保存位置…');
        const path = await invoke('save_pdf_dialog', {
            defaultName: `${payload.title}.pdf`,
        });
        if (!path) {
            log.info('export', 'PDF 导出已取消（未选择保存位置）');
            return; // 用户取消
        }

        setStatus('正在排版渲染…');
        const { host, viewport, output } = await mountCaptureHost(
            payload, boxes.contentWpx, boxes.contentHpx, theme,
        );
        try {
            const inkH = measureInkHeight(output);
            const pageCount = computePageCount(inkH, boxes.contentHpx);
            const links = collectLinks(output, boxes, margins);
            log.debug('export', `共 ${pageCount} 页，内容高度 ${Math.round(inkH)}px，可点击外链 ${links.length} 个`);
            const orientation = landscape ? 'landscape' : 'portrait';
            const pdf = new jsPDF({
                unit: 'mm',
                format: [size.pageW, size.pageH],
                orientation,
                compress: true,
            });
            const dark = theme === 'dark';

            for (let i = 0; i < pageCount; i++) {
                setStatus(`正在渲染第 ${i + 1}/${pageCount} 页…`);
                output.style.transform = `translateY(${-i * boxes.contentHpx}px)`;
                const canvas = await domToCanvas(viewport, { scale: CAPTURE_SCALE });
                const dataUrl = canvas.toDataURL('image/png');
                if (i > 0) pdf.addPage([size.pageW, size.pageH], orientation);
                // PDF 每页是独立内容流，图形状态不跨页保留，所以每页都要重新设色再填充
                if (dark) {
                    pdf.setFillColor(13, 17, 23);
                    pdf.rect(0, 0, size.pageW, size.pageH, 'F');
                }
                pdf.addImage(dataUrl, 'PNG', margins.left, margins.top, boxes.contentW, boxes.contentH);
                // 可点击链接注记
                for (const l of links) {
                    if (l.page === i) pdf.link(l.x, l.y, l.w, l.h, { url: l.url });
                }
                // 及时释放位图内存
                canvas.width = 0;
                canvas.height = 0;
                log.debug('export', `第 ${i + 1}/${pageCount} 页截图完成`);
            }
            output.style.transform = '';

            setStatus('正在写入 PDF 文件…');
            await invoke('save_file_base64', {
                path,
                data: arrayBufferToBase64(pdf.output('arraybuffer')),
            });

            setStatus(`已导出: ${path}`, 'success');
            log.info('export', `PDF 导出成功: ${path}（${pageCount} 页，${Math.round(performance.now() - startTime)}ms）`);
        } finally {
            host.innerHTML = '';
        }
    } catch (e) {
        log.error('export', `PDF 导出失败: ${e}`);
        showStatusError(`导出失败: ${String(e)}`);
    } finally {
        exportBtn.disabled = false;
    }
}

// ---------- 工具 ----------
/** ArrayBuffer → base64（分块处理，避免大文件时 String.fromCharCode 展开爆栈） */
function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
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
            console.warn('[pdf-export] 关闭窗口失败:', e);
        }
    });
}

async function init() {
    bindUi();
    await initTheme();
}

init().catch((e) => showStatusError(`初始化失败: ${e}`));
