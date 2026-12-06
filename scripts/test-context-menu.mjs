// 右键菜单决策逻辑的最小自检：node scripts/test-context-menu.mjs
import assert from 'node:assert/strict';
import { buildMenuItems } from '../src/core/context-menu.js';

const labels = (ctx) => buildMenuItems(ctx).map(i => i?.label ?? '-');

// Monaco 编辑器：撤销/重做 + 剪贴板 + 全选
assert.deepEqual(labels({ kind: 'monaco' }), [
    '撤销', '重做', '-', '剪切', '复制', '粘贴', '-', '全选',
]);

// 原生输入框：剪贴板 + 全选（无撤销/重做）
assert.deepEqual(labels({ kind: 'editable' }), [
    '剪切', '复制', '粘贴', '-', '全选',
]);

// 图片 / 链接：只提供地址复制
assert.deepEqual(labels({ kind: 'image' }), ['复制图片地址']);
assert.deepEqual(labels({ kind: 'link' }), ['复制链接地址']);

// 有选区的普通文本：复制 + 全选
assert.deepEqual(labels({ kind: 'text' }), ['复制', '-', '全选']);

// 空白区域：全选
assert.deepEqual(labels({ kind: 'general' }), ['全选']);

// 开发模式追加“检查”，且不影响各类型
for (const kind of ['monaco', 'editable', 'image', 'link', 'text', 'general']) {
    const base = labels({ kind });
    const withDev = labels({ kind, dev: true });
    assert.deepEqual(withDev, [...base, '-', '检查']);
}

// 菜单项都必须带 action（除分隔线外）
for (const item of buildMenuItems({ kind: 'monaco', dev: true })) {
    if (item) assert.ok(item.action, `菜单项缺少 action: ${item.label}`);
}

console.log('context-menu self-check: all passed');
