// Highlights in a chapter: the text of a selection and the places to color.
// The frame only reports numbers, the text always comes from the model of the chapter.

import Highlights, { MAX_LENGTH, MAX_QUOTE } from '../notes/highlights';
import { cutText } from '../notes/store';
import { locateRange, textFrom, trimRange } from './model';

export class EpubHighlights extends Highlights {
    /** Like Highlights, with two more options: readChapter(index): Promise of a model, onMarks() after the places changed. */
    constructor(element, store, options) {
        super(element, store, options);
        this.chapter = -1;
        this.places = [];
    }

    /** Text was selected in the frame, or nothing is selected any more. */
    select(chapter, start, end) {
        return this.offer(start === end ? null : async () => {
            const model = await this.options.readChapter(chapter).catch(() => null);
            const range = model && trimRange(model, start, end);
            if (!range) return null;
            const quote = cutText(textFrom(model, range.start, MAX_QUOTE, range.end), MAX_QUOTE);
            return { range: { type: 'highlight', chapter, offset: range.start, end: range.end, quote }, problem: range.end - range.start > MAX_LENGTH ? 'ReaderHighlightTooLong' : '' };
        });
    }

    /** Find the places of the highlights in this chapter, after the chapter or the entries changed. */
    async update(chapter = this.chapter) {
        if (chapter !== this.chapter) this.places = [];
        this.chapter = chapter;
        const { entries } = this.store;
        const own = (entries || []).filter(entry => entry.type === 'highlight' && entry.chapter === chapter);
        const model = own.length ? await this.options.readChapter(chapter).catch(() => null) : null;
        // a later call has the newer state
        if (this.destroyed || chapter !== this.chapter || entries !== this.store.entries) return;
        this.places = model ? own.map(entry => ({ entry, ...locateRange(model, entry) })).filter(({ end }) => end) : [];
        this.options.onMarks();
    }
}

export default EpubHighlights;
