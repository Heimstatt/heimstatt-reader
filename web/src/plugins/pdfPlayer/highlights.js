// Highlights on the pages of a PDF: the text of a selection and the colored areas.
// Offsets count the characters of the text items of pdf.js, its text layer has one element for each item.

import Highlights, { MAX_LENGTH, MAX_QUOTE } from '../notes/highlights';
import { cutText } from '../notes/store';
import { locateRange, textFrom, trimRange } from '../epubPlayer/model';

const SELECTION_DELAY = 200;
// a tap on the bar ends the selection in some browsers before the button is clicked
const HOLD_DURATION = 1000;
const KEEP_TEXTS = 8;

/** The text of a page in the form of a chapter, so the same functions find places in it. */
export function itemsToModel(items) {
    const model = [];
    for (const { str, hasEOL } of items) {
        if (typeof str !== 'string') continue;
        model.push(str);
        // no character of its own, only a space in the quote
        if (hasEOL) model.push(['br', {}, []]);
    }
    return model;
}

/** Offset of the first character of every item, and the length of the text at the end. */
export function itemOffsets(model) {
    const offsets = [0];
    for (const node of model) {
        if (typeof node === 'string') offsets.push(offsets[offsets.length - 1] + node.length);
    }
    return offsets;
}

/** Index of the first of count elements for which the test is true, count if there is none. */
function findFirst(count, test) {
    let from = 0;
    let to = count;
    while (from < to) {
        const middle = (from + to) >> 1;
        if (test(middle)) to = middle;
        else from = middle + 1;
    }
    return from;
}

/** Offset of a point of a selection in the text of the page. */
function pointToOffset(divs, offsets, node, nodeOffset) {
    const range = document.createRange();
    // empty items are not in the document
    const indexes = divs.map((div, i) => i).filter(i => divs[i].isConnected);
    // the first item that does not end before the point
    const index = indexes[findFirst(indexes.length, i => {
        range.selectNodeContents(divs[indexes[i]]);
        return range.comparePoint(node, nodeOffset) <= 0;
    })];
    if (index === undefined) return offsets[divs.length];
    if (!divs[index].contains(node)) return offsets[index];
    // a match of the search splits the text of an item into several nodes
    range.selectNodeContents(divs[index]);
    range.setEnd(node, nodeOffset);
    return offsets[index] + range.toString().length;
}

/** Range of the document for a part of the text of an element. */
function rangeInside(element, start, end) {
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let at = 0;
    let hasStart = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const next = at + node.length;
        if (!hasStart && start < next) {
            range.setStart(node, start - at);
            hasStart = true;
        }
        if (hasStart && end <= next) {
            range.setEnd(node, end - at);
            return range;
        }
        at = next;
    }
    return null;
}

export class PdfHighlights extends Highlights {
    /**
     * Like Highlights, with more options: viewer (PDFViewer), book, isSelecting(): the mouse button is still pressed,
     * isBlocked(): something else is open.
     */
    constructor(element, store, options) {
        super(element, store, options);
        this.texts = new Map();
        /** For each page the areas that were drawn, and what they were made from. */
        this.layers = new Map();
        this.heldUntil = 0;

        this.onSelectionChange = this.onSelectionChange.bind(this);
        this.onHold = () => {
            this.heldUntil = Date.now() + HOLD_DURATION;
        };
        this.onBarMouseDown = event => {
            // keeps the selection
            if (event.target.closest('button')) event.preventDefault();
        };
        document.addEventListener('selectionchange', this.onSelectionChange);
        element.addEventListener('pointerdown', this.onHold);
        element.addEventListener('mousedown', this.onBarMouseDown);
    }

    destroy() {
        clearTimeout(this.selectionTimeout);
        document.removeEventListener('selectionchange', this.onSelectionChange);
        this.element.removeEventListener('pointerdown', this.onHold);
        this.element.removeEventListener('mousedown', this.onBarMouseDown);
        super.destroy();
        this.texts.clear();
        this.layers.clear();
    }

    // --- text

    /** The text of a page as a model, the same text items as in the text layer. */
    readPage(page) {
        let text = this.texts.get(page);
        this.texts.delete(page);
        if (!text) {
            text = this.options.book.getPage(page)
                .then(p => p.getTextContent({ includeMarkedContent: true, disableNormalization: true }))
                .then(({ items }) => itemsToModel(items));
            text.catch(() => this.texts.delete(page));
        }
        // the last ones that were used are kept
        this.texts.set(page, text);
        if (this.texts.size > KEEP_TEXTS) this.texts.delete(this.texts.keys().next().value);
        return text;
    }

    /** The elements of the text layer of a page that is shown, or null. */
    getDivs(page) {
        const view = this.options.viewer.getPageView(page - 1);
        const divs = view?.div.isConnected && view.textLayer?.div.isConnected && !view.textLayer.div.hidden && view._textHighlighter?.textDivs;
        return divs?.length ? divs : null;
    }

    /** Whether the text of a highlight is still on its page. */
    async contains(entry) {
        return !!locateRange(await this.readPage(entry.page), entry);
    }

    // --- selection

    /** The selected text of the pages, or null. */
    getSelection() {
        const selection = document.getSelection();
        if (!selection.rangeCount || selection.isCollapsed) return null;
        const range = selection.getRangeAt(0);
        const { container } = this.options.viewer;
        return container.contains(range.startContainer) || container.contains(range.endContainer) ? range : null;
    }

    hasSelection() {
        return !!this.getSelection();
    }

    clearSelection() {
        clearTimeout(this.selectionTimeout);
        this.heldUntil = 0;
        if (this.hasSelection()) document.getSelection().removeAllRanges();
    }

    /** Another page is shown: also ends an offer that is still being prepared, before the bar is open. */
    dismiss() {
        if (this.isOpen()) {
            this.close();
            return;
        }
        this.hide();
        this.clearSelection();
    }

    /** Pages that are not shown are not in the document, except while scrolling. */
    isCurrent({ page }) {
        return !!this.options.viewer.getPageView(page - 1)?.div.isConnected;
    }

    onSelectionChange() {
        clearTimeout(this.selectionTimeout);
        if (this.options.isBlocked()) return;
        if (this.hasSelection()) this.selectionTimeout = setTimeout(() => this.offerSelection(), SELECTION_DELAY);
        else if (Date.now() > this.heldUntil) this.offer(null);
    }

    /** Offer to highlight the selected text, once it is not changing any more. */
    offerSelection() {
        clearTimeout(this.selectionTimeout);
        // called again when the mouse button is released
        if (this.options.isSelecting() || this.options.isBlocked() || !this.hasSelection()) return;
        this.offer(() => this.readSelection().catch(err => {
            console.warn('[Reader] selection:', err);
            return null;
        }));
    }

    async readSelection() {
        const range = this.getSelection();
        if (!range) return null;
        // the positions first, the selection may change while the text is read
        const { viewer } = this.options;
        const found = [];
        for (let page = 1; page <= viewer.pagesCount; page++) {
            const divs = this.getDivs(page);
            if (!divs || !range.intersectsNode(viewer.getPageView(page - 1).textLayer.div)) continue;
            const offsets = itemOffsets(divs.map(div => div.textContent));
            found.push({
                page,
                start: pointToOffset(divs, offsets, range.startContainer, range.startOffset),
                end: pointToOffset(divs, offsets, range.endContainer, range.endOffset)
            });
        }

        const ranges = [];
        for (const { page, start, end } of found) {
            const model = await this.readPage(page);
            const place = trimRange(model, start, end);
            // the edge of the next page is often touched without any text
            if (place) ranges.push({ page, model, ...place });
        }
        if (!ranges.length) return null;
        const [{ page, model, start, end }] = ranges;
        const quote = cutText(textFrom(model, start, MAX_QUOTE, end), MAX_QUOTE);
        const problem = ranges.length > 1 ? 'ReaderHighlightOnePage' : end - start > MAX_LENGTH ? 'ReaderHighlightTooLong' : '';
        return { range: { type: 'highlight', page, offset: start, end, quote }, problem };
    }

    // --- colors

    /** Color the highlights of all pages that are shown. Areas are parts of the page, they stay right when it is zoomed. */
    update() {
        const { viewer } = this.options;
        const { entries } = this.store;
        const pages = new Map();
        for (const entry of entries || []) {
            if (entry.type !== 'highlight') continue;
            if (pages.has(entry.page)) pages.get(entry.page).push(entry);
            else pages.set(entry.page, [entry]);
        }
        for (const [page, layer] of this.layers) {
            if (pages.has(page)) continue;
            layer.element.remove();
            this.layers.delete(page);
        }
        for (const [page, own] of pages) {
            const { div, textLayer, _textHighlighter } = viewer.getPageView(page - 1) || {};
            const layer = this.layers.get(page);
            if (textLayer && layer?.entries === entries && layer.divs === _textHighlighter.textDivs) {
                // pdf.js removes unknown elements from a page before it is rendered again
                if (layer.isReady && layer.element.parentNode !== div) div.append(layer.element);
                continue;
            }
            const divs = this.getDivs(page);
            if (divs) this.draw(page, own, entries, divs);
        }
    }

    async draw(page, own, entries, divs) {
        const old = this.layers.get(page);
        const element = document.createElement('div');
        element.className = 'readerMarks';
        const layer = { element, entries, divs, areas: [], isReady: false };
        // the old areas stay until the new ones are ready
        this.layers.set(page, layer);
        const model = await this.readPage(page).catch(() => null);
        if (this.destroyed || this.layers.get(page) !== layer) {
            old?.element.remove();
            return;
        }
        old?.element.remove();
        // the page may be gone, or the text layer was made again
        if (!model || this.getDivs(page) !== divs) {
            this.layers.delete(page);
            return;
        }

        const { div } = this.options.viewer.getPageView(page - 1);
        const box = div.getBoundingClientRect();
        const offsets = itemOffsets(model);
        for (const entry of own) {
            const place = locateRange(model, entry);
            if (place) this.measure(layer, entry, place, offsets, box);
        }
        layer.isReady = true;
        div.append(element);
    }

    measure({ element, divs, areas }, entry, { start, end }, offsets, box) {
        const first = findFirst(divs.length, i => offsets[i + 1] > start);
        for (let i = first; i < divs.length && offsets[i] < end; i++) {
            const range = divs[i].isConnected && rangeInside(divs[i], Math.max(start - offsets[i], 0), Math.min(end, offsets[i + 1]) - offsets[i]);
            if (!range) continue;
            for (const rect of range.getClientRects()) {
                if (!rect.width || !rect.height) continue;
                const area = {
                    entry,
                    left: (rect.left - box.left) / box.width,
                    top: (rect.top - box.top) / box.height,
                    width: rect.width / box.width,
                    height: rect.height / box.height
                };
                const mark = document.createElement('div');
                for (const name of ['left', 'top', 'width', 'height']) mark.style[name] = `${area[name] * 100}%`;
                element.append(mark);
                areas.push(area);
            }
        }
    }

    /** The highlight at this place of the window, the one that is drawn on top. */
    findAt(x, y) {
        for (const { element, areas } of this.layers.values()) {
            if (!element.isConnected) continue;
            const box = element.parentNode.getBoundingClientRect();
            const px = (x - box.left) / box.width;
            const py = (y - box.top) / box.height;
            const area = areas.slice().reverse().find(a => px >= a.left && px <= a.left + a.width && py >= a.top && py <= a.top + a.height);
            if (area) return area.entry;
        }
        return null;
    }
}

export default PdfHighlights;
