// Runs inside of the sandboxed frame that shows a chapter. The frame has an origin of its own: no access to the
// session of Jellyfin, its storage or the network. It gets plain data and only reports positions, taps and keys.

import PdfGestures from '../pdfPlayer/gestures';
import { KEPT } from './model';

const MAX_LINE = 38;
const TWO_COLUMNS = 800;
const MAX_MARKS = 5000;
// drawn around the visible text while scrolling
const MARK_MARGIN = 3000;
const WHEEL_GESTURE_GAP = 250;
const SCROLL_REPORT_DELAY = 200;
const MOVE_REPORT_DELAY = 300;
const HANDLED_KEYS = ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Escape', '+', '-', '=', '0'];

const root = document.documentElement;
const view = document.getElementById('view');
const content = document.getElementById('content');
const marksLayer = document.getElementById('marks');
const [before, after] = document.querySelectorAll('button');

let settings = { mode: 'flip', theme: 'dark', fontSize: 100 };
let chapter = null;
// text nodes in reading order with the offset of their first character
let nodes = [];
let starts = [];
let length = 0;
let targets = new Map();
let marks = [];
let visible = { start: 0, end: 0 };
let page = 0;
let pages = 1;
let unit = 1;
// the position the reader chose, kept while the layout changes
let anchor = 0;
let atEnd = false;
let request = 0;
let scrollTimeout;
let lastWheel = 0;
let lastMove = 0;

const send = message => window.parent.postMessage(message, '*');
const sendTap = (x, y) => send({ type: 'tap', x: x / root.clientWidth, y: y / root.clientHeight });
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

function build(model, images) {
    nodes = [];
    starts = [];
    length = 0;
    targets = new Map();

    const convert = node => {
        if (typeof node === 'string') {
            const text = document.createTextNode(node);
            nodes.push(text);
            starts.push(length);
            length += node.length;
            return text;
        }

        const [tag, attributes, children] = node;
        if (tag === 'img') {
            if (!images[attributes.src]) return document.createTextNode('');
            const img = document.createElement('img');
            img.alt = attributes.alt;
            img.src = images[attributes.src];
            return img;
        }

        const element = document.createElement(tag === 'a' || KEPT.has(tag) ? tag : 'span');
        for (const name of ['dir', 'lang', 'colspan', 'rowspan', 'start']) {
            if (attributes[name]) element.setAttribute(name, attributes[name]);
        }
        // not set as an id, names chosen by the book must not get in the way
        if (attributes.id && !targets.has(attributes.id)) targets.set(attributes.id, element);
        if (tag === 'a' && (attributes.url || attributes.to)) {
            element.tabIndex = 0;
            element.className = 'link';
            const open = () => send(attributes.url ? { type: 'external', url: attributes.url } : { type: 'link', path: attributes.to[0], fragment: attributes.to[1] });
            element.addEventListener('click', open);
            element.addEventListener('keydown', e => {
                if (e.key === 'Enter') open();
            });
        }
        for (const child of children) element.append(convert(child));
        return element;
    };

    content.replaceChildren(...model.map(convert));
}

const isScroll = () => settings.mode === 'scroll';

function nodeAt(offset) {
    let low = 0;
    let high = nodes.length - 1;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (starts[middle] <= offset) low = middle;
        else high = middle - 1;
    }
    return low;
}

/** Rectangle of the first visible character at or after the offset. */
function rectAt(offset) {
    if (!nodes.length) return null;
    const range = document.createRange();
    for (let i = nodeAt(offset), at = offset - starts[i]; i < nodes.length; i++, at = 0) {
        const { data } = nodes[i];
        while (at < data.length && /\s/.test(data[at])) at++;
        if (at >= data.length) continue;
        range.setStart(nodes[i], at);
        range.setEnd(nodes[i], at + 1);
        const rect = range.getClientRects()[0];
        if (rect) return rect;
    }
    return null;
}

/** Page of a rectangle, or its distance from the top of the chapter when scrolling. */
function place(rect) {
    const origin = content.getBoundingClientRect();
    if (isScroll()) return rect.top - origin.top;
    return Math.floor((chapter.rtl ? origin.right - rect.right : rect.left - origin.left) / unit + 0.001);
}

function firstOffset(test) {
    let low = 0;
    let high = length;
    while (low < high) {
        const middle = (low + high) >> 1;
        const rect = rectAt(middle);
        if (!rect || test(rect)) high = middle;
        else low = middle + 1;
    }
    return low;
}

function report() {
    if (!chapter) return;
    let start;
    let end;
    if (isScroll()) {
        const { top, bottom } = view.getBoundingClientRect();
        start = firstOffset(rect => rect.bottom > top + 2);
        end = firstOffset(rect => rect.top >= bottom - 2);
        page = view.scrollTop;
        atEnd = view.scrollTop + view.clientHeight >= view.scrollHeight - 2;
    } else {
        start = firstOffset(rect => place(rect) >= page);
        end = firstOffset(rect => place(rect) > page);
        atEnd = page >= pages - 1;
    }
    visible = { start, end: Math.max(start, end) };
    drawMarks();
    send({ type: 'position', id: chapter.id, start, end: Math.max(start, end), length, atEnd, page: isScroll() ? 0 : page, pages });
    return start;
}

function show(newPage) {
    page = clamp(newPage, 0, pages - 1);
    const shift = page * unit;
    content.style.transform = `translateX(${chapter.rtl ? shift : -shift}px)`;
    marksLayer.style.transform = content.style.transform;
}

function goTo(target) {
    if (isScroll()) view.scrollTop = Math.max(0, target - 12);
    else show(target);
}

function goToOffset(offset) {
    const rect = offset > 0 ? rectAt(offset) : null;
    goTo(rect ? place(rect) : 0);
}

function layout() {
    const margin = clamp(Math.round(root.clientWidth * 0.06), 16, 64);
    const width = root.clientWidth - 2 * margin;
    const height = root.clientHeight;
    const em = parseFloat(getComputedStyle(content).fontSize);
    const maxLine = Math.round(MAX_LINE * em);
    root.dataset.mode = settings.mode;
    root.dataset.theme = settings.theme;
    content.style.transform = '';
    marksLayer.style.transform = '';

    if (isScroll()) {
        Object.assign(view.style, { left: 0, width: '100%', top: 0, height: `${height}px` });
        Object.assign(content.style, { width: `${Math.min(width, maxLine)}px`, height: 'auto', columnWidth: 'auto', columnGap: 'normal' });
        content.style.setProperty('--page-height', `${height - 32}px`);
        pages = 1;
        return;
    }

    // a page with a picture only, e.g. the cover, is shown in the middle
    const isPicture = !content.textContent.trim();
    content.classList.toggle('picture', isPicture);
    const columns = width > height && width >= TWO_COLUMNS && !isPicture ? 2 : 1;
    const gap = 2 * margin;
    // whole pixels, the pages would drift otherwise
    const column = Math.floor(Math.min((width - (columns - 1) * gap) / columns, maxLine));
    const total = columns * column + (columns - 1) * gap;
    const vertical = clamp(Math.round(height * 0.05), 16, 48);
    const inner = Math.floor(height - 2 * vertical);
    Object.assign(view.style, { left: `${Math.round((root.clientWidth - total) / 2)}px`, width: `${total}px`, top: `${vertical}px`, height: `${inner}px` });
    Object.assign(content.style, { width: `${total}px`, height: `${inner}px`, columnWidth: `${column}px`, columnGap: `${gap}px` });
    content.style.setProperty('--page-height', `${inner}px`);
    unit = columns * (column + gap);
    pages = Math.max(1, Math.ceil(Math.round((content.scrollWidth + gap) / (column + gap)) / columns));
}

/** Colored areas behind the text, the text itself is not changed. Only for the visible part, finding the places is slow. */
function drawMarks() {
    if (!marks.length && !marksLayer.firstChild) return;
    const margin = isScroll() ? MARK_MARGIN : 0;
    const origin = content.getBoundingClientRect();
    const range = document.createRange();
    const areas = [];
    for (const { start, end, selected } of marks) {
        if (end <= visible.start - margin || start >= visible.end + margin) continue;
        const last = nodeAt(end - 1);
        for (let i = nodeAt(start); i <= last; i++) {
            range.setStart(nodes[i], clamp(start - starts[i], 0, nodes[i].length));
            range.setEnd(nodes[i], clamp(end - starts[i], 0, nodes[i].length));
            for (const rect of range.getClientRects()) {
                if (!rect.width) continue;
                const area = document.createElement('div');
                area.className = selected ? 'mark selected' : 'mark';
                Object.assign(area.style, { left: `${rect.left - origin.left + content.offsetLeft}px`, top: `${rect.top - origin.top + content.offsetTop}px`, width: `${rect.width}px`, height: `${rect.height}px` });
                areas.push(area);
            }
        }
    }
    marksLayer.replaceChildren(...areas);
}

function update() {
    if (!chapter) return;
    const end = atEnd && anchor >= length;
    layout();
    if (end) goTo(isScroll() ? view.scrollHeight : pages - 1);
    else goToOffset(anchor);
    report();
}

async function open(message) {
    const current = ++request;
    root.classList.add('loading');
    chapter = null;
    marks = [];
    build(message.model, message.images);
    content.dir = message.rtl ? 'rtl' : 'ltr';
    content.lang = message.language;
    before.hidden = message.first;
    after.hidden = message.last;
    before.textContent = message.labels[0];
    after.textContent = message.labels[1];
    await Promise.all(Array.from(content.querySelectorAll('img'), img => img.decode().catch(() => img.remove())));
    if (current !== request) return;

    chapter = { id: message.id, rtl: message.rtl };
    layout();
    const { position } = message;
    const target = position.fragment ? targets.get(position.fragment) : null;
    if (position.end) goTo(isScroll() ? view.scrollHeight : pages - 1);
    else if (target) goTo(place(target.getClientRects()[0] || target.getBoundingClientRect()));
    else goToOffset(position.offset || 0);
    root.classList.remove('loading');
    anchor = report();
    if (position.end) anchor = Math.max(anchor, 0);
    else if (position.offset) anchor = clamp(position.offset, 0, length);
}

function turn(delta) {
    if (!chapter) return;
    if (isScroll()) {
        const previous = view.scrollTop;
        view.scrollTop += delta * view.clientHeight * 0.9;
        if (Math.abs(view.scrollTop - previous) > 1) return;
    } else if (page + delta >= 0 && page + delta < pages) {
        show(page + delta);
        anchor = report();
        return;
    }
    send({ type: 'edge', id: chapter.id, delta });
}

const actions = {
    chapter: open,
    settings(message) {
        settings = message.settings;
        content.style.fontSize = `${settings.fontSize}%`;
        root.dataset.theme = settings.theme;
        update();
    },
    turn: message => turn(message.delta),
    goto(message) {
        if (!chapter) return;
        const target = message.fragment ? targets.get(message.fragment) : null;
        if (target) goTo(place(target.getClientRects()[0] || target.getBoundingClientRect()));
        else goToOffset(message.offset || 0);
        const start = report();
        anchor = message.offset ? clamp(message.offset, 0, length) : start;
    },
    marks(message) {
        if (!chapter || message.id !== chapter.id) return;
        marks = message.marks.slice(0, MAX_MARKS).filter(({ start, end }) => start >= 0 && end > start && end <= length);
        drawMarks();
    }
};

window.addEventListener('message', e => {
    if (e.source === window.parent && Object.hasOwn(actions, e.data?.type)) actions[e.data.type](e.data);
});

view.addEventListener('scroll', () => {
    if (!isScroll() || !chapter) return;
    clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(() => {
        if (chapter && isScroll()) anchor = report();
    }, SCROLL_REPORT_DELAY);
}, { passive: true });

before.addEventListener('click', () => send({ type: 'edge', id: chapter?.id, delta: -1 }));
after.addEventListener('click', () => send({ type: 'edge', id: chapter?.id, delta: 1 }));

// eslint-disable-next-line no-new
new PdfGestures(root, {
    onTap: sendTap,
    onDoubleTap: sendTap,
    onSwipe: direction => {
        if (!isScroll()) turn((direction === 'left') === !chapter?.rtl ? 1 : -1);
    },
    onPinchStart() { /* the text is only laid out again at the end */ },
    onPinchMove() { /* see above */ },
    onPinchEnd: scale => send({ type: 'pinch', scale }),
    onWheel: e => {
        if (isScroll() || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        e.preventDefault();
        const now = Date.now();
        if (now - lastWheel > WHEEL_GESTURE_GAP) turn(e.deltaY > 0 ? 1 : -1);
        lastWheel = now;
    }
});

window.addEventListener('mousemove', () => {
    const now = Date.now();
    if (now - lastMove < MOVE_REPORT_DELAY) return;
    lastMove = now;
    send({ type: 'move' });
});

window.addEventListener('keydown', e => {
    const isFind = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f';
    if (!isFind && (e.ctrlKey || e.metaKey || e.altKey)) return;
    if (e.key === ' ' && e.target.closest?.('button')) return;
    if (isFind || HANDLED_KEYS.includes(e.key)) e.preventDefault();
    send({ type: 'key', key: e.key, code: e.code, keyCode: e.keyCode, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey });
});

let size = '';
new ResizeObserver(() => {
    const newSize = `${root.clientWidth}x${root.clientHeight}`;
    if (newSize !== size) {
        size = newSize;
        update();
    }
}).observe(root);

send({ type: 'ready' });
