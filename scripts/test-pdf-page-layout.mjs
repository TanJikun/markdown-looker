// PDF 页面布局自检：node scripts/test-pdf-page-layout.mjs
import {
    MM_TO_PX,
    PAGE_SIZES,
    resolvePageSize,
    computePageBoxes,
    computePageCount,
    mmToTwips,
} from '../src/pdf/page-layout.js';

let failed = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`  ok - ${msg}`);
    } else {
        failed++;
        console.error(`  FAIL - ${msg}`);
    }
}
function close(a, b, msg) {
    assert(Math.abs(a - b) < 1e-9, `${msg} (got ${a}, want ${b})`);
}

console.log('[1] 尺寸解析');
close(resolvePageSize('a4', 0, 0, false).pageW, 210, 'A4 纵向宽 210');
close(resolvePageSize('a4', 0, 0, false).pageH, 297, 'A4 纵向高 297');
close(resolvePageSize('a4', 0, 0, true).pageW, 297, 'A4 横向宽高互换');
close(resolvePageSize('a5', 0, 0, true).pageW, 210, 'A5 横向宽 210');
close(resolvePageSize('a3', 0, 0, false).pageH, 420, 'A3 高 420');
close(resolvePageSize('custom', 100, 250, false).pageH, 250, '自定义取输入值');
assert('error' in resolvePageSize('custom', '', 297, false), '自定义缺宽度报错');
assert('error' in resolvePageSize('custom', -5, 297, false), '自定义负宽度报错');
assert('error' in resolvePageSize('bad', 0, 0, false), '未知尺寸键报错');
assert(PAGE_SIZES.a4.w === 210 && PAGE_SIZES.a4.h === 297, 'A4 常量正确');

console.log('[2] 内容区计算');
{
    const boxes = computePageBoxes(210, 297, { top: 20, right: 15, bottom: 20, left: 15 });
    close(boxes.contentW, 180, 'A4 减边距后内容宽 180mm');
    close(boxes.contentH, 257, 'A4 减边距后内容高 257mm');
    close(boxes.contentWpx, 180 * MM_TO_PX, '内容宽换算为 px');
}
{
    // 1mm = 96/25.4 ≈ 3.7795px，20mm ≈ 75.59px（常见默认值，验证换算比例）
    close(computePageBoxes(210, 297, { top: 0, right: 0, bottom: 0, left: 0 }).contentWpx, 210 * MM_TO_PX, '零边距内容宽 = 页宽 px');
}
assert('error' in computePageBoxes(210, 297, { top: 150, right: 0, bottom: 150, left: 0 }), '上下边距之和超出页高报错');
assert('error' in computePageBoxes(210, 297, { top: 0, right: 110, bottom: 0, left: 110 }), '左右边距之和超出页宽报错');

console.log('[3] 分页计数');
assert(computePageCount(0, 1000) === 1, '空内容至少 1 页');
assert(computePageCount(-5, 1000) === 1, '异常负值至少 1 页');
assert(computePageCount(1000, 1000) === 1, '恰好一页不多出');
assert(computePageCount(1001, 1000) === 2, '超出 1px 进位为 2 页');
assert(computePageCount(2500, 1000) === 3, '2.5 页进位为 3 页');
assert(computePageCount(999.999999, 1000) === 1, '浮点误差容差不进位');
assert(computePageCount(500, 0) === 1, '页高异常时退化为 1 页');

console.log('[4] mm → twips（Word 页面参数）');
assert(mmToTwips(25.4) === 1440, '1 英寸 = 1440 twips');
assert(mmToTwips(0) === 0, '零边距为 0');
close(mmToTwips(20), 1134, '20mm ≈ 1134 twips（四舍五入）');
close(mmToTwips(210), 11906, 'A4 宽 210mm = 11906 twips（Word 标准值）');
close(mmToTwips(297), 16838, 'A4 高 297mm = 16838 twips（Word 标准值）');

if (failed > 0) {
    console.error(`\n${failed} 个断言失败`);
    process.exit(1);
}
console.log('\n全部通过');
