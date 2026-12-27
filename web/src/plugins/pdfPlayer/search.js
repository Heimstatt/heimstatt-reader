// Search bar of both readers. Finding and highlighting is done by the find controller of pdf.js or by EpubFinder,
// this class only sends the query and shows the result.

import { translate } from '../../lib/globalize';

const MAX_QUERY = 200;

export class PdfSearch {
    constructor(element, { eventBus, isWithoutText, getLimit, unit = '', findStates, onToggle, onClose }) {
        this.element = element;
        this.eventBus = eventBus;
        this.isWithoutText = isWithoutText;
        this.getLimit = getLimit;
        this.unit = unit;
        this.findStates = findStates;
        this.onToggle = onToggle;
        this.onClose = onClose;

        this.opened = false;
        // the query the current result belongs to
        this.query = '';

        const find = name => element.querySelector(`.pdfPlayerSearch${name}`);
        this.input = find('Input');
        this.result = find('Result');
        this.input.maxLength = MAX_QUERY;

        this.actions = [
            [find('Previous'), () => this.again(true)],
            [find('Next'), () => this.again(false)],
            [find('Close'), () => this.onClose()]
        ];
        for (const [button, action] of this.actions) {
            button.addEventListener('click', action);
        }

        this.onInput = this.onInput.bind(this);
        this.onState = this.onState.bind(this);
        this.onCount = this.onCount.bind(this);
        this.refresh = () => this.show(this.text);
        this.input.addEventListener('input', this.onInput);
        eventBus.on('updatefindcontrolstate', this.onState);
        eventBus.on('updatefindmatchescount', this.onCount);
        eventBus.on('searchlimit', this.refresh);
    }

    destroy() {
        for (const [button, action] of this.actions) {
            button.removeEventListener('click', action);
        }
        this.input.removeEventListener('input', this.onInput);
        this.eventBus.off('updatefindcontrolstate', this.onState);
        this.eventBus.off('updatefindmatchescount', this.onCount);
        this.eventBus.off('searchlimit', this.refresh);
        this.input.value = '';
        this.result.textContent = '';
        this.element.classList.add('hide');
        this.opened = false;
    }

    isOpen() {
        return this.opened;
    }

    open() {
        if (!this.opened) {
            this.opened = true;
            this.element.classList.remove('hide');
            this.onToggle();
            // show the matches of the last search again
            this.find('');
        }

        this.input.focus({ preventScroll: true });
        this.input.select();
    }

    close() {
        if (!this.opened) return;

        this.opened = false;
        this.input.blur();
        this.element.classList.add('hide');
        this.eventBus.dispatch('findbarclose', { source: this });
        this.onToggle();
    }

    onInput() {
        // the find controller waits a moment for more input
        this.find('');
    }

    /** Go to the next or previous match. */
    again(findPrevious) {
        if (this.input.value.trim()) {
            this.find(this.input.value.trim() === this.query ? 'again' : '', findPrevious);
        }
    }

    find(type, findPrevious = false) {
        this.query = this.input.value.trim();
        if (!this.query) {
            // nothing to find, do not read the whole document for that
            this.show('');
            this.element.classList.remove('pdfPlayerSearchEmpty');
            this.eventBus.dispatch('findbarclose', { source: this });
            return;
        }

        this.eventBus.dispatch('find', {
            source: this,
            type,
            query: this.query,
            caseSensitive: false,
            entireWord: false,
            highlightAll: true,
            findPrevious,
            matchDiacritics: false
        });
    }

    onState({ state, matchesCount }) {
        if (!this.opened || !this.query) return;

        const { NOT_FOUND, PENDING } = this.findStates;
        this.element.classList.toggle('pdfPlayerSearchEmpty', state === NOT_FOUND);
        if (state === PENDING) {
            this.show('…');
        } else if (state === NOT_FOUND) {
            this.show(translate(this.isWithoutText() ? 'PdfReaderSearchNoText' : 'PdfReaderSearchNoMatch'));
        } else {
            this.onCount({ matchesCount });
        }
    }

    onCount({ matchesCount: { current, total } }) {
        // the number grows until all pages are searched
        if (this.opened && this.query && total) {
            this.show(translate('PdfReaderPageOf', current, total));
        }
    }

    /** Very large documents are not searched to the end, say so. */
    show(text) {
        this.text = text;
        const limit = text ? this.getLimit() : null;
        this.result.textContent = limit ? translate(`PdfReaderSearchLimit${this.unit}`, text, limit) : text;
    }

    onKey(e, key) {
        if (key === 'Escape') {
            e.preventDefault();
            this.onClose();
            return true;
        }

        if (e.target !== this.input) return false;

        // not while a character is composed, e.g. in Japanese
        if (key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            this.again(e.shiftKey);
        }
        return true;
    }
}

export default PdfSearch;
