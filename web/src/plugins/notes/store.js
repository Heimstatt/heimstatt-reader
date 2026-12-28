// The notes of a book on the server. Every entry has a revision, a change only succeeds if nobody else changed the entry before.

/** crypto.randomUUID only exists on secure pages, many servers are used without HTTPS at home. */
export function createId(random = crypto.getRandomValues(new Uint8Array(16))) {
    random[6] = (random[6] & 0x0f) | 0x40;
    random[8] = (random[8] & 0x3f) | 0x80;
    const hex = Array.from(random, b => b.toString(16).padStart(2, '0')).join('');
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** Cut a text to a length. Halves of a character, from the cut or from a damaged book, are refused by the server. */
export const cutText = (text, max) => text.slice(0, max).replace(/\p{Surrogate}/gu, '');

export class NotesError extends Error {
    constructor(status, reason) {
        super(`notes: ${status} ${reason || ''}`);
        this.isFull = reason === 'book-full' || reason === 'user-full';
    }
}

export class NoteStore {
    constructor({ url, headers }, fetcher = (...args) => fetch(...args)) {
        this.url = url;
        this.headers = headers;
        this.fetch = fetcher;
        /** Null until the entries were read once: unknown is not the same as empty. */
        this.entries = null;
        /** Called after the entries changed. */
        this.onChange = () => { /* set by the reader */ };
        this.last = Promise.resolve();
    }

    /** One after the other: a list that was read before an entry was created would hide it. */
    queue(action) {
        const result = this.last.then(action);
        this.last = result.catch(() => { /* handled by the caller */ });
        return result;
    }

    setEntries(entries) {
        this.entries = entries;
        this.onChange();
    }

    async request(method, id, { headers, body } = {}) {
        const response = await this.fetch(id ? `${this.url}/${id}` : this.url, {
            method,
            headers: { ...this.headers, ...headers, ...(body && { 'Content-Type': 'application/json' }) },
            body: body && JSON.stringify(body)
        });
        const data = await response.json().catch(() => null);
        return { status: response.status, data };
    }

    load() {
        return this.queue(() => this.doLoad());
    }

    async doLoad() {
        const { status, data } = await this.request('GET');
        if (status !== 200 || !Array.isArray(data?.entries)) throw new NotesError(status, data?.error);
        this.setEntries(data.entries);
    }

    /**
     * @param {string} [id] The same one for a second try: if only the answer was lost, the entry exists already.
     * @returns {Promise<Object>} the stored entry, after a second try it can be the one of the first
     */
    create(entry, id = createId()) {
        return this.queue(() => this.doCreate(entry, id));
    }

    async doCreate(entry, id) {
        const { status, data } = await this.request('PUT', id, { headers: { 'If-None-Match': '*' }, body: entry });
        const isStored = status === 200 || (status === 412 && data?.error === 'conflict');
        if (!isStored || !data?.entry) throw new NotesError(status, data?.error);
        this.replace(id, data.entry);
        return data.entry;
    }

    /**
     * Change the note of a highlight, an empty text removes it.
     * @returns {Promise<boolean>} false if the entry was changed or removed elsewhere, the entries show the new state then.
     */
    update(entry, text) {
        return this.queue(() => this.doUpdate(entry, text));
    }

    async doUpdate({ id, revision, type, page, chapter, offset, end, quote }, text) {
        const body = { type, page, chapter, offset, end, quote, ...(text && { text }) };
        const { status, data } = await this.request('PUT', id, { headers: { 'If-Match': `"${revision}"` }, body });
        if (status === 412 && data?.error === 'conflict') {
            this.replace(id, data.entry || null);
            return false;
        }
        if (status !== 200 || !data?.entry) throw new NotesError(status, data?.error);
        this.replace(id, data.entry);
        return true;
    }

    /** @returns {Promise<boolean>} false if the entry was changed elsewhere, it is kept and shows the new state then. */
    remove(entry) {
        return this.queue(() => this.doRemove(entry));
    }

    async doRemove({ id, revision }) {
        const { status, data } = await this.request('DELETE', id, { headers: { 'If-Match': `"${revision}"` } });
        if (status === 412 && data?.entry) {
            this.replace(id, data.entry);
            return false;
        }
        if (status !== 200) throw new NotesError(status, data?.error);
        this.replace(id, null);
        return true;
    }

    replace(id, entry) {
        const others = (this.entries || []).filter(e => e.id !== id);
        this.setEntries(entry ? [...others, entry] : others);
    }
}

export default NoteStore;
