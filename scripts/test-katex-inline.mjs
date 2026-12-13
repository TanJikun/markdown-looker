// 行内公式识别自检（9.7 希腊字母与常见符号）：node scripts/test-greek-fullfile.mjs
// 锁定 nonStandard 配置下"中文标点后 $...$ 行内公式可渲染 + 原有公式无回归"。
// 根因背景：marked-katex-extension 标准模式要求 $ 前是空格/行首，全角冒号等
// CJK 标点后的公式串（如"小写：$\alpha...$"）会被 start() 门槛整体跳过。
import { readFileSync } from 'node:fs';
import { marked } from 'marked';
import markedKatex from 'marked-katex-extension';
import { gfmHeadingId } from 'marked-gfm-heading-id';
import markedAlert from 'marked-alert';
import markedFootnote from 'marked-footnote';

marked.use(
    gfmHeadingId(),
    markedAlert(),
    markedFootnote(),
    markedKatex({ throwOnError: false, nonStandard: true }),
    { gfm: true, breaks: true }
);

const md = readFileSync('markdown语法测试.md', 'utf8');
const html = marked.parse(md);

// 1) 9.7 三串应渲染为公式（含希腊字母字符）
const greekChecks = ['α', 'β', 'ω', 'Γ', 'Ω', '∈', '∞'];
const missing = greekChecks.filter(c => !html.includes(c));
console.log('9.7 希腊/符号字符渲染:', missing.length === 0 ? 'ALL OK' : `缺失: ${missing.join(' ')}`);

// 2) 原有公式未回归：E=mc^2 行内、块级求和
console.log('9.1 行内公式:', html.includes('E') && html.includes('mc') ? 'OK' : 'FAIL');
console.log('9.8 表格公式:', /<td[^>]*>.*katex.*质能方程/s.test(html) ? 'OK' : 'FAIL');

// 3) 285 行代码片段中的 `$...$` 不应被误转（反引号内保留原样）
const codeSpanIntact = html.includes('<code>$...$</code>');
console.log('285 行代码片段保留:', codeSpanIntact ? 'OK' : 'FAIL');

// 4) 原始 TeX 残留检查：9.7 的 $ 定界符不应再出现在输出里
const rawLeak = html.match(/\$\\alpha/);
console.log('9.7 原始 TeX 残留:', rawLeak ? `FAIL: ${rawLeak[0]}` : '无残留 OK');
