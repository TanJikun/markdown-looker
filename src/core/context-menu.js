// =========================================================
// 右键菜单：统一拦截 WebView2 / Monaco 的默认英文菜单，
// 按右键目标上下文自绘跟随主题的中文菜单。
// 菜单项决策（buildMenuItems）为纯函数，由 scripts/test-context-menu.mjs 覆盖。
// =========================================================

// 菜单项决策：按目标类型返回菜单项数组（null 表示分隔线）
export function buildMenuItems({ kind, dev = false }) {
    const items = [];
    if (kind === 'monaco') {
        items.push(
            { label: '撤销', action: 'undo' },
            { label: '重做', action: 'redo' },
            null,
            { label: '剪切', action: 'cut' },
            { label: '复制', action: 'copy' },
            { label: '粘贴', action: 'paste' },
            null,
            { label: '全选', action: 'selectAll' },
        );
    } else if (kind === 'editable') {
        items.push(
            { label: '剪切', action: 'cut' },
            { label: '复制', action: 'copy' },
            { label: '粘贴', action: 'paste' },
            null,
            { label: '全选', action: 'selectAll' },
        );
    } else if (kind === 'image') {
        items.push({ label: '复制图片地址', action: 'copyImageUrl' });
    } else if (kind === 'link') {
        items.push({ label: '复制链接地址', action: 'copyLink' });
    } else if (kind === 'text') {
        items.push({ label: '复制', action: 'copy' }, null, { label: '全选', action: 'selectAll' });
    } else {
        items.push({ label: '全选', action: 'selectAll' });
    }
    if (dev) items.push(null, { label: '检查', action: 'inspect' });
    return items;
}

function classifyTarget(e) {
    const t = e.target;
    if (!(t instanceof Element)) return { kind: 'general' };

    if (t.closest('.monaco-editor')) return { kind: 'monaco' };

    const img = t.closest('img');
    if (img) return { kind: 'image', url: img.currentSrc || img.src || '' };

    const link = t.closest('a[href]');
    if (link) return { kind: 'link', url: link.href };

    const editable = t.closest('input, textarea, [contenteditable="true"], [contenteditable=""]');
    if (editable) return { kind: 'editable', el: editable };

    const selection = window.getSelection();
    const text = selection ? selection.toString() : '';
    if (text.trim()) return { kind: 'text', text };

    return { kind: 'general' };
}

function insertIntoEditable(el, text) {
    el.focus();
    if (!('selectionStart' in el)) {
        document.execCommand('insertText', false, text);
        return;
    }
    if (document.execCommand('insertText', false, text)) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.setRangeText(text, start, end, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function execItem(action, ctx, editor) {
    // Monaco 的剪贴板 action 依赖编辑器持有焦点（内部 execCommand 作用于其隐藏输入区），
    // 点击菜单按钮会让编辑器失焦，必须先 focus 恢复选区，否则剪切/复制/粘贴无效
    if (ctx.kind === 'monaco' && editor) editor.focus();
    switch (action) {
        case 'undo':
            editor?.trigger('ctxmenu', 'undo');
            break;
        case 'redo':
            editor?.trigger('ctxmenu', 'redo');
            break;
        case 'cut':
            if (ctx.kind === 'monaco') editor?.trigger('ctxmenu', 'editor.action.clipboardCutAction');
            else if (ctx.el) { ctx.el.focus(); document.execCommand('cut'); }
            break;
        case 'copy':
            if (ctx.kind === 'monaco') editor?.trigger('ctxmenu', 'editor.action.clipboardCopyAction');
            else if (ctx.kind === 'text') navigator.clipboard?.writeText(ctx.text).catch(() => {});
            else if (ctx.el) { ctx.el.focus(); document.execCommand('copy'); }
            break;
        case 'paste':
            if (ctx.kind === 'monaco') {
                // Monaco 内置粘贴在浏览器里依赖 execCommand('paste')（WebView2 禁用），不可靠，
                // 自行读剪贴板后用 executeEdits 插入
                try {
                    const text = await navigator.clipboard.readText();
                    if (text && editor) {
                        editor.executeEdits('ctxmenu', [{ range: editor.getSelection(), text, forceMoveMarkers: true }]);
                    }
                } catch { /* 剪贴板读取被拒绝时保持原文 */ }
            } else if (ctx.el) {
                try {
                    const text = await navigator.clipboard.readText();
                    if (text) insertIntoEditable(ctx.el, text);
                } catch { /* 剪贴板读取被拒绝时保持原文 */ }
            }
            break;
        case 'selectAll':
            if (ctx.kind === 'monaco' && editor) {
                editor.setSelection(editor.getModel().getFullModelRange());
            } else if (ctx.el) {
                ctx.el.focus();
                if (typeof ctx.el.select === 'function') ctx.el.select();
            } else {
                document.execCommand('selectAll');
            }
            break;
        case 'copyImageUrl':
        case 'copyLink':
            if (ctx.url) navigator.clipboard?.writeText(ctx.url).catch(() => {});
            break;
        case 'inspect':
            try { window.__TAURI__.webviewWindow.getCurrentWebviewWindow().openDevtools(); } catch { /* 忽略 */ }
            break;
    }
}

const MENU_CSS = `
#ctx-menu {
    position: fixed;
    z-index: 9999;
    min-width: 150px;
    padding: 4px 0;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, .25);
    user-select: none;
}
#ctx-menu .ctx-item {
    display: block;
    width: 100%;
    padding: 6px 16px;
    background: transparent;
    border: none;
    color: var(--text);
    font-size: 13px;
    text-align: left;
    cursor: pointer;
}
#ctx-menu .ctx-item:hover {
    background: var(--hover-bg);
}
#ctx-menu hr {
    border: none;
    border-top: 1px solid var(--border);
    margin: 4px 0;
}
`;

function renderMenu(items, x, y, onPick) {
    const menu = document.createElement('div');
    menu.id = 'ctx-menu';
    items.forEach((item) => {
        if (!item) {
            menu.appendChild(document.createElement('hr'));
            return;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ctx-item';
        btn.textContent = item.label;
        btn.addEventListener('click', () => onPick(item));
        menu.appendChild(btn);
    });
    document.body.appendChild(menu);

    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - rect.width - 4))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - rect.height - 4))}px`;
    return menu;
}

// 接入右键菜单；getMonacoEditor(target) 返回右键目标所在的 Monaco 实例（可省略）
export function initContextMenu({ getMonacoEditor } = {}) {
    if (document.getElementById('ctx-menu-style') === null) {
        const style = document.createElement('style');
        style.id = 'ctx-menu-style';
        style.textContent = MENU_CSS;
        document.head.appendChild(style);
    }

    let menuEl = null;
    const close = () => {
        if (!menuEl) return;
        menuEl.remove();
        menuEl = null;
        document.removeEventListener('mousedown', onDocMouseDown, true);
        window.removeEventListener('blur', close);
        window.removeEventListener('wheel', close, true);
    };
    const onDocMouseDown = (e) => {
        if (menuEl && !menuEl.contains(e.target)) close();
    };

    // 捕获阶段拦截，先于 Monaco / WebView2 默认行为生效
    document.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        close();

        const ctx = classifyTarget(e);
        const editor = getMonacoEditor ? getMonacoEditor(e.target) : null;
        if (ctx.kind === 'monaco' && !editor) return;

        menuEl = renderMenu(
            buildMenuItems({ kind: ctx.kind, dev: import.meta.env.DEV }),
            e.clientX,
            e.clientY,
            (item) => { close(); execItem(item.action, ctx, editor); },
        );

        document.addEventListener('mousedown', onDocMouseDown, true);
        window.addEventListener('blur', close);
        window.addEventListener('wheel', close, true);
    }, true);
}
