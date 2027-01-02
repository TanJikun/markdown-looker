import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution';

import { marked } from 'marked';
import { gfmHeadingId } from 'marked-gfm-heading-id';
import markedAlert from 'marked-alert';
import markedFootnote from 'marked-footnote';
import markedKatex from 'marked-katex-extension';
import mermaid from 'mermaid';

import { scrollSync } from './core/scroll-sync.js';
import { initContextMenu } from './core/context-menu.js';
import { annotateSourceLines } from './core/source-lines.js';
import { enhanceTables } from './core/table-edit.js';
import { debounce } from './core/debounce.js';
import { sanitizePreviewHtml } from './core/sanitize.js';
import { log, setLogLevel } from './core/logger.js';
import {
    initShiki,
    isShikiReady,
    highlightCodeBlock,
} from './core/shiki-highlighter.js';

import 'katex/dist/katex.min.css';

// 导出 HTML 时内嵌样式（以字符串形式拿到编译后的 CSS）
import styleCss from './style.css?inline';
import katexCss from 'katex/dist/katex.min.css?inline';

import { initToolbar } from './toolbar.js';

import {
    DEFAULT_SHORTCUTS,
    formatShortcutSequence,
    isModifierCode,
    parseShortcutSequence,
    matchShortcut,
} from './core/shortcuts.js';
import {
    DEFAULT_ACCENT,
    getAccentColor,
    normalizeAccentHex,
    applyAccent,
    hexToRgbTriplet,
} from './core/accent.js';

// =========================================================
// 本地图片路径处理
// =========================================================
function resolvePath(basePath, relativePath) {
    if (/^([a-zA-Z]:[\\/]|\/)/.test(relativePath)) {
        return relativePath;
    }

    let base = basePath.replace(/\\/g, '/');
    let rel = relativePath.replace(/\\/g, '/');

    const lastSlashIndex = base.lastIndexOf('/');
    let dir = lastSlashIndex !== -1 ? base.substring(0, lastSlashIndex) : '';

    if (dir.endsWith(':')) {
        dir += '/';
    }

    let fullPath = dir + '/' + rel;

    const parts = fullPath.split('/');
    const resolved = [];
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part === '' || part === '.') {
            if (i === 0 && part === '') resolved.push('');
            continue;
        }
        if (part === '..') {
            if (resolved.length > 1 || (resolved.length === 1 && resolved[0] !== '')) {
                if (resolved[resolved.length - 1].endsWith(':')) {
                    continue;
                }
                resolved.pop();
            }
        } else {
            resolved.push(part);
        }
    }

    return resolved.join('/');
}

function fixImageSources(container, currentFilePath) {
    if (!window.__TAURI__) return;
    const convertFileSrc = window.__TAURI__.core.convertFileSrc;

    container.querySelectorAll('img').forEach(img => {
        let src = img.getAttribute('src');
        if (!src) return;

        if (/^(https?:|data:|blob:|asset:)/.test(src)) return;

        let absolutePath = '';
        const isAbsolute = /^([a-zA-Z]:[\\/]|\/)/.test(src);

        if (isAbsolute) {
            absolutePath = src;
        } else if (currentFilePath) {
            absolutePath = resolvePath(currentFilePath, src);
        } else {
            return;
        }

        try {
            img.src = convertFileSrc(absolutePath);
        } catch (e) {
            console.error('图片路径转换失败:', e, absolutePath);
        }
    });
}

self.MonacoEnvironment = {
    getWorker() { return new editorWorker(); }
};

initShiki().catch(err => console.warn('[shiki] 初始化失败:', err));

// =========================================================
// 主题：'system' | 'dark' | 'light'
// =========================================================
const THEME_STORAGE_KEY = 'markdown-looker-theme';
const VALID_THEMES = ['system', 'dark', 'light'];
const systemDarkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function normalizeTheme(theme) {
    return VALID_THEMES.includes(theme) ? theme : 'system';
}

function resolveTheme(theme) {
    const t = normalizeTheme(theme);
    if (t === 'system') return systemDarkQuery.matches ? 'dark' : 'light';
    return t;
}

function readCachedTheme() {
    try {
        return normalizeTheme(localStorage.getItem(THEME_STORAGE_KEY));
    } catch (e) {
        return 'system';
    }
}

let currentTheme = readCachedTheme();
let currentAccent = DEFAULT_ACCENT;
let initialResolvedTheme = resolveTheme(currentTheme);

document.documentElement.classList.toggle('light', initialResolvedTheme === 'light');

// =========================================================
// 自定义 Monaco 主题
// =========================================================
// 强调色变化时重定义主题（同名覆盖），调用处需再 setTheme 刷新
function defineMonacoThemes(accentId) {
    const darkAccent = getAccentColor(accentId, 'dark');
    const lightAccent = getAccentColor(accentId, 'light');

    monaco.editor.defineTheme('markdown-looker-dark', {
        base: 'vs-dark',
        inherit: true,
        rules: [
            { token: '', foreground: 'e6edf3' },
        ],
        colors: {
            'editor.background': '#0D1117',
            'editor.foreground': '#e6edf3',
            'editorCursor.foreground': darkAccent,
            'editor.selectionBackground': `${darkAccent}55`,
            'editor.inactiveSelectionBackground': `${darkAccent}22`,
            'editor.selectionHighlightBackground': `${darkAccent}55`,
            'editor.wordHighlightBackground': `${darkAccent}55`,
            'editor.wordHighlightStrongBackground': `${darkAccent}80`,
            'editor.findMatchBackground': `${darkAccent}44`,
            'editor.findMatchHighlightBackground': `${darkAccent}22`,
            'editor.lineHighlightBackground': '#151B23',
            'editor.lineHighlightBorder': '#00000000',
            'editor.rangeHighlightBackground': `${darkAccent}14`,

            'editorGutter.background': '#0D1117',
            'editorLineNumber.foreground': '#484f58',
            'editorLineNumber.activeForeground': '#8b949e',
            'editorIndentGuide.background1': '#21262d',
            'editorIndentGuide.activeBackground1': '#3D444D',
            'editorWhitespace.foreground': '#3D444D',
            'editorRuler.foreground': '#3D444D',

            'scrollbarSlider.background': '#484f58b3',
            'scrollbarSlider.hoverBackground': '#484f58e6',
            'scrollbarSlider.activeBackground': '#484f58',
            'scrollbar.shadow': '#00000000',

            'editorOverviewRuler.border': '#00000000',
            'editorOverviewRuler.background': '#0D1117',
            'editorOverviewRuler.currentContentForeground': '#00000000',
            'editorOverviewRuler.incomingContentForeground': '#00000000',
            'editorOverviewRuler.commonContentForeground': '#00000000',

            'editorWidget.background': '#0D1117',
            'editorWidget.border': '#3D444D',
            'editorWidget.foreground': '#e6edf3',
            'editorHoverWidget.background': '#0D1117',
            'editorHoverWidget.border': '#3D444D',
            'editorHoverWidget.foreground': '#e6edf3',
            'editorSuggestWidget.background': '#0D1117',
            'editorSuggestWidget.border': '#3D444D',
            'editorSuggestWidget.selectedBackground': '#151B23',
            'editorSuggestWidget.foreground': '#e6edf3',
            'editorSuggestWidget.highlightForeground': darkAccent,
            'input.background': '#0D1117',
            'input.border': '#3D444D',
            'input.foreground': '#e6edf3',
            'input.placeholderForeground': '#8b949e',
            'focusBorder': '#3D444D',
            'menu.background': '#0D1117',
            'menu.border': '#3D444D',
            'menu.foreground': '#e6edf3',
            'menu.selectionBackground': '#151B23',
            'menu.selectionForeground': '#e6edf3',
            'menu.separatorBackground': '#3D444D',
            'list.hoverBackground': '#151B23',
            'list.activeSelectionBackground': '#151B23',
            'list.activeSelectionForeground': '#e6edf3',
            'list.inactiveSelectionBackground': '#0D1117',

            'editorBracketMatch.background': `${darkAccent}55`,
            'editorBracketMatch.border': darkAccent,

            'editorLink.activeForeground': darkAccent,
            'textLink.foreground': darkAccent,
            'textLink.activeForeground': darkAccent,

            'foreground': '#e6edf3',
            'descriptionForeground': '#8b949e',
            'errorForeground': '#f85149',
        }
    });

    monaco.editor.defineTheme('markdown-looker-light', {
        base: 'vs',
        inherit: true,
        rules: [
            { token: '', foreground: '1f2328' },
        ],
        colors: {
            'editor.background': '#ffffff',
            'editor.foreground': '#1f2328',
            'editorCursor.foreground': lightAccent,
            'editor.selectionBackground': `${lightAccent}40`,
            'editor.inactiveSelectionBackground': `${lightAccent}1a`,
            'editor.selectionHighlightBackground': `${lightAccent}88`,
            'editor.wordHighlightBackground': `${lightAccent}88`,
            'editor.wordHighlightStrongBackground': `${lightAccent}aa`,
            'editor.findMatchBackground': `${lightAccent}33`,
            'editor.findMatchHighlightBackground': `${lightAccent}22`,
            'editor.lineHighlightBackground': '#f6f8fa',
            'editor.lineHighlightBorder': '#00000000',
            'editor.rangeHighlightBackground': `${lightAccent}14`,

            'editorGutter.background': '#ffffff',
            'editorLineNumber.foreground': '#8c959f',
            'editorLineNumber.activeForeground': '#656d76',
            'editorIndentGuide.background1': '#d8dee4',
            'editorIndentGuide.activeBackground1': '#a0a8b0',
            'editorWhitespace.foreground': '#d0d7de',
            'editorRuler.foreground': '#d0d7de',

            'scrollbarSlider.background': '#d0d7deb3',
            'scrollbarSlider.hoverBackground': '#d0d7dee6',
            'scrollbarSlider.activeBackground': '#d0d7de',
            'scrollbar.shadow': '#00000000',

            'editorOverviewRuler.border': '#00000000',
            'editorOverviewRuler.background': '#ffffff',
            'editorOverviewRuler.currentContentForeground': '#00000000',
            'editorOverviewRuler.incomingContentForeground': '#00000000',
            'editorOverviewRuler.commonContentForeground': '#00000000',

            'editorWidget.background': '#ffffff',
            'editorWidget.border': '#d0d7de',
            'editorWidget.foreground': '#1f2328',
            'editorHoverWidget.background': '#ffffff',
            'editorHoverWidget.border': '#d0d7de',
            'editorHoverWidget.foreground': '#1f2328',
            'editorSuggestWidget.background': '#ffffff',
            'editorSuggestWidget.border': '#d0d7de',
            'editorSuggestWidget.selectedBackground': '#f6f8fa',
            'editorSuggestWidget.foreground': '#1f2328',
            'editorSuggestWidget.highlightForeground': lightAccent,
            'input.background': '#ffffff',
            'input.border': '#d0d7de',
            'input.foreground': '#1f2328',
            'input.placeholderForeground': '#656d76',
            'focusBorder': '#d0d7de',
            'menu.background': '#ffffff',
            'menu.border': '#d0d7de',
            'menu.foreground': '#1f2328',
            'menu.selectionBackground': '#f6f8fa',
            'menu.selectionForeground': '#1f2328',
            'menu.separatorBackground': '#d0d7de',
            'list.hoverBackground': '#f6f8fa',
            'list.activeSelectionBackground': '#f6f8fa',
            'list.activeSelectionForeground': '#1f2328',
            'list.inactiveSelectionBackground': '#ffffff',

            'editorBracketMatch.background': `${lightAccent}40`,
            'editorBracketMatch.border': lightAccent,

            'editorLink.activeForeground': lightAccent,
            'textLink.foreground': lightAccent,
            'textLink.activeForeground': lightAccent,

            'foreground': '#1f2328',
            'descriptionForeground': '#656d76',
            'errorForeground': '#cf222e',
        }
    });
}

defineMonacoThemes(DEFAULT_ACCENT);

marked.use(
    gfmHeadingId(),
    markedAlert(),
    markedFootnote(),
    // nonStandard：$ 定界符不要求前导空格——中文标点（如"小写：$α...$"）后的行内公式才能识别
    markedKatex({ throwOnError: false, nonStandard: true }),
    { gfm: true, breaks: true }
);

mermaid.initialize({
    startOnLoad: false,
    theme: initialResolvedTheme === 'dark' ? 'dark' : 'default',
    securityLevel: 'strict'
});

const isTauri = window.__TAURI__ !== undefined;
let invoke, listen;
if (isTauri) {
    invoke = window.__TAURI__.core.invoke;
    listen = window.__TAURI__.event.listen;
}

let suppressContentChange = false;

const editor = monaco.editor.create(document.getElementById('editor-container'), {
    value: "# 欢迎使用\n左侧编辑，右侧同步预览。",
    language: 'markdown',
    theme: initialResolvedTheme === 'dark' ? 'markdown-looker-dark' : 'markdown-looker-light',
    minimap: { enabled: false },
    contextmenu: false, // 右键由自定义中文菜单接管（initContextMenu）
    // markdown 正文天然含中文标点/全角字符，关闭 Unicode 可疑字符高亮
    unicodeHighlight: { ambiguousCharacters: false, nonBasicASCII: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    scrollbar: {
        vertical: 'visible',
        horizontal: 'visible',
        verticalScrollbarSize: 12,
        horizontalScrollbarSize: 12,
        verticalSliderSize: 6,
        horizontalSliderSize: 6,
        useShadows: false,
        alwaysConsumeMouseWheel: false,
        arrowSize: 0,
    },
    wordWrap: 'on',
    hover: { enabled: false },
    quickSuggestions: false,
    suggestOnTriggerCharacters: false,
    folding: false,
    lineNumbers: 'on',
    lineNumbersMinChars: 3,
    renderLineHighlight: 'line',
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    smoothScrolling: true,
    padding: { top: 24, bottom: 24, left: 16, right: 16 },
    fontFamily: 'ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace',
    fontSize: 16,
    lineHeight: 26,
    fontLigatures: false
});

const outputEl = document.getElementById('output');
initContextMenu({
    getMonacoEditor: (target) => (target.closest?.('.monaco-editor') ? editor : null),
});
const previewWrap = document.getElementById('preview');
const tabsContainer = document.getElementById('tabs-container');
const fallbackInput = document.getElementById('fallbackInput');

scrollSync.initialize(editor, previewWrap, { contentRoot: outputEl });
scrollSync.enable();

// =========================================================
// 视图模式：split / preview / source
// =========================================================
const VIEW_MODES = ['split', 'preview', 'source'];
let currentViewMode = 'split';
let toolbarCtl = null;

function normalizeViewMode(m) {
    return VIEW_MODES.includes(m) ? m : 'split';
}

function applyViewModeLayout(mode) {
    const main = document.getElementById('main-content');
    if (!main) return;
    main.classList.remove('mode-split', 'mode-preview', 'mode-source');
    main.classList.add(`mode-${mode}`);

    if (mode === 'split') {
        scrollSync.enable();
    } else {
        scrollSync.disable();
    }

    // 显示/隐藏切换后 Monaco 需要重新测量
    requestAnimationFrame(() => {
        try { editor.layout(); } catch (_) { /* noop */ }
        if (mode !== 'source') scrollSync.rebuildAnchors();
    });
}

async function persistViewMode(mode) {
    if (!isTauri) return;
    try {
        // 读 → 改 → 写，避免覆盖其他配置字段
        const cfg = await invoke('load_config');
        cfg.view_mode = mode;
        await invoke('save_config', { config: cfg });
    } catch (e) {
        log.error('config', `保存视图模式失败: ${e}`);
    }
}

function setViewMode(mode, { persist = true } = {}) {
    const next = normalizeViewMode(mode);
    if (next === currentViewMode) {
        // 同步一次高亮，避免外部调用时状态不一致
        if (toolbarCtl) toolbarCtl.syncViewButtons(next);
        return;
    }
    currentViewMode = next;
    applyViewModeLayout(next);
    if (toolbarCtl) toolbarCtl.syncViewButtons(next);
    if (persist) persistViewMode(next);
}

async function initViewMode() {
    if (!isTauri) {
        applyViewModeLayout('split');
        return;
    }
    try {
        const cfg = await invoke('load_config');
        const mode = normalizeViewMode(cfg && cfg.view_mode);
        currentViewMode = mode;
        applyViewModeLayout(mode);
        if (toolbarCtl) toolbarCtl.syncViewButtons(mode);
    } catch (e) {
        console.error('读取视图模式失败:', e);
        applyViewModeLayout('split');
    }
}

// =========================================================
// 工具栏
// =========================================================
toolbarCtl = initToolbar(editor, {
    refreshPreview: () => updatePreview(editor.getValue()),
    setViewMode: (m) => setViewMode(m),
    getViewMode: () => currentViewMode,
});

// =========================================================
// 图片粘贴处理
// =========================================================

function generateImageFileName(originalName) {
    const now = new Date();
    const timestamp = now.getFullYear().toString() +
        String(now.getMonth() + 1).padStart(2, '0') +
        String(now.getDate()).padStart(2, '0') +
        String(now.getHours()).padStart(2, '0') +
        String(now.getMinutes()).padStart(2, '0') +
        String(now.getSeconds()).padStart(2, '0');

    const extMatch = originalName.match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
    const base = originalName.replace(/\.[^.]+$/, '') || 'image';

    return `${base}_${timestamp}.${ext}`;
}

function insertTextAtCursor(editor, text) {
    const selection = editor.getSelection();
    const id = { major: 1, minor: 1 };
    const op = { identifier: id, range: selection, text: text, forceMoveMarkers: true };
    editor.executeEdits('image-paste', [op]);
    editor.focus();
}

function replacePlaceholder(editor, placeholder, replacement) {
    const model = editor.getModel();
    if (!model) return;

    const matches = model.findMatches(placeholder, false, false, true, null, false);
    if (matches.length > 0) {
        const range = matches[0].range;
        editor.executeEdits('image-replace', [{
            range: range,
            text: replacement,
            forceMoveMarkers: true
        }]);
    }
}

async function handleImageFile(editor, file) {
    const tauri = window.__TAURI__;
    if (!tauri?.core?.invoke) return;

    const fileName = generateImageFileName(file.name || 'image.png');
    const placeholderId = `正在上传-${Date.now()}`;
    const placeholder = `![正在上传](${placeholderId})`;

    insertTextAtCursor(editor, placeholder);

    try {
        const config = await tauri.core.invoke('load_config');
        const activeTab = tabs.find(t => t.id === activeTabId);
        const mdPath = activeTab ? activeTab.path : null;

        const arrayBuffer = await file.arrayBuffer();
        const bytes = Array.from(new Uint8Array(arrayBuffer));

        const resultUrl = await tauri.core.invoke('save_or_upload_image', {
            config,
            mdPath,
            fileName,
            bytes
        });

        replacePlaceholder(editor, placeholder, `![图片](${resultUrl})`);
        log.info('image', `图片保存/上传成功: ${fileName} → ${resultUrl}`);
    } catch (err) {
        log.error('image', `图片处理失败: ${fileName} — ${err}`);
        replacePlaceholder(editor, placeholder, `![图片显示失败](上传失败: ${String(err)})`);
    }
}

function setupImagePaster(editor) {
    document.addEventListener('paste', async (e) => {
        if (!editor.hasTextFocus() || editor.getOption(monaco.editor.EditorOption.readOnly)) {
            return;
        }

        const clipboardData = e.clipboardData;
        if (!clipboardData) return;

        let imageFile = null;
        const items = clipboardData.items;
        if (items) {
            for (let i = 0; i < items.length; i++) {
                if (items[i].type.indexOf('image') !== -1) {
                    imageFile = items[i].getAsFile();
                    break;
                }
            }
        }

        let originalPath = '';
        if (!imageFile) {
            const uriList = clipboardData.getData('text/uri-list');
            if (uriList) {
                const urls = uriList.split('\n').map(u => u.trim()).filter(u => u && !u.startsWith('#'));
                if (urls.length > 0) {
                    const url = urls[0];
                    if (/\.(png|jpe?g|gif|webp|svg|bmp|ico)(\?.*)?$/i.test(url) || url.startsWith('file://')) {
                        originalPath = url;
                    }
                }
            }
            if (!originalPath) {
                const text = clipboardData.getData('text/plain');
                if (text && /\.(png|jpe?g|gif|webp|svg|bmp|ico)(\?.*)?$/i.test(text.trim())) {
                    originalPath = text.trim();
                }
            }
        }

        if (imageFile || originalPath) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            if (originalPath) {
                insertTextAtCursor(editor, `![图片](${originalPath})`);
                return;
            }

            await handleImageFile(editor, imageFile);
        }
    }, true);
}

setupImagePaster(editor);

// =========================================================
// Monaco 滚轮平滑滚动
// =========================================================
const editorDom = editor.getDomNode();
let wheelTargetTop = null;
let wheelRaf = null;

const wheelTick = () => {
    const current = editor.getScrollTop();
    const target = wheelTargetTop ?? current;
    const diff = target - current;

    if (Math.abs(diff) < 0.5) {
        editor.setScrollPosition(
            { scrollTop: target },
            monaco.editor.ScrollType.Immediate
        );
        wheelRaf = null;
        wheelTargetTop = null;
        return;
    }

    editor.setScrollPosition(
        { scrollTop: current + diff * 0.22 },
        monaco.editor.ScrollType.Immediate
    );
    wheelRaf = requestAnimationFrame(wheelTick);
};

document.addEventListener('wheel', (e) => {
    if (!editorDom || !editorDom.contains(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

    e.preventDefault();
    e.stopPropagation();

    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 16;
    else if (e.deltaMode === 2) delta *= 100;

    const lineHeight =
        editor.getOption(monaco.editor.EditorOption.lineHeight) || 26;

    const scrollDelta = (delta / 100) * lineHeight * 3;

    const current = editor.getScrollTop();
    const max = Math.max(
        0,
        editor.getScrollHeight() - editor.getLayoutInfo().height
    );
    const base = wheelTargetTop ?? current;
    wheelTargetTop = Math.max(0, Math.min(max, base + scrollDelta));

    if (!wheelRaf) {
        wheelRaf = requestAnimationFrame(wheelTick);
    }
}, { capture: true, passive: false });

// --- Mermaid 全屏逻辑 ---
let mermaidFsOverlay = null;
let mermaidFsCleanup = [];

function closeMermaidFullscreen() {
    if (mermaidFsOverlay) {
        mermaidFsOverlay.remove();
        mermaidFsOverlay = null;
    }
    document.removeEventListener('keydown', mermaidFsEscHandler, true);
    for (const fn of mermaidFsCleanup) {
        try { fn(); } catch (e) { /* noop */ }
    }
    mermaidFsCleanup = [];
}

function mermaidFsEscHandler(e) {
    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMermaidFullscreen();
    }
}

function showMermaidFullscreen(svgHtml) {
    if (mermaidFsOverlay) closeMermaidFullscreen();

    const overlay = document.createElement('div');
    overlay.id = 'mermaid-fs-overlay';

    const content = document.createElement('div');
    content.id = 'mermaid-fs-content';
    content.innerHTML = svgHtml;

    const closeBtn = document.createElement('button');
    closeBtn.id = 'mermaid-fs-close';
    closeBtn.title = '关闭 (Esc)';
    closeBtn.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
        <path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.751.751 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.751.751 0 0 1-1.06 1.06L8 9.06l-3.22 3.22a.751.751 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/>
      </svg>`;
    closeBtn.onclick = closeMermaidFullscreen;

    overlay.appendChild(content);
    overlay.appendChild(closeBtn);

    document.body.appendChild(overlay);
    mermaidFsOverlay = overlay;

    const svgEl = content.querySelector('svg');

    let scale = 1;
    const MIN_SCALE = 0.2;
    const MAX_SCALE = 10;
    let baseW = 1;
    let baseH = 1;

    const computeBase = () => {
        const cs = getComputedStyle(content);
        const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
        const availW = Math.max(1, content.clientWidth - padX - 1);
        const availH = Math.max(1, content.clientHeight - padY - 1);

        let aspect = null;
        if (svgEl) {
            const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
            if (vb && vb.width && vb.height) {
                aspect = vb.width / vb.height;
            } else {
                const w = svgEl.width && svgEl.width.baseVal ? svgEl.width.baseVal.value : 0;
                const h = svgEl.height && svgEl.height.baseVal ? svgEl.height.baseVal.value : 0;
                if (w && h) aspect = w / h;
            }
        }

        if (aspect && isFinite(aspect) && aspect > 0) {
            if (availW / availH > aspect) {
                baseH = availH;
                baseW = availH * aspect;
            } else {
                baseW = availW;
                baseH = availW / aspect;
            }
        } else {
            baseW = availW;
            baseH = availH;
        }
    };

    const updateCursor = () => {
        const canX = content.scrollWidth > content.clientWidth + 1;
        const canY = content.scrollHeight > content.clientHeight + 1;
        content.classList.toggle('scrollable', canX || canY);
    };

    const applyScale = () => {
        if (!svgEl) return;
        svgEl.style.maxWidth = 'none';
        svgEl.style.maxHeight = 'none';
        svgEl.style.width = (baseW * scale) + 'px';
        svgEl.style.height = (baseH * scale) + 'px';
        updateCursor();
    };

    computeBase();
    applyScale();

    const handleZoomWheel = (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        if (e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
        if (next === scale) return;
        scale = next;
        applyScale();
    };
    content.addEventListener('wheel', handleZoomWheel, { passive: false, capture: true });
    overlay.addEventListener('wheel', handleZoomWheel, { passive: false });

    const setCtrlHeld = (held) => {
        content.classList.toggle('ctrl-held', held);
    };
    const onCtrlKeyDown = (e) => {
        if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(true);
    };
    const onCtrlKeyUp = (e) => {
        if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(false);
    };
    const onWindowBlur = () => setCtrlHeld(false);

    window.addEventListener('keydown', onCtrlKeyDown, true);
    window.addEventListener('keyup', onCtrlKeyUp, true);
    window.addEventListener('blur', onWindowBlur);

    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartScrollLeft = 0;
    let dragStartScrollTop = 0;

    const onContentMouseDown = (e) => {
        if (e.button !== 0) return;
        if (!content.classList.contains('scrollable')) return;
        dragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragStartScrollLeft = content.scrollLeft;
        dragStartScrollTop = content.scrollTop;
        content.classList.add('dragging');
        e.preventDefault();
    };

    const onWindowMouseMove = (e) => {
        if (!dragging) return;
        content.scrollLeft = dragStartScrollLeft - (e.clientX - dragStartX);
        content.scrollTop = dragStartScrollTop - (e.clientY - dragStartY);
    };

    const onWindowMouseUp = () => {
        if (!dragging) return;
        dragging = false;
        content.classList.remove('dragging');
    };

    content.addEventListener('mousedown', onContentMouseDown);
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);

    const onResize = () => {
        if (!svgEl) return;
        computeBase();
        applyScale();
    };
    window.addEventListener('resize', onResize);

    mermaidFsCleanup.push(() => {
        content.removeEventListener('mousedown', onContentMouseDown);
        window.removeEventListener('mousemove', onWindowMouseMove);
        window.removeEventListener('mouseup', onWindowMouseUp);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onCtrlKeyDown, true);
        window.removeEventListener('keyup', onCtrlKeyUp, true);
        window.removeEventListener('blur', onWindowBlur);
    });

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeMermaidFullscreen();
    });

    document.addEventListener('keydown', mermaidFsEscHandler, true);
}

// --- 复制功能逻辑 ---
async function copyToClipboard(text, btnElement) {
    try {
        await navigator.clipboard.writeText(text);
        showCopiedFeedback(btnElement);
    } catch (err) {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.top = "-9999px";
        document.body.appendChild(ta); ta.focus(); ta.select();
        try {
            document.execCommand('copy');
            showCopiedFeedback(btnElement);
        } catch (e) { }
        document.body.removeChild(ta);
    }
}

function showCopiedFeedback(btn) {
    const copyIcon = btn.querySelector('.copy-icon');
    const checkIcon = btn.querySelector('.check-icon');
    if (!copyIcon || !checkIcon) return;

    copyIcon.style.display = 'none';
    checkIcon.style.display = 'block';
    btn.classList.add('copied');

    setTimeout(() => {
        copyIcon.style.display = 'block';
        checkIcon.style.display = 'none';
        btn.classList.remove('copied');
    }, 2000);
}

function enhanceCodeBlocks(container) {
    container.querySelectorAll('pre').forEach(pre => {
        if (pre.parentElement.classList.contains('code-block-wrapper')) return;

        const wrapper = document.createElement('div');
        wrapper.className = 'code-block-wrapper';
        pre.parentNode.insertBefore(wrapper, pre);
        wrapper.appendChild(pre);

        const btn = document.createElement('button');
        btn.className = 'copy-code-btn';
        btn.innerHTML = `
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" class="copy-icon">
                <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path>
                <path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path>
            </svg>
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" class="check-icon" style="display:none;">
                <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"></path>
            </svg>
        `;
        btn.onclick = () => {
            const codeText = pre.querySelector('code')?.innerText || pre.innerText;
            copyToClipboard(codeText, btn);
        };
        wrapper.appendChild(btn);
    });
}

function enhanceMermaidBlocks(container) {
    container.querySelectorAll('.mermaid-wrapper').forEach(wrapper => {
        if (wrapper.dataset.buttonsDone) return;
        wrapper.dataset.buttonsDone = '1';

        const expandBtn = document.createElement('button');
        expandBtn.className = 'mermaid-expand-btn';
        expandBtn.innerHTML = `
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
                <path d="M6.22 4.28a.75.75 0 0 0-1.06 0L1.72 7.72a.75.75 0 0 0 0 1.06l3.44 3.44a.751.751 0 0 0 1.06-1.06L3.31 8l2.91-2.91a.75.75 0 0 0 0-1.06Z"/>
                <path d="M9.78 4.28a.75.75 0 0 1 1.06 0l3.44 3.44a.75.75 0 0 1 0 1.06l-3.44 3.44a.751.751 0 0 1-1.06-1.06L12.69 8 9.78 5.09a.75.75 0 0 1 0-1.06Z"/>
            </svg>`;
        expandBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();

            const svgEl = wrapper.querySelector('svg');
            if (svgEl) {
                showMermaidFullscreen(svgEl.outerHTML);
                return;
            }
            const code = wrapper.dataset.code || '';
            if (!code) return;
            try {
                const { svg } = await mermaid.render(`fs-mermaid-${Date.now()}`, code);
                showMermaidFullscreen(svg);
            } catch (err) {
                console.error('全屏渲染失败', err);
            }
        });
        wrapper.appendChild(expandBtn);

        const copyBtn = document.createElement('button');
        copyBtn.className = 'mermaid-copy-btn';
        copyBtn.innerHTML = `
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" class="copy-icon">
                <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path>
                <path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path>
            </svg>
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" class="check-icon" style="display:none;">
                <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"></path>
            </svg>
        `;
        copyBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const code = wrapper.dataset.code || '';
            copyToClipboard(code, copyBtn);
        });
        wrapper.appendChild(copyBtn);
    });
}

async function applyShikiHighlighting(root, seq) {
    if (!isShikiReady()) {
        initShiki()
            .then(() => {
                if (seq === previewSeq) applyShikiHighlighting(root, seq);
            })
            .catch(err => {
                log.warn('render', `Shiki 初始化失败，代码块保持纯文本: ${err}`);
            });
        return;
    }

    const codeEls = [...root.querySelectorAll('pre > code[class*="language-"]')];
    if (!codeEls.length) return;

    const results = await Promise.all(codeEls.map(async (codeEl) => {
        const pre = codeEl.parentElement;
        if (!pre) return null;

        const match = /language-([^\s]+)/.exec(codeEl.className);
        const rawLang = match ? match[1] : '';
        const code = codeEl.textContent || '';

        const highlighted = await highlightCodeBlock(code, rawLang);
        return { pre, highlighted };
    }));

    if (seq !== previewSeq) return;

    for (const r of results) {
        if (!r || !r.highlighted) continue;
        const { pre, highlighted } = r;
        if (!pre.parentElement) continue;

        const temp = document.createElement('div');
        temp.innerHTML = highlighted;
        const newPre = temp.querySelector('pre');
        if (!newPre) continue;

        for (const attr of pre.attributes) {
            if (!newPre.hasAttribute(attr.name)) {
                newPre.setAttribute(attr.name, attr.value);
            }
        }

        pre.replaceWith(newPre);
    }
}

// --- 核心渲染流程 ---
let previewSeq = 0;

const updatePreview = async (markdown) => {
    const seq = ++previewSeq;
    const renderStart = performance.now();

    if (!markdown.trim()) {
        outputEl.innerHTML = '';
        scrollSync.rebuildAnchors();
        return;
    }

    let html = marked.parse(markdown);
    html = sanitizePreviewHtml(html);
    outputEl.innerHTML = html;

    annotateSourceLines(outputEl, markdown);
    const activeTab = tabs.find(t => t.id === activeTabId);
    fixImageSources(outputEl, activeTab ? activeTab.path : null);
    const mermaidBlocks = outputEl.querySelectorAll('code.language-mermaid');
    const mermaidJobs = [];
    mermaidBlocks.forEach((block, i) => {
        const pre = block.parentElement;
        if (!pre) return;
        const code = block.textContent;
        const wrapper = document.createElement('div');
        wrapper.className = 'mermaid-wrapper mermaid-pending';
        wrapper.dataset.code = code;
        const srcLine = pre.getAttribute('data-source-line');
        if (srcLine) wrapper.setAttribute('data-source-line', srcLine);
        pre.replaceWith(wrapper);
        mermaidJobs.push({ wrapper, code, i });
    });

    enhanceCodeBlocks(outputEl);
    enhanceTables(outputEl, editor);

    applyShikiHighlighting(outputEl, seq).catch(err => {
        log.warn('render', `Shiki 高亮流程异常: ${err}`);
    });

    scrollSync.rebuildAnchors();

    for (const job of mermaidJobs) {
        if (seq !== previewSeq) return;
        try {
            const { svg } = await mermaid.render(`mermaid-${seq}-${job.i}`, job.code);
            if (seq !== previewSeq) return;
            job.wrapper.classList.remove('mermaid-pending');
            job.wrapper.innerHTML = svg;
        } catch (err) {
            log.error('render', `Mermaid 渲染失败: ${err.message}`);
            if (seq !== previewSeq) return;
            job.wrapper.classList.remove('mermaid-pending');
            job.wrapper.classList.add('mermaid-error');
            job.wrapper.textContent = `Mermaid error: ${err.message}`;
        }
    }

    if (seq !== previewSeq) return;

    enhanceMermaidBlocks(outputEl);
    scrollSync.rebuildAnchors();

    log.debug('render', `预览渲染完成: ${markdown.length} 字符，耗时 ${(performance.now() - renderStart).toFixed(1)}ms`);
};

const debouncedPreview = debounce((md) => updatePreview(md), 250);

editor.onDidChangeModelContent(() => {
    if (suppressContentChange) return;
    const md = editor.getValue();
    const activeTab = tabs.find(t => t.id === activeTabId);
    if (activeTab && !activeTab.isDirty) {
        activeTab.isDirty = true;
        renderTabsUI();
    }
    debouncedPreview(md);
});

// --- 标签页逻辑 ---
let tabs = [];
let activeTabId = null;
let tabCounter = 0;

function createTab(name, content = "", path = null, index = null) {
    // 同一文件已打开时跳转到对应标签，不重复打开（Windows 路径不区分大小写）
    if (path) {
        const ci = navigator.userAgent.includes('Windows');
        const eq = t => ci ? t.path.toLowerCase() === path.toLowerCase() : t.path === path;
        const existing = tabs.find(t => t.path && eq(t));
        if (existing) {
            log.info('file', `文件已打开，切换到标签: ${path}`);
            switchTab(existing.id);
            return existing;
        }
    }
    tabCounter++;
    const id = "tab_" + Date.now() + "_" + tabCounter;
    const tab = { id, name, content, path, isDirty: false };
    if (index === null || index >= tabs.length) {
        tabs.push(tab);
    } else {
        tabs.splice(Math.max(0, index), 0, tab);
    }
    switchTab(id);
    renderTabsUI();
    return tab;
}

function switchTab(id) {
    const cur = tabs.find(t => t.id === activeTabId);
    if (cur) cur.content = editor.getValue();

    activeTabId = id;
    const next = tabs.find(t => t.id === id);
    if (next) {
        suppressContentChange = true;
        editor.setValue(next.content);
        suppressContentChange = false;
        updatePreview(next.content);
        renderTabsUI();
    }
}

// --- 标签页拖离分离为独立窗口 ---
// 落点超出标签栏边界该像素数即视为"拖离"（浏览器同款行为）
const TAB_DETACH_THRESHOLD = 16;
let tabDragLastPos = null;

document.addEventListener('dragover', (e) => {
    const dragging = tabsContainer.querySelector('.tab.dragging');
    if (!dragging) return;
    tabDragLastPos = { x: e.clientX, y: e.clientY };
    dragging.classList.toggle('detaching', isTabDragOutsideTabBar(tabDragLastPos));
});

function isTabDragOutsideTabBar(pos) {
    const rect = tabsContainer.getBoundingClientRect();
    return pos.x < rect.left - TAB_DETACH_THRESHOLD
        || pos.x > rect.right + TAB_DETACH_THRESHOLD
        || pos.y < rect.top - TAB_DETACH_THRESHOLD
        || pos.y > rect.bottom + TAB_DETACH_THRESHOLD;
}

// 把标签分离为独立编辑器窗口：新窗口（同进程顶级窗口，效果同浏览器的拖出标签）
// 加载 index.html?detached=1，就绪后握手取回标签内容；内容送达后才移除原标签，
// 握手失败则保留原标签并关闭空窗口，避免内容丢失
async function detachTabToWindow(tab, dropPos) {
    const payload = {
        name: tab.name,
        content: tab.id === activeTabId ? editor.getValue() : tab.content,
        path: tab.path,
        isDirty: tab.isDirty,
    };

    const { WebviewWindow } = window.__TAURI__.webviewWindow;
    const { getCurrentWindow } = window.__TAURI__.window;
    const { listen, emitTo } = window.__TAURI__.event;
    const label = 'editor-' + Date.now();

    // 落点换算为屏幕逻辑坐标：innerPosition 是内容区原点的物理像素，除以缩放比后加客户端坐标
    const opts = {
        url: 'index.html?detached=1',
        title: payload.name,
        width: 980,
        height: 720,
        resizable: true,
        dragDropEnabled: false, // 与主窗口一致，否则子窗口内 HTML5 拖拽（含再次分离）失效
    };
    try {
        const win = getCurrentWindow();
        const [innerPos, sf] = await Promise.all([win.innerPosition(), win.scaleFactor()]);
        opts.x = Math.round(innerPos.x / sf + dropPos.x);
        opts.y = Math.round(innerPos.y / sf + dropPos.y);
    } catch (e) {
        console.warn('计算分离窗口位置失败:', e);
    }

    const newWin = new WebviewWindow(label, opts);
    newWin.once('tauri://error', (e) => {
        log.error('app', `创建分离窗口失败: ${JSON.stringify(e)}`);
    });

    const ok = await new Promise((resolve) => {
        let unlistenReady = null;
        const cleanup = () => {
            clearTimeout(timer);
            if (unlistenReady) unlistenReady.then(fn => fn());
        };
        // 超时/窗口被提前关闭都视为失败，保留原标签
        const timer = setTimeout(() => { cleanup(); resolve(false); }, 8000);
        newWin.once('tauri://destroyed', () => { cleanup(); resolve(false); });
        unlistenReady = listen('tab-detach-ready', async (e) => {
            if (e.payload !== label) return;
            try {
                // 必须定向 Window：裸 label 会让所有编辑器窗口的全局监听都收到并各自插入标签
                await emitTo({ kind: 'Window', label }, 'tab-detach-payload', payload);
                cleanup();
                resolve(true);
            } catch (err) {
                log.error('app', `推送标签内容失败: ${err}`);
                cleanup();
                resolve(false);
            }
        });
    });

    if (ok) {
        log.info('app', `标签「${payload.name}」已分离为独立窗口 ${label}`);
        removeTab(tab.id);
    } else {
        try {
            const w = await WebviewWindow.getByLabel(label);
            if (w) await w.close();
        } catch (_) { /* noop */ }
    }
}

// --- 标签页跨窗口拖动（拖到其他窗口的标签栏上直接移动过去） ---
// HTML5 拖拽事件不跨 WebView 窗口：源窗口广播会话，其他编辑器窗口旁观轮询全局光标，
// 判断光标是否落在自己窗口内/标签栏上并向源窗口报告；源窗口落下时按报告决定转移/取消/分离。
const TAB_DRAG_POLL_MS = 60;
let tabDragSession = null;   // 源窗口视角：{ id, hovers: Map<label, {state, ts}> }，state ∈ 'none' | 'window' | 'tabbar'
let tabDragWatch = null;     // 旁观窗口视角：{ sessionId, sourceLabel, timer, state, lastLocalX }

function currentWindowLabel() {
    return window.__TAURI__.window.getCurrentWindow().label;
}

function startTabDragSession() {
    const { emit } = window.__TAURI__.event;
    const session = { id: 'tabdrag_' + Date.now(), hovers: new Map() };
    tabDragSession = session;
    emit('tab-drag-start', { sessionId: session.id, sourceLabel: currentWindowLabel() });
}

function endTabDragSession() {
    if (!tabDragSession) return;
    window.__TAURI__.event.emit('tab-drag-end', { sessionId: tabDragSession.id });
    tabDragSession = null;
}

// 最近一次悬停在别的窗口标签栏上的报告（多个窗口重叠时取最新）
function latestExternalTabBarHover() {
    let best = null;
    tabDragSession.hovers.forEach((h, label) => {
        if (h.state === 'tabbar' && (!best || h.ts > best.ts)) best = { label, ts: h.ts };
    });
    return best;
}

function anyExternalWindowHover() {
    let any = false;
    tabDragSession.hovers.forEach((h) => { if (h.state !== 'none') any = true; });
    return any;
}

// 把标签移动到另一个已打开的编辑器窗口：推送内容，对方插入后回执才移除原标签（失败保留）
async function transferTabToWindow(tab, targetLabel) {
    const { emitTo } = window.__TAURI__.event;
    const sessionId = tabDragSession ? tabDragSession.id : '';
    const payload = {
        sessionId,
        name: tab.name,
        content: tab.id === activeTabId ? editor.getValue() : tab.content,
        path: tab.path,
        isDirty: tab.isDirty,
    };
    const ok = await new Promise((resolve) => {
        let unlistenDone = null;
        const cleanup = () => {
            clearTimeout(timer);
            if (unlistenDone) unlistenDone.then(fn => fn());
        };
        const timer = setTimeout(() => { cleanup(); resolve(false); }, 5000);
        unlistenDone = listen('tab-transfer-done', (e) => {
            if (e.payload !== sessionId) return;
            cleanup();
            resolve(true);
        });
        log.info('app', `推送标签「${payload.name}」到窗口 ${targetLabel} (session=${sessionId})`);
        // target 用 kind:'Window' 与接收端的 getCurrentWindow().listen 匹配：
        // 裸 label（AnyLabel）或全局 listen（Any）会让所有窗口都收到定向消息
        emitTo({ kind: 'Window', label: targetLabel }, 'tab-transfer-payload', payload)
            .catch((err) => { log.error('app', `推送标签到窗口 ${targetLabel} 失败: ${err}`); cleanup(); resolve(false); });
    });
    if (ok) {
        log.info('app', `标签「${payload.name}」已移动到窗口 ${targetLabel}`);
        removeTab(tab.id);
    } else {
        log.warn('app', `标签「${payload.name}」移动到窗口 ${targetLabel} 失败，保留原标签`);
    }
}

// 旁观窗口：轮询全局光标，报告状态变化（none=不在我窗口 / window=窗口内 / tabbar=标签栏上）
async function startExternalDragWatch(sessionId, sourceLabel) {
    stopExternalDragWatch();
    const { emitTo } = window.__TAURI__.event;
    const cursorPos = window.__TAURI__.window.cursorPosition;
    if (!cursorPos) return; // API 不可用时退化为原有行为（拖离弹新窗口）
    const myLabel = currentWindowLabel();
    const watch = { sessionId, sourceLabel, timer: null, state: 'none', lastLocalX: null };
    tabDragWatch = watch;
    // 拖拽期间本窗口几何不变（鼠标被拖拽占用），开场缓存一次即可
    const win = window.__TAURI__.window.getCurrentWindow();
    const [ip, isz, sf] = await Promise.all([
        win.innerPosition(), win.innerSize(), win.scaleFactor(),
    ]);
    if (tabDragWatch !== watch) return; // 等待期间会话已被停止/替换
    const bounds = { x: ip.x, y: ip.y, w: isz.width, h: isz.height, sf };
    const report = async (state) => {
        watch.state = state;
        tabsContainer.classList.toggle('external-drag-over', state === 'tabbar');
        if (state !== 'tabbar') tabsContainer.style.removeProperty('--drop-x');
        try {
            // 同上：kind:'Window' 与源窗口的 getCurrentWindow().listen 匹配，避免广播到无关窗口
            await emitTo({ kind: 'Window', label: sourceLabel }, 'tab-drag-hover', { sessionId, label: myLabel, state });
        } catch (_) { /* 源窗口可能已关闭，会话结束事件会兜底清理 */ }
    };
    const tick = async () => {
        try {
            const cur = await cursorPos();
            const lx = (cur.x - bounds.x) / bounds.sf;
            const ly = (cur.y - bounds.y) / bounds.sf;
            const inside = lx >= 0 && ly >= 0
                && lx <= bounds.w / bounds.sf && ly <= bounds.h / bounds.sf;
            if (!inside) {
                if (watch.state !== 'none') report('none');
                return;
            }
            watch.lastLocalX = lx;
            const rect = tabsContainer.getBoundingClientRect();
            const overBar = lx >= rect.left - TAB_DETACH_THRESHOLD
                && lx <= rect.right + TAB_DETACH_THRESHOLD
                && ly >= rect.top - TAB_DETACH_THRESHOLD
                && ly <= rect.bottom + TAB_DETACH_THRESHOLD;
            const state = overBar ? 'tabbar' : 'window';
            if (overBar) {
                // 指示线用内容坐标（补上横向滚动），clamp 到实际内容宽度
                const x = Math.min(Math.max(lx - rect.left + tabsContainer.scrollLeft, 0), tabsContainer.scrollWidth);
                tabsContainer.style.setProperty('--drop-x', `${Math.round(x)}px`);
            }
            if (state !== watch.state) report(state);
        } catch (_) { /* 单次轮询失败忽略 */ }
    };
    watch.timer = setInterval(tick, TAB_DRAG_POLL_MS);
    tick();
    // 兜底：源窗口的结束事件丢失时自动停止，避免常驻轮询
    setTimeout(() => { if (tabDragWatch === watch) stopExternalDragWatch(); }, 300000);
}

function stopExternalDragWatch() {
    if (!tabDragWatch) return;
    clearInterval(tabDragWatch.timer);
    tabsContainer.classList.remove('external-drag-over');
    tabsContainer.style.removeProperty('--drop-x');
    tabDragWatch = null;
}

// 接收其他窗口移过来的标签：按送达时的光标 X 插入到对应位置
let acceptedTransferSession = null;
function acceptIncomingTab(payload) {
    const { emit } = window.__TAURI__.event;
    if (payload.sessionId && payload.sessionId === acceptedTransferSession) return; // 双投守卫
    acceptedTransferSession = payload.sessionId;
    const watch = tabDragWatch; // 先取光标位置再停轮询
    stopExternalDragWatch();
    let index = null;
    if (watch && watch.lastLocalX !== null) {
        const els = [...tabsContainer.querySelectorAll('.tab')];
        for (let i = 0; i < els.length; i++) {
            const r = els[i].getBoundingClientRect();
            if (watch.lastLocalX < r.left + r.width / 2) { index = i; break; }
        }
    }
    log.info('file', `接收来自其他窗口的标签(${currentWindowLabel()}, session=${payload.sessionId}): ${payload.path || payload.name || '未命名.md'}`);
    const newTab = createTab(payload.name || '未命名.md', payload.content || '', payload.path || null, index);
    if (newTab && payload.isDirty) {
        newTab.isDirty = true;
        renderTabsUI();
    }
    emit('tab-transfer-done', payload.sessionId);
}

// 跨窗口拖拽事件：主窗口与分离窗口（共用 main.js）都注册。
// 广播事件（emit）只有全局 listen（Any 级）能收到，Window 级监听收不到广播；
// 定向事件（emitTo Window）必须用 getCurrentWindow().listen，Any 级会收到发往其他窗口的消息
if (isTauri) {
    listen('tab-drag-start', (e) => {
        const { sessionId, sourceLabel } = e.payload || {};
        if (!sessionId || sourceLabel === currentWindowLabel()) return;
        startExternalDragWatch(sessionId, sourceLabel);
    });
    listen('tab-drag-end', () => stopExternalDragWatch());
    const cw = window.__TAURI__.window.getCurrentWindow();
    cw.listen('tab-drag-hover', (e) => {
        const { sessionId, label, state } = e.payload || {};
        if (!tabDragSession || sessionId !== tabDragSession.id) return;
        tabDragSession.hovers.set(label, { state, ts: Date.now() });
    });
    cw.listen('tab-transfer-payload', (e) => acceptIncomingTab(e.payload || {}));
}

function renderTabsUI() {
    tabsContainer.innerHTML = '';
    tabs.forEach(tab => {
        const el = document.createElement('div');
        el.className = `tab ${tab.id === activeTabId ? 'active' : ''}`;
        el.title = tab.path || tab.name;
        el.dataset.tabId = tab.id;
        el.draggable = true;

        const label = document.createElement('span');
        label.className = 'tab-label';
        label.textContent = tab.name + (tab.isDirty ? ' ●' : '');
        el.appendChild(label);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'tab-close';
        closeBtn.title = '关闭';
        closeBtn.setAttribute('aria-label', '关闭标签页');
        closeBtn.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.751.751 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.751.751 0 0 1-1.06 1.06L8 9.06l-3.22 3.22a.751.751 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>`;
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            handleCloseTab(tab.id);
        });
        el.appendChild(closeBtn);

        el.onclick = () => switchTab(tab.id);

        // 拖动排序：拖动过程中只移动 DOM 占位，落下后按 DOM 顺序同步 tabs 数组；
        // 拖离标签栏（超出容差）时分离为独立窗口，或移动到其他已打开的编辑器窗口
        el.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', tab.id);
            e.dataTransfer.effectAllowed = 'move';
            el.classList.add('dragging');
            tabDragLastPos = null;
            if (isTauri) startTabDragSession();
        });
        el.addEventListener('dragend', async (e) => {
            el.classList.remove('dragging', 'detaching');
            // dragover 在快速拖动时可能停在起点附近，dragend 坐标在落点取消时也不可靠：
            // 直接查询全局光标位置换算成本窗口客户坐标，查询失败再退回旧方案
            let pos = tabDragLastPos;
            tabDragLastPos = null;
            if (isTauri) {
                try {
                    const win = window.__TAURI__.window.getCurrentWindow();
                    const cursorPos = window.__TAURI__.window.cursorPosition;
                    const [cur, ip, sf] = await Promise.all([cursorPos(), win.innerPosition(), win.scaleFactor()]);
                    pos = { x: (cur.x - ip.x) / sf, y: (cur.y - ip.y) / sf };
                } catch (_) { /* 退回 dragover/dragend 坐标 */ }
            }
            if (!pos) pos = { x: e.clientX, y: e.clientY };
            if (tabDragSession) {
                let handled = false;
                if (isTabDragOutsideTabBar(pos)) {
                    // 等一拍让旁观窗口的悬停报告到达（轮询 60ms/拍）
                    await new Promise(r => setTimeout(r, 150));
                    const hot = latestExternalTabBarHover();
                    if (hot) {
                        await transferTabToWindow(tab, hot.label);
                        handled = true;
                    } else if (anyExternalWindowHover()) {
                        // 落在其他窗口的内容区：取消，保留标签
                        handled = true;
                    } else if (tabs.length > 1) {
                        await detachTabToWindow(tab, pos);
                        handled = true;
                    }
                    // 桌面空白处 + 唯一标签：不分离（它本身就是窗口），按普通取消处理
                }
                endTabDragSession();
                if (handled) return;
                // 落回本窗口标签栏（或未处理），继续走下面的排序逻辑
            } else if (isTabDragOutsideTabBar(pos)) {
                if (tabs.length > 1) {
                    detachTabToWindow(tab, pos);
                    return;
                }
                // 唯一标签不分离（它本身就是窗口），按普通取消处理
            }
            const order = [...tabsContainer.querySelectorAll('.tab')]
                .map(node => node.dataset.tabId)
                .filter(id => tabs.some(t => t.id === id));
            tabs.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
            renderTabsUI();
        });
        el.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const dragging = tabsContainer.querySelector('.tab.dragging');
            if (!dragging || dragging === el) return;
            const rect = el.getBoundingClientRect();
            const before = (e.clientX - rect.left) < rect.width / 2;
            if (before && dragging.nextElementSibling !== el) {
                tabsContainer.insertBefore(dragging, el);
            } else if (!before && dragging.previousElementSibling !== el) {
                tabsContainer.insertBefore(dragging, el.nextElementSibling);
            }
        });
        tabsContainer.appendChild(el);
    });
}
tabsContainer.addEventListener('dragover', (e) => e.preventDefault());
tabsContainer.addEventListener('drop', (e) => e.preventDefault());
// 悬停标签栏时 Shift+滚轮 平滑横向滚动标签页（rAF 插值，连续滚动目标累加）
let tabScrollTarget = 0;
let tabScrollRaf = null;
tabsContainer.addEventListener('wheel', (e) => {
    if (!e.shiftKey) return;
    e.preventDefault();
    if (tabScrollRaf === null) tabScrollTarget = tabsContainer.scrollLeft;
    tabScrollTarget += e.deltaY;
    if (tabScrollRaf !== null) return;
    const animate = () => {
        const max = tabsContainer.scrollWidth - tabsContainer.clientWidth;
        tabScrollTarget = Math.max(0, Math.min(tabScrollTarget, max));
        const diff = tabScrollTarget - tabsContainer.scrollLeft;
        if (Math.abs(diff) < 1) {
            tabsContainer.scrollLeft = tabScrollTarget;
            tabScrollRaf = null;
            return;
        }
        tabsContainer.scrollLeft += diff * 0.2;
        tabScrollRaf = requestAnimationFrame(animate);
    };
    tabScrollRaf = requestAnimationFrame(animate);
}, { passive: false });
// dragDropEnabled 已关闭（为让标签页 HTML5 拖拽生效），全局兜底阻止系统文件拖入时 WebView2 导航到该文件
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

function showSaveConfirmDialog(tabName) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'save-confirm-overlay';

        const dialog = document.createElement('div');
        dialog.className = 'save-confirm-dialog';
        dialog.innerHTML = `
            <div class="save-confirm-message"></div>
            <div class="save-confirm-buttons">
                <button type="button" class="save-confirm-cancel">取消</button>
                <div class="save-confirm-buttons-right">
                    <button type="button" class="save-confirm-discard">不保存</button>
                    <button type="button" class="save-confirm-save">保存</button>
                </div>
            </div>
        `;
        dialog.querySelector('.save-confirm-message').textContent =
            `「${tabName}」有未保存的更改。是否保存？`;
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        const close = (result) => {
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
            resolve(result);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close('cancel');
            }
        };

        dialog.querySelector('.save-confirm-save')
            .addEventListener('click', () => close('save'));
        dialog.querySelector('.save-confirm-discard')
            .addEventListener('click', () => close('discard'));
        dialog.querySelector('.save-confirm-cancel')
            .addEventListener('click', () => close('cancel'));
        document.addEventListener('keydown', onKey, true);
        dialog.querySelector('.save-confirm-save').focus();
    });
}

async function handleCloseTab(tabId) {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) return;

    if (tabId === activeTabId) {
        tab.content = editor.getValue();
    }

    if (tab.isDirty) {
        const action = await showSaveConfirmDialog(tab.name);
        if (action === 'save') {
            const ok = await saveTab(tabId, false);
            if (!ok) return;
        } else if (action === 'cancel') {
            return;
        }
    }

    removeTab(tabId);
}

function removeTab(tabId) {
    const idx = tabs.findIndex(t => t.id === tabId);
    if (idx === -1) return;

    tabs.splice(idx, 1);

    if (tabs.length === 0) {
        activeTabId = null;
        createTab('未命名.md', '');
        return;
    }

    if (activeTabId === tabId) {
        const nextIdx = Math.min(idx, tabs.length - 1);
        switchTab(tabs[nextIdx].id);
    } else {
        renderTabsUI();
    }
}

// 子窗口（无装饰、不进任务栏、跟随主题由各自页面处理）的公共创建入口
// w/h 为逻辑像素；居中位置也按逻辑像素计算（outerPosition/outerSize 返回物理像素，需除以缩放比）
async function openChildWindow(label, url, title, w, h) {
    const WebviewWindow = window.__TAURI__.webviewWindow.WebviewWindow;
    const getCurrentWindow = window.__TAURI__.window.getCurrentWindow;

    try {
        const existing = await WebviewWindow.getByLabel(label);
        if (existing) {
            await existing.setFocus();
            return;
        }
    } catch (_) { /* noop */ }

    const opts = {
        url,
        title,
        width: w,
        height: h,
        resizable: false,
        decorations: false,
        minimizable: false,
        maximizable: false,
        skipTaskbar: true,
        parent: 'main',
    };
    try {
        const parent = getCurrentWindow();
        const [parentOuterPos, parentOuterSize, sf] = await Promise.all([
            parent.outerPosition(),
            parent.outerSize(),
            parent.scaleFactor(),
        ]);
        const centerX = (parentOuterPos.x + parentOuterSize.width / 2) / sf;
        const centerY = (parentOuterPos.y + parentOuterSize.height / 2) / sf;
        opts.x = Math.round(centerX - w / 2);
        opts.y = Math.round(centerY - h / 2);
    } catch (e) {
        console.warn('计算窗口位置失败:', e);
    }

    try {
        const win = new WebviewWindow(label, opts);
        win.once('tauri://error', (e) => {
            log.error('app', `创建 ${label} 窗口失败: ${JSON.stringify(e)}`);
        });
        return win;
    } catch (e) {
        log.error('app', `创建 ${label} 窗口异常: ${e}`);
        return null;
    }
}

// --- 设置窗口 ---
async function openSettingsWindow() {
    if (!isTauri) return;

    let ratio = 0.8;
    try {
        const cfg = await invoke('load_config');
        if (cfg && typeof cfg.settings_window_ratio === 'number') {
            ratio = Math.max(0.4, Math.min(1, cfg.settings_window_ratio));
        }
    } catch (e) {
        console.warn('读取窗口比例失败:', e);
    }

    let w = 800, h = 600;
    try {
        const parent = window.__TAURI__.window.getCurrentWindow();
        const [parentInnerSize, sf] = await Promise.all([
            parent.innerSize(),
            parent.scaleFactor(),
        ]);
        w = Math.max(360, Math.round((parentInnerSize.width / sf) * ratio));
        h = Math.max(260, Math.round((parentInnerSize.height / sf) * ratio));
    } catch (e) {
        console.warn('计算窗口尺寸失败:', e);
    }

    const win = await openChildWindow('settings', 'settings.html', '设置', w, h);
    if (win) log.debug('app', '打开设置窗口');
}

// --- PDF 导出窗口 ---
async function openPdfExportWindow() {
    if (!isTauri) {
        alert('导出功能需要在桌面版中使用');
        return;
    }

    await openChildWindow('pdf-export', 'pdf.html', '导出 PDF', 420, 580);
    log.debug('app', '打开 PDF 导出窗口');
}

// --- Word 导出窗口（纸张/方向/页边距与 PDF 窗口同一套参数） ---
async function openWordExportWindow() {
    if (!isTauri) {
        alert('导出功能需要在桌面版中使用');
        return;
    }

    await openChildWindow('word-export', 'word.html', '导出 Word', 420, 520);
    log.debug('app', '打开 Word 导出窗口');
}

// --- 主题应用 / 持久化 ---
function syncWindowTheme(theme) {
    if (!isTauri) return Promise.resolve();
    try {
        const win = window.__TAURI__.window.getCurrentWindow();
        return win.setTheme(theme === 'system' ? null : theme)
            .catch(err => console.error('setTheme 失败:', err));
    } catch (e) {
        console.error('获取窗口失败:', e);
        return Promise.resolve();
    }
}

async function persistTheme(theme) {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (e) { /* noop */ }

    if (isTauri) {
        try {
            const cfg = await invoke('load_config');
            cfg.theme = theme;
            await invoke('save_config', { config: cfg });
        } catch (e) {
            log.error('config', `保存主题配置失败: ${e}`);
        }
    }
}

async function applyTheme(theme, { persist = true } = {}) {
    const next = normalizeTheme(theme);
    currentTheme = next;

    await syncWindowTheme(next);

    if (next === 'system' && isTauri) {
        await new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
    }

    const resolved = resolveTheme(next);

    document.documentElement.classList.toggle('light', resolved === 'light');

    // 强调色跟随主题（blue 预设深浅色不同），先切类再应用
    applyAccent(currentAccent);

    defineMonacoThemes(currentAccent);
    monaco.editor.setTheme(
        resolved === 'dark' ? 'markdown-looker-dark' : 'markdown-looker-light'
    );

    mermaid.initialize({
        startOnLoad: false,
        theme: resolved === 'dark' ? 'dark' : 'default',
        securityLevel: 'strict'
    });

    updatePreview(editor.getValue());

    if (persist) {
        persistTheme(next);
    }
}

async function loadPersistedTheme() {
    if (isTauri) {
        try {
            const cfg = await invoke('load_config');
            const theme = normalizeTheme(cfg && cfg.theme);
            currentAccent = normalizeAccentHex(cfg && cfg.accent_color);
            try {
                localStorage.setItem(THEME_STORAGE_KEY, theme);
            } catch (e) { /* noop */ }
            return theme;
        } catch (e) {
            console.error('读取主题配置失败:', e);
        }
    }
    return readCachedTheme();
}

async function initTheme() {
    const persisted = await loadPersistedTheme();
    defineMonacoThemes(currentAccent);
    applyAccent(currentAccent);
    if (persisted !== currentTheme) {
        await applyTheme(persisted, { persist: false });
    } else {
        await syncWindowTheme(currentTheme);
    }
}

systemDarkQuery.addEventListener('change', () => {
    if (currentTheme === 'system') {
        applyTheme('system', { persist: false });
    }
});

// --- 文件操作逻辑 ---
function getFileName(fullPath) {
    if (!fullPath) return '未命名.md';
    return fullPath.split(/[/\\]/).pop();
}

async function handleOpen() {
    if (isTauri) {
        try {
            const filePath = await invoke('open_dialog');
            if (filePath) {
                const fileData = await invoke('read_file', { path: filePath });
                log.info('file', `打开文件: ${filePath}`);
                createTab(getFileName(filePath), fileData.content, filePath);
            }
        } catch (e) {
            log.error('file', `打开文件失败: ${e}`);
            alert('打开文件失败：' + e);
        }
    } else {
        fallbackInput.click();
    }
}

fallbackInput.addEventListener('change', async () => {
    const file = fallbackInput.files[0];
    if (file) {
        const text = await file.text();
        createTab(file.name, text);
    }
});

async function saveTab(tabId, saveAs = false) {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) return false;

    const content = tabId === activeTabId ? editor.getValue() : tab.content;

    if (!isTauri) {
        const blob = new Blob([content], { type: 'text/markdown' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = tab.name || 'untitled.md';
        a.click();
        URL.revokeObjectURL(url);
        tab.content = content;
        tab.isDirty = false;
        renderTabsUI();
        return true;
    }

    let path = tab.path;
    if (!path || saveAs) {
        try {
            path = await invoke('save_dialog', { defaultName: tab.name });
        } catch (e) {
            console.error('Save dialog fail:', e);
            alert('打开保存对话框失败：' + e);
            return false;
        }
        if (!path) return false;
    }

    try {
        await invoke('save_file', { path, content });
        log.info('file', `保存文件: ${path}（${content.length} 字符）`);
        tab.path = path;
        tab.name = getFileName(path);
        tab.content = content;
        tab.isDirty = false;
        renderTabsUI();
        return true;
    } catch (e) {
        log.error('file', `保存文件失败: ${path} — ${e}`);
        alert('保存失败：' + e);
        return false;
    }
}

async function handleSave(saveAs = false) {
    if (!activeTabId) return;
    await saveTab(activeTabId, saveAs);
}

document.getElementById('menu-open').onclick = () => handleOpen();
document.getElementById('menu-save').onclick = () => handleSave(false);
document.getElementById('menu-save-as').onclick = () => handleSave(true);
document.getElementById('menu-settings').onclick = () => openSettingsWindow();

// =========================================================
// 搜索（复用 Monaco 查找组件，编辑栏/预览栏统一入口）
// =========================================================

// Monaco 查找组件的英文提示 → 中文（前缀替换，保留后面的快捷键后缀，如 "(Enter)"）
const FIND_WIDGET_I18N = [
    [/^Find \/ Replace/, '查找 / 替换'],
    [/^Find in Selection/, '在选定范围内查找'],
    [/^Previous Match/, '上一个匹配项'],
    [/^Next Match/, '下一个匹配项'],
    [/^Match Whole Word/, '全字匹配'],
    [/^Match Case/, '区分大小写'],
    [/^Use Regular Expression/, '使用正则表达式'],
    [/^Preserve Case/, '保留大小写'],
    [/^Toggle Replace/, '切换为替换模式'],
    [/^Replace All/, '全部替换'],
    [/^Replace/, '替换'],
    [/^Find$/, '查找'],
    [/^Only the first (\d+) results are highlighted[^.]*\.?/,
        '仅高亮前 $1 个结果，但所有查找操作仍作用于全文。'],
];

function translateFindText(value) {
    if (!value) return null;
    for (const [re, cn] of FIND_WIDGET_I18N) {
        if (re.test(value)) return value.replace(re, cn);
    }
    return null;
}

function setAttrIfChanged(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function localizeFindWidget(widget) {
    for (const el of widget.querySelectorAll('[title], [aria-label], [placeholder]')) {
        for (const name of ['title', 'aria-label', 'placeholder']) {
            const cn = translateFindText(el.getAttribute(name));
            if (cn) setAttrIfChanged(el, name, cn);
        }
    }
}

let findI18nObserver = null;
function ensureFindWidgetI18n() {
    if (findI18nObserver) return;
    const dom = editor.getDomNode();
    if (!dom) return;
    findI18nObserver = new MutationObserver(() => {
        const widget = dom.querySelector('.find-widget');
        if (widget) localizeFindWidget(widget);
    });
    findI18nObserver.observe(dom, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['title', 'aria-label', 'placeholder'],
        characterData: true,
    });
}

// 当前匹配项移动时，让预览栏滚动到对应内容块并闪烁提示
let previewFlashTimer = 0;
let lastFlashTarget = null;

function flashPreviewBlockAtLine(line) {
    const blocks = outputEl.querySelectorAll('[data-source-line]');
    let target = null;
    for (const el of blocks) {
        if (parseInt(el.getAttribute('data-source-line'), 10) <= line) target = el;
        else break;
    }
    if (!target) return;

    const previewRect = previewWrap.getBoundingClientRect();
    const blockRect = target.getBoundingClientRect();
    if (blockRect.top < previewRect.top || blockRect.bottom > previewRect.bottom) {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    if (lastFlashTarget && lastFlashTarget !== target) {
        lastFlashTarget.classList.remove('search-flash');
    }
    lastFlashTarget = target;
    target.classList.remove('search-flash');
    void target.offsetWidth; // 强制重排以重启动画
    target.classList.add('search-flash');
    clearTimeout(previewFlashTimer);
    previewFlashTimer = setTimeout(() => target.classList.remove('search-flash'), 1300);
}

function isFindWidgetOpen() {
    const dom = editor.getDomNode();
    return !!(dom && dom.querySelector('.find-widget.visible'));
}

function openSearch() {
    // 纯预览模式下编辑器不可见，切回双栏以便查找组件可用
    if (currentViewMode === 'preview') setViewMode('split');
    editor.trigger('api', 'actions.find');
    ensureFindWidgetI18n();
    requestAnimationFrame(() => {
        const widget = editor.getDomNode()?.querySelector('.find-widget');
        if (widget) localizeFindWidget(widget);
    });
}

// 查找组件打开期间，匹配项变化 → 预览栏联动
editor.onDidChangeCursorSelection((e) => {
    if (!isFindWidgetOpen()) return;
    flashPreviewBlockAtLine(e.selection.startLineNumber);
});

// =========================================================
// 快捷键子系统
// =========================================================

let shortcutsMap = { ...DEFAULT_SHORTCUTS };
let parsedShortcuts = [];
const pressedMods = new Set();

let pendingMatch = null;

function rebuildParsedShortcuts() {
    parsedShortcuts = [];
    for (const [id, str] of Object.entries(shortcutsMap)) {
        if (!str) continue;
        const seq = parseShortcutSequence(str);
        if (seq && seq.length) parsedShortcuts.push({ id, segments: seq });
    }
}

function resetPendingMatch() {
    if (pendingMatch?.timer) clearTimeout(pendingMatch.timer);
    pendingMatch = null;
}

function findCandidatesAt(index, segment) {
    const result = [];
    for (const { id, segments } of parsedShortcuts) {
        if (pendingMatch && !pendingMatch.candidateIds.has(id)) continue;
        if (index >= segments.length) continue;
        if (matchShortcut(segments[index], segment.mods, segment.key)) {
            result.push({ id, total: segments.length });
        }
    }
    return result;
}

function updateMenuShortcutLabels() {
    document.querySelectorAll('[data-shortcut-for]').forEach(el => {
        const id = el.dataset.shortcutFor;
        const val = shortcutsMap[id] || '';
        el.textContent = val ? formatShortcutSequence(val) : '';
    });
}

async function loadShortcuts() {
    if (isTauri) {
        try {
            const cfg = await invoke('load_config');
            if (cfg && cfg.shortcuts && typeof cfg.shortcuts === 'object') {
                shortcutsMap = { ...DEFAULT_SHORTCUTS, ...cfg.shortcuts };
            }
        } catch (e) {
            log.warn('config', `加载快捷键配置失败: ${e}`);
        }
    }
    rebuildParsedShortcuts();
    updateMenuShortcutLabels();
}

function executeShortcutAction(actionId) {
    switch (actionId) {
        case 'open': handleOpen(); return;
        case 'save': handleSave(false); return;
        case 'saveAs': handleSave(true); return;
        case 'openSettings': openSettingsWindow(); return;
        case 'search': openSearch(); return;
        default:
            if (toolbarCtl) toolbarCtl.dispatchAction(actionId);
    }
}

function setupGlobalShortcuts() {
    window.addEventListener('keydown', (e) => {
        if (isModifierCode(e.code)) {
            pressedMods.add(e.code);
            return;
        }
        if (e.repeat) return;

        const segment = { mods: new Set(pressedMods), key: e.code };

        if (pendingMatch) {
            const nextIdx = pendingMatch.index + 1;
            const candidates = findCandidatesAt(nextIdx, segment);

            if (candidates.length > 0) {
                const complete = candidates.filter(c => c.total === nextIdx + 1);
                if (complete.length > 0) {
                    const id = complete[0].id;
                    resetPendingMatch();
                    e.preventDefault();
                    e.stopPropagation();
                    executeShortcutAction(id);
                    return;
                }
                const ids = new Set(candidates.map(c => c.id));
                resetPendingMatch();
                pendingMatch = { candidateIds: ids, index: nextIdx };
                pendingMatch.timer = setTimeout(resetPendingMatch, 1500);
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            resetPendingMatch();
        }

        const candidates = findCandidatesAt(0, segment);
        if (candidates.length === 0) return;

        const complete = candidates.filter(c => c.total === 1);
        if (complete.length > 0) {
            const id = complete[0].id;
            e.preventDefault();
            e.stopPropagation();
            executeShortcutAction(id);
            return;
        }

        pendingMatch = {
            candidateIds: new Set(candidates.map(c => c.id)),
            index: 0,
        };
        pendingMatch.timer = setTimeout(resetPendingMatch, 1500);
        e.preventDefault();
        e.stopPropagation();
    }, true);

    window.addEventListener('keyup', (e) => {
        if (isModifierCode(e.code)) pressedMods.delete(e.code);
    }, true);

    window.addEventListener('blur', () => {
        pressedMods.clear();
        resetPendingMatch();
    });
}

rebuildParsedShortcuts();
setupGlobalShortcuts();
loadShortcuts();

// 由主窗口拖离分离出来的编辑器窗口（index.html?detached=1）
const isDetachedWindow = isTauri && new URLSearchParams(location.search).has('detached');

// 分离窗口就绪后向原窗口请求标签内容；超时未收到则退化为空白标签
async function initDetachedWindow() {
    const { getCurrentWindow } = window.__TAURI__.window;
    const { listen, emit } = window.__TAURI__.event;
    const label = getCurrentWindow().label;
    let received = false;
    const timer = setTimeout(() => {
        if (!received) {
            log.warn('app', '等待分离内容超时，创建空白标签');
            createTab('未命名.md', '');
        }
    }, 8000);
    // Window 级监听：只收发给自己窗口的定向消息（全局 Any 监听会收到发往其他分离窗口的 payload）
    await getCurrentWindow().listen('tab-detach-payload', async (e) => {
        if (received) return;
        received = true;
        clearTimeout(timer);
        const p = e.payload || {};
        log.info('file', `分离窗口载入: ${p.path || p.name || '未命名.md'}`);
        createTab(p.name || '未命名.md', p.content || '', p.path || null);
        const newTab = tabs[tabs.length - 1];
        if (newTab && p.isDirty) {
            newTab.isDirty = true;
            renderTabsUI();
        }
        await emit('tab-detach-ready', label);
    });
    // listen 注册完成后才发就绪信号，避免原窗口在监听建立前推送
    await emit('tab-detach-ready', label);
}

if (isTauri) {
    log.lifecycle('app', '应用启动');
    invoke('load_config')
        .then(cfg => setLogLevel(cfg?.log_level))
        .catch(e => log.warn('config', `启动读取配置失败: ${e}`));

    if (!isDetachedWindow) {
        listen('new-file-opened', async (event) => {
            const path = event.payload;
            try {
                const fileData = await invoke('read_file', { path });
                log.info('file', `打开文件: ${path}`);
                createTab(getFileName(path), fileData.content, path);
            } catch (e) {
                log.error('file', `打开文件失败: ${path} — ${e}`);
            }
        });
    } else {
        initDetachedWindow();
    }

    listen('settings:log-level-changed', (event) => {
        const level = event.payload && event.payload.level;
        if (level) {
            setLogLevel(level);
            log.info('config', `日志详细程度已切换为: ${level}`);
        }
    });

    listen('settings:theme-changed', async (event) => {
        const theme = event.payload && event.payload.theme;
        if (theme) {
            await applyTheme(theme, { persist: false });
        }
    });

    listen('settings:accent-changed', (event) => {
        const accent = event.payload && event.payload.accent;
        if (!accent) return;
        currentAccent = normalizeAccentHex(accent);
        applyAccent(currentAccent);
        defineMonacoThemes(currentAccent);
        monaco.editor.setTheme(
            resolveTheme(currentTheme) === 'dark' ? 'markdown-looker-dark' : 'markdown-looker-light'
        );
    });

    listen('settings:shortcuts-changed', (event) => {
        const next = event.payload && event.payload.shortcuts;
        if (next && typeof next === 'object') {
            shortcutsMap = { ...DEFAULT_SHORTCUTS, ...next };
            rebuildParsedShortcuts();
            updateMenuShortcutLabels();
            resetPendingMatch();
        }
    });

    listen('settings:view-mode-changed', (event) => {
        const mode = event.payload && event.payload.view_mode;
        if (mode) setViewMode(mode, { persist: false });
    });

    // macOS Cmd+Q / 应用退出请求：Rust 侧 prevent_exit 后发来此事件，
    // 复用窗口关闭的未保存确认流程；全部干净后调用 exit_app 真正退出。
    listen('app-exit-requested', async () => {
        if (closingInProgress) return;
        closingInProgress = true;
        try {
            const canExit = await confirmCloseAllTabs();
            if (canExit) {
                await invoke('exit_app');
            }
        } finally {
            closingInProgress = false;
        }
    });

    if (!isDetachedWindow) {
        invoke('get_initial_file').then(fileData => {
            // 分离窗口走 initDetachedWindow 接收内容，这里只处理真正的启动文件。
            // Rust 侧仅在真正打开了文件时才返回 Some，
            // 因此不能以 content 判断（空文件 content 为 ''）
            if (fileData && fileData.path) {
                log.info('file', `打开启动文件: ${fileData.path}`);
                createTab(getFileName(fileData.path), fileData.content, fileData.path);
            } else {
                log.debug('file', '无启动文件，创建空白标签');
                createTab('未命名.md', '');
            }
        }).catch(() => {
            createTab('未命名.md', '');
        });
    }
} else {
    createTab('未命名.md', '');
}

initTheme();
initViewMode();

// --- 关闭窗口：拦截 + 逐个询问脏标签 ---
let closingInProgress = false;

async function confirmCloseAllTabs() {
    const cur = tabs.find(t => t.id === activeTabId);
    if (cur) cur.content = editor.getValue();

    const dirtyTabs = tabs.filter(t => t.isDirty);
    for (const tab of dirtyTabs) {
        const action = await showSaveConfirmDialog(tab.name);
        if (action === 'save') {
            const ok = await saveTab(tab.id, false);
            if (!ok) return false;
        } else if (action === 'cancel') {
            return false;
        }
    }
    return true;
}

function setupWindowCloseHandler() {
    if (!isTauri) {
        window.addEventListener('beforeunload', (e) => {
            const cur = tabs.find(t => t.id === activeTabId);
            if (cur) cur.content = editor.getValue();
            if (tabs.some(t => t.isDirty)) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
        return;
    }

    const win = window.__TAURI__.window.getCurrentWindow();
    win.onCloseRequested(async (event) => {
        event.preventDefault();
        if (closingInProgress) return;
        closingInProgress = true;
        try {
            const canClose = await confirmCloseAllTabs();
            if (canClose) {
                await win.destroy();
            }
        } finally {
            closingInProgress = false;
        }
    }).catch(err => console.error('注册窗口关闭处理失败:', err));
}

setupWindowCloseHandler();

// =========================================================
// 导出为 HTML（深色 / 浅色）
// =========================================================

// 覆盖 style.css 里为编辑器布局服务的 body 规则
const EXPORT_OVERRIDE_CSS = `
body {
    height: auto !important;
    overflow: visible !important;
    display: block !important;
    padding: 32px 40px !important;
}
`;

function buildExportHtml(bodyHtml, title, theme) {
    const esc = (s) => String(s || '').replace(/[<>&"]/g, c => (
        { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]
    ));
    const htmlClass = theme === 'light' ? ' class="light"' : '';
    // 非默认强调色时覆盖导出文件里 CSS 的默认蓝色
    const accentOverrideCss = currentAccent === DEFAULT_ACCENT ? '' :
        `html, html.light {\n    --accent: ${getAccentColor(currentAccent, theme)};\n    --accent-rgb: ${hexToRgbTriplet(getAccentColor(currentAccent, theme))};\n}\n`;
    const css = `${styleCss}\n${katexCss}\n${accentOverrideCss}\n${EXPORT_OVERRIDE_CSS}`;

    return `<!doctype html>
<html lang="zh-CN"${htmlClass}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
${css}
</style>
</head>
<body>
<div id="output">
${bodyHtml}
</div>
</body>
</html>`;
}

/**
 * 克隆当前预览 DOM，并移除仅供软件内交互的元素/属性。
 * Mermaid SVG、Shiki 高亮后的 pre、KaTeX 公式都在 innerHTML 里被原样保留。
 */
function cleanPreviewForExport() {
    const clone = outputEl.cloneNode(true);

    // 复制按钮、Mermaid 全屏按钮、表格行/列编辑按钮
    clone.querySelectorAll(
        '.copy-code-btn, .mermaid-copy-btn, .mermaid-expand-btn, .table-col-buttons, .table-row-buttons'
    ).forEach(el => el.remove());

    // 表格编辑用的 wrapper（带预留按钮的 padding），还原为裸 table
    clone.querySelectorAll('.table-wrapper').forEach(w => {
        while (w.firstChild) w.parentNode.insertBefore(w.firstChild, w);
        w.remove();
    });

    // 滚动同步用的锚点
    clone.querySelectorAll('[data-source-line]')
        .forEach(el => el.removeAttribute('data-source-line'));

    // 去掉未渲染完的占位状态
    clone.querySelectorAll('.mermaid-wrapper')
        .forEach(el => el.classList.remove('mermaid-pending'));

    // 折叠块在导出文件里全部展开显示
    clone.querySelectorAll('details')
        .forEach(el => { el.open = true; });

    return clone;
}

/**
 * 导出主题与当前预览主题不一致时，用导出主题重渲染 Mermaid SVG
 * （颜色在渲染时固化，CSS 切不动）。代码取自 wrapper 的 dataset.code。
 * 只改传入的克隆 DOM，不动实时预览；渲染完恢复 mermaid 全局主题。
 */
async function rerenderMermaidForTheme(root, targetTheme) {
    const wrappers = [...root.querySelectorAll('.mermaid-wrapper')];
    if (!wrappers.length) return;

    const current = resolveTheme(currentTheme);
    const target = targetTheme === 'dark' ? 'dark' : 'light';
    if (current === target) return;

    mermaid.initialize({
        startOnLoad: false,
        theme: target === 'dark' ? 'dark' : 'default',
        securityLevel: 'strict'
    });

    try {
        let seq = 0;
        for (const wrapper of wrappers) {
            const code = wrapper.dataset.code || '';
            if (!code) continue;
            try {
                const { svg } = await mermaid.render(`export-mermaid-${seq++}`, code);
                wrapper.classList.remove('mermaid-error');
                wrapper.innerHTML = svg;
            } catch (err) {
                // 与预览一致：重渲染失败时保留原有内容
                log.warn('export', `Mermaid 按导出主题重渲染失败，保留原样: ${err.message}`);
            }
        }
    } finally {
        mermaid.initialize({
            startOnLoad: false,
            theme: current === 'dark' ? 'dark' : 'default',
            securityLevel: 'strict'
        });
    }
}

/**
 * 把 asset:// 协议的本地图片转成 data URL，尽量保证导出文件脱离原目录也能看。
 * all 为 true 时（Word 导出）远程 http 图片也尝试内嵌——Word 打开 altChunk 文档
 * 时外链图片大概率不显示；失败时保留原 src（不会中断导出）。
 */
async function inlineAssetImages(root, all = false) {
    const imgs = [...root.querySelectorAll('img')];
    await Promise.all(imgs.map(async (img) => {
        const src = img.getAttribute('src') || '';
        if (!all && !/asset(\.localhost|:)/i.test(src)) return;
        if (/^(data|blob):/i.test(src)) return;
        try {
            const res = await fetch(src);
            if (!res.ok) return;
            const blob = await res.blob();
            const dataUrl = await new Promise((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => resolve(fr.result);
                fr.onerror = reject;
                fr.readAsDataURL(blob);
            });
            img.setAttribute('src', dataUrl);
        } catch (e) {
            console.warn('[export] 图片内嵌失败，保留原 src:', src, e);
        }
    }));
}

async function exportCurrentTabAsHtml(theme) {
    if (!isTauri) {
        alert('导出功能需要在桌面版中使用');
        return;
    }

    const tab = tabs.find(t => t.id === activeTabId);
    if (!tab) return;

    // 用户此刻看到的渲染结果（Mermaid 颜色跟随导出主题重渲染）
    const clone = cleanPreviewForExport();
    await rerenderMermaidForTheme(clone, theme);
    await inlineAssetImages(clone);

    const baseName = (tab.name || '未命名.md')
        .replace(/\.(md|markdown|mdx|txt)$/i, '');
    const html = buildExportHtml(clone.innerHTML, baseName, theme);

    try {
        const path = await invoke('save_html_dialog', {
            defaultName: `${baseName}.html`,
        });
        if (!path) return;
        await invoke('save_file', { path, content: html });
        log.info('export', `导出 HTML（${theme}）: ${path}`);
    } catch (e) {
        log.error('export', `导出 HTML 失败: ${e}`);
        alert('导出失败: ' + String(e));
    }
}

// ==================== 导出 Word ====================
// 浅色导出：公式转 OMML 原生公式、Mermaid 转透明 PNG、全部图片尽量内嵌、样式固化（见 word-export.js）。
// 导出 Word 的内容准备与 docx 打包在 word-export 窗口（src/word.js）中完成，
// 这里只响应窗口索取：克隆 DOM、按需内嵌图片后回传。

// PDF / Word 导出窗口索取当前预览内容：克隆 DOM、内嵌本地图片后回传。
// Word（payload.src === 'word'）连远程 http 图片也内嵌——Word 打开 altChunk
// 文档时外链图片大概率不显示。
if (isTauri) {
    listen('pdf-export:request-content', async (event) => {
        try {
            const tab = tabs.find(t => t.id === activeTabId);
            if (!tab) throw new Error('没有活动标签页');

            const all = event.payload?.src === 'word';

            // 导出主题由请求方指定（Word 固定浅色）；缺省跟随当前预览主题
            const reqTheme = event.payload?.theme === 'dark' || event.payload?.theme === 'light'
                ? event.payload.theme
                : resolveTheme(currentTheme);

            const clone = cleanPreviewForExport();
            await rerenderMermaidForTheme(clone, reqTheme);
            await inlineAssetImages(clone, all);

            const baseName = (tab.name || '未命名.md')
                .replace(/\.(md|markdown|mdx|txt)$/i, '');
            await window.__TAURI__.event.emit('pdf-export:content', {
                bodyHtml: clone.innerHTML,
                title: baseName,
            });
            log.debug('export', `已回传 PDF 导出内容: ${baseName}（${Math.round(clone.innerHTML.length / 1024)}KB）`);
        } catch (e) {
            log.error('export', `获取预览内容失败: ${e}`);
            await window.__TAURI__.event.emit('pdf-export:content', { error: String(e) });
        }
    }).catch(err => console.error('注册 PDF 内容回传失败:', err));
}

document.getElementById('menu-export-pdf')
    ?.addEventListener('click', openPdfExportWindow);

document.getElementById('menu-export-word')
    ?.addEventListener('click', openWordExportWindow);

document.getElementById('menu-export-html-dark')
    ?.addEventListener('click', () => exportCurrentTabAsHtml('dark'));
document.getElementById('menu-export-html-light')
    ?.addEventListener('click', () => exportCurrentTabAsHtml('light'));