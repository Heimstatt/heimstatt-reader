import { PluginType } from 'constants/pluginType';

import { host } from '../../host';
import { getLibraryApi } from '@jellyfin/sdk/lib/utils/api/library-api';
import { getNotesAddress } from '../../shim/library-api';
import loading from '../../components/loading/loading';
import keyboardnavigation from '../../scripts/keyboardNavigation';
import dialogHelper from '../../components/dialogHelper/dialogHelper';
import { ServerConnections } from 'lib/jellyfin-apiclient';
import { translate, translateHtml } from '../../lib/globalize';
import screenSaverManager from 'scripts/screensavermanager';
import * as userSettings from '../../scripts/settings/userSettings';
import Events from '../../utils/events.ts';
import { renderComponent } from '../../utils/reactUtils';
import { getTapAction } from '../pdfPlayer/gestures';
import Bookmarks from '../notes/bookmarks';
import NoteEditor from '../notes/editor';
import NoteStore, { cutText } from '../notes/store';
import showToast from '../notes/toast';
import showMessage from '../pdfPlayer/message';
import PdfSearch from '../pdfPlayer/search';
import PdfSpeedReader, { DEFAULT_WPM, validWpm } from '../pdfPlayer/speedReader';
import { itemsToText, textToWords } from '../pdfPlayer/speedText';
import { PdfOsdState as OsdState } from '../pdfPlayer/PdfOsd';
import Book from './book';
import EpubFinder, { FindState } from './finder';
import EpubOsd from './EpubOsd';
import Highlights from './highlights';
import { BookError, externalUrl, locateRange, locateText, modelImages, modelLength, modelToText, offsetOfId, textFrom } from './model';
import Zip, { canUnzip, LIMITS, ZipError } from './zip';
import frameCode from 'frame-code';
import frameStyles from './frame.css';

import html from './template.html';
import '../pdfPlayer/style.scss';

const SETTINGS_KEY = 'epubPlayer';
const MODES = ['flip', 'scroll'];
const THEMES = ['dark', 'sepia', 'light'];
const MIN_FONT = 60;
const MAX_FONT = 300;
const FONT_STEP = 1.1;
const PROGRESS_DELAY = 1000;
const MAX_IMAGES = 48 * 1024 * 1024;
const KEEP_CHAPTERS = 3;
// text stored with a bookmark
const QUOTE_LENGTH = 120;
// closing the dialog goes back in the history, the next one must not be opened before that
const HANDOVER_DELAY = 400;
// the position is stored in steps this small, see currentTime()
const STEPS = 1e7;

// books the reader cannot show, they are opened with the built-in reader
const refused = new Set();

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const nextValue = (values, value) => values[(values.indexOf(value) + 1) % values.length];
const isCount = value => Number.isSafeInteger(value) && value >= 0;

function loadSettings() {
    let settings = {};
    try {
        settings = JSON.parse(userSettings.get(SETTINGS_KEY, false) || '{}') || {};
    } catch (err) {
        console.warn('[EpubPlayer] invalid settings', err);
    }
    return {
        mode: MODES.includes(settings.mode) ? settings.mode : MODES[0],
        theme: THEMES.includes(settings.theme) ? settings.theme : THEMES[0],
        fontSize: Number.isFinite(settings.fontSize) ? clamp(settings.fontSize, MIN_FONT, MAX_FONT) : 110,
        wpm: validWpm(settings.wpm ?? DEFAULT_WPM)
    };
}

function toDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

/**
 * The page of the frame. Its scripts run with an origin of their own (sandbox without allow-same-origin), only the
 * code with the nonce is executed and nothing can be loaded. Nothing of the book is part of this page.
 */
function framePage() {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'`;
    return `<!DOCTYPE html><html class="loading"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">`
        + `<style nonce="${nonce}">${frameStyles}</style></head><body><div id="view"><button type="button" hidden></button><div id="marks"></div><div id="content"></div><button type="button" hidden></button></div>`
        + `<script nonce="${nonce}">${frameCode}</script></body></html>`;
}

export class EpubPlayer {
    constructor() {
        this.name = 'EPUB Player';
        this.type = PluginType.MediaPlayer;
        this.id = 'epubplayer';
        this.priority = 1;

        for (const name of ['onDialogClosed', 'onWindowKeyDown', 'onMessage', 'next', 'previous', 'toggleMode', 'toggleTheme', 'increaseFontSize',
            'decreaseFontSize', 'openContents', 'closeContents', 'closeLink', 'openSearch', 'closeSearch', 'openSpeedReader', 'closeSpeedReader', 'openBookmarks', 'closeBookmarks', 'toggleBookmark', 'seek']) {
            this[name] = this[name].bind(this);
        }
    }

    async play(options) {
        const item = options.items[0];
        this.item = item;
        this.streamInfo = { started: true, ended: false, item, mediaSource: { Id: item.Id } };
        this.settings = loadSettings();
        // the same scale as the built-in reader, so the position survives a change of the reader
        this.progress = clamp((options.startPositionTicks || 0) / STEPS, 0, 1);
        this.session = {};
        this.loaded = false;
        this.request = 0;
        this.cache = new Map();
        this.visible = null;
        this.osdState = new OsdState({ ...this.settings, progress: this.progress, hasText: false });

        screenSaverManager.block();
        loading.show();
        this.createMediaElement(item);
        this.bindEvents();

        const { session } = this;
        try {
            await this.load(item, session);
        } catch (err) {
            if (session !== this.session) return;
            if (!(err instanceof BookError || err instanceof ZipError)) {
                console.error('[EpubPlayer] failed to load the book', err);
                loading.hide();
                showMessage(this.mediaElement, translate('EpubReaderFailed'));
                throw err;
            }
            console.warn('[EpubPlayer] using the built-in reader:', err.message);
            refused.add(item.Id);
            // the playback manager has to see the start of this player before its end
            setTimeout(() => {
                if (session !== this.session) return;
                this.stop();
                setTimeout(() => host.playbackManager.play({ items: [item], startPositionTicks: options.startPositionTicks || 0 }), HANDOVER_DELAY);
            }, 0);
        }
    }

    async load(item, session) {
        const api = ServerConnections.getApi(item.ServerId);
        // the access token is sent as a header, in the URL it would end up in the logs of servers and proxies
        const { url, headers } = getLibraryApi(api).getDownload({ itemId: item.Id });
        this.currentSrc = () => url;
        this.abort = new AbortController();
        const ready = this.createFrame();
        const response = await fetch(url, { headers, signal: this.abort.signal });
        if (!response.ok) throw new Error(`download failed: ${response.status}`);
        if (Number(response.headers.get('Content-Length')) > LIMITS.archive) throw new ZipError('archive is too large');

        const zip = new Zip(await response.arrayBuffer());
        const book = await Book.open(zip);
        if (session !== this.session) return;
        this.book = book;
        // the size of the files is known without reading them and good enough to tell how far a chapter is
        const sizes = book.chapters.map(path => zip.entries.get(path).size || 1);
        this.total = sizes.reduce((sum, size) => sum + size, 0);
        this.sizes = sizes;
        this.lengths = new Map();
        this.before = sizes.map((_, i) => sizes.slice(0, i).reduce((sum, size) => sum + size, 0));

        await ready;
        if (session !== this.session) return;
        this.setUpContents();
        this.setUpSearch();
        this.setUpSpeedReader();
        const store = new NoteStore(getNotesAddress(api, item.Id));
        this.setUpHighlights(store);
        this.setUpBookmarks(store);
        this.send({ type: 'settings', settings: this.frameSettings() });

        await this.showFirst();
        if (session !== this.session) return;
        this.loaded = true;
        this.mediaElement.querySelector('.epubPlayerStage').focus({ preventScroll: true });
        loading.hide();
    }

    /** Open the stored position. A book whose first chapters are damaged can still be read. */
    async showFirst() {
        const { chapter, fraction } = this.locate(this.progress);
        const model = await this.readChapter(chapter).catch(() => null);
        const position = this.progress >= 1 ? { end: true } : { offset: model ? Math.ceil(fraction * modelLength(model)) : 0 };
        await this.showChapter(chapter, position, 1);
    }

    createMediaElement(item) {
        const elem = dialogHelper.createDialog();
        elem.id = 'epubPlayer';
        elem.innerHTML = translateHtml(html);
        dialogHelper.open(elem);
        this.mediaElement = elem;
        this.osdRef = { current: null };
        this.unmountBookOsd = renderComponent(EpubOsd, {
            item,
            state: this.osdState,
            osdRef: this.osdRef,
            onExit: this.onDialogClosed,
            onPrevious: this.previous,
            onNext: this.next,
            onToggleFullscreen: () => { /* the frame notices the new size */ },
            onToggleMode: this.toggleMode,
            onToggleTheme: this.toggleTheme,
            onDecreaseFontSize: this.decreaseFontSize,
            onIncreaseFontSize: this.increaseFontSize,
            onOpenContents: this.openContents,
            onOpenSearch: this.openSearch,
            onOpenSpeedReader: this.openSpeedReader,
            onToggleBookmark: this.toggleBookmark,
            onSeek: this.seek
        }, elem.querySelector('.pdfPlayerOsd'));
    }

    createFrame() {
        const frame = document.createElement('iframe');
        // never add allow-same-origin: a script in the frame could reach the session of Jellyfin then
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.title = this.item.Name || 'EPUB';
        frame.srcdoc = framePage();
        this.frame = frame;
        const ready = new Promise(resolve => {
            this.onReady = resolve;
        });
        window.addEventListener('message', this.onMessage);
        this.mediaElement.querySelector('.epubPlayerStage').append(frame);
        return ready;
    }

    stop() {
        if (!this.mediaElement) return;
        this.unbindEvents();
        this.unmountBookOsd?.();
        this.unmountBookOsd = null;
        screenSaverManager.unblock();

        Events.trigger(this, 'stopped', [{ src: this.item }]);

        const elem = this.mediaElement;
        this.mediaElement = null;
        dialogHelper.close(elem);
        loading.hide();

        this.session = null;
        this.loaded = false;
        this.abort?.abort();
        clearTimeout(this.progressTimeout);
        window.removeEventListener('message', this.onMessage);
        this.search?.destroy();
        this.finder?.destroy();
        this.speedReader?.destroy();
        this.bookmarks?.destroy();
        this.highlights?.destroy();
        this.noteEditor?.destroy();
        this.frame?.remove();
        this.search = this.finder = this.speedReader = this.bookmarks = this.highlights = this.noteEditor = this.frame = this.book = this.visible = null;
        this.cache?.clear();
    }

    destroy() {
        // Nothing to do here
    }

    currentItem() {
        return this.item;
    }

    currentTime() {
        return this.progress * 1000;
    }

    duration() {
        return 1000;
    }

    volume() {
        return 100;
    }

    isMuted() {
        return false;
    }

    paused() {
        return false;
    }

    seekable() {
        return true;
    }

    onDialogClosed() {
        this.stop();
    }

    bindEvents() {
        this.mediaElement.addEventListener('close', this.onDialogClosed, { once: true });
        this.mediaElement.querySelector('.epubPlayerContentsClose').addEventListener('click', this.closeContents);
        for (const tab of this.mediaElement.querySelectorAll('.readerTab')) tab.addEventListener('click', () => this.openPanel(tab.dataset.panel));
        this.mediaElement.querySelector('.epubPlayerLinkCancel').addEventListener('click', this.closeLink);
        // after the browser has followed the link
        this.mediaElement.querySelector('.epubPlayerLinkOpen').addEventListener('click', () => setTimeout(this.closeLink));
        document.addEventListener('keydown', this.onWindowKeyDown);
    }

    unbindEvents() {
        this.mediaElement?.removeEventListener('close', this.onDialogClosed);
        document.removeEventListener('keydown', this.onWindowKeyDown);
    }

    // --- chapters

    readChapter(index) {
        const cached = this.cache.get(index);
        if (cached) {
            // the chapters used last are kept
            this.cache.delete(index);
            this.cache.set(index, cached);
            return cached;
        }
        const model = this.book.readChapter(this.book.chapters[index]);
        this.cache.set(index, model);
        model.catch(() => this.cache.delete(index));
        for (const key of this.cache.keys()) {
            if (this.cache.size <= KEEP_CHAPTERS) break;
            this.cache.delete(key);
        }
        return model;
    }

    async readImages(model) {
        const images = {};
        let size = 0;
        for (const src of modelImages(model)) {
            try {
                const entry = this.book.zip.entries.get(src);
                if (!entry || size + entry.size > MAX_IMAGES) continue;
                size += entry.size;
                const blob = await this.book.readImage(src);
                if (blob) images[src] = await toDataUrl(blob);
            } catch (err) {
                console.warn('[EpubPlayer] failed to read an image', err);
            }
        }
        return images;
    }

    /** Show a chapter, empty and damaged ones are passed over in the given direction. */
    async showChapter(start, position, direction = 1) {
        const request = ++this.request;
        const { session, book } = this;
        const last = book.chapters.length - 1;

        for (let index = start; index >= 0 && index <= last; index += direction) {
            let model;
            let images;
            try {
                model = await this.readChapter(index);
                if (session !== this.session || request !== this.request) return;
                images = await this.readImages(model);
            } catch (err) {
                console.warn('[EpubPlayer] failed to read chapter', index + 1, err);
                continue;
            }
            if (session !== this.session || request !== this.request) return;
            if (!modelToText(model) && !Object.keys(images).length) continue;

            const target = index === start ? position : { end: direction < 0 };
            await new Promise(resolve => {
                this.onChapterShown = resolve;
                this.send({
                    type: 'chapter',
                    id: request,
                    model,
                    images,
                    language: book.language,
                    rtl: book.rtl,
                    first: index === 0,
                    last: index === last,
                    labels: [translate('EpubReaderPreviousChapter'), translate('EpubReaderNextChapter')],
                    position: target
                });
                this.chapter = index;
            });
            return;
        }

        // nothing to read in this direction, stay where we are
        if (!this.visible) throw new BookError('book has no content');
        this.request = this.visible.id;
    }

    // --- position

    getProgress(chapter, offset, length) {
        return (this.before[chapter] + this.sizes[chapter] * (length ? offset / length : 0)) / this.total;
    }

    locate(progress) {
        const at = progress * this.total;
        let chapter = this.before.findLastIndex ? this.before.findLastIndex(b => b <= at) : 0;
        if (!this.before.findLastIndex) {
            while (chapter + 1 < this.before.length && this.before[chapter + 1] <= at) chapter++;
        }
        chapter = clamp(chapter, 0, this.sizes.length - 1);
        return { chapter, fraction: clamp((at - this.before[chapter]) / this.sizes[chapter], 0, 1) };
    }

    onPosition({ id, start, end, length, atEnd, page, pages }) {
        if (id !== this.request || ![start, end, length, page, pages].every(isCount) || start > length || end > length) return;

        if (this.highlights && this.visible?.id !== id) this.highlights.update(this.chapter);
        // the bar belongs to the page that was shown
        if (this.visible?.id !== id || this.visible.start !== start) this.highlights?.hide();
        this.visible = { id, chapter: this.chapter, start, end, length, page, pages };
        const isLast = this.chapter === this.sizes.length - 1;
        let progress = this.getProgress(this.chapter, start, length);
        // rounded up to the next step, the position would be on the page before otherwise
        progress = atEnd === true && isLast ? 1 : Math.min(Math.ceil(progress * STEPS) / STEPS, 1);
        // pages with pictures only have no offsets
        if (!length && pages > 1 && progress < 1) progress = this.getProgress(this.chapter, page, pages);
        this.osdState.update({ progress });
        this.updateMarks();
        this.bookmarks?.update();
        this.onChapterShown?.();
        this.onChapterShown = null;

        if (progress === this.progress) return;
        this.progress = progress;
        if (!this.loaded) return;
        clearTimeout(this.progressTimeout);
        this.progressTimeout = setTimeout(() => Events.trigger(this, 'pause'), this.settings.mode === 'scroll' ? PROGRESS_DELAY : 0);
    }

    seek(progress) {
        if (!this.loaded) return;
        const { chapter, fraction } = this.locate(clamp(progress, 0, 1));
        if (progress >= 1) this.showChapter(chapter, { end: true }, -1);
        else this.readChapter(chapter).then(model => this.goTo(chapter, { offset: Math.floor(fraction * modelLength(model)) })).catch(() => this.goTo(chapter, {}));
    }

    goTo(chapter, position) {
        if (this.visible?.chapter === chapter && this.visible.id === this.request) {
            this.send({ type: 'goto', ...position });
            return Promise.resolve();
        }
        return this.showChapter(chapter, position);
    }

    turn(delta) {
        // a chapter is being opened
        if (!this.loaded || this.visible?.id !== this.request) return;
        this.send({ type: 'turn', delta });
    }

    next() {
        this.turn(1);
    }

    previous() {
        this.turn(-1);
    }

    // --- frame

    send(message) {
        // the origin of the frame is opaque and cannot be named, the message only goes to this window
        this.frame?.contentWindow?.postMessage(message, '*');
    }

    /** The frame is trusted with nothing: every value is checked, unknown messages are ignored. */
    onMessage(e) {
        if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== 'null' || typeof e.data !== 'object' || !e.data) return;
        const { data } = e;

        switch (data.type) {
            case 'ready':
                this.onReady?.();
                break;
            case 'position':
                this.onPosition(data);
                break;
            case 'edge':
                if (this.loaded && data.id === this.request && this.visible?.id === this.request && (data.delta === 1 || data.delta === -1)) {
                    this.showChapter(this.chapter + data.delta, data.delta > 0 ? { offset: 0 } : { end: true }, data.delta);
                }
                break;
            case 'tap':
                if (Number.isFinite(data.x) && Number.isFinite(data.y)) this.onTap(data.x, data.y);
                break;
            case 'selection':
                if (this.isShown(data.id) && isCount(data.start) && isCount(data.end) && data.start <= data.end && data.end <= this.visible.length) {
                    this.highlights.select(this.visible.chapter, data.start, data.end);
                }
                break;
            case 'mark':
                // a tap on areas the frame has not redrawn yet, their keys belong to an older list
                if (data.list !== this.marksList) break;
                if (this.isShown(data.id) && isCount(data.key) && this.places?.[data.key]) this.highlights.pick(this.places[data.key].entry);
                break;
            case 'pinch':
                if (Number.isFinite(data.scale) && Math.abs(data.scale - 1) > 0.05) this.changeFontSize(data.scale);
                break;
            case 'move':
                this.osdRef?.current?.show();
                break;
            case 'key':
                this.onFrameKey(data);
                break;
            case 'link': {
                const chapter = this.book?.chapters.indexOf(data.path) ?? -1;
                if (this.loaded && chapter >= 0) this.goTo(chapter, typeof data.fragment === 'string' && data.fragment ? { fragment: data.fragment } : {});
                break;
            }
            case 'external': {
                const url = typeof data.url === 'string' ? externalUrl(data.url) : null;
                if (url && this.loaded && !this.isOverlayOpen()) this.askToOpen(url);
                break;
            }
        }
    }

    /** A message of the frame does not prove a click. The page is only opened by a click on this link, outside of the frame. */
    askToOpen(url) {
        const panel = this.mediaElement.querySelector('.epubPlayerLink');
        const link = panel.querySelector('.epubPlayerLinkOpen');
        panel.querySelector('.epubPlayerLinkAddress').textContent = url;
        link.href = url;
        panel.classList.remove('hide');
        this.osdRef?.current?.hide();
        panel.querySelector('.epubPlayerLinkCancel').focus({ preventScroll: true });
    }

    isLinkOpen() {
        return !!this.mediaElement && !this.mediaElement.querySelector('.epubPlayerLink').classList.contains('hide');
    }

    closeLink() {
        const panel = this.mediaElement?.querySelector('.epubPlayerLink');
        if (!panel) return;
        panel.classList.add('hide');
        panel.querySelector('.epubPlayerLinkOpen').removeAttribute('href');
        this.focusStage();
    }

    isShown(id) {
        return this.loaded && id === this.request && this.visible?.id === id;
    }

    onTap(x, y) {
        if (!this.loaded) return;
        if (this.highlights.isOpen()) {
            this.highlights.close();
            return;
        }
        const action = this.settings.mode === 'flip' ? getTapAction(x, y) : 0;
        if (action) this.turn(this.book.rtl ? -action : action);
        else this.osdRef?.current?.toggle();
    }

    onFrameKey({ key, code, keyCode, ctrlKey, metaKey, shiftKey }) {
        // a note is closed by keys pressed in it only, never by a message of the frame
        if (typeof key !== 'string' || this.noteEditor?.isOpen()) return;
        this.onWindowKeyDown({
            key,
            code: String(code),
            keyCode: Number(keyCode),
            ctrlKey: ctrlKey === true,
            metaKey: metaKey === true,
            shiftKey: shiftKey === true,
            altKey: false,
            target: null,
            preventDefault() { /* done by the frame */ }
        });
    }

    isOverlayOpen() {
        return this.isContentsOpen() || this.isLinkOpen() || !!this.speedReader?.isOpen() || !!this.bookmarks?.isOpen() || !!this.noteEditor?.isOpen();
    }

    onWindowKeyDown(e) {
        if (!this.loaded) {
            // also closes the reader while it loads or shows that it could not
            if (e.key === 'Escape') {
                e.preventDefault();
                this.stop();
            }
            return;
        }
        if (this.noteEditor?.isOpen()) {
            // also ends the input of some languages
            if (e.key === 'Escape' && !e.isComposing) {
                e.preventDefault();
                this.noteEditor.close();
            }
            return;
        }
        const key = keyboardnavigation.getKeyName(e);
        const overlay = this.isOverlayOpen();

        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && !overlay) {
            e.preventDefault();
            this.openSearch();
            return;
        }
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (this.search?.isOpen() && !overlay && this.search.onKey(e, key)) return;
        if (e.shiftKey && e.key !== '+') return;

        if (this.isLinkOpen()) {
            if (key === 'Escape' || key === 'Backspace') {
                e.preventDefault();
                this.closeLink();
            }
            return;
        }
        if (this.isContentsOpen()) {
            if (key === 'Escape' || key === 'Backspace') {
                e.preventDefault();
                this.closeContents();
            }
            return;
        }
        if (this.bookmarks?.isOpen()) {
            if (key === 'Escape' || key === 'Backspace') {
                e.preventDefault();
                this.closeBookmarks();
            }
            return;
        }
        if (this.speedReader?.isOpen()) {
            this.speedReader.onKey(e, key);
            return;
        }
        if (key === 'Escape' && this.highlights.isOpen()) {
            e.preventDefault();
            this.highlights.close();
            return;
        }
        if (e.target?.classList?.contains('pdfPlayerSlider') && e.key !== 'Escape') return;

        const right = this.book.rtl ? this.previous : this.next;
        const left = this.book.rtl ? this.next : this.previous;
        const action = {
            '+': this.increaseFontSize,
            '=': this.increaseFontSize,
            '-': this.decreaseFontSize,
            0: () => this.changeFontSize(100 / this.settings.fontSize),
            KeyL: right,
            ArrowRight: right,
            Right: right,
            PageDown: this.next,
            KeyJ: left,
            ArrowLeft: left,
            Left: left,
            PageUp: this.previous,
            // a focused button is activated with the space key
            Space: e.target?.closest?.('button') ? null : this.next,
            Home: () => this.seek(0),
            End: () => this.seek(1),
            Escape: () => this.stop()
        };
        const run = action[e.key] || action[key];
        if (run) {
            e.preventDefault();
            run();
        }
    }

    // --- settings

    frameSettings() {
        const { mode, theme, fontSize } = this.settings;
        return { mode, theme, fontSize };
    }

    changeSettings(changes) {
        Object.assign(this.settings, changes);
        userSettings.set(SETTINGS_KEY, JSON.stringify(this.settings), false);
        this.osdState.update(this.settings);
        if (this.mediaElement) this.send({ type: 'settings', settings: this.frameSettings() });
    }

    toggleMode() {
        this.changeSettings({ mode: nextValue(MODES, this.settings.mode) });
    }

    toggleTheme() {
        this.changeSettings({ theme: nextValue(THEMES, this.settings.theme) });
    }

    changeFontSize(factor) {
        this.changeSettings({ fontSize: Math.round(clamp(this.settings.fontSize * factor, MIN_FONT, MAX_FONT)) });
    }

    increaseFontSize() {
        this.changeFontSize(FONT_STEP);
    }

    decreaseFontSize() {
        this.changeFontSize(1 / FONT_STEP);
    }

    // --- table of contents

    setUpContents() {
        const list = this.mediaElement.querySelector('.epubPlayerContentsList');
        const { contents, chapters } = this.book;
        // a book without one gets a plain list of its chapters
        const entries = contents.length ? contents : chapters.map((path, i) => ({ title: translate('EpubReaderChapter', i + 1), path, fragment: '', level: 0 }));
        list.replaceChildren(...entries.map(({ title, path, fragment, level }) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'epubPlayerContentsEntry';
            button.style.paddingInlineStart = `${1 + level * 1.2}em`;
            button.textContent = title;
            button.dataset.chapter = chapters.indexOf(path);
            button.dataset.fragment = fragment;
            button.addEventListener('click', () => {
                this.closeContents();
                this.goTo(chapters.indexOf(path), fragment ? { fragment } : {});
            });
            return button;
        }));
    }

    isContentsOpen() {
        return !!this.mediaElement && !this.mediaElement.querySelector('.epubPlayerContents').classList.contains('hide');
    }

    async openContents() {
        if (!this.loaded || !this.visible) return;
        const { session } = this;
        const { chapter, end } = this.visible;
        const model = await this.readChapter(chapter).catch(() => []);
        if (session !== this.session) return;
        // several entries may be in the same file
        const isReached = ({ dataset }) => Number(dataset.chapter) < chapter
            || (Number(dataset.chapter) === chapter && (!dataset.fragment || offsetOfId(model, dataset.fragment) < Math.max(end, 1)));
        this.osdRef?.current?.hide();
        this.mediaElement.querySelector('.epubPlayerContents').classList.remove('hide');
        const entries = Array.from(this.mediaElement.querySelectorAll('.epubPlayerContentsEntry'));
        const current = entries.filter(isReached).pop();
        for (const entry of entries) entry.classList.toggle('current', entry === current);
        (current || entries[0])?.focus();
        current?.scrollIntoView({ block: 'center' });
    }

    closeContents() {
        this.mediaElement?.querySelector('.epubPlayerContents').classList.add('hide');
        this.focusStage();
    }

    focusStage() {
        this.mediaElement?.querySelector('.epubPlayerStage').focus({ preventScroll: true });
    }

    // --- search

    setUpSearch() {
        this.finder = new EpubFinder({
            // not kept, a search reads all chapters
            readChapter: index => this.cache.get(index) || this.book.readChapter(this.book.chapters[index]),
            sizes: this.sizes,
            getPosition: () => ({ chapter: this.chapter, start: this.visible?.start ?? 0 }),
            onSelect: ({ chapter, start }) => {
                const { visible } = this;
                const shown = visible?.chapter === chapter && visible.id === this.request && start >= visible.start && start < visible.end;
                if (!shown) this.goTo(chapter, { offset: start });
                this.updateMarks();
            },
            onChange: () => this.updateMarks()
        });
        this.search = new PdfSearch(this.mediaElement.querySelector('.pdfPlayerSearch'), {
            eventBus: this.finder,
            findStates: FindState,
            unit: 'Chapter',
            getLimit: () => this.finder.limit,
            isWithoutText: () => this.finder.isWithoutText(),
            onToggle: () => this.mediaElement?.querySelector('.epubPlayerStage').classList.toggle('pdfPlayerSearching', this.search.isOpen()),
            onClose: this.closeSearch
        });
    }

    updateMarks() {
        if (!this.finder || this.visible?.id !== this.request) return;
        const { chapter } = this.visible;
        // the frame gets numbers only, a tap on a highlight comes back as its key
        this.places = this.highlights.chapter === chapter ? this.highlights.places : [];
        const marks = [...this.places.map(({ start, end }, key) => ({ start, end, key })), ...this.finder.getMarks(chapter)];
        if (!marks.length && !this.hasMarks) return;
        this.hasMarks = marks.length > 0;
        this.marksList = (this.marksList || 0) + 1;
        this.send({ type: 'marks', id: this.request, list: this.marksList, marks });
    }

    openSearch() {
        if (!this.loaded) return;
        this.osdRef?.current?.hide();
        this.search.open();
    }

    closeSearch() {
        this.search?.close();
        this.focusStage();
    }

    // --- speed reading, a chapter takes the place of a page

    setUpSpeedReader() {
        const book = {
            numPages: this.book.chapters.length,
            getPage: number => this.readChapter(number - 1).then(model => ({
                getTextContent: () => Promise.resolve({ items: this.toItems(model) })
            }))
        };
        this.speedReader = new PdfSpeedReader(this.mediaElement.querySelector('.pdfPlayerSpeed'), book, {
            wpm: this.settings.wpm,
            unit: 'Chapter',
            // the book itself follows once the speed reader is closed
            onPage: () => { /* see closeSpeedReader */ },
            onWpm: wpm => {
                this.settings.wpm = wpm;
                userSettings.set(SETTINGS_KEY, JSON.stringify(this.settings), false);
            },
            onClose: this.closeSpeedReader
        });
        this.osdState.update({ hasText: true });
    }

    toItems(model, limit) {
        return modelToText(model, limit).split('\n').map(str => ({ str, hasEOL: true }));
    }

    countWords(model, limit) {
        return textToWords(itemsToText(this.toItems(model, limit))).length;
    }

    async openSpeedReader() {
        if (!this.loaded || !this.visible) return;
        this.osdRef?.current?.hide();
        const { chapter, start, end } = this.visible;
        const { session } = this;
        const model = await this.readChapter(chapter);
        if (session !== this.session) return;

        const first = this.countWords(model, start);
        const { page, index } = this.speedReader;
        // go on with the last word if it is still on the page
        const goOn = page === chapter + 1 && index >= first && index < this.countWords(model, end);
        this.speedReader.open(chapter + 1, chapter + 1, goOn ? index : first);
    }

    closeSpeedReader() {
        const { page, index } = this.speedReader;
        this.speedReader.close();
        this.focusStage();
        if (page) this.goToWord(page - 1, index);
    }

    async goToWord(chapter, index) {
        const { session } = this;
        const model = await this.readChapter(chapter).catch(() => null);
        if (!model || session !== this.session) return;

        // the smallest offset that has the word before it
        let low = 0;
        let high = modelLength(model);
        while (low < high) {
            const middle = (low + high) >> 1;
            if (this.countWords(model, middle) > index) high = middle;
            else low = middle + 1;
        }
        const offset = Math.max(low - 1, 0);
        const { visible } = this;
        if (visible?.chapter === chapter && offset >= visible.start && offset < visible.end) return;
        this.goTo(chapter, { offset });
    }

    // --- highlights

    setUpHighlights(store) {
        this.highlights = new Highlights(this.mediaElement.querySelector('.readerSelection'), store, {
            readChapter: index => this.readChapter(index),
            onMarks: () => this.updateMarks(),
            onNote: target => this.noteEditor.open(target),
            onOpen: () => this.osdRef?.current?.hide(),
            onClose: () => {
                this.send({ type: 'deselect' });
                this.focusStage();
            }
        });
        this.noteEditor = new NoteEditor(this.mediaElement.querySelector('.readerNote'), store, {
            onClose: () => {
                this.send({ type: 'deselect' });
                if (this.bookmarks.isOpen()) this.bookmarks.focus();
                else this.focusStage();
            }
        });
        store.onChange = () => {
            this.highlights?.update();
            this.bookmarks?.render();
            this.updateTicks(store.entries);
        };
    }

    // --- bookmarks

    setUpBookmarks(store) {
        this.bookmarks = new Bookmarks(this.mediaElement.querySelector('.readerBookmarks'), store, {
            getPosition: async () => {
                const { chapter, start } = this.visible;
                const quote = cutText(textFrom(await this.readChapter(chapter), start, QUOTE_LENGTH), QUOTE_LENGTH);
                return { type: 'bookmark', chapter, offset: start, ...(quote && { quote }) };
            },
            getIsHere: () => {
                const { visible } = this;
                return ({ chapter, offset }) => visible?.chapter === chapter && (!visible.length || (offset >= visible.start && (offset < visible.end || visible.end === visible.length)));
            },
            getLabel: ({ chapter }) => this.getChapterTitle(chapter),
            goTo: async entry => {
                const { type, chapter, offset, quote } = entry;
                if (!(chapter < this.book.chapters.length)) return false;
                const { session } = this;
                const model = await this.readChapter(chapter);
                if (session !== this.session) return true;
                const place = type === 'highlight' ? locateRange(model, entry)?.start ?? -1 : locateText(model, offset, quote || '');
                if (place < 0) return false;
                this.closeBookmarks();
                this.goTo(chapter, { offset: place });
                return true;
            },
            onNote: entry => this.noteEditor.open({ entry }),
            onHere: hasBookmark => this.osdState.update({ hasBookmark }),
            onClose: this.closeBookmarks,
            onMessage: text => showToast(this.mediaElement, text)
        });
    }

    /** Show on the slider where the bookmarks and highlights are. The place inside of a chapter needs the length of its text, only these chapters are read. */
    async updateTicks(entries) {
        const { session, sizes, lengths } = this;
        const shown = entries.filter(({ chapter }) => chapter < sizes.length);
        this.shownEntries = shown;
        const show = () => {
            const known = shown.filter(({ chapter }) => lengths.has(chapter));
            const getPlaces = name => new Set(known.filter(({ type }) => type === name)
                .map(({ chapter, offset }) => this.getProgress(chapter, Math.min(offset, lengths.get(chapter)), lengths.get(chapter))));
            this.osdState.update({ bookmarks: [...getPlaces('bookmark')], highlights: [...getPlaces('highlight')] });
        };
        show();
        for (const { chapter } of shown) {
            if (lengths.has(chapter)) continue;
            const model = await (this.cache.get(chapter) || this.book.readChapter(this.book.chapters[chapter])).catch(() => []);
            if (session !== this.session || this.shownEntries !== shown) return;
            lengths.set(chapter, modelLength(model));
            show();
        }
    }

    toggleBookmark() {
        if (this.loaded && this.visible) this.bookmarks.toggleHere();
    }

    /** Change between the two lists, one of them stays open so that keys do not reach the book. */
    async openPanel(name) {
        if (name === 'bookmarks' && !this.bookmarks.isOpen()) {
            this.openBookmarks();
            this.mediaElement.querySelector('.epubPlayerContents').classList.add('hide');
        } else if (name === 'contents' && !this.isContentsOpen()) {
            await this.openContents();
            this.bookmarks?.close();
        }
    }

    getChapterTitle(chapter) {
        const path = this.book.chapters[chapter];
        return this.book.contents.find(entry => entry.path === path)?.title || translate('EpubReaderChapter', chapter + 1);
    }

    openBookmarks() {
        if (!this.loaded || !this.visible) return;
        this.osdRef?.current?.hide();
        this.bookmarks.open();
    }

    closeBookmarks() {
        this.bookmarks?.close();
        this.focusStage();
    }

    canPlayMediaType(mediaType) {
        return (mediaType || '').toLowerCase() === 'book';
    }

    canPlayItem(item) {
        return !!item.Path?.toLowerCase().endsWith('.epub') && canUnzip() && !refused.has(item.Id);
    }
}

export default EpubPlayer;
