// =========================================================
// 统一日志模块：写入 exe 同目录 logs/app_*.log（经 Rust append_log）
// 三档详细程度（config.log_level）：
//   concise —— 只记 error 与应用启动/退出
//   normal  —— error/warn/info（打开、保存、导出、图片等关键操作）
//   verbose —— 再加 debug（渲染耗时、配置读写等细节）
// =========================================================

export const LOG_LEVELS = ['concise', 'normal', 'verbose'];

// 等级 → 数值阈值，纯函数便于自检
export function levelValue(level) {
    const i = LOG_LEVELS.indexOf(level);
    return i === -1 ? 1 : i + 1;
}

let currentLevel = levelValue('normal');

export function setLogLevel(level) {
    currentLevel = levelValue(level);
}

function timestamp() {
    const d = new Date();
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function shouldWrite(threshold) {
    return currentLevel >= threshold;
}

function write(consoleFn, label, tag, message, threshold) {
    if (!shouldWrite(threshold)) return;
    const line = `[${timestamp()}] [${label}] [${tag}] ${message}`;
    consoleFn(line);
    // 写文件失败不影响应用运行
    try {
        window.__TAURI__?.core?.invoke('append_log', { message: line });
    } catch (_) { /* noop */ }
}

export const log = {
    // error 任何档位都记录
    error: (tag, message) => write(console.error, 'ERROR', tag, message, 1),
    // 应用启动/退出等生命周期事件，任何档位都记录
    lifecycle: (tag, message) => write(console.log, 'INFO', tag, message, 1),
    warn: (tag, message) => write(console.warn, 'WARN', tag, message, 2),
    info: (tag, message) => write(console.log, 'INFO', tag, message, 2),
    debug: (tag, message) => write(console.log, 'DEBUG', tag, message, 3),
};
