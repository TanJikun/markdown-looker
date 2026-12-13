// =========================================================
// PDF 页面布局纯函数（无浏览器 API，便于自检测试）
// =========================================================

// CSS 参考像素：1mm = 96/25.4 px
export const MM_TO_PX = 96 / 25.4;

/**
 * mm → OOXML twips（1/20 pt；1 英寸 = 1440 twips = 25.4mm），四舍五入取整。
 * Word 导出的页面尺寸与页边距用。
 */
export function mmToTwips(mm) {
    return Math.round(mm * 1440 / 25.4);
}

export const PAGE_SIZES = {
    a3: { w: 297, h: 420 },
    a4: { w: 210, h: 297 },
    a5: { w: 148, h: 210 },
};

/**
 * 解析最终页面尺寸（mm）。
 * @param {string} sizeKey 'a3' | 'a4' | 'a5' | 'custom'
 * @param {number|string} customW 自定义宽 mm（仅 custom）
 * @param {number|string} customH 自定义高 mm（仅 custom）
 * @param {boolean} landscape 是否横向（宽高互换）
 * @returns {{pageW:number, pageH:number} | {error:string}}
 */
export function resolvePageSize(sizeKey, customW, customH, landscape) {
    let base;
    if (sizeKey === 'custom') {
        const w = Number(customW);
        const h = Number(customH);
        if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
            return { error: '请输入有效的自定义宽度和高度（毫米）' };
        }
        base = { w, h };
    } else {
        base = PAGE_SIZES[sizeKey];
        if (!base) return { error: '未知的纸张尺寸' };
    }
    return landscape
        ? { pageW: base.h, pageH: base.w }
        : { pageW: base.w, pageH: base.h };
}

/**
 * 计算去除边距后的内容区尺寸（mm 与 px）。
 * @returns {{contentW:number, contentH:number, contentWpx:number, contentHpx:number} | {error:string}}
 */
export function computePageBoxes(pageW, pageH, margins) {
    const { top, right, bottom, left } = margins;
    const contentW = pageW - left - right;
    const contentH = pageH - top - bottom;
    if (contentW <= 0 || contentH <= 0) {
        return { error: '页边距过大，超出了页面尺寸' };
    }
    return {
        contentW,
        contentH,
        contentWpx: contentW * MM_TO_PX,
        contentHpx: contentH * MM_TO_PX,
    };
}

/**
 * 内容墨迹高度 → 页数。
 * 用墨迹高度（最后一个元素的底边）而非容器 scrollHeight，
 * 避免末尾元素的下外边距多撑出一页近乎空白页。
 * 1e-9 容差：内容高度恰好整除时不产生多余一页。
 */
export function computePageCount(contentInkHeightPx, pageInnerHeightPx) {
    if (!(contentInkHeightPx > 0)) return 1;
    if (!(pageInnerHeightPx > 0)) return 1;
    return Math.max(1, Math.ceil(contentInkHeightPx / pageInnerHeightPx - 1e-9));
}
