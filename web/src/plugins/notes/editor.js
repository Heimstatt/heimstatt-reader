// The field for the note of a highlight. What was typed is never thrown away by an error or by a change of another device.

import { translate } from '../../lib/globalize';
import { createId, cutText } from './store';

// the limit of the server
const MAX_TEXT = 4000;

export class NoteEditor {
    /**
     * @param {HTMLElement} element
     * @param {NoteStore} store
     * @param {Object} options onClose()
     */
    constructor(element, store, options) {
        this.element = element;
        this.store = store;
        this.options = options;
        this.quote = element.querySelector('.readerNoteQuote');
        this.input = element.querySelector('.readerNoteInput');
        this.other = element.querySelector('.readerNoteOther');
        this.status = element.querySelector('.readerNoteStatus');
        this.saveButton = element.querySelector('.readerNoteSave');
        this.cancelButton = element.querySelector('.readerNoteCancel');
        /** Where the note belongs: { range } for selected text, { entry } for a stored highlight. */
        this.target = null;
        this.busy = false;

        this.onSave = () => this.save();
        this.onCancel = event => this.close(event);
        this.onInput = () => this.setStatus('');
        this.saveButton.addEventListener('click', this.onSave);
        this.cancelButton.addEventListener('click', this.onCancel);
        this.input.addEventListener('input', this.onInput);
    }

    destroy() {
        this.saveButton.removeEventListener('click', this.onSave);
        this.cancelButton.removeEventListener('click', this.onCancel);
        this.input.removeEventListener('input', this.onInput);
        this.hide();
    }

    isOpen() {
        return !!this.target;
    }

    open(target) {
        this.target = target;
        this.quote.textContent = (target.entry || target.range).quote;
        this.input.value = target.entry?.text || '';
        this.saved = this.getText();
        this.showOther('');
        this.setStatus('');
        this.setBusy(false);
        this.element.classList.remove('hide');
        this.input.focus({ preventScroll: true });
    }

    hide() {
        this.target = null;
        this.element.classList.add('hide');
        this.input.value = '';
        this.quote.textContent = this.other.textContent = '';
    }

    /** A note that is not saved needs a second try, a double click does not count as one. */
    close(event) {
        if (!this.target) return;
        if (this.getText() !== this.saved) {
            if (!this.isWarned) {
                this.setStatus(translate('ReaderNoteUnsaved'));
                this.isWarned = true;
                return;
            }
            if (event?.detail > 1) return;
        }
        this.hide();
        this.options.onClose();
    }

    // a text area has other line breaks in some browsers, and the server refuses halves of characters
    getText() {
        return cutText(this.input.value.replace(/\r\n?/g, '\n').trim(), Infinity);
    }

    setStatus(text) {
        this.isWarned = false;
        this.status.textContent = text;
    }

    setBusy(busy) {
        this.busy = busy;
        this.saveButton.disabled = busy;
        this.input.readOnly = busy;
    }

    showOther(text) {
        this.other.textContent = text;
        this.other.classList.toggle('hide', !text);
    }

    async save() {
        const { target } = this;
        if (this.busy || !target) return;
        const text = this.getText();
        if (text.length > MAX_TEXT) {
            this.setStatus(translate('ReaderNoteTooLong', text.length, MAX_TEXT));
            return;
        }
        this.setBusy(true);
        this.setStatus('');
        let message = '';
        let isSaved = false;
        try {
            let mayReplace = true;
            if (target.range) mayReplace = await this.create(target, text);
            isSaved = (target.entry.text || '') === text;
            if (!isSaved) {
                isSaved = mayReplace && await this.store.update(target.entry, text);
                if (!isSaved && this.target === target) message = this.onChangedElsewhere(target, text);
                isSaved ||= !message;
            }
        } catch (err) {
            console.warn('[Reader] note:', err);
            message = err.isFull ? 'ReaderNotesFull' : 'ReaderNoteNotSaved';
        }
        // closed meanwhile
        if (this.target !== target) return;
        this.setBusy(false);
        if (isSaved) {
            this.hide();
            this.options.onClose();
        } else {
            this.setStatus(translate(message));
        }
    }

    /** @returns {Promise<boolean>} false if an earlier try had stored it and another device changed it since then */
    async create(target, text) {
        // unknown entries must not look like none
        if (!this.store.entries) await this.store.load();
        target.id ??= createId();
        const known = target.tried;
        target.tried = text;
        const entry = await this.store.create({ ...target.range, ...(text && { text }) }, target.id);
        const stored = entry.text || '';
        delete target.range;
        target.entry = entry;
        if (this.target === target) this.saved = stored;
        return stored === text || stored === known;
    }

    /** Show what is stored now. The next click on save replaces exactly this state. */
    onChangedElsewhere(target, text) {
        const { type, chapter, offset, end, quote, id } = target.entry;
        const current = this.store.entries.find(entry => entry.id === id);
        this.saved = current?.text || '';
        if (this.saved === text) return '';
        this.showOther(this.saved);
        if (!current) {
            delete target.entry;
            target.range = { type, chapter, offset, end, quote };
            return 'ReaderNoteHighlightGone';
        }
        target.entry = current;
        return this.saved ? 'ReaderNoteChanged' : 'ReaderNoteRemovedElsewhere';
    }
}

export default NoteEditor;
