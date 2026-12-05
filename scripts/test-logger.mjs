// 日志等级过滤的最小自检：node scripts/test-logger.mjs
import assert from 'node:assert/strict';
import { LOG_LEVELS, levelValue, setLogLevel, log } from '../src/core/logger.js';

assert.deepEqual(LOG_LEVELS, ['concise', 'normal', 'verbose']);
assert.equal(levelValue('concise'), 1);
assert.equal(levelValue('normal'), 2);
assert.equal(levelValue('verbose'), 3);
// 非法值回落到 concise（不低于最简档，错误永不丢）
assert.equal(levelValue('whatever'), 1);

// 通过替换 console 收集输出，验证各档位过滤
function collect(fn) {
    const lines = [];
    const orig = {};
    for (const m of ['log', 'warn', 'error']) {
        orig[m] = console[m];
        console[m] = (...a) => lines.push(a.join(' '));
    }
    try { fn(); } finally { for (const m of ['log', 'warn', 'error']) console[m] = orig[m]; }
    return lines;
}

setLogLevel('concise');
let lines = collect(() => {
    log.error('t', 'e1');
    log.lifecycle('t', 'life1');
    log.warn('t', 'w1');
    log.info('t', 'i1');
    log.debug('t', 'd1');
});
// 简洁档：只有 error 与 lifecycle
assert.equal(lines.filter(l => l.includes('[ERROR]')).length, 1);
assert.equal(lines.filter(l => l.includes('life1')).length, 1);
assert.equal(lines.length, 2, `concise 应只输出 2 条，实际 ${lines.length}: ${lines}`);
assert.ok(lines[0].includes('[ERROR] [t] e1'));

setLogLevel('normal');
lines = collect(() => {
    log.error('t', 'e1');
    log.warn('t', 'w1');
    log.info('t', 'i1');
    log.debug('t', 'd1');
});
assert.equal(lines.length, 3, `normal 应输出 3 条，实际 ${lines.length}`);
assert.ok(!lines.some(l => l.includes('d1')), 'normal 档不应输出 debug');

setLogLevel('verbose');
lines = collect(() => {
    log.debug('t', 'd1');
    log.info('t', 'i1');
});
assert.equal(lines.length, 2, 'verbose 应输出全部');

console.log('logger self-check: all passed');
