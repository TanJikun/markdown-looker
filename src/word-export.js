// Word 导出核心：与 main.js 共用的 DOM 处理 / docx 打包逻辑。
//
// 打包采用 altChunk 方案（打包逻辑改写自 html-docx-js-typescript，MIT，
// (c) 2020 caiyexiang / (c) 2014 Evidence Prime）：把 HTML 打成 MHT 塞进 .docx，
// Word 打开时自行渲染嵌入的 HTML，内容可编辑、纸张/页边距可在 Word 里改。
//
// 相比原库的修复（原实现大图在 Word 中显示红叉）：
// 1. 所有 MHT 部件统一用 base64 编码并按 MIME 规范 76 列换行
//    （原库 base64 图片部件整块一行、HTML 部件用不完整的 quoted-printable）；
// 2. 公式（KaTeX）与 Mermaid 在导出时固化为 PNG（Word 没有 KaTeX 字体，
//    也不渲染 inline SVG）。
import JSZip from 'jszip';
import { domToCanvas } from 'modern-screenshot';
import { log } from './core/logger.js';

// =========================================================
// 1. 浅色主题固化
// =========================================================

// style.css 中 html.light 块的变量值。导出沙箱靠这些变量把 clone 内的
// var() 全部解析为浅色，而不用碰 documentElement 的类（避免实时预览闪烁）。
const LIGHT_VARS = [
    '--bg:#ffffff', '--panel:#ffffff', '--border:#454C54', '--text:#1f2328',
    '--muted:#656d76', '--accent:#0969da', '--tab-bg:#ffffff',
    '--tab-active-bg:#ffffff', '--hover-bg:#f6f8fa', '--scroll-track:#ffffff',
    '--scroll-thumb:#d0d7de', '--table-header-bg:#ffffff',
    '--table-odd-bg:transparent', '--table-even-bg:transparent',
    '--code-bg:#f6f8fa', '--search-flash-bg:rgba(9, 105, 218, 0.25)',
].join(';')
    // #output 自身不设 color，正文色从 body（深色变量）继承而来，必须在此截断
    + ';color:#1f2328';

// Word 的 HTML 引擎不认 CSS 变量与类规则，只对内联样式友好。
// 把每个元素的计算样式固化为 inline style；全程同步执行，不产生中间渲染帧。
const WORD_INLINE_PROPS = [
    'color', 'background-color',
    'font-family', 'font-size', 'font-style', 'font-weight', 'line-height',
    'text-align', 'text-decoration-line', 'text-transform', 'letter-spacing',
    'white-space', 'vertical-align',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-top-style', 'border-top-color',
    'border-right-width', 'border-right-style', 'border-right-color',
    'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
    'border-left-width', 'border-left-style', 'border-left-color',
    'border-collapse', 'list-style-type', 'table-layout',
];

function inlineComputedStyles(root) {
    const els = [root, ...root.querySelectorAll('*')];
    for (const el of els) {
        const cs = getComputedStyle(el);
        let css = '';
        for (const prop of WORD_INLINE_PROPS) {
            css += `${prop}:${cs.getPropertyValue(prop)};`;
        }
        // 只内联 Word 需要的 display：KaTeX 结构的 inline-block 与隐藏的错误面板
        const disp = cs.getPropertyValue('display');
        if (disp === 'inline-block' || disp === 'none') css += `display:${disp};`;
        // 表格/图片宽度写具体值，Word 列宽更稳定
        if (/^(TABLE|TD|TH|IMG)$/.test(el.tagName) && cs.getPropertyValue('width') !== 'auto') {
            css += `width:${cs.getPropertyValue('width')};`;
        }
        el.setAttribute('style', css);
    }
}

// Shiki 双主题的颜色写在元素自身的 --shiki-dark/--shiki-light 变量上，
// 且 style.css 用 !important 规则取 --shiki-dark（深色预览时值为深色主题色）。
// 把 --shiki-dark 覆写为浅色值，!important 规则随即计算出正确的浅色。
function fixShikiColors(root) {
    root.querySelectorAll('.shiki, .shiki span').forEach(el => {
        const m = (el.getAttribute('style') || '').match(/--shiki-light:\s*([^;]+)/);
        if (m) el.style.setProperty('--shiki-dark', m[1].trim());
    });
}

// =========================================================
// 2. 公式 / Mermaid 固化为 PNG
// =========================================================

async function rasterizeToImg(el, scale) {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const canvas = await domToCanvas(el, { scale, backgroundColor: '#ffffff' });
    const img = document.createElement('img');
    img.src = canvas.toDataURL('image/png');
    // PNG 是 scale 倍图，按原始尺寸回写。用 width/height 属性而非 style——
    // 后续 inlineComputedStyles 会整体覆写 style，属性不会被抹掉
    if (w) img.width = w;
    if (h) img.height = h;
    el.replaceWith(img);
}

// Word 打开 altChunk 文档时不渲染 inline SVG，Mermaid 图转成 PNG 内嵌
async function rasterizeMermaidForWord(root) {
    for (const svg of [...root.querySelectorAll('.mermaid-wrapper svg')]) {
        try {
            await rasterizeToImg(svg, 2);
        } catch (e) {
            log.warn('export', `Mermaid 转 PNG 失败，保留 SVG: ${e.message}`);
        }
    }
}

// Word 没有 KaTeX 字体，HTML 版公式会退化成纯文本，统一截图内嵌
async function rasterizeKatexForWord(root) {
    for (const el of [...root.querySelectorAll('.katex')]) {
        try {
            await rasterizeToImg(el, 3);
        } catch (e) {
            log.warn('export', `公式转 PNG 失败，保留原样: ${e.message}`);
        }
    }
}

// =========================================================
// 3. 导出总编排：浅色沙箱 + 截图 + 样式固化
// =========================================================

/**
 * 对 cleanPreviewForExport 产出的 clone 完成 Word 导出前的全部 DOM 处理
 * （原地修改并返回同一节点）。必须在 rerenderMermaidForTheme('light') 与
 * inlineAssetImages 之后、序列化之前调用。
 */
export async function prepareWordClone(clone) {
    const sandbox = document.createElement('div');
    sandbox.style.cssText = `position:absolute;left:-10000px;top:0;${LIGHT_VARS}`;
    document.body.appendChild(sandbox);
    sandbox.appendChild(clone);

    try {
        fixShikiColors(clone);
        await rasterizeMermaidForWord(clone);
        await rasterizeKatexForWord(clone);
        inlineComputedStyles(clone);
    } finally {
        sandbox.remove();
    }
    return clone;
}

// =========================================================
// 4. docx 打包（altChunk，改写自 html-docx-js-typescript）
// =========================================================

const CONTENT_TYPES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
    + '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />\n'
    + '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>\n'
    + '  <Override PartName="/word/afchunk.mht" ContentType="message/rfc822"/>\n'
    + '</Types>\n';

const RELS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
    + '  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/word/document.xml" Id="R09c83fafc067488e" />\n'
    + '</Relationships>\n';

const DOCUMENT_XML_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
    + '  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="/word/afchunk.mht" Id="htmlChunk" />\n'
    + '</Relationships>\n';

// 页面骨架（Letter 纵向 + 默认页边距；用户可在 Word 中随时修改）
function buildDocumentXml() {
    const m = { top: 1440, right: 1440, bottom: 1440, left: 1440, header: 720, footer: 720, gutter: 0 };
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/picture"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:v="urn:schemas-microsoft-com:vml"
  xmlns:w10="urn:schemas-microsoft-com:office:word">
  <w:body>
    <w:altChunk r:id="htmlChunk" />
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840" w:orient="portrait" />
      <w:pgMar w:top="${m.top}"
               w:right="${m.right}"
               w:bottom="${m.bottom}"
               w:left="${m.left}"
               w:header="${m.header}"
               w:footer="${m.footer}"
               w:gutter="${m.gutter}"/>
    </w:sectPr>
  </w:body>
</w:document>
`;
}

function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

// MIME 规范：base64 部件每行不得超过 76 字符，超长行会被 Word 截断（红叉根因）
function wrap76(b64) {
    return b64.replace(/(.{76})/g, '$1\r\n');
}

function mhtPart(contentType, location, base64) {
    return `------=mhtDocumentPart\r\n`
        + `Content-Type: ${contentType}\r\n`
        + `Content-Transfer-Encoding: base64\r\n`
        + `Content-Location: ${location}\r\n`
        + `\r\n`
        + `${wrap76(base64)}\r\n`;
}

/**
 * HTML → MHT 文本。data URL 图片被抽成独立 MHT 部件，
 * 正文引用替换为 file:///C:/fake/imageN.ext（Word 按此关联部件）。
 */
function buildMhtDocument(html) {
    const parts = [];
    html = html.replace(/"data:(\w+\/[\w.+-]+);(\w+),([^"]+)"/g, (match, contentType, encoding, data) => {
        if (encoding !== 'base64') return match;
        const ext = contentType.split('/')[1];
        const location = `file:///C:/fake/image${parts.length}.${ext}`;
        parts.push(mhtPart(contentType, location, data));
        return `"${location}"`;
    });

    return `MIME-Version: 1.0\r\n`
        + `Content-Type: multipart/related; type="text/html"; boundary="----=mhtDocumentPart"\r\n`
        + `\r\n`
        + mhtPart('text/html; charset="utf-8"', 'file:///C:/fake/document.html', utf8ToBase64(html))
        + parts.join('\r\n')
        + `------=mhtDocumentPart--\r\n`;
}

/** HTML 字符串 → base64 编码的 .docx（供 save_file_base64 直接写盘）。 */
export async function htmlToDocxBase64(html) {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
    zip.folder('_rels').file('.rels', RELS_XML);
    const word = zip.folder('word');
    word.file('document.xml', buildDocumentXml());
    word.file('afchunk.mht', buildMhtDocument(html));
    word.folder('_rels').file('document.xml.rels', DOCUMENT_XML_RELS);
    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    let binary = '';
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

export function buildWordHtml(bodyHtml, title) {
    const esc = (s) => String(s || '').replace(/[<>&"]/g, c => (
        { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]
    ));
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
