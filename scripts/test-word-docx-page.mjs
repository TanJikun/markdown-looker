// Word 导出页面参数自检：node scripts/test-word-docx-page.mjs
// 用真实 htmlToDocxBase64 打包（含 HTML 段与原生 OOXML 段交错），解包回读
// document.xml，验证导出窗口传入的纸张/方向/页边距正确写入 sectPr。
import JSZip from 'jszip';
import { htmlToDocxBase64 } from '../src/word-export.js';
import { mmToTwips } from '../src/pdf/page-layout.js';

let failed = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`  ok - ${msg}`);
    } else {
        failed++;
        console.error(`  FAIL - ${msg}`);
    }
}

// A4 横向、上下 20mm / 左右 15mm —— 复刻 word.js buildPageOptions 的实际换算
const page = {
    pgSz: {
        w: mmToTwips(297),
        h: mmToTwips(210),
        orient: 'landscape',
    },
    margins: {
        top: mmToTwips(20),
        right: mmToTwips(15),
        bottom: mmToTwips(20),
        left: mmToTwips(15),
        header: 720,
        footer: 720,
        gutter: 0,
    },
    contentWtw: mmToTwips(297 - 15 - 15),
};

const segments = [
    { kind: 'html', html: '<p>第一段</p>' },
    { kind: 'ooxml', xml: '<w:p><w:r><w:t>公式段</w:t></w:r></w:p>' },
    { kind: 'html', html: '<p>第二段</p>' },
];

const b64 = await htmlToDocxBase64(segments, ['https://example.com'], '测试文档', [], page);
const zip = await JSZip.loadAsync(Buffer.from(b64, 'base64'));
const doc = await zip.file('word/document.xml').async('string');

console.log('[1] sectPr 页面参数');
assert(doc.includes('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape" />'),
    'pgSz = A4 横向（16838x11906 twips）');
assert(/<w:pgMar\s+w:top="1134"\s+w:right="850"\s+w:bottom="1134"\s+w:left="850"\s+w:header="720"\s+w:footer="720"\s+w:gutter="0"\/>/.test(doc),
    'pgMar = 20/15/20/15mm + 固定页眉页脚');

console.log('[1.5] DrawingML 命名空间（2026-12-13 图不可见根因）');
assert(doc.includes('xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'),
    '根声明 pic 命名空间含 /2006（缺失时 Word 静默不绘制图片）');

console.log('[2] 正文交错顺序（HTML 段与原生段）');
// 第一个 altChunk 的 id 沿用历史写法无序号（"chunk"），第二个起为 chunk1、chunk2…
const iChunk0 = doc.indexOf('<w:altChunk r:id="chunk"');
const iNative = doc.indexOf('<w:p><w:r><w:t>公式段</w:t></w:r></w:p>');
const iChunk1 = doc.indexOf('<w:altChunk r:id="chunk1"');
assert(iChunk0 > -1 && iNative > -1 && iChunk1 > -1, '两个 altChunk 与原生段均存在');
assert(iChunk0 < iNative && iNative < iChunk1, '正文顺序：chunk0 → 公式段 → chunk1');

console.log('[3] 关系与部件');
const rels = await zip.file('word/_rels/document.xml.rels').async('string');
assert(rels.includes('Target="/word/afchunk.mht" Id="chunk"'), 'chunk 指向 afchunk.mht');
assert(rels.includes('Target="/word/afchunk1.mht" Id="chunk1"'), 'chunk1 指向 afchunk1.mht');
assert(rels.includes('Target="https://example.com" TargetMode="External" Id="hlink0"'), '外链关系保留');
assert(await zip.file('word/afchunk.mht') !== null && await zip.file('word/afchunk1.mht') !== null,
    '两个 MHT 部件各自独立成文件');

if (failed > 0) {
    console.error(`\n${failed} 个断言失败`);
    process.exit(1);
}
console.log('\n全部通过');
