// The list of bookmarks and highlights, shared by both readers. Everything that comes from the server is shown as text, never as HTML.

import { translate } from '../../lib/globalize';

const comparePosition = (a, b) => (a.page ?? a.chapter) - (b.page ?? b.chapter) || (a.offset ?? 0) - (b.offset ?? 0);

export class Bookmarks {
    /**
     * @param {HTMLElement} element
     * @param {NoteStore} store
     * @param {Object} options
     * getPosition(): Promise of the entry for the current place, getIsHere(): a function that says if an entry is at the current place,
     * also later when another one is shown, getLabel(entry),
     * goTo(entry): Promise of false if the place does not exist any more, onHere(boolean), onClose(),
     * onMessage(text) for a problem while the list is closed
     * and onNote(entry) to write a note, only for a reader with highlights.
     */
    constructor(element, store, options) {
        this.element = element;
        this.store = store;
        this.options = options;
        this.list = element.querySelector('.readerBookmarksList');
        this.status = element.querySelector('.readerBookmarksStatus');
        this.toggleButton = element.querySelector('.readerBookmarksToggle');
        this.missing = new Set();
        this.busy = false;

        this.onToggleClick = () => this.toggle();
        this.toggleButton.addEventListener('click', this.onToggleClick);
        element.querySelector('.readerBookmarksClose').addEventListener('click', options.onClose);
        this.run(() => store.load());
    }

    destroy() {
        this.destroyed = true;
        this.toggleButton.removeEventListener('click', this.onToggleClick);
        this.element.querySelector('.readerBookmarksClose').removeEventListener('click', this.options.onClose);
        this.close();
        this.list.replaceChildren();
    }

    isOpen() {
        return !this.element.classList.contains('hide');
    }

    open() {
        this.warned = null;
        this.element.classList.remove('hide');
        this.render();
        this.focus();
        // another device may have added some
        this.run(() => this.store.load());
    }

    close() {
        this.element.classList.add('hide');
    }

    focus() {
        this.element.querySelector('.readerBookmarksClose').focus({ preventScroll: true });
    }

    /** One request at a time, a second tap on a slow connection does nothing. */
    run(action, failure = 'ReaderBookmarksFailed') {
        if (!this.busy) this.running = this.doRun(action, failure);
        return this.running;
    }

    async doRun(action, failure) {
        this.busy = true;
        this.warned = null;
        this.setStatus('');
        this.render();
        try {
            await action();
        } catch (err) {
            console.warn('[Reader] bookmarks:', err);
            this.setStatus(translate(err.isFull ? 'ReaderBookmarksFull' : failure));
        }
        this.busy = false;
        if (!this.destroyed) this.render();
    }

    setStatus(text) {
        if (!this.destroyed) this.status.textContent = text;
    }

    getHere() {
        const isHere = this.options.getIsHere();
        return this.getSorted().filter(entry => entry.type === 'bookmark' && isHere(entry));
    }

    getSorted() {
        return (this.store.entries || []).filter(({ type }) => type === 'bookmark' || type === 'highlight').sort(comparePosition);
    }

    /** The reader shows another place. */
    update() {
        this.options.onHere(this.getHere().length > 0);
    }

    toggle() {
        if (!this.store.entries) return this.run(() => this.store.load());
        return this.change(this.getHere(), () => this.options.getPosition());
    }

    /** Remove these bookmarks, without any set a new one. */
    change(here, getPosition) {
        return this.run(async () => {
            if (!here.length) {
                await this.store.create(await getPosition());
                return;
            }
            for (const entry of here) await this.remove(entry);
        }, 'ReaderBookmarksNotSaved');
    }

    /** The button in the controls: works while the list is closed, for the place that is shown now. */
    async toggleHere() {
        if (this.toggling) return;
        this.toggling = true;
        const ids = this.getHere().map(({ id }) => id);
        // the page may be turned before the answer arrives
        const isHere = this.options.getIsHere();
        const position = ids.length ? null : this.options.getPosition();
        position?.catch(() => { /* reported below */ });

        // the first tap can be faster than the list from the server
        const isKnown = !!this.store.entries;
        await this.running;
        if (!this.store.entries) await this.run(() => this.store.load());
        if (this.store.entries && !this.destroyed) {
            const here = this.store.entries.filter(({ id }) => ids.includes(id));
            // the icon could not show yet that there is one, it must not be removed unseen
            const isSet = !isKnown && this.store.entries.some(entry => entry.type === 'bookmark' && isHere(entry));
            if (!isSet && here.length === ids.length) await this.change(here, () => position);
        }
        this.toggling = false;
        if (!this.destroyed && this.status.textContent) this.options.onMessage(this.status.textContent);
    }

    async remove(entry) {
        if (!await this.store.remove(entry)) this.setStatus(translate('ReaderBookmarksChanged'));
    }

    async goTo(entry) {
        const found = await this.options.goTo(entry).catch(() => false);
        if (this.destroyed || found) return;
        this.missing.add(entry.id);
        this.render();
    }

    render() {
        const known = !!this.store.entries;
        const here = this.getHere().length > 0;
        this.options.onHere(here);
        if (!this.isOpen()) return;

        this.toggleButton.textContent = translate(!known ? 'ReaderBookmarksRetry' : here ? 'ReaderBookmarkRemoveHere' : 'ReaderBookmarkAdd');
        this.toggleButton.disabled = this.busy;
        const entries = this.getSorted();
        const focused = this.list.contains(document.activeElement);
        this.list.replaceChildren(...entries.map(entry => this.createRow(entry)));
        if (known && !entries.length) this.list.textContent = translate(this.options.onNote ? 'ReaderNotesEmpty' : 'ReaderBookmarksEmpty');
        // the button that had the focus is gone
        if (focused) this.focus();
    }

    createRow(entry) {
        const isHighlight = entry.type === 'highlight';
        const row = document.createElement('div');
        row.className = 'readerBookmark';
        row.classList.toggle('highlight', isHighlight);
        row.classList.toggle('current', this.options.getIsHere()(entry));

        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'readerBookmarkOpen';
        const label = document.createElement('div');
        label.textContent = this.options.getLabel(entry);
        open.append(label);
        const detail = this.missing.has(entry.id) ? translate('ReaderBookmarkMissing') : entry.quote;
        if (detail) {
            const text = document.createElement('div');
            text.className = 'readerBookmarkQuote';
            text.dir = 'auto';
            text.textContent = detail;
            open.append(text);
        }
        if (entry.text) {
            const note = document.createElement('div');
            note.className = 'readerBookmarkNote';
            note.dir = 'auto';
            note.textContent = entry.text;
            open.append(note);
        }
        open.addEventListener('click', () => this.goTo(entry));

        row.append(open);
        if (isHighlight && this.options.onNote) {
            row.append(this.createButton('edit', entry.text ? 'ReaderNoteEdit' : 'ReaderNoteAdd', () => this.options.onNote(entry)));
        }
        row.append(this.createButton('delete', isHighlight ? 'ReaderHighlightRemove' : 'ReaderBookmarkRemove', event => this.onRemoveClick(entry, event)));
        return row;
    }

    createButton(name, title, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `paper-icon-button-light autoSize readerBookmark${name === 'edit' ? 'Edit' : 'Remove'}`;
        button.title = translate(title);
        button.disabled = this.busy;
        const icon = document.createElement('span');
        icon.className = `material-icons ${name}`;
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon);
        button.addEventListener('click', onClick);
        return button;
    }

    onRemoveClick(entry, event) {
        // the note would be lost with it, a double click does not count as an answer
        if (entry.text) {
            if (this.warned !== entry.id) {
                this.warned = entry.id;
                this.setStatus(translate('ReaderNoteRemoveAgain'));
                return;
            }
            if (event.detail > 1) return;
        }
        this.run(() => this.remove(entry), 'ReaderBookmarksNotSaved');
    }
}

export default Bookmarks;
