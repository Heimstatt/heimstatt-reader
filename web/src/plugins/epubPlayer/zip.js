// Reads the ZIP archive of an EPUB. The file comes from anywhere, so everything it claims is checked:
// an archive that breaks a rule is refused as a whole. No DOM, tested in test/zip.test.mjs.

export const LIMITS = {
    archive: 300 * 1024 * 1024,
    entries: 10000,
    entry: 64 * 1024 * 1024,
    total: 1024 * 1024 * 1024
};

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const END_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
// bits 0, 6 and 13 mark the kinds of encryption
const ENCRYPTED = 0x2041;

export class ZipError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ZipError';
    }
}

function fail(message) {
    throw new ZipError(message);
}

/** Older browsers cannot unpack the files, the built-in reader has to be used there. */
export function canUnzip() {
    try {
        return Boolean(new DecompressionStream('deflate-raw'));
    } catch {
        return false;
    }
}

/** Only plain relative paths, nothing that could name a place outside of the book. */
export function isSafePath(path) {
    // eslint-disable-next-line no-control-regex
    if (!path || path.length > 1024 || /[\\\u0000-\u001f\u007f:]/.test(path)) return false;
    return path.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

async function inflate(data, size) {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const result = new Uint8Array(size);
    let length = 0;

    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            // the size in the archive is a claim, stop as soon as there is more
            if (length + value.length > size) fail('file is larger than declared');
            result.set(value, length);
            length += value.length;
        }
    } catch (err) {
        reader.cancel().catch(() => { /* the stream has failed already */ });
        if (err instanceof ZipError) throw err;
        fail('damaged file');
    }

    if (length !== size) fail('file is smaller than declared');
    return result;
}

export class Zip {
    /** @param {ArrayBuffer} buffer */
    constructor(buffer, limits = LIMITS) {
        if (buffer.byteLength > limits.archive) fail('archive is too large');

        this.bytes = new Uint8Array(buffer);
        this.view = new DataView(buffer);
        this.entries = new Map();
        this.readDirectory(limits);
    }

    findEnd() {
        const { view } = this;
        const last = view.byteLength - END_SIZE;
        for (let at = last; at >= Math.max(0, last - MAX_COMMENT); at--) {
            if (view.getUint32(at, true) === END && at + END_SIZE + view.getUint16(at + 20, true) === view.byteLength) return at;
        }
        return fail('not a ZIP archive');
    }

    readDirectory(limits) {
        const { view, bytes } = this;
        const end = this.findEnd();
        const count = view.getUint16(end + 10, true);
        const size = view.getUint32(end + 12, true);
        let at = view.getUint32(end + 16, true);

        // the markers of split and ZIP64 archives, no book needs them
        if (view.getUint16(end + 4, true) || view.getUint16(end + 8, true) !== count || count === 0xffff) fail('unsupported archive');
        if (count > limits.entries) fail('too many files');
        if (at + size > end) fail('damaged directory');

        const decoder = new TextDecoder('utf-8', { fatal: true });
        const directoryEnd = at + size;
        let total = 0;

        for (let i = 0; i < count; i++) {
            if (at + CENTRAL_SIZE > directoryEnd || view.getUint32(at, true) !== CENTRAL) fail('damaged directory');

            const nameLength = view.getUint16(at + 28, true);
            const next = at + CENTRAL_SIZE + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
            if (next > directoryEnd) fail('damaged directory');

            let name;
            try {
                name = decoder.decode(bytes.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength));
            } catch {
                fail('file name is not UTF-8');
            }

            const isDirectory = name.endsWith('/');
            const path = isDirectory ? name.slice(0, -1) : name;
            if (!isSafePath(path)) fail('unsafe file name');

            const entry = {
                method: view.getUint16(at + 10, true),
                compressed: view.getUint32(at + 20, true),
                size: view.getUint32(at + 24, true),
                offset: view.getUint32(at + 42, true),
                encrypted: Boolean(view.getUint16(at + 8, true) & ENCRYPTED)
            };
            at = next;
            if (isDirectory) continue;

            if (this.entries.has(path)) fail('file name is used twice');
            if (entry.size > limits.entry) fail('file is too large');
            total += entry.size;
            if (total > limits.total) fail('files are too large');

            this.entries.set(path, entry);
        }
    }

    has(path) {
        return this.entries.has(path);
    }

    /** @returns {Promise<Uint8Array>} */
    async read(path) {
        const { view, bytes } = this;
        const entry = this.entries.get(path);
        if (!entry) fail('file is missing');
        if (entry.encrypted) fail('file is encrypted');

        const { offset, compressed, size, method } = entry;
        if (offset + LOCAL_SIZE > view.byteLength || view.getUint32(offset, true) !== LOCAL) fail('damaged file');

        const start = offset + LOCAL_SIZE + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
        if (start + compressed > view.byteLength) fail('damaged file');
        const data = bytes.subarray(start, start + compressed);

        if (method === STORED) {
            if (compressed !== size) fail('damaged file');
            return data.slice();
        }
        if (method === DEFLATED) return inflate(data, size);
        return fail('unsupported compression');
    }
}

export default Zip;
