/**
 * 预览表格的可视化行/列编辑：
 * 表格上方每列一组 [插入 +][删除 ×]，左侧每行一组 [插入 +][删除 ×]，
 * 点击后直接修改 Markdown 源码（可撤销），随后由内容变更流程自动重渲染。
 */

const DELIMITER_CELL_RE = /^:?-+:?$/;

/** 把表格行文本按未转义的 | 拆成单元格（保留 \| 转义）。 */
export function splitRow(line) {
    let s = String(line).trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);

    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\\' && s[i + 1] === '|') {
            cur += '\\|';
            i++;
            continue;
        }
        if (ch === '|') {
            cells.push(cur.trim());
            cur = '';
            continue;
        }
        cur += ch;
    }
    cells.push(cur.trim());
    return cells;
}

export function joinRow(cells) {
    return '| ' + cells.join(' | ') + ' |';
}

function isDelimiterRow(cells) {
    return cells.length > 0 && cells.every(c => DELIMITER_CELL_RE.test(c));
}

/** 渲染行号 r（0 = 表头）对应的源码行下标（0 基，lines[0] = 表头，lines[1] = 分隔行）。 */
function sourceLineIndexOfRow(r) {
    return r === 0 ? 0 : r + 1;
}

/**
 * 在渲染行 r 之前插入一行空行。
 * r === 0（表头前）：新空表头成为表头，原表头降级为普通行，分隔行紧随其后。
 */
export function insertRow(lines, r) {
    const colCount = splitRow(lines[0]).length;
    const empty = joinRow(Array(colCount).fill(''));
    const next = lines.slice();
    if (r === 0) {
        // [新空表头, 分隔行, 原表头降级为正文, ...其余正文]
        return [empty, lines[1], lines[0], ...lines.slice(2)];
    }
    next.splice(sourceLineIndexOfRow(r), 0, empty);
    return next;
}

/**
 * 删除渲染行 r。返回 null 表示表格只剩表头（r=0 时），应整表删除。
 */
export function deleteRow(lines, r) {
    if (r === 0) {
        if (lines.length <= 2) return null; // 没有正文行可顶替表头
        const next = [lines[2], lines[1], ...lines.slice(3)];
        return next;
    }
    const idx = sourceLineIndexOfRow(r);
    if (idx >= lines.length) return lines;
    const next = lines.slice();
    next.splice(idx, 1);
    return next;
}

/** 在列边界 j（0..列数）处插入一列，分隔行补 '---'。 */
export function insertColumn(lines, j) {
    return lines.map(line => {
        const cells = splitRow(line);
        if (isDelimiterRow(cells)) {
            cells.splice(Math.min(j, cells.length), 0, '---');
        } else {
            while (cells.length < j) cells.push('');
            cells.splice(j, 0, '');
        }
        return joinRow(cells);
    });
}

/**
 * 删除第 j 列。返回 null 表示只剩一列，应整表删除。
 */
export function deleteColumn(lines, j) {
    const colCount = splitRow(lines[0]).length;
    if (colCount <= 1) return null;
    return lines.map(line => {
        const cells = splitRow(line);
        if (j < cells.length) cells.splice(j, 1);
        return joinRow(cells);
    });
}

// =========================================================
// DOM 增强
// =========================================================

const PLUS_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M7.25 2.75a.75.75 0 0 1 1.5 0v4.5h4.5a.75.75 0 0 1 0 1.5h-4.5v4.5a.75.75 0 0 1-1.5 0v-4.5h-4.5a.75.75 0 0 1 0-1.5h4.5Z"/></svg>';
const CROSS_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.751.751 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.751.751 0 0 1-1.06 1.06L8 9.06l-3.22 3.22a.751.751 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>';

function makeBtn(kind, title, onclick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `table-btn table-btn-${kind}`;
    btn.title = title;
    btn.innerHTML = kind === 'plus' ? PLUS_ICON : CROSS_ICON;
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onclick();
    });
    return btn;
}

/** 从编辑器模型中取出表格对应的连续源码行（1 基起始行号 startLine）。 */
function collectTableLines(model, startLine) {
    const lines = [];
    const total = model.getLineCount();
    for (let ln = startLine; ln <= total; ln++) {
        const text = model.getLineContent(ln);
        if (!/^\s*\|/.test(text)) break;
        lines.push(text);
    }
    return lines;
}

function applyTableEdit(editor, startLine, op) {
    const model = editor.getModel();
    if (!model) return;
    const lines = collectTableLines(model, startLine);
    if (!lines.length) return;

    const result = op(lines);
    const endLine = startLine + lines.length - 1;
    editor.executeEdits('table-edit', [{
        range: {
            startLineNumber: startLine,
            startColumn: 1,
            endLineNumber: endLine,
            endColumn: model.getLineMaxColumn(endLine),
        },
        text: result ? result.join('\n') : '',
        forceMoveMarkers: true,
    }]);
}

/**
 * 给带 data-source-line 锚点的顶层表格加行/列编辑按钮。
 * 按钮直接挂进单元格里做绝对定位：+ 压在行/列交界的表格线上，× 在行/列中间（列的 × 在列中间上方、行的 × 在行中间左侧）。
 * @param {HTMLElement} container 预览容器
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 */
export function enhanceTables(container, editor) {
    container.querySelectorAll('table[data-source-line]').forEach(table => {
        if (table.parentElement?.classList.contains('table-wrapper')) return;

        const startLine = parseInt(table.dataset.sourceLine, 10);
        if (!startLine) return;

        const rows = Array.from(table.rows);
        const headerCells = Array.from(rows[0]?.cells || []);
        if (!headerCells.length) return;

        const wrapper = document.createElement('div');
        wrapper.className = 'table-wrapper';
        table.parentNode.insertBefore(wrapper, table);
        wrapper.appendChild(table);

        const addBtnGroup = (cell, kind, pos, tail, icon, title, run) => {
            const group = document.createElement('div');
            group.className = `table-btn-group ${kind} ${pos}${tail ? ' table-btn-tail' : ''}`;
            group.appendChild(makeBtn(icon, title, run));
            cell.appendChild(group);
        };

        const colCount = headerCells.length;

        // 列：+ 压在该列左侧表格线上，× 在列中间上方；最后一列右侧补一个 [+ 追加]
        headerCells.forEach((cell, j) => {
            addBtnGroup(cell, 'table-col-buttons', 'table-btn-at-line', false,
                'plus', `在第 ${j + 1} 列前插入列`,
                () => applyTableEdit(editor, startLine, ls => insertColumn(ls, j)));
            addBtnGroup(cell, 'table-col-buttons', 'table-btn-at-center', false,
                'cross', `删除第 ${j + 1} 列`,
                () => applyTableEdit(editor, startLine, ls => deleteColumn(ls, j)));
        });
        addBtnGroup(headerCells[colCount - 1], 'table-col-buttons', 'table-btn-at-line', true,
            'plus', '在末尾插入列',
            () => applyTableEdit(editor, startLine, ls => insertColumn(ls, colCount)));

        // 行：+ 压在该行上方表格线处，× 在行中间左侧；最后一行下方补一个 [+ 追加]
        rows.forEach((row, r) => {
            const cell = row.cells[0];
            if (!cell) return;
            addBtnGroup(cell, 'table-row-buttons', 'table-btn-at-line', false,
                'plus', `在${r === 0 ? '表头前' : `第 ${r + 1} 行前`}插入行`,
                () => applyTableEdit(editor, startLine, ls => insertRow(ls, r)));
            addBtnGroup(cell, 'table-row-buttons', 'table-btn-at-center', false,
                'cross', r === 0 ? '删除表头行' : `删除第 ${r + 1} 行`,
                () => applyTableEdit(editor, startLine, ls => deleteRow(ls, r)));
        });
        const lastCell = rows[rows.length - 1]?.cells[0];
        if (lastCell) {
            addBtnGroup(lastCell, 'table-row-buttons', 'table-btn-at-line', true,
                'plus', '在末尾插入行',
                () => applyTableEdit(editor, startLine, ls => insertRow(ls, rows.length)));
        }
    });
}
