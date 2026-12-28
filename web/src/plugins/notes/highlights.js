// The bar for selected text or a highlight that was tapped, the same for PDF and EPUB.
// The players find the text of a selection and the places to color.

import { translate } from '../../lib/globalize';

// the limits of the server
export const MAX_QUOTE = 1000;
export const MAX_LENGTH = 20000;

export class Highlights {
    /**
     * @param {HTMLElement} element
     * @param {NoteStore} store
     * @param {Object} options onNote(target) to write a note, onOpen() and onClose() of the bar.
     */
    constructor(element, store, options) {
        this.element = element;
        this.store = store;
        this.options = options;
        this.button = element.querySelector('.readerSelectionAction');
        this.noteButton = element.querySelector('.readerSelectionNote');
        this.note = element.querySelector('.readerSelectionText');
        this.status = element.querySelector('.readerSelectionStatus');
        /** What the button is for: { range } for selected text, { entry } for a highlight. */
        this.target = null;
        this.request = 0;
        this.busy = false;

        this.onClick = event => this.run(event);
        this.onNoteClick = () => this.openNote();
        this.button.addEventListener('click', this.onClick);
        this.noteButton.addEventListener('click', this.onNoteClick);
    }

    destroy() {
        this.destroyed = true;
        this.button.removeEventListener('click', this.onClick);
        this.noteButton.removeEventListener('click', this.onNoteClick);
        this.hide();
    }

    isOpen() {
        return !this.element.classList.contains('hide');
    }

    show(target, text, problem = '') {
        const note = target.entry?.text || '';
        this.target = target;
        this.isWarned = false;
        this.button.textContent = text;
        this.noteButton.textContent = translate(note ? 'ReaderNoteEdit' : 'ReaderNoteAdd');
        for (const button of [this.button, this.noteButton]) button.classList.toggle('hide', !!problem);
        this.note.textContent = note;
        this.note.classList.toggle('hide', !note);
        this.status.textContent = problem && translate(problem);
        this.element.classList.remove('hide');
        this.options.onOpen();
    }

    hide() {
        this.request++;
        this.target = null;
        this.element.classList.add('hide');
        this.note.textContent = '';
    }

    /** Whether selected text is still on the page that is shown. */
    isCurrent() {
        return true;
    }

    openNote() {
        const { target } = this;
        if (this.busy || !target) return;
        if (target.range && !this.isCurrent(target.range)) {
            this.close();
            return;
        }
        this.hide();
        this.options.onNote(target);
    }

    close() {
        this.hide();
        this.options.onClose();
    }

    /**
     * Text was selected, or nothing is selected any more.
     * @param {Function|null} readRange Promise of the entry to create and the text that says why this is not possible, or of null.
     */
    async offer(readRange) {
        // the selection ends when the button takes the focus in some browsers
        if (this.busy) return;
        const request = ++this.request;
        if (!readRange) {
            if (this.target?.range) this.hide();
            return;
        }
        const found = await readRange();
        if (this.destroyed || request !== this.request) return;
        if (found && this.isCurrent(found.range)) this.show({ range: found.range }, translate('ReaderHighlight'), found.problem);
        else this.hide();
    }

    /** A highlight was tapped. */
    pick(entry) {
        if (!this.busy) this.show({ entry }, translate('ReaderHighlightRemove'));
    }

    async run(event) {
        const { target } = this;
        if (this.busy || !target) return;
        if (target.range && !this.isCurrent(target.range)) {
            this.close();
            return;
        }
        // the note would be lost with it, a double click does not count as an answer
        if (target.entry?.text) {
            if (!this.isWarned) {
                this.isWarned = true;
                this.button.textContent = translate('ReaderHighlightRemoveWithNote');
                return;
            }
            if (event?.detail > 1) return;
        }
        this.busy = true;
        this.button.disabled = this.noteButton.disabled = true;
        this.status.textContent = '';
        let message = '';
        let changed = null;
        try {
            if (target.range) {
                // unknown entries must not look like none
                if (!this.store.entries) await this.store.load();
                await this.store.create(target.range);
            } else if (!await this.store.remove(target.entry)) {
                message = 'ReaderBookmarksChanged';
                changed = this.store.entries.find(({ id }) => id === target.entry.id);
            }
        } catch (err) {
            console.warn('[Reader] highlights:', err);
            message = err.isFull ? 'ReaderHighlightsFull' : 'ReaderBookmarksNotSaved';
        }
        this.busy = false;
        this.button.disabled = this.noteButton.disabled = false;
        // another page or chapter may have been opened meanwhile
        if (this.destroyed || this.target !== target) return;
        if (changed) this.pick(changed);
        if (message) this.status.textContent = translate(message);
        else this.close();
    }
}

export default Highlights;
