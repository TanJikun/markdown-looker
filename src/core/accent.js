// =========================================================
// 强调色解析与应用
// config.accent_color 存六位十六进制色值（#rrggbb），空串表示默认蓝
// （跟随主题：深色 #58a6ff / 浅色 #0969da，即各 css 文件里的默认值）。
// 自定义色在深浅主题下共用同一个值。
// =========================================================

// 空值 = 跟随主题的默认蓝
export const DEFAULT_ACCENT = '';
const DEFAULT_ACCENT_DARK = '#58a6ff';
const DEFAULT_ACCENT_LIGHT = '#0969da';

// 任意输入 → '#rrggbb'（小写）；空或非法 → ''（回落默认蓝）
export function normalizeAccentHex(value) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
    return m ? `#${m[1].toLowerCase()}` : DEFAULT_ACCENT;
}

// 用户原始输入是否为合法的六位十六进制色值（# 可省略）
export function isValidHexInput(value) {
    return /^#?[0-9a-f]{6}$/i.test(String(value || '').trim());
}

// 指定主题（'dark' | 'light'）下的生效强调色
export function getAccentColor(value, resolved) {
    return normalizeAccentHex(value)
        || (resolved === 'light' ? DEFAULT_ACCENT_LIGHT : DEFAULT_ACCENT_DARK);
}

export function hexToRgbTriplet(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '0, 0, 0';
    const n = parseInt(m[1], 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

// 把强调色写到根元素的内联变量上（须在 html.light 类切换之后调用）
export function applyAccent(value, root = document.documentElement) {
    const resolved = root.classList.contains('light') ? 'light' : 'dark';
    const hex = getAccentColor(value, resolved);
    root.style.setProperty('--accent', hex);
    root.style.setProperty('--accent-rgb', hexToRgbTriplet(hex));
}
