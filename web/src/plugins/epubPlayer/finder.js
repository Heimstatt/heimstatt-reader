// Search through all chapters. Offers the same events as the find controller of pdf.js, so both readers share the search bar.

import { SEARCH_LIMITS } from '../pdfPlayer/searchText.js';
import { findMatches, foldQuery, modelLength } from './model.js';

export const FindState = { FOUND: 0, NOT_FOUND: 1, WRAPPED: 2, PENDING: 3 };
const MAX_MATCHES = 5000;
// the files of a book contain more than its text
const MAX_SIZE = 64 * 1024 * 1024;
const INPUT_DELAY = 250;

export class EpubFinder {
    /**
     * @param {Object} options readChapter(index), sizes of the chapter files, getPosition() for the current { chapter, start },
     * onSelect(match) and onChange() when the matches of a chapter have changed.
     */
    constructor({ readChapter, sizes, getPosition, onSelect, onChange }) {
        Object.assign(this, { readChapter, sizes, getPosition, onSelect, onChange });
        this.listeners = new Map();
        this.reset();
        this.run = 0;
    }

    reset() {
        this.query = '';
        this.matches = [];
        this.selected = -1;
        // number of the last chapter that was searched if there are more
        this.limit = null;
        this.foundText = false;
        this.complete = false;
    }

    on(name, listener) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name).add(listener);
    }

    off(name, listener) {
        this.listeners.get(name)?.delete(listener);
    }

    emit(name, data) {
        this.listeners.get(name)?.forEach(listener => listener(data));
    }

    dispatch(name, { query, type, findPrevious } = {}) {
        clearTimeout(this.timeout);
        if (name === 'findbarclose') {
            this.run++;
            this.reset();
            this.onChange();
        } else if (type === 'again' && this.query) {
            this.step(findPrevious ? -1 : 1);
        } else {
            this.emitState(FindState.PENDING);
            this.timeout = setTimeout(() => this.search(query), INPUT_DELAY);
        }
    }

    destroy() {
        clearTimeout(this.timeout);
        this.run++;
        this.reset();
        this.listeners.clear();
    }

    getCount() {
        return { current: this.selected + 1, total: this.matches.length };
    }

    emitState(state) {
        this.emit('updatefindcontrolstate', { state, matchesCount: this.getCount() });
    }

    isWithoutText() {
        return this.complete && !this.foundText;
    }

    /** Matches are kept as positions only, the text of a chapter is dropped once it was searched. */
    async search(query) {
        const run = ++this.run;
        this.reset();
        this.query = foldQuery(query);
        this.onChange();
        const from = this.getPosition();

        let size = 0;
        let length = 0;

        for (let chapter = 0; chapter < this.sizes.length && this.query; chapter++) {
            size += this.sizes[chapter];
            if (chapter && (size > MAX_SIZE || length > SEARCH_LIMITS.text || this.matches.length >= MAX_MATCHES)) {
                this.limit = chapter;
                this.emit('searchlimit');
                break;
            }
            let result;
            try {
                const model = await this.readChapter(chapter);
                if (run !== this.run) return;
                length += modelLength(model);
                result = findMatches(model, this.query, MAX_MATCHES - this.matches.length);
            } catch (err) {
                // the other chapters may still be readable
                console.warn('[EpubPlayer] failed to search chapter', chapter + 1, err);
                result = { matches: [], hasText: true };
            }
            if (run !== this.run) return;

            this.foundText ||= result.hasText;
            for (const match of result.matches) this.matches.push({ chapter, ...match });
            // the first match from the current place on
            if (this.selected < 0 && chapter >= from.chapter && result.matches.length) {
                const index = this.matches.findIndex(m => m.chapter > from.chapter || (m.chapter === from.chapter && m.start >= from.start));
                if (index >= 0) this.select(index);
            }
            if (this.selected >= 0) this.emit('updatefindmatchescount', { matchesCount: this.getCount() });
        }

        this.complete = true;
        if (this.selected < 0 && this.matches.length) this.select(0);
        this.emitState(this.matches.length ? FindState.FOUND : FindState.NOT_FOUND);
    }

    select(index) {
        this.selected = index;
        this.onSelect(this.matches[index]);
        this.emitState(FindState.FOUND);
    }

    step(delta) {
        const { length } = this.matches;
        if (length && this.selected >= 0) this.select((this.selected + delta + length) % length);
    }

    getMarks(chapter) {
        return this.matches.flatMap((match, index) => (match.chapter === chapter ? [{ start: match.start, end: match.end, selected: index === this.selected }] : []));
    }
}

export default EpubFinder;
