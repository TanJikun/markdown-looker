// Word 导出核心：与 main.js 共用的 DOM 处理 / docx 打包逻辑。
//
// 打包采用 altChunk 方案（打包逻辑改写自 html-docx-js-typescript，MIT，
// (c) 2020 caiyexiang / (c) 2014 Evidence Prime）：把 HTML 打成 MHT 塞进 .docx，
// Word 打开时自行渲染嵌入的 HTML，内容可编辑；纸张/方向/页边距由导出窗口
// 传入（buildDocumentXml 的 page 参数），在 Word 里也仍可修改。
// 实测 Word 的 HTML 导入滤镜不解析 OMML/MathML（altChunk 与 .htm 均只显示文本），
// 公式不能混在 HTML 里：document.xml 用多 altChunk 与原生段落交错组装
// （见 splitWordDocument），公式段落以原生 OOXML 呈现。
//
// 相比原库的修复（原实现大图在 Word 中显示红叉）：
// 1. 所有 MHT 部件统一用 base64 编码并按 MIME 规范 76 列换行
//    （原库 base64 图片部件整块一行、HTML 部件用不完整的 quoted-printable）；
// 2. p/标题/表格/列表/引用里的公式转 Word 原生 OMML 公式（KaTeX 附带的原始
//    TeX 经 docx 的 latexToMath 解析，Word 里可继续编辑）；表格/列表/引用块
//    整体原生化，块内转换失败的公式按单元格/条目粒度嵌入透明背景 PNG；
//    details 等其他容器、或语法不支持的公式回退透明背景 PNG；
// 3. Mermaid 不渲染 inline SVG，转成透明背景 PNG 内嵌。
import JSZip from 'jszip';
import { domToCanvas } from 'modern-screenshot';
import { Math as WordMath, latexToMath } from 'docx/math';
import { log } from './core/logger.js';
import { hexToRgbTriplet } from './core/accent.js';

// =========================================================
// 1. 浅色主题固化
// =========================================================

// style.css 中 html.light 块的变量值。导出沙箱靠这些变量把 clone 内的
// var() 全部解析为浅色，而不用碰 documentElement 的类（避免实时预览闪烁）。
// --accent / --search-flash-bg 随设置里的强调色变化。
function buildLightVars(accentHex) {
    return [
        '--bg:#ffffff', '--panel:#ffffff', '--border:#454C54', '--text:#1f2328',
        '--muted:#656d76', `--accent:${accentHex}`, '--tab-bg:#ffffff',
        '--tab-active-bg:#ffffff', '--hover-bg:#f6f8fa', '--scroll-track:#ffffff',
        '--scroll-thumb:#d0d7de', '--table-header-bg:#ffffff',
        '--table-odd-bg:transparent', '--table-even-bg:transparent',
        '--code-bg:#f6f8fa', `--search-flash-bg:rgba(${hexToRgbTriplet(accentHex)}, 0.25)`,
    ].join(';')
        // #output 自身不设 color，正文色从 body（深色变量）继承而来，必须在此截断
        + ';color:#1f2328';
}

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
// 2. 公式转原生 OMML / Mermaid 转透明 PNG
// =========================================================

async function rasterizeToImg(el, scale, targetW) {
    // 原始尺寸优先取 SVG viewBox（getBoundingClientRect 会被容器里的
    // max-width:100% 预先压缩、测不出超限；offsetWidth 对 SVG 又不可靠），
    // 非 SVG 元素（公式回退等）用渲染矩形兜底
    const vb = el.viewBox?.baseVal;
    const rect = el.getBoundingClientRect();
    const w = vb?.width || rect.width;
    const h = vb?.height || rect.height;
    // 不垫底色：透明底 PNG，页面任何背景色上都干净
    const canvas = await domToCanvas(el, { scale });
    const img = document.createElement('img');
    img.src = canvas.toDataURL('image/png');
    // PNG 是 scale 倍图，按原始尺寸回写。用 width/height 属性而非 style——
    // 后续 inlineComputedStyles 会整体覆写 style，属性不会被抹掉。
    // 传 targetW 时仅当宽度超限才等比缩小到 targetW（Mermaid 导出：超宽流程图
    // 缩至页面内容区宽度，不超限保持原尺寸、不放大）
    if (targetW && w > targetW) {
        img.width = Math.round(targetW);
        img.height = Math.round(h * targetW / w);
    } else {
        if (w) img.width = Math.round(w);
        if (h) img.height = Math.round(h);
    }
    el.replaceWith(img);
}

// Word 打开 altChunk 文档时不渲染 inline SVG，Mermaid 图转成透明背景 PNG 内嵌。
// contentWpx 为页面内容区宽度（px）：超宽流程图等比缩至该宽度，不超限保持原尺寸。
// 预览用的 wrapper（flex 居中 + 外框）替换为无样式的 word-mermaid-block 标记块，
// splitWordDocument 据此输出 Word 原生浮动图：上下型环绕（文字只在图片上下、
// 图片可在 Word 中直接拖动）、相对页边距水平居中、无边框。
async function rasterizeMermaidForWord(root, contentWpx) {
    for (const wrapper of [...root.querySelectorAll('.mermaid-wrapper')]) {
        const svg = wrapper.querySelector('svg');
        if (!svg) continue;
        try {
            svg.style.setProperty('background-color', 'transparent');
            const holder = document.createElement('div');
            holder.className = 'word-mermaid-block';
            wrapper.replaceWith(holder);
            holder.appendChild(svg);
            await rasterizeToImg(svg, 2, contentWpx);
        } catch (e) {
            log.warn('export', `Mermaid 转 PNG 失败，保留 SVG: ${e.message}`);
        }
    }
}

// KaTeX 渲染时在 .katex-mathml（视觉隐藏）里附带原始 TeX（annotation），
// docx 的 latexToMath 把它解析成 Word 原生公式（OMML）。
// OMML 不能混进 altChunk HTML（Word 导入滤镜不解析），预转换结果挂在元素的
// __wordOmml 属性上（JS 属性不进入 HTML 序列化），供 splitWordDocument 原生化；
// 无法原生化（复杂容器/语法不支持）的公式在此回退为透明背景 PNG。

const escXml = (s) => String(s).replace(/[<>&"]/g, c => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]
));

// docx 组件 prepForXml 产出 xml-js 风格的 JSON 树（仅三种形态）：
// { key: [children...] }、{ key: {} }、属性 { _attr: { name: value } }，文本为字符串
function jsonToXml(node) {
    const [key, value] = Object.entries(node)[0];
    let attrs = '';
    let inner = '';
    const walk = (item) => {
        if (item == null) return;
        if (typeof item === 'string' || typeof item === 'number') { inner += escXml(item); return; }
        if (Array.isArray(item)) { item.forEach(walk); return; }
        for (const [k, v] of Object.entries(item)) {
            if (k === '_attr') {
                attrs += Object.entries(v).map(([an, av]) => ` ${an}="${escXml(av)}"`).join('');
            } else {
                inner += jsonToXml({ [k]: v });
            }
        }
    };
    if (Array.isArray(value)) value.forEach(walk);
    else walk(value);
    return inner === '' ? `<${key}${attrs}/>` : `<${key}${attrs}>${inner}</${key}>`;
}

// 与正文浅色固化色一致（LIGHT_VARS 里的 --text）
const WORD_TEXT_COLOR = '1F2328';

function texToOmml(tex) {
    const mathObj = new WordMath({ children: latexToMath(tex) });
    // Math 组件序列化只用 context.stack；file/viewWrapper 仅 Packer 全文档需要。
    // docx 不写 xml:space，Word 会丢 m:t 的首尾空格，统一补上。
    // 公式 run 显式上正文色：Word 深色模式不反转公式的自动色（会黑底黑字不可见）
    return jsonToXml(mathObj.prepForXml({ stack: [] }))
        .replace(/<m:t>/g, '<m:t xml:space="preserve">')
        .replace(/<m:r><m:t/g, `<m:r><w:rPr><w:color w:val="${WORD_TEXT_COLOR}"/></w:rPr><m:t`)
        .replace(/<\/m:rPr><m:t/g, `</m:rPr><w:rPr><w:color w:val="${WORD_TEXT_COLOR}"/></w:rPr><m:t`);
}

// 公式可原生化的祖先链：p/标题、表格结构、列表、引用（marked 顶层块的真实
// 容器形态，splitWordDocument 据此放行整块）。其余容器（details、GFM alert 的
// div 等）无法安全转成 OOXML，公式在此回退 PNG 留在 HTML 段。
const NATIVE_ANCESTORS = /^(P|H[1-6]|TABLE|THEAD|TBODY|TFOOT|TR|TD|TH|UL|OL|LI|BLOCKQUOTE)$/;

// katex-display 层透传（marked 块级公式的真实输出是顶层裸 span.katex-display）
function inNativizableBlock(el, root) {
    let n = el.parentElement;
    while (n && n !== root) {
        if (n.classList && n.classList.contains('katex-display')) { n = n.parentElement; continue; }
        if (!NATIVE_ANCESTORS.test(n.tagName)) return false;
        n = n.parentElement;
    }
    return n === root;
}

async function convertKatexForWord(root) {
    const fallbacks = [];
    for (const el of [...root.querySelectorAll('.katex')]) {
        let omml = null;
        if (inNativizableBlock(el, root)) {
            try {
                const tex = el.querySelector('annotation')?.textContent;
                if (tex) omml = texToOmml(tex);
            } catch (e) {
                log.warn('export', `公式转 OMML 失败，回退 PNG: ${e.message}`);
            }
        }
        if (omml) el.__wordOmml = omml;
        else fallbacks.push(el);
    }
    for (const el of fallbacks) {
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
 * @param {object} [opts] opts.contentWpx：页面内容区宽度（px）。传入时按该
 *   宽度排版（覆盖 #output 的预览居中约束），超宽的 Mermaid 图等比缩至该宽度；
 *   不传则保持原样（兼容旧调用）。opts.accentHex：浅色主题下的强调色
 *   （缺省为默认 GitHub 蓝浅色值）。
 */
export async function prepareWordClone(clone, opts = {}) {
    const { contentWpx, accentHex = '#0969da' } = opts;
    const sandbox = document.createElement('div');
    sandbox.style.cssText = `position:absolute;left:-10000px;top:0;${buildLightVars(accentHex)}`
        + (contentWpx ? `;width:${contentWpx}px` : '');
    document.body.appendChild(sandbox);
    sandbox.appendChild(clone);
    // #output 的 max-width:980px 是预览约束，导出时版心宽度 = 页面内容区宽度
    if (contentWpx) clone.style.maxWidth = 'none';

    try {
        fixShikiColors(clone);
        await convertKatexForWord(clone);
        await rasterizeMermaidForWord(clone, contentWpx);
        inlineComputedStyles(clone);
    } finally {
        sandbox.remove();
    }
    return clone;
}

// =========================================================
// 3.5 块级拆分：公式段原生化 OOML，与 HTML 段交错
// =========================================================

// 原生段落支持的行内格式（刻意精简，公式段不追求完整样式还原）
const W_RPR = {
    B: '<w:b/>', STRONG: '<w:b/>',
    I: '<w:i/>', EM: '<w:i/>',
    CODE: '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>',
    DEL: '<w:strike/>', S: '<w:strike/>', U: '<w:u w:val="single"/>',
    MARK: '<w:highlight w:val="yellow"/>',
};

const wRun = (text) => `<w:r><w:t xml:space="preserve">${escXml(text)}</w:t></w:r>`;

// 给自产 runs 里尚未带 rPr 的 w:r 注入格式（嵌套调用内层先生效）
const withRpr = (runs, rpr) => (rpr ? runs.replace(/<w:r>(?!<w:rPr>)/g, `<w:r><w:rPr>${rpr}</w:rPr>`) : runs);

const wPara = (runs, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${runs}</w:p>`;

// OOXML 嵌图：图片部件由 ctx.images 收集（打包层生成 media/ 与关系），
// run 里只留 w:drawing 引用。anchor=true 时输出浮动图（wp:anchor + 上下型
// 环绕：文字只在图片上下、Word 中可拖动；相对页边距水平居中），供 Mermaid
// 流程图使用；默认内联图（wp:inline），供公式 PNG 回退与表格/列表内图片使用。
const EMU_PER_PX = 9525;

function imgToDrawing(img, ctx, anchor = false) {
    const m = (img.getAttribute('src') || '').match(/^data:image\/(png|jpeg|gif|webp);base64,(.+)$/);
    if (!m) {
        log.warn('export', '原生段落中的图片非内嵌 PNG/JPEG/GIF/WebP，已降级为替代文本');
        return wRun(img.alt || '[图片]');
    }
    const w = img.width || img.naturalWidth || 100;
    const h = img.height || img.naturalHeight || 100;
    const i = ctx.images.push({ ext: m[1], data: m[2] }) - 1;
    const cx = Math.round(w * EMU_PER_PX);
    const cy = Math.round(h * EMU_PER_PX);
    const id = i + 1;
    const graphic = `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
        + `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr>`
        + `<pic:blipFill><a:blip r:embed="rimg${i}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`
        + `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
        + `</a:graphicData></a:graphic>`;
    if (!anchor) {
        return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">`
            + `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/>`
            + graphic + `</wp:inline></w:drawing></w:r>`;
    }
    // CT_Anchor 子元素顺序：simplePos → positionH → positionV → extent → wrap → docPr → graphic
    return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300"`
        + ` simplePos="0" relativeHeight="251658240" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">`
        + `<wp:simplePos x="0" y="0"/>`
        + `<wp:positionH relativeFrom="margin"><wp:align>center</wp:align></wp:positionH>`
        + `<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>`
        + `<wp:extent cx="${cx}" cy="${cy}"/><wp:wrapTopAndBottom/>`
        + `<wp:docPr id="${id}" name="Picture ${id}"/>`
        + graphic + `</wp:anchor></w:drawing></w:r>`;
}

// 行内流 → OOXML runs 序列。块内 .katex 均已通过预转换（__wordOmml 存在）；
// 转换失败的公式已替换为 PNG img，与普通图片一样嵌入 w:drawing——
// 这是容器块（表格/列表/引用）能按单元格/条目粒度降级的关键。
function inlineToOoxml(node, ctx) {
    let out = '';
    for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
            out += wRun(child.textContent);
        } else if (child.nodeType === Node.ELEMENT_NODE) {
            if (child.classList.contains('katex')) {
                out += child.__wordOmml || wRun(child.textContent);
                continue;
            }
            if (child.tagName === 'BR') { out += '<w:r><w:br/></w:r>'; continue; }
            if (child.tagName === 'INPUT') continue; // 任务列表勾选框已由 marker 前缀表达
            if (child.tagName === 'A') {
                const id = `hlink${ctx.linkHrefs.push(child.getAttribute('href') || '') - 1}`;
                const inner = withRpr(inlineToOoxml(child, ctx),
                    '<w:color w:val="0563C1"/><w:u w:val="single"/>');
                out += `<w:hyperlink r:id="${id}">${inner}</w:hyperlink>`;
                continue;
            }
            if (child.tagName === 'IMG') { out += imgToDrawing(child, ctx); continue; }
            out += withRpr(inlineToOoxml(child, ctx), W_RPR[child.tagName] || '');
        }
    }
    return out;
}

// 表格 → w:tbl。单元格转单个段落（marked 输出的单元格是纯行内流）；
// 罕见的块级子元素被 inlineToOoxml 扁平化为文本，内容不丢。列宽均分
// 内容区宽度（twips），对齐取 align 属性 / 固化 style。
const TBL_BORDER_COLOR = 'D0D7DE';

function tableToOoxml(table, ctx) {
    const rows = [...table.rows];
    const cols = Math.max(1, ...rows.map(r => r.cells.length));
    const colW = Math.floor((ctx.page?.contentWtw || 9360) / cols);
    const border = (t) => `<w:${t} w:val="single" w:sz="4" w:space="0" w:color="${TBL_BORDER_COLOR}"/>`;
    const tblPr = `<w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>`
        + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')
        + `</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/>`
        + `<w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
    const grid = `<w:tblGrid>${Array(cols).fill(`<w:gridCol w:w="${colW}"/>`).join('')}</w:tblGrid>`;
    const trs = rows.map((tr) => {
        const isHead = tr.parentElement.tagName === 'THEAD';
        const tcs = [...tr.cells].map((td) => {
            const align = (td.style.textAlign || td.getAttribute('align') || '').toLowerCase();
            const jc = { left: 'left', center: 'center', right: 'right' }[align];
            let runs = inlineToOoxml(td, ctx);
            if (isHead) runs = withRpr(runs, '<w:b/>');
            return `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr>`
                + `${wPara(runs, jc ? `<w:jc w:val="${jc}"/>` : '')}</w:tc>`;
        }).join('');
        return `<w:tr>${tcs}</w:tr>`;
    }).join('');
    // OOXML 要求 w:tbl 之后不紧跟 w:tbl/sectPr，统一补一个空段落
    return `<w:tbl>${tblPr}${grid}${trs}</w:tbl><w:p></w:p>`;
}

// 列表 → 文本前缀段落（无序 "• "、有序 "1. "、任务列表 "[x] "/"[] "），
// 每级缩进 360 twips；嵌套列表递归。li 内 p 等其他块级被扁平化，内容不丢。
function listToOoxml(list, ctx, depth = 0) {
    const pPr = `<w:ind w:left="${360 * (depth + 1)}"/>`;
    let num = 0;
    const out = [];
    for (const li of list.children) {
        if (li.tagName !== 'LI') continue;
        let marker;
        if (list.tagName === 'OL') marker = `${++num}. `;
        else {
            const cb = li.querySelector(':scope > input[type="checkbox"]');
            marker = cb ? (cb.checked ? '[x] ' : '[ ] ') : '• ';
        }
        let frag = null;
        let first = true;
        const flush = () => {
            if (frag && frag.childNodes.length) {
                let runs = inlineToOoxml(frag, ctx);
                if (first) {
                    // 任务列表 checkbox 后的文本节点带前导空格，marker 已含尾空格，去重
                    runs = runs.replace(/^(<w:r><w:t xml:space="preserve">)\s+/, '$1');
                    runs = wRun(marker) + runs;
                }
                out.push(wPara(runs, pPr));
            }
            frag = null;
            first = false;
        };
        for (const n of [...li.childNodes]) {
            if (n.nodeType === Node.ELEMENT_NODE && /^(UL|OL)$/.test(n.tagName)) {
                flush();
                out.push(listToOoxml(n, ctx, depth + 1));
            } else {
                (frag ??= document.createDocumentFragment()).appendChild(n);
            }
        }
        flush();
        // 空列表项也占一行
        if (first) out.push(wPara(marker ? wRun(marker) : '', pPr));
    }
    return out.join('');
}

// 引用块 → 缩进段落 + 左边框（贴近预览外观）。marked 输出的引用内容是 p；
// 嵌套引用递归加深缩进，列表/标题等其他子块兜底转换，内容不丢。
function quoteToOoxml(quote, ctx, depth = 0) {
    const pPr = `<w:pBdr><w:left w:val="single" w:sz="18" w:space="4" w:color="${TBL_BORDER_COLOR}"/></w:pBdr>`
        + `<w:ind w:left="${720 + 360 * depth}"/>`;
    const out = [];
    for (const ch of quote.children) {
        if (ch.tagName === 'P') out.push(wPara(inlineToOoxml(ch, ctx), pPr));
        else if (ch.tagName === 'BLOCKQUOTE') out.push(quoteToOoxml(ch, ctx, depth + 1));
        else if (ch.tagName === 'UL' || ch.tagName === 'OL') out.push(listToOoxml(ch, ctx, depth + 1));
        else out.push(blockToOoxml(ch, ctx));
    }
    return out.join('');
}

// 单个顶层块 → OOXML。调用方保证块内可原生化公式全部 __wordOmml 就绪
// （容器块内失败公式已回退 PNG，走嵌图路径）。
function blockToOoxml(block, ctx) {
    // 顶层裸 katex-display（marked 块级公式的真实输出形态）：独立展示段
    if (block.classList.contains('katex-display')) {
        return `<w:p><m:oMathPara>${block.querySelector('.katex').__wordOmml}</m:oMathPara></w:p>`;
    }
    if (block.tagName === 'TABLE') return tableToOoxml(block, ctx);
    if (block.tagName === 'UL' || block.tagName === 'OL') return listToOoxml(block, ctx);
    if (block.tagName === 'BLOCKQUOTE') return quoteToOoxml(block, ctx);
    const kids = [...block.children];
    // 纯行间公式块（段落里只有 katex-display）：独立展示段落
    if (kids.length && kids.every(k => k.classList.contains('katex-display'))) {
        return kids.map(k => `<w:p><m:oMathPara>${k.querySelector('.katex').__wordOmml}</m:oMathPara></w:p>`).join('');
    }
    let runs = inlineToOoxml(block, ctx);
    const size = { H1: '32', H2: '28', H3: '26', H4: '24', H5: '24', H6: '24' }[block.tagName];
    if (size) runs = withRpr(runs, `<w:b/><w:sz w:val="${size}"/>`);
    return `<w:p>${runs}</w:p>`;
}

/**
 * 把处理完的 clone 拆成交错段：
 * - {kind:'html'}：常规内容块，继续打包为 HTML altChunk（保留图片/样式还原度）；
 * - {kind:'ooxml'}：含公式的 p/标题/表格/列表/引用块原生转出的 OOXML 串。
 * p/标题块内公式全部转换成功才原生化；表格/列表/引用块整体原生化，块内失败
 * 公式已回退 PNG，按单元格/条目粒度嵌入 w:drawing，不再整块回退。
 * links/images 为原生化段落收集的外链与图片（打包层生成关系与 media 部件）。
 * page：页面参数（contentWtw = 内容区宽度 twips，供表格列宽使用），可省略。
 */
export function splitWordDocument(root, page = {}) {
    const ctx = { linkHrefs: [], images: [], page };
    const segments = [];
    let htmlBuf = [];
    const flush = () => {
        if (htmlBuf.length) {
            segments.push({ kind: 'html', html: htmlBuf.join('\n') });
            htmlBuf = [];
        }
    };
    for (const block of [...root.children]) {
        // Mermaid 流程图块（rasterizeMermaidForWord 的标记块）：输出 Word 原生
        // 浮动图段——上下型环绕可拖动、水平居中、无边框。截图失败（无 img、
        // 仅剩 SVG）时按普通 HTML 块兜底，行为与旧版一致。
        if (block.classList.contains('word-mermaid-block')) {
            const img = block.querySelector('img');
            if (img) {
                flush();
                segments.push({ kind: 'ooxml', xml: wPara(imgToDrawing(img, ctx, true)) });
                continue;
            }
        }
        const katexs = block.querySelectorAll('.katex');
        let native = false;
        if (block.classList.contains('katex-display')) {
            native = !!block.querySelector('.katex')?.__wordOmml;
        } else if (/^(P|H[1-6])$/.test(block.tagName) && katexs.length) {
            native = [...katexs].every(k => k.__wordOmml);
        } else if (/^(TABLE|UL|OL|BLOCKQUOTE)$/.test(block.tagName) && katexs.length) {
            native = true;
        }
        if (!native) {
            htmlBuf.push(block.outerHTML);
            continue;
        }
        flush();
        segments.push({ kind: 'ooxml', xml: blockToOoxml(block, ctx) });
    }
    flush();
    return { segments, links: ctx.linkHrefs, images: ctx.images };
}

// =========================================================
// 4. docx 打包（altChunk，改写自 html-docx-js-typescript）
// =========================================================

const CONTENT_TYPES_XML = (chunks, images) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
    + '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />\n'
    + '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>\n'
    + chunks.map((_, i) => `  <Override PartName="/word/afchunk${i || ''}.mht" ContentType="message/rfc822"/>\n`).join('')
    + [...new Set(images.map(im => im.ext))].map(ext => `  <Default Extension="${ext}" ContentType="image/${ext}" />\n`).join('')
    + '</Types>\n';

const RELS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
    + '  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/word/document.xml" Id="R09c83fafc067488e" />\n'
    + '</Relationships>\n';

// 每个 HTML 段一个 aFChunk 关系；原生化段落里的外链/图片逐条生成关系
const DOCUMENT_XML_RELS = (chunks, links, images) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
    + chunks.map((_, i) => `  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="/word/afchunk${i || ''}.mht" Id="chunk${i || ''}" />\n`).join('')
    + links.map((href, i) => `  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escXml(href)}" TargetMode="External" Id="hlink${i}" />\n`).join('')
    + images.map((im, i) => `  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i}.${im.ext}" Id="rimg${i}" />\n`).join('')
    + '</Relationships>\n';

// 页面骨架。page 由导出窗口按用户选择换算成 twips 传入：
// pgSz: { w, h, orient }（纸张尺寸与方向），margins: { top, right, bottom, left }
// （四边页边距；header/footer/gutter 固定值）。缺省 Letter 纵向 + 1 英寸边距。
function buildDocumentXml(bodyXml, page = {}) {
    const { w = 12240, h = 15840, orient = 'portrait' } = page.pgSz || {};
    const m = {
        header: 720, footer: 720, gutter: 0,
        top: 1440, right: 1440, bottom: 1440, left: 1440,
        ...page.margins,
    };
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:v="urn:schemas-microsoft-com:vml"
  xmlns:w10="urn:schemas-microsoft-com:office:word">
  <w:body>
${bodyXml}
    <w:sectPr>
      <w:pgSz w:w="${w}" w:h="${h}" w:orient="${orient}" />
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

/**
 * 拆分结果 → base64 编码的 .docx（供 save_file_base64 直接写盘）。
 * HTML 段各自打包成独立 MHT（一个 aFChunk 一个文件），与原生 OOXML 段
 * 按原顺序在 document.xml 里交错；原生段收集的图片写入 word/media/。
 * page：页面参数，透传 buildDocumentXml（纸张/方向/页边距），可省略。
 */
export async function htmlToDocxBase64(segments, links = [], title = '', images = [], page = {}) {
    const htmlSegs = segments.filter(s => s.kind === 'html');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', CONTENT_TYPES_XML(htmlSegs, images));
    zip.folder('_rels').file('.rels', RELS_XML);
    const word = zip.folder('word');
    const media = word.folder('media');
    images.forEach((im, i) => media.file(`image${i}.${im.ext}`, im.data, { base64: true }));
    const bodyParts = [];
    let ci = 0;
    for (const seg of segments) {
        if (seg.kind !== 'html') { bodyParts.push(seg.xml); continue; }
        const fname = ci === 0 ? 'afchunk.mht' : `afchunk${ci}.mht`;
        bodyParts.push(`<w:altChunk r:id="chunk${ci || ''}" />`);
        word.file(fname, buildMhtDocument(buildWordHtml(seg.html, title)));
        ci++;
    }
    word.file('document.xml', buildDocumentXml(bodyParts.join('\n'), page));
    word.folder('_rels').file('document.xml.rels', DOCUMENT_XML_RELS(htmlSegs, links, images));
    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    let binary = '';
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

function buildWordHtml(bodyHtml, title) {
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
