// Speed reading for the PDF player (rapid serial visual presentation): the words of the document
// are shown one after another at a fixed place, one letter of each word is highlighted.

import { translate } from '../../lib/globalize';
import { isSentenceEnd, itemsToText, sentenceStart, splitWord, textToWords, wordDuration } from './speedText';

export const DEFAULT_WPM = 300;
const MIN_WPM = 100;
const MAX_WPM = 1000;
const WPM_STEP = 25;
// the mode is offered if these first pages contain at least this many words
const CHECK_PAGES = 5;
const CHECK_WORDS = 5;
const NOTICE_TIME = 1500;
// words of pages further away from the current one are not kept
const KEEP_PAGES = 2;
// going back shortly after the start of a sentence goes to the sentence before
const BACK_WORDS = 2;
// share of the width left of the highlighted letter, the longer part of a word is on its right
const PIVOT_POSITION = 0.38;

export function validWpm(value) {
    return Number.isFinite(value) ? Math.min(Math.max(value, MIN_WPM), MAX_WPM) : DEFAULT_WPM;
}

function getWords(book, pageNumber) {
    return book.getPage(pageNumber)
        .then(page => page.getTextContent())
        .then(content => textToWords(itemsToText(content.items)));
}

export async function hasText(book) {
    let count = 0;
    for (let pageNumber = 1; pageNumber <= Math.min(CHECK_PAGES, book.numPages); pageNumber++) {
        try {
            count += (await getWords(book, pageNumber)).length;
        } catch (err) {
            // the other pages may still be readable
            console.warn('[PdfPlayer] failed to read the text of page', pageNumber, err);
        }
        if (count >= CHECK_WORDS) return true;
    }
    return false;
}

export class PdfSpeedReader {
    constructor(element, book, { wpm, unit = '', onPage, onWpm, onClose }) {
        this.element = element;
        this.book = book;
        this.wpm = wpm;
        // the strings that name a page have a variant for chapters
        this.unit = unit;
        this.onPage = onPage;
        this.onWpm = onWpm;
        this.onClose = onClose;

        this.opened = false;
        this.playing = false;
        this.page = 0;
        this.words = [];
        this.index = 0;
        // changes with every jump, results of page requests started before are ignored
        this.request = 0;
        this.cache = new Map();

        const find = name => element.querySelector(`.pdfPlayerSpeed${name}`);
        this.stage = find('Stage');
        this.word = find('Word');
        this.parts = [find('Left'), find('Pivot'), find('Right')];
        this.notice = find('Notice');
        this.playButton = find('Play');
        this.wpmLabel = find('Wpm');
        this.pageLabel = find('Page');
        this.measure = document.createElement('canvas').getContext('2d');

        this.actions = [
            [find('Close'), () => this.onClose()],
            [find('Back'), () => this.back()],
            [this.playButton, () => this.toggle()],
            [find('Forward'), () => this.forward()],
            [find('Slower'), () => this.changeWpm(-WPM_STEP)],
            [find('Faster'), () => this.changeWpm(WPM_STEP)],
            [this.stage, () => this.toggle()]
        ].map(([target, action]) => {
            const listener = e => {
                // after a click the space key has to pause again and not to repeat the last button
                if (e.detail > 0) this.element.focus({ preventScroll: true });
                action();
            };
            target.addEventListener('click', listener);
            return [target, listener];
        });

        this.onVisibilityChange = () => {
            if (document.hidden) this.pause();
        };
        this.onResize = () => {
            if (this.opened) this.showWord();
        };
        document.addEventListener('visibilitychange', this.onVisibilityChange);
        window.addEventListener('resize', this.onResize);
    }

    isOpen() {
        return this.opened;
    }

    /** Start at the first of the visible pages or at the given word, or continue at the last word if its page is among them. */
    open(first, last, index) {
        this.opened = true;
        this.element.classList.remove('hide');
        this.element.focus({ preventScroll: true });
        this.updateControls();

        if (this.words.length && this.page >= first && this.page <= last) {
            if (index !== undefined) this.index = Math.min(index, this.words.length - 1);
            this.showWord();
            return Promise.resolve();
        }
        return this.goToPage(first, 1, false, index);
    }

    close() {
        this.pause();
        this.request++;
        this.opened = false;
        this.element.classList.add('hide');
    }

    destroy() {
        this.close();
        for (const [target, listener] of this.actions) {
            target.removeEventListener('click', listener);
        }
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
        window.removeEventListener('resize', this.onResize);
        this.cache.clear();
        this.book = null;
    }

    /** The words of a page, null if they could not be read. */
    getPageWords(pageNumber) {
        // also while searching through a long part without text
        for (const cached of this.cache.keys()) {
            if (Math.abs(cached - pageNumber) > KEEP_PAGES) this.cache.delete(cached);
        }

        let words = this.cache.get(pageNumber);
        if (!words) {
            words = getWords(this.book, pageNumber).catch(err => {
                console.warn('[PdfPlayer] failed to read the text of page', pageNumber, err);
                // try again the next time
                this.cache.delete(pageNumber);
                return null;
            });
            this.cache.set(pageNumber, words);
        }
        return words;
    }

    /** Go to the next page with text in the given direction, a notice names the pages left out. */
    async goToPage(start, direction, atEnd = false, index = 0) {
        clearTimeout(this.timeout);
        const request = ++this.request;
        let pageNumber = start;
        let words = [];

        while (pageNumber >= 1 && pageNumber <= this.book.numPages) {
            words = await this.getPageWords(pageNumber);
            if (request !== this.request) return;
            if (!words || words.length) break;
            // long scanned parts take a moment
            if (pageNumber !== start) this.showNotice(translate('PdfReaderSpeedSearching' + this.unit, pageNumber));
            pageNumber += direction;
        }

        const skipped = Math.abs(pageNumber - start);
        const first = Math.min(start, pageNumber - direction);
        const last = Math.max(start, pageNumber - direction);
        const skippedNotice = skipped === 1 ?
            translate('PdfReaderSpeedNoText' + this.unit, first) :
            translate('PdfReaderSpeedNoTextRange' + this.unit, first, last);

        if (!words) {
            // stop here instead of leaving something out unnoticed, playing on continues with the next page
            this.page = pageNumber;
            this.words = [];
            this.index = 0;
            this.pause();
            this.onPage(pageNumber);
            const failed = translate('PdfReaderSpeedFailed' + this.unit, pageNumber);
            this.showNotice(skipped ? `${skippedNotice}. ${failed}` : failed);
            this.pageLabel.textContent = translate('PdfReaderPageOf', pageNumber, this.book.numPages);
            return;
        }

        if (!words.length) {
            this.pause();
            this.showNotice(translate(direction > 0 ? 'PdfReaderSpeedEnd' : 'PdfReaderSpeedStart'));
            return;
        }

        this.page = pageNumber;
        this.words = words;
        this.index = atEnd ? sentenceStart(words, words.length - 1) : 0;
        if (!skipped) this.index = Math.max(this.index, Math.min(index, words.length - 1));
        this.onPage(pageNumber);

        if (skipped) {
            this.showNotice(skippedNotice);
            this.timeout = setTimeout(() => this.showWord(), NOTICE_TIME);
        } else {
            this.showWord();
        }
    }

    showNotice(text) {
        this.notice.textContent = text;
        this.notice.classList.remove('hide');
        this.word.classList.add('hide');
    }

    showWord() {
        clearTimeout(this.timeout);
        const word = this.words[this.index];
        if (word === undefined) return;

        this.notice.classList.add('hide');
        this.word.classList.remove('hide');
        const parts = splitWord(word);
        parts.forEach((part, i) => {
            this.parts[i].textContent = part;
        });
        this.fitWord(parts);
        // both sides start at the edges of the letter in the middle
        const half = this.parts[1].getBoundingClientRect().width / 2;
        this.parts[0].style.right = `calc(${100 * (1 - PIVOT_POSITION)}% + ${half}px)`;
        this.parts[2].style.left = `calc(${100 * PIVOT_POSITION}% + ${half}px)`;
        this.pageLabel.textContent = translate('PdfReaderPageOf', this.page, this.book.numPages);

        if (!this.playing) return;
        // have the next page ready before it is needed
        if (this.index === 0 && this.page < this.book.numPages) this.getPageWords(this.page + 1);
        this.timeout = setTimeout(() => this.next(), wordDuration(word, this.wpm));
    }

    /** Long words get a smaller font instead of leaving the screen. */
    fitWord([left, pivot, right]) {
        const style = getComputedStyle(this.word);
        this.measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const width = text => this.measure.measureText(text).width;
        const available = this.word.clientWidth * 0.96;
        const half = width(pivot) / 2;
        const scale = Math.min(
            1,
            available * PIVOT_POSITION / (width(left) + half),
            available * (1 - PIVOT_POSITION) / (width(right) + half)
        );
        for (const part of this.parts) {
            part.style.fontSize = scale < 1 ? `${scale}em` : '';
        }
    }

    next() {
        if (this.index + 1 < this.words.length) {
            this.index++;
            this.showWord();
        } else {
            this.goToPage(this.page + 1, 1);
        }
    }

    back() {
        const start = sentenceStart(this.words, this.index);
        if (this.index - start >= BACK_WORDS || (start === 0 && this.index > 0)) {
            this.index = start;
        } else if (start > 0) {
            this.index = sentenceStart(this.words, start - 1);
        } else {
            this.goToPage(this.page - 1, -1, true);
            return;
        }
        this.showWord();
    }

    forward() {
        const end = this.words.findIndex((word, i) => i >= this.index && isSentenceEnd(word));
        if (end >= 0 && end + 1 < this.words.length) {
            this.index = end + 1;
            this.showWord();
        } else {
            this.goToPage(this.page + 1, 1);
        }
    }

    toggle() {
        if (this.playing) {
            this.pause();
        } else if (this.words.length) {
            this.playing = true;
            this.updateControls();
            this.showWord();
        } else if (this.page) {
            // the current page could not be read
            this.playing = true;
            this.updateControls();
            this.next();
        }
    }

    pause() {
        clearTimeout(this.timeout);
        const wasPlaying = this.playing;
        this.playing = false;
        this.updateControls();
        // a notice about pages without text must not stay when paused
        if (wasPlaying && this.opened) this.showWord();
    }

    changeWpm(change) {
        this.wpm = validWpm(this.wpm + change);
        this.updateControls();
        this.onWpm(this.wpm);
    }

    updateControls() {
        const icon = this.playButton.querySelector('.material-icons');
        icon.classList.toggle('play_arrow', !this.playing);
        icon.classList.toggle('pause', this.playing);
        this.playButton.title = translate(this.playing ? 'ButtonPause' : 'Play');
        this.wpmLabel.textContent = translate('PdfReaderSpeedWpm', this.wpm);
    }

    onKey(e, key) {
        switch (key) {
            case 'Space':
                // a focused button is activated with the space key
                if (e.target?.closest?.('button')) return;
                this.toggle();
                break;
            case 'ArrowLeft':
            case 'Left':
                this.back();
                break;
            case 'ArrowRight':
            case 'Right':
                this.forward();
                break;
            case 'ArrowUp':
            case 'Up':
                this.changeWpm(WPM_STEP);
                break;
            case 'ArrowDown':
            case 'Down':
                this.changeWpm(-WPM_STEP);
                break;
            case 'Escape':
            case 'Backspace':
                this.onClose();
                break;
            default:
                return;
        }
        e.preventDefault();
    }
}

export default PdfSpeedReader;
