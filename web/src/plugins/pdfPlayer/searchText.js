// The find controller of pdf.js reads the text of all pages and keeps it until the book is closed.
// This stands between it and the document and stops at a limit, so a huge or hostile file cannot fill the memory.

export const SEARCH_LIMITS = {
    // characters, about 2500 pages full of text
    text: 5e6,
    pageText: 2e5,
    pages: 10000
};

const EMPTY = { items: [] };
// the find controller fails if it gets an answer after its document was taken away, without one its search just ends
const never = () => new Promise(() => { /* on purpose */ });

export class SearchableDocument {
    constructor(book, limits = SEARCH_LIMITS, onLimit = null) {
        this.book = book;
        this.onLimit = onLimit;
        this.limits = limits;
        this.length = 0;
        this.lastPage = 0;
        this.isLimited = false;
        this.isClosed = false;
    }

    close() {
        this.isClosed = true;
    }

    reachLimit() {
        if (this.isLimited) return;
        this.isLimited = true;
        this.onLimit?.();
    }

    /** The last page that was searched if there are more, otherwise null. */
    getLimit() {
        return this.isLimited ? this.lastPage : null;
    }

    getPage(number) {
        if (this.isClosed) return never();
        return Promise.resolve({ getTextContent: options => this.readText(number, options).catch(err => {
            // closing the document also ends the request that is running with an error
            if (this.isClosed) return never();
            throw err;
        }) });
    }

    async readText(number, options) {
        if (this.isClosed) return never();
        if (this.length >= this.limits.text || number > this.limits.pages) {
            this.reachLimit();
            return EMPTY;
        }
        this.lastPage = number;

        const page = await this.book.getPage(number);
        const reader = page.streamTextContent(options).getReader();
        const items = [];
        const budget = Math.min(this.limits.pageText, this.limits.text - this.length);
        let length = 0;
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const item of value.items) {
                if (length >= budget) break;
                // a single part may be larger than what is left
                const str = item.str?.slice(0, budget - length);
                items.push(str === item.str ? item : { ...item, str });
                length += str?.length || 0;
            }
            if (this.isClosed || length >= budget) {
                // the rest of the page is not read
                reader.cancel(new Error('search limit')).catch(() => { /* the document was closed */ });
                if (!this.isClosed) this.reachLimit();
                break;
            }
        }
        if (this.isClosed) return never();
        this.length += length;
        return { items };
    }
}

/** The viewer sets the document of the find controller as well, so the limit has to be part of the controller. */
export const limitSearch = FindController => class extends FindController {
    constructor(options) {
        super(options);
        this.limitBus = options.eventBus;
    }

    setDocument(book) {
        // called twice with the same value, by the viewer and by the player
        if ((this.searchable?.book ?? null) === (book ?? null)) return;
        const closed = this.searchable;
        closed?.close();
        this.searchable = book ? new SearchableDocument(book, SEARCH_LIMITS, () => this.limitBus.dispatch('searchlimit', { source: this })) : null;
        super.setDocument(this.searchable);
        // a search that is still running asks for the next page, it would fail without a document
        if (!book) this._pdfDocument = closed;
    }

    getLimit() {
        return this.searchable?.getLimit() ?? null;
    }
};

export default SearchableDocument;
