// 表格源码编辑纯函数的最小自检：node scripts/test-table-edit.mjs
import assert from 'node:assert/strict';
import {
    splitRow, joinRow, insertRow, deleteRow, insertColumn, deleteColumn,
} from '../src/core/table-edit.js';

const T = ['| a | b |', '| :--- | ---: |', '| 1 | 2 |', '| 3 | 4 |'];

// 拆分/拼装往返，含转义管道
assert.deepEqual(splitRow('| a\\|b | c |'), ['a\\|b', 'c']);
assert.equal(joinRow(['a\\|b', 'c']), '| a\\|b | c |');

// 表头前插入行：新表头 + 分隔行下移，原表头降级
assert.deepEqual(insertRow(T, 0), [
    '|  |  |', '| :--- | ---: |', '| a | b |', '| 1 | 2 |', '| 3 | 4 |',
]);
// 正文行前插入（渲染行 1 = 表头下第一行正文）
assert.deepEqual(insertRow(T, 1), [
    '| a | b |', '| :--- | ---: |', '|  |  |', '| 1 | 2 |', '| 3 | 4 |',
]);
// 删表头：首行正文顶替
assert.deepEqual(deleteRow(T, 0), ['| 1 | 2 |', '| :--- | ---: |', '| 3 | 4 |']);
// 删正文行
assert.deepEqual(deleteRow(T, 1), ['| a | b |', '| :--- | ---: |', '| 3 | 4 |']);
// 只剩表头时删表头 → 整表删除
assert.equal(deleteRow(T.slice(0, 2), 0), null);

// 插列（分隔行补 ---，正文补空格）
assert.deepEqual(insertColumn(T, 1), [
    '| a |  | b |', '| :--- | --- | ---: |', '| 1 |  | 2 |', '| 3 |  | 4 |',
]);
// 删列
assert.deepEqual(deleteColumn(T, 0), [
    '| b |', '| ---: |', '| 2 |', '| 4 |',
]);
// 只剩一列时删列 → 整表删除
assert.equal(deleteColumn(['| a |', '| --- |'], 0), null);

console.log('table-edit self-check: all passed');
