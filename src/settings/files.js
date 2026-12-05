// =========================================================
// 文件面板：日志详细程度
// =========================================================

const LOG_LEVEL_OPTIONS = [
    { value: 'concise', label: '简洁', hint: '仅记录错误和应用启动/退出' },
    { value: 'normal', label: '普通', hint: '错误、警告和关键操作（打开/保存/导出/图片）' },
    { value: 'verbose', label: '详细', hint: '再加上渲染耗时等调试细节' },
];

const LOG_CLEANUP_OPTIONS = [
    { value: 'count', label: '按数量', hint: '超过数量上限时删除最早的日志文件' },
    { value: 'size', label: '按大小', hint: '超过总大小上限时从最早的开始删除' },
    { value: 'unlimited', label: '无限制', hint: '不自动清理' },
];

export const meta = { id: 'files', title: '文件' };

let ctx;
let currentLevel = 'normal';
let currentCleanupMode = 'count';
let currentMaxCount = 10;
let currentMaxSizeMb = 50;

export async function mount(root, context) {
    ctx = context;
    const cfg = ctx.getConfig();
    currentLevel = LOG_LEVEL_OPTIONS.some(o => o.value === cfg.log_level)
        ? cfg.log_level
        : 'normal';
    currentCleanupMode = LOG_CLEANUP_OPTIONS.some(o => o.value === cfg.log_cleanup_mode)
        ? cfg.log_cleanup_mode
        : 'count';
    currentMaxCount = clampPositiveInt(cfg.log_max_count, 10);
    currentMaxSizeMb = clampPositiveInt(cfg.log_max_size_mb, 50);

    root.innerHTML = `
        <h2 class="settings-panel-title">文件</h2>

        <div class="settings-field">
            <div class="settings-field-label">
                日志详细程度
                <span class="settings-hint">日志保存在程序目录 logs/ 文件夹内，每次启动生成新文件</span>
            </div>
            <div class="settings-field-control">
                <div class="settings-radio-group">
                    ${LOG_LEVEL_OPTIONS.map(o => `
                        <label class="settings-radio-label">
                            <input type="radio" name="log_level" value="${o.value}"
                                   ${o.value === currentLevel ? 'checked' : ''}>
                            ${o.label}
                            <span class="settings-hint">${o.hint}</span>
                        </label>
                    `).join('')}
                </div>
            </div>
        </div>

        <div class="settings-field">
            <div class="settings-field-label">日志数量控制</div>
            <div class="settings-field-control">
                <div class="settings-radio-group">
                    ${LOG_CLEANUP_OPTIONS.map(o => `
                        <label class="settings-radio-label">
                            <input type="radio" name="log_cleanup_mode" value="${o.value}"
                                   ${o.value === currentCleanupMode ? 'checked' : ''}>
                            ${o.label}
                            <span class="settings-hint">${o.hint}</span>
                        </label>
                    `).join('')}
                </div>
            </div>

            <div class="settings-sub-field" id="log-count-field" ${currentCleanupMode === 'count' ? '' : 'hidden'}>
                <div class="settings-field-control">
                    <input type="number" id="log-max-count-input" class="settings-text-input"
                           style="max-width: 120px; flex: none;" min="1" step="1" value="${currentMaxCount}">
                    <span class="settings-hint">最多保留的日志文件个数</span>
                </div>
            </div>

            <div class="settings-sub-field" id="log-size-field" ${currentCleanupMode === 'size' ? '' : 'hidden'}>
                <div class="settings-field-control">
                    <input type="number" id="log-max-size-input" class="settings-text-input"
                           style="max-width: 120px; flex: none;" min="1" step="1" value="${currentMaxSizeMb}">
                    <span class="settings-hint">日志总大小上限（MB）</span>
                </div>
            </div>
        </div>

        <div class="settings-field">
            <div class="settings-field-control">
                <button type="button" id="open-log-dir-btn" class="settings-action-btn">打开日志文件夹</button>
            </div>
        </div>
    `;

    bindLogLevel();
    bindCleanupMode();
    bindOpenLogDir();
}

export function unmount() {
    ctx = null;
}

function bindLogLevel() {
    document.querySelectorAll('input[name="log_level"]').forEach(radio => {
        radio.addEventListener('change', async (e) => {
            const next = e.target.value;
            if (!LOG_LEVEL_OPTIONS.some(o => o.value === next)) return;
            currentLevel = next;
            await ctx.patchConfig({ log_level: next });
            if (ctx.emit) {
                try {
                    await ctx.emit('settings:log-level-changed', { level: next });
                } catch (err) {
                    console.warn('[files] emit log-level-changed 失败:', err);
                }
            }
        });
    });
}

function clampPositiveInt(value, fallback) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= 1 ? n : fallback;
}

// 按当前配置立即清理一次日志，失败不影响设置保存
async function runCleanup() {
    if (!ctx.invoke) return;
    try {
        await ctx.invoke('cleanup_logs');
    } catch (err) {
        console.warn('[files] cleanup_logs 失败:', err);
    }
}

function updateCleanupVisibility() {
    document.getElementById('log-count-field').hidden = currentCleanupMode !== 'count';
    document.getElementById('log-size-field').hidden = currentCleanupMode !== 'size';
}

function bindCleanupMode() {
    document.querySelectorAll('input[name="log_cleanup_mode"]').forEach(radio => {
        radio.addEventListener('change', async (e) => {
            const next = e.target.value;
            if (!LOG_CLEANUP_OPTIONS.some(o => o.value === next)) return;
            currentCleanupMode = next;
            updateCleanupVisibility();
            await ctx.patchConfig({ log_cleanup_mode: next });
            await runCleanup();
        });
    });

    const countInput = document.getElementById('log-max-count-input');
    countInput.addEventListener('change', async () => {
        currentMaxCount = clampPositiveInt(countInput.value, currentMaxCount);
        countInput.value = currentMaxCount;
        await ctx.patchConfig({ log_max_count: currentMaxCount });
        await runCleanup();
    });

    const sizeInput = document.getElementById('log-max-size-input');
    sizeInput.addEventListener('change', async () => {
        currentMaxSizeMb = clampPositiveInt(sizeInput.value, currentMaxSizeMb);
        sizeInput.value = currentMaxSizeMb;
        await ctx.patchConfig({ log_max_size_mb: currentMaxSizeMb });
        await runCleanup();
    });
}

function bindOpenLogDir() {
    document.getElementById('open-log-dir-btn').addEventListener('click', async () => {
        if (!ctx.invoke) return;
        try {
            await ctx.invoke('open_log_dir');
        } catch (err) {
            console.warn('[files] 打开日志目录失败:', err);
        }
    });
}
