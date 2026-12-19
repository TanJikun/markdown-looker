// 强调色模块最小自检：node scripts/test-accent.mjs
import {
    DEFAULT_ACCENT,
    normalizeAccentHex,
    isValidHexInput,
    getAccentColor,
    hexToRgbTriplet,
} from '../src/core/accent.js';

let failed = 0;
const assert = (cond, msg) => {
    if (!cond) { console.error('FAIL:', msg); failed++; }
};

// 默认值与规范化
assert(DEFAULT_ACCENT === '', '默认强调色应为空串（跟随主题的默认蓝）');
assert(normalizeAccentHex('') === '', '空输入应回落默认');
assert(normalizeAccentHex('nonsense') === '', '非法输入应回落默认');
assert(normalizeAccentHex('#58A6FF') === '#58a6ff', '带 # 输入应规范化为小写');
assert(normalizeAccentHex('58a6ff') === '#58a6ff', '不带 # 输入应补 #');
assert(normalizeAccentHex('  #0969DA  ') === '#0969da', '首尾空白应被容忍');
assert(normalizeAccentHex('#58a6f') === '', '5 位不合法');
assert(normalizeAccentHex('#58a6ff0') === '', '7 位不合法');

// 生效色：默认蓝深浅各异，自定义色深浅共用
assert(getAccentColor('', 'dark') === '#58a6ff', '默认深色应为 #58a6ff');
assert(getAccentColor('', 'light') === '#0969da', '默认浅色应为 #0969da');
assert(getAccentColor('#3fb950', 'light') === '#3fb950', '自定义色浅色共用');
assert(getAccentColor('#3FB950', 'dark') === '#3fb950', '自定义色深色共用（规范化）');

// 输入校验
assert(isValidHexInput('#58a6ff') === true, '#58a6ff 合法');
assert(isValidHexInput('58a6ff') === true, '不带 # 合法');
assert(isValidHexInput('#58A6FF') === true, '大写合法');
assert(isValidHexInput('') === false, '空串不合法（空走默认，不是合法自定义值）');
assert(isValidHexInput('#58a6f') === false, '5 位不合法');

// RGB 三元组
assert(hexToRgbTriplet('#58a6ff') === '88, 166, 255', '#58a6ff 应解析为 88, 166, 255');
assert(hexToRgbTriplet('#0969da') === '9, 105, 218', '#0969da 应解析为 9, 105, 218');
assert(hexToRgbTriplet('garbage') === '0, 0, 0', '非法输入应回落 0, 0, 0');

if (failed) {
    console.error(`${failed} 项断言失败`);
    process.exit(1);
}
console.log('accent 自检全部通过');
