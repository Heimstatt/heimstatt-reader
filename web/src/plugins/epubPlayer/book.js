// Structure of an EPUB: reading order, table of contents and the content of its chapters.

import { BookError, buildModel, resolvePath } from './model';

const MAX_XML = 16 * 1024 * 1024;
const MAX_CHAPTERS = 5000;
const MAX_CONTENTS = 5000;
// fonts may be obfuscated, they are not used. Everything else is copy protection
const FONT_OBFUSCATION = ['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'];

const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const trimmed = node => (node?.textContent || '').replace(/\s+/g, ' ').trim();

export function decodeText(bytes) {
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    const start = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
    const encoding = /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(start)?.[1] || 'utf-8';
    try {
        return new TextDecoder(encoding).decode(bytes);
    } catch {
        return new TextDecoder().decode(bytes);
    }
}

/** Documents made by DOMParser are inert: no scripts, no requests. */
function parse(text, allowHtml) {
    // own entities are only good for making a small file huge
    if (/<!ENTITY/i.test(text)) throw new BookError('document defines entities');
    const xml = new DOMParser().parseFromString(text, 'application/xhtml+xml');
    if (!xml.getElementsByTagName('parsererror').length) return xml;
    if (!allowHtml) throw new BookError('damaged document');
    return new DOMParser().parseFromString(text, 'text/html');
}

/** Type of an image by its content. SVG is not supported, it could contain scripts. */
export function imageType(b) {
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
    return null;
}

export class Book {
    static async open(zip) {
        const book = new Book(zip);
        await book.load();
        return book;
    }

    constructor(zip) {
        this.zip = zip;
        this.title = '';
        this.language = '';
        this.rtl = false;
        /** paths in reading order */
        this.chapters = [];
        /** { title, path, fragment, level } */
        this.contents = [];
    }

    async readXml(path, allowHtml = false) {
        const bytes = await this.zip.read(path);
        if (bytes.length > MAX_XML) throw new BookError('document is too large');
        return parse(decodeText(bytes), allowHtml);
    }

    async load() {
        await this.checkProtection();

        const container = await this.readXml('META-INF/container.xml');
        const packagePath = elements(container, 'rootfile')[0]?.getAttribute('full-path');
        if (!packagePath) throw new BookError('book has no content');
        const pkg = await this.readXml(packagePath);

        this.title = trimmed(elements(pkg, 'title')[0]);
        const language = trimmed(elements(pkg, 'language')[0]);
        this.language = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language) ? language : '';
        const fixed = elements(pkg, 'meta').some(m =>
            (m.getAttribute('property') === 'rendition:layout' && trimmed(m) === 'pre-paginated') ||
            (m.getAttribute('name') === 'fixed-layout' && m.getAttribute('content') === 'true'));
        if (fixed) throw new BookError('fixed layout');

        const manifest = new Map();
        for (const item of elements(pkg, 'item')) {
            const path = resolvePath(packagePath, item.getAttribute('href') || '');
            if (path) manifest.set(item.getAttribute('id'), { path, type: item.getAttribute('media-type'), properties: (item.getAttribute('properties') || '').split(/\s+/) });
        }

        const spine = elements(pkg, 'spine')[0];
        this.rtl = spine?.getAttribute('page-progression-direction') === 'rtl';
        for (const ref of spine ? elements(spine, 'itemref') : []) {
            const item = manifest.get(ref.getAttribute('idref'));
            if (!item || !this.zip.has(item.path) || !/html/i.test(item.type || '') || this.chapters.includes(item.path)) continue;
            this.chapters.push(item.path);
            if (this.chapters.length > MAX_CHAPTERS) throw new BookError('too many chapters');
        }
        if (!this.chapters.length) throw new BookError('book has no content');

        const nav = Array.from(manifest.values()).find(i => i.properties.includes('nav'));
        const ncx = manifest.get(spine.getAttribute('toc')) || Array.from(manifest.values()).find(i => i.type === 'application/x-dtbncx+xml');
        try {
            if (nav) this.readNav(await this.readXml(nav.path, true), nav.path);
            if (!this.contents.length && ncx) this.readNcx(await this.readXml(ncx.path), ncx.path);
        } catch (err) {
            // the book can be read without it
            console.warn('[EpubPlayer] failed to read the table of contents', err);
        }
    }

    async checkProtection() {
        if (!this.zip.has('META-INF/encryption.xml')) return;
        const doc = await this.readXml('META-INF/encryption.xml');
        const isProtected = elements(doc, 'EncryptedData').some(data => {
            const method = Array.from(data.children).find(e => e.localName === 'EncryptionMethod');
            return !FONT_OBFUSCATION.includes(method?.getAttribute('Algorithm'));
        });
        if (isProtected) throw new BookError('copy protection');
    }

    addContents(title, base, href, level) {
        const path = href ? resolvePath(base, href) : null;
        if (!title || !this.chapters.includes(path) || this.contents.length >= MAX_CONTENTS) return;
        const at = href.indexOf('#');
        let fragment = '';
        try {
            fragment = at < 0 ? '' : decodeURIComponent(href.slice(at + 1));
        } catch { /* the start of the chapter will do */ }
        this.contents.push({ title: title.slice(0, 500), path, fragment, level: Math.min(level, 8) });
    }

    readNav(doc, base) {
        const isContents = nav => (nav.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || nav.getAttribute('epub:type') || '').split(/\s+/).includes('toc');
        const nav = elements(doc, 'nav').find(isContents);
        for (const link of nav ? elements(nav, 'a') : []) {
            let level = -1;
            for (let e = link; e && e !== nav; e = e.parentElement) {
                if (e.localName === 'ol') level++;
            }
            this.addContents(trimmed(link), base, link.getAttribute('href'), Math.max(level, 0));
        }
    }

    readNcx(doc, base) {
        for (const point of elements(doc, 'navPoint')) {
            let level = 0;
            for (let e = point.parentElement; e; e = e.parentElement) {
                if (e.localName === 'navPoint') level++;
            }
            const child = name => Array.from(point.children).find(e => e.localName === name);
            this.addContents(trimmed(child('navLabel')), base, child('content')?.getAttribute('src'), level);
        }
    }

    async readChapter(path) {
        const doc = await this.readXml(path, true);
        const body = doc.body || elements(doc, 'body')[0];
        return body ? buildModel(body, path) : [];
    }

    /** @returns {Promise<Blob|null>} null for anything but a bitmap */
    async readImage(path) {
        if (!this.zip.has(path)) return null;
        const bytes = await this.zip.read(path);
        const type = imageType(bytes);
        return type ? new Blob([bytes], { type }) : null;
    }
}

export default Book;
