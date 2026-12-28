import { getLibraryApi } from '@jellyfin/sdk/lib/utils/api/library-api';
import { getNotesAddress } from '../../shim/library-api';

import { PluginType } from 'constants/pluginType';

import loading from '../../components/loading/loading';
import keyboardnavigation from '../../scripts/keyboardNavigation';
import dialogHelper from '../../components/dialogHelper/dialogHelper';
import { appRouter } from '../../components/router/appRouter';
import { ServerConnections } from 'lib/jellyfin-apiclient';
import { translate, translateHtml } from '../../lib/globalize';
import Bookmarks from '../notes/bookmarks';
import NoteEditor from '../notes/editor';
import NoteStore, { cutText } from '../notes/store';
import showToast from '../notes/toast';
import showMessage from './message';
import screenSaverManager from 'scripts/screensavermanager';
import * as userSettings from '../../scripts/settings/userSettings';
import Events from '../../utils/events.ts';
import { renderComponent } from '../../utils/reactUtils';
import PdfDetailRenderer from './detailRenderer';
import PdfGestures, { getTapAction } from './gestures';
import PdfHighlights from './highlights';
import PdfOsd, { PdfOsdState } from './PdfOsd';
import PdfSearch from './search';
import { limitSearch } from './searchText';
import PdfSpeedReader, { DEFAULT_WPM, hasText, validWpm } from './speedReader';
import { itemsToText } from './speedText';
import PdfThumbnails from './thumbnails';

import 'material-design-icons-iconfont';
import '../../elements/emby-button/paper-icon-button-light';
import html from './template.html';
import './style.scss';

const SETTINGS_KEY = 'pdfPlayer';
const MODES = ['flip', 'scroll'];
const FITS = ['page-fit', 'page-width'];
const SPREADS = ['auto', 'single', 'double'];
const DEFAULT_SETTINGS = {
    mode: MODES[0],
    fit: FITS[0],
    spread: SPREADS[0],
    wpm: DEFAULT_WPM
};

// pdf.js renders one page ahead, these pages around the visible ones are rendered as well
const PRELOAD_PAGES = 2;
// text stored with a bookmark
const QUOTE_LENGTH = 120;
// rendered pages further away from the visible ones are released to bound memory use
const KEEP_PAGES = PRELOAD_PAGES;
// zoom limits relative to the fitted page
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 8;
const DOUBLE_TAP_ZOOM = 2.5;
// pdf.js accepts scales up to 10
const MAX_SCALE = 10;
const SCROLL_PROGRESS_DELAY = 1000;
const RESIZE_DELAY = 150;
const WHEEL_GESTURE_GAP = 250;
// pdf.js TextLayerMode.ENABLE, the text is invisible and only used to highlight the matches of a search.
// It cannot be selected (see style.scss), that would interfere with the touch gestures.
const TEXT_LAYER_ENABLED = 1;

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function loadSettings() {
    let settings = {};
    try {
        settings = JSON.parse(userSettings.get(SETTINGS_KEY, false) || '{}') || {};
    } catch (err) {
        console.warn('[PdfPlayer] invalid settings', err);
    }

    return {
        mode: MODES.includes(settings.mode) ? settings.mode : DEFAULT_SETTINGS.mode,
        fit: FITS.includes(settings.fit) ? settings.fit : DEFAULT_SETTINGS.fit,
        spread: SPREADS.includes(settings.spread) ? settings.spread : DEFAULT_SETTINGS.spread,
        wpm: validWpm(settings.wpm)
    };
}

function nextValue(values, value) {
    return values[(values.indexOf(value) + 1) % values.length];
}

export class PdfPlayer {
    constructor() {
        this.name = 'PDF Player';
        this.type = PluginType.MediaPlayer;
        this.id = 'pdfplayer';
        this.priority = 1;

        this.onDialogClosed = this.onDialogClosed.bind(this);
        this.onWindowKeyDown = this.onWindowKeyDown.bind(this);
        this.onPagesInit = this.onPagesInit.bind(this);
        this.onPageChanging = this.onPageChanging.bind(this);
        this.onPageRendered = this.onPageRendered.bind(this);
        this.onScaleChanging = this.onScaleChanging.bind(this);
        this.onUpdateViewArea = this.onUpdateViewArea.bind(this);
        this.updateMarks = this.updateMarks.bind(this);
        this.onScroll = this.onScroll.bind(this);
        this.onResize = this.onResize.bind(this);
        this.onTap = this.onTap.bind(this);
        this.onDoubleTap = this.onDoubleTap.bind(this);
        this.onSwipe = this.onSwipe.bind(this);
        this.onPinchStart = this.onPinchStart.bind(this);
        this.onPinchMove = this.onPinchMove.bind(this);
        this.onPinchEnd = this.onPinchEnd.bind(this);
        this.onWheel = this.onWheel.bind(this);
        this.toggleMode = this.toggleMode.bind(this);
        this.toggleFit = this.toggleFit.bind(this);
        this.toggleSpread = this.toggleSpread.bind(this);
        this.goToPage = this.goToPage.bind(this);
        this.openThumbnails = this.openThumbnails.bind(this);
        this.closeThumbnails = this.closeThumbnails.bind(this);
        this.openSearch = this.openSearch.bind(this);
        this.closeSearch = this.closeSearch.bind(this);
        this.onSearchToggle = this.onSearchToggle.bind(this);
        this.openSpeedReader = this.openSpeedReader.bind(this);
        this.closeSpeedReader = this.closeSpeedReader.bind(this);
        this.openBookmarks = this.openBookmarks.bind(this);
        this.closeBookmarks = this.closeBookmarks.bind(this);
        this.toggleBookmark = this.toggleBookmark.bind(this);
        this.onTabClick = this.onTabClick.bind(this);
        this.toggleFullscreen = this.toggleFullscreen.bind(this);
        this.next = this.next.bind(this);
        this.previous = this.previous.bind(this);
    }

    play(options) {
        // the position is stored as page index, it is reported again if the document is closed before it was loaded
        this.progress = Math.floor((options.startPositionTicks || 0) / 10000);
        this.numPages = 0;
        this.loaded = false;
        this.cancellationToken = false;
        this.settings = loadSettings();
        this.fitScale = 0;
        this.visibleRange = null;
        this.osdState = new PdfOsdState({ ...this.settings, page: 1, pageCount: 0, hasText: false });

        screenSaverManager.block();
        loading.show();

        const elem = this.createMediaElement(options);
        this.bindEvents();
        return this.setCurrentSrc(elem, options);
    }

    stop() {
        this.unbindEvents();
        this.unmountBookOsd?.();
        this.unmountBookOsd = null;
        screenSaverManager.unblock();

        const stopInfo = {
            src: this.item
        };

        Events.trigger(this, 'stopped', [stopInfo]);

        const elem = this.mediaElement;
        if (elem) {
            dialogHelper.close(elem);
            this.mediaElement = null;
        }

        // hide loading animation
        loading.hide();

        // cancel page render
        this.cancellationToken = true;
        this.destroyViewer();
    }

    destroy() {
        // Nothing to do here
    }

    destroyViewer() {
        clearTimeout(this.progressTimeout);
        clearTimeout(this.resizeTimeout);

        window.removeEventListener('resize', this.onResize);
        this.gestures?.destroy();
        this.gestures = null;
        this.pinch = null;
        this.detailRenderer?.destroy();
        this.detailRenderer = null;
        this.thumbnails?.destroy();
        this.thumbnails = null;
        this.speedReader?.destroy();
        this.speedReader = null;
        this.bookmarks?.destroy();
        this.bookmarks = null;
        this.highlights?.destroy();
        this.highlights = null;
        this.noteEditor?.destroy();
        this.noteEditor = null;
        this.search?.destroy();
        this.search = null;

        if (this.container) {
            this.container.removeEventListener('scroll', this.onScroll);
            this.container = null;
        }

        if (this.pdfViewer) {
            this.pdfViewer.setDocument(null);
            this.linkService.setDocument(null);
            this.findController.setDocument(null);
            this.findController = null;
            this.pdfViewer = null;
            this.linkService = null;
            this.eventBus = null;
        }

        // release the document and its worker
        this.loadingTask?.destroy();
        this.loadingTask = null;
        this.book = null;
        this.loaded = false;
    }

    currentItem() {
        return this.item;
    }

    currentTime() {
        return this.progress;
    }

    duration() {
        return this.numPages || 0;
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

        // the search of the browser cannot see the pages that are not rendered
        const overlay = this.isPanelOpen();
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && !overlay) {
            e.preventDefault();
            this.openSearch();
            return;
        }

        if (this.search?.isOpen() && !overlay && !e.ctrlKey && !e.altKey && !e.metaKey
            && this.search.onKey(e, keyboardnavigation.getKeyName(e))) {
            return;
        }

        // Skip modified keys
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;

        if (this.thumbnails?.isOpen()) {
            const key = keyboardnavigation.getKeyName(e);
            if (key === 'Escape' || key === 'Backspace') {
                e.preventDefault();
                this.closeThumbnails();
            }
            return;
        }

        if (this.bookmarks?.isOpen()) {
            const key = keyboardnavigation.getKeyName(e);
            if (key === 'Escape' || key === 'Backspace') {
                e.preventDefault();
                this.closeBookmarks();
            }
            return;
        }

        if (this.speedReader?.isOpen()) {
            this.speedReader.onKey(e, keyboardnavigation.getKeyName(e));
            return;
        }

        if (e.key === 'Escape' && this.highlights?.isOpen()) {
            e.preventDefault();
            this.highlights.close();
            return;
        }

        // the page slider handles its own keys
        if (e.target?.classList?.contains('pdfPlayerSlider') && e.key !== 'Escape') return;

        // zoom keys are matched by the character they type, their position depends on the keyboard layout
        switch (e.key) {
            case '+':
            case '=':
                e.preventDefault();
                this.zoomBy(1.25);
                return;
            case '-':
                e.preventDefault();
                this.zoomBy(0.8);
                return;
            case '0':
                e.preventDefault();
                this.resetZoom();
                return;
        }

        const key = keyboardnavigation.getKeyName(e);

        switch (key) {
            case 'KeyL':
            case 'ArrowRight':
            case 'Right':
            case 'PageDown':
                e.preventDefault();
                this.next();
                break;
            case 'KeyJ':
            case 'ArrowLeft':
            case 'Left':
            case 'PageUp':
                e.preventDefault();
                this.previous();
                break;
            case 'Space':
                // a focused button is activated with the space key
                if (this.settings.mode === 'flip' && !e.target?.closest?.('button')) {
                    e.preventDefault();
                    this.next();
                }
                break;
            case 'Home':
                e.preventDefault();
                this.goToPage(1);
                break;
            case 'End':
                e.preventDefault();
                this.goToPage(this.numPages);
                break;
            case 'Escape':
                e.preventDefault();
                this.stop();
                break;
        }
    }

    onDialogClosed() {
        this.stop();
    }

    bindEvents() {
        this.mediaElement?.addEventListener('close', this.onDialogClosed, { once: true });
        this.mediaElement?.querySelector('.btnPdfThumbnailsClose').addEventListener('click', this.closeThumbnails);
        this.mediaElement?.querySelectorAll('.readerTab').forEach(tab => tab.addEventListener('click', this.onTabClick));
        document.addEventListener('keydown', this.onWindowKeyDown);
    }

    unbindEvents() {
        this.mediaElement?.removeEventListener('close', this.onDialogClosed);
        this.mediaElement?.querySelector('.btnPdfThumbnailsClose').removeEventListener('click', this.closeThumbnails);
        this.mediaElement?.querySelectorAll('.readerTab').forEach(tab => tab.removeEventListener('click', this.onTabClick));
        document.removeEventListener('keydown', this.onWindowKeyDown);
    }

    toggleFullscreen() {
        // the resize event lays out the pages again, this only covers browsers that resize late
        setTimeout(this.onResize, 200);
    }

    createMediaElement(options) {
        let elem = this.mediaElement;
        if (elem) {
            return elem;
        }

        elem = document.getElementById('pdfPlayer');
        if (!elem) {
            elem = dialogHelper.createDialog({
                exitAnimationDuration: 400,
                size: 'fullscreen',
                autoFocus: false,
                scrollY: false,
                exitAnimation: 'fadeout',
                removeOnClose: true
            });

            elem.id = 'pdfPlayer';
            elem.innerHTML = translateHtml(html);

            dialogHelper.open(elem);
        }

        this.mediaElement = elem;
        // the gestures decide whether a tap toggles the controls or turns the page
        this.osdRef = { current: null };
        this.unmountBookOsd = renderComponent(PdfOsd, {
            item: options.items[0],
            state: this.osdState,
            osdRef: this.osdRef,
            onExit: this.onDialogClosed,
            onPrevious: this.previous,
            onNext: this.next,
            onToggleFullscreen: this.toggleFullscreen,
            onToggleMode: this.toggleMode,
            onToggleFit: this.toggleFit,
            onToggleSpread: this.toggleSpread,
            onOpenThumbnails: this.openThumbnails,
            onOpenSearch: this.openSearch,
            onOpenSpeedReader: this.openSpeedReader,
            onToggleBookmark: this.toggleBookmark,
            onSeek: this.goToPage
        }, elem.querySelector('.pdfPlayerOsd'));

        return elem;
    }

    setCurrentSrc(elem, options) {
        const item = options.items[0];

        this.item = item;
        this.streamInfo = {
            started: true,
            ended: false,
            item: this.item,
            mediaSource: {
                Id: item.Id
            }
        };

        // a book that is closed and opened again while it loads is loaded once more, the first attempt ends silently
        const session = {};
        this.session = session;
        const cancelled = () => this.cancellationToken || session !== this.session;

        return import('pdfjs-dist/legacy/build/pdf.mjs').then(pdfjs => {
            // the viewer components look up the pdf.js API on the global object
            globalThis.pdfjsLib = pdfjs;
            return import('pdfjs-dist/legacy/web/pdf_viewer.mjs').then(pdfjsViewer => {
                if (cancelled()) return;

                const api = ServerConnections.getApi(item.ServerId);
                if (!api) {
                    throw new Error('no Api instance available for server ' + item.ServerId);
                }

                this.pdfjs = pdfjs;
                this.pdfjsViewer = pdfjsViewer;

                // the access token is sent as a header, in the URL it would end up in the logs of servers and proxies
                const { url: downloadHref, headers: httpHeaders } = getLibraryApi(api).getDownload({ itemId: item.Id });

                pdfjs.GlobalWorkerOptions.workerSrc = appRouter.baseUrl() + '/libraries/pdf.worker.js';
                this.createViewer(elem);

                this.loadingTask = pdfjs.getDocument({
                    url: downloadHref,
                    httpHeaders,
                    // GHSA-wgrm-67xf-hhpq is fixed since 4.2.67, there is still no reason to run code generated from a PDF
                    isEvalSupported: false,
                    // only load the parts of large files that are needed (if the server supports range requests)
                    disableAutoFetch: true,
                    disableStream: true
                });
                return this.loadingTask.promise.then(book => {
                    if (cancelled()) return;
                    this.currentSrc = () => downloadHref;
                    this.book = book;
                    this.numPages = book.numPages;

                    this.progress = clamp(this.progress, 0, book.numPages - 1);
                    this.osdState.update({ page: this.progress + 1, pageCount: book.numPages });

                    this.thumbnails = new PdfThumbnails(elem.querySelector('.pdfPlayerThumbnails'), book, pageNumber => {
                        this.closeThumbnails();
                        this.goToPage(pageNumber);
                    });

                    this.setUpSpeedReader(elem.querySelector('.pdfPlayerSpeed'), book);
                    const store = new NoteStore(getNotesAddress(api, item.Id));
                    this.setUpHighlights(elem, store, book);
                    this.setUpBookmarks(elem.querySelector('.readerBookmarks'), store, book);

                    this.pdfViewer.setDocument(book);
                    this.linkService.setDocument(book);
                    this.findController.setDocument(book);
                });
            });
        }).catch(err => {
            if (cancelled()) return;
            loading.hide();
            console.error('[PdfPlayer] failed to load document', err);
            showMessage(elem, translate(err?.name === 'PasswordException' ? 'PdfReaderNeedsPassword' : 'PdfReaderFailed'));
            throw err;
        });
    }

    createViewer(elem) {
        const { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer, RenderingStates } = this.pdfjsViewer;
        const { AnnotationEditorType, AnnotationMode } = this.pdfjs;

        const container = elem.querySelector('.pdfPlayerContainer');
        this.container = container;
        this.viewerElement = container.querySelector('.pdfViewer');

        this.eventBus = new EventBus();
        this.linkService = new PDFLinkService({
            eventBus: this.eventBus,
            externalLinkTarget: LinkTarget.BLANK,
            externalLinkRel: 'noopener noreferrer nofollow',
            // links keep the zoom chosen by the user
            ignoreDestinationZoom: true
        });
        this.findController = new (limitSearch(PDFFindController))({
            eventBus: this.eventBus,
            linkService: this.linkService
        });
        this.pdfViewer = new PDFViewer({
            container,
            viewer: this.viewerElement,
            eventBus: this.eventBus,
            linkService: this.linkService,
            findController: this.findController,
            removePageBorders: true,
            textLayerMode: TEXT_LAYER_ENABLED,
            annotationMode: AnnotationMode.ENABLE,
            // no annotation editing, its cleanup also fails in this pdf.js version
            annotationEditorMode: AnnotationEditorType.DISABLE
        });
        this.linkService.setViewer(this.pdfViewer);
        this.search = new PdfSearch(elem.querySelector('.pdfPlayerSearch'), {
            eventBus: this.eventBus,
            // scanned documents often contain pictures only, all pages were read once nothing is found
            isWithoutText: () => {
                const contents = this.findController?._pageContents;
                return !!contents?.length && contents.every(content => !content?.trim());
            },
            getLimit: () => this.findController?.getLimit(),
            findStates: FindState,
            onToggle: this.onSearchToggle,
            onClose: this.closeSearch
        });
        this.extendRenderingQueue();

        this.eventBus.on('pagesinit', this.onPagesInit);
        this.eventBus.on('pagechanging', this.onPageChanging);
        this.eventBus.on('pagerendered', this.onPageRendered);
        this.eventBus.on('scalechanging', this.onScaleChanging);
        this.eventBus.on('updateviewarea', this.onUpdateViewArea);
        this.eventBus.on('textlayerrendered', this.updateMarks);

        this.detailRenderer = new PdfDetailRenderer(this.pdfViewer, container, {
            annotationMode: AnnotationMode.ENABLE,
            finishedState: RenderingStates.FINISHED
        });

        this.gestures = new PdfGestures(container, {
            onTap: this.onTap,
            onDoubleTap: this.onDoubleTap,
            onSwipe: this.onSwipe,
            onPinchStart: this.onPinchStart,
            onPinchMove: this.onPinchMove,
            onPinchEnd: this.onPinchEnd,
            onWheel: this.onWheel,
            hasSelection: () => !!this.highlights?.hasSelection(),
            onDeselect: () => this.highlights?.close(),
            onSelectEnd: () => this.highlights?.offerSelection()
        });

        container.addEventListener('scroll', this.onScroll, { passive: true });
        // the container covers the whole window
        window.addEventListener('resize', this.onResize);
    }

    /**
     * pdf.js only pre-renders the next page in scroll direction.
     * Render the pages on both sides of the visible ones as well, so turning pages back and forth is instant.
     */
    extendRenderingQueue() {
        const queue = this.pdfViewer.renderingQueue;
        const getHighestPriority = queue.getHighestPriority.bind(queue);

        queue.getHighestPriority = (visible, views, scrolledDown, preRenderExtra) => {
            if (visible.first) {
                this.visibleRange = { first: visible.first.id, last: visible.last.id };
            }

            const view = getHighestPriority(visible, views, scrolledDown, preRenderExtra);
            if (view || !this.visibleRange) return view;

            const { first, last } = this.visibleRange;
            for (let distance = 1; distance <= PRELOAD_PAGES; distance++) {
                const ids = scrolledDown ? [last + distance, first - distance] : [first - distance, last + distance];
                for (const id of ids) {
                    const candidate = views[id - 1];
                    if (candidate && !queue.isViewFinished(candidate)) return candidate;
                }
            }

            return null;
        };
    }

    /**
     * Release the canvases of pages far away from the visible ones, pdf.js keeps up to 10 rendered pages otherwise.
     * This includes pages whose rendering was paused when the user moved on.
     */
    releaseDistantPages() {
        if (!this.visibleRange || !this.pdfViewer) return;

        const { RenderingStates } = this.pdfjsViewer;
        const { first, last } = this.visibleRange;

        for (let pageNumber = 1; pageNumber <= this.pdfViewer.pagesCount; pageNumber++) {
            if (pageNumber >= first - KEEP_PAGES && pageNumber <= last + KEEP_PAGES) continue;

            const pageView = this.pdfViewer.getPageView(pageNumber - 1);
            if (pageView && pageView.renderingState !== RenderingStates.INITIAL) {
                pageView.destroy();
            }
        }
    }

    onPagesInit() {
        if (this.cancellationToken) return;

        const firstPage = this.pdfViewer.getPageView(0);
        this.portraitPages = !firstPage || firstPage.viewport.width <= firstPage.viewport.height;

        this.applyLayout();
        this.goToPage(this.progress + 1);
        this.loaded = true;

        this.container.focus({ preventScroll: true });
    }

    onPageChanging(e) {
        this.osdState.update({ page: e.pageNumber });
        this.bookmarks?.update();

        if (!this.loaded) return;

        // while scrolling the text stays where it is
        if (this.settings.mode === 'flip') this.highlights?.dismiss();

        const progress = e.pageNumber - 1;
        if (progress === this.progress) return;
        this.progress = progress;

        // report the new position, while scrolling only once the page settled
        clearTimeout(this.progressTimeout);
        if (this.settings.mode === 'scroll') {
            this.progressTimeout = setTimeout(() => Events.trigger(this, 'pause'), SCROLL_PROGRESS_DELAY);
        } else {
            Events.trigger(this, 'pause');
        }
    }

    onPageRendered() {
        loading.hide();

        this.releaseDistantPages();
        this.detailRenderer?.schedule();
    }

    onScaleChanging(e) {
        if (e.presetValue && FITS.includes(e.presetValue)) {
            this.fitScale = e.scale;
        }

        this.detailRenderer?.clear();
        this.updateMarks();
    }

    onUpdateViewArea() {
        this.releaseDistantPages();
        this.updateMarks();
    }

    updateMarks() {
        this.highlights?.update();
    }

    onScroll() {
        this.detailRenderer?.schedule();
    }

    onResize() {
        clearTimeout(this.resizeTimeout);
        this.resizeTimeout = setTimeout(() => {
            if (!this.loaded || !this.pdfViewer) return;

            // mobile browsers resize the viewport when their toolbars show or hide, keep the zoom then
            const width = this.container.clientWidth;
            if (width === this.layoutWidth && this.isZoomed()) {
                this.pdfViewer.update();
                return;
            }

            this.applyLayout();
        }, RESIZE_DELAY);
    }

    useSpread() {
        switch (this.settings.spread) {
            case 'single':
                return false;
            case 'double':
                return true;
            default:
                // two pages side by side in landscape, unless the pages are landscape themselves
                return this.portraitPages && this.container.clientWidth > this.container.clientHeight;
        }
    }

    applyLayout() {
        const { ScrollMode, SpreadMode } = this.pdfjsViewer;
        const pdfViewer = this.pdfViewer;

        const scrollMode = this.settings.mode === 'scroll' ? ScrollMode.VERTICAL : ScrollMode.PAGE;
        if (pdfViewer.scrollMode !== scrollMode) {
            pdfViewer.scrollMode = scrollMode;
        }

        // SpreadMode.EVEN starts the spreads with an even page, the cover page is shown alone
        const spreadMode = this.useSpread() ? SpreadMode.EVEN : SpreadMode.NONE;
        if (pdfViewer.spreadMode !== spreadMode) {
            pdfViewer.spreadMode = spreadMode;
        }

        this.container.classList.toggle('pdfPlayerFlip', this.settings.mode === 'flip');
        this.layoutWidth = this.container.clientWidth;
        this.resetZoom();
    }

    saveSettings() {
        userSettings.set(SETTINGS_KEY, JSON.stringify(this.settings), false);
        this.osdState.update(this.settings);
    }

    toggleMode() {
        this.settings.mode = nextValue(MODES, this.settings.mode);
        this.saveSettings();
        if (this.loaded) this.applyLayout();
    }

    toggleFit() {
        this.settings.fit = nextValue(FITS, this.settings.fit);
        this.saveSettings();
        if (this.loaded) this.resetZoom();
    }

    toggleSpread() {
        this.settings.spread = nextValue(SPREADS, this.settings.spread);
        this.saveSettings();
        if (this.loaded) this.applyLayout();
    }

    openThumbnails() {
        if (!this.loaded || !this.thumbnails) return;

        this.osdRef?.current?.hide();
        this.thumbnails.open(this.pdfViewer.currentPageNumber);
    }

    closeThumbnails() {
        this.thumbnails?.close();
        this.container?.focus({ preventScroll: true });
    }

    openSearch() {
        if (!this.loaded || !this.search) return;

        this.osdRef?.current?.hide();
        this.search.open();
    }

    closeSearch() {
        this.search?.close();
        this.container?.focus({ preventScroll: true });
    }

    /** The search bar takes some of the height, matches at the top of a page would be hidden below it otherwise. */
    onSearchToggle() {
        const zoomed = this.isZoomed();
        this.container.classList.toggle('pdfPlayerSearching', this.search.isOpen());
        if (zoomed) {
            this.pdfViewer.update();
        } else {
            this.resetZoom();
        }
    }

    /** Speed reading needs text, scanned documents often have none. The button only appears if there is some. */
    setUpSpeedReader(elem, book) {
        hasText(book).then(result => {
            if (!result || this.cancellationToken || this.book !== book) return;

            this.speedReader = new PdfSpeedReader(elem, book, {
                wpm: this.settings.wpm,
                onPage: this.goToPage,
                onWpm: wpm => {
                    this.settings.wpm = wpm;
                    this.saveSettings();
                },
                onClose: this.closeSpeedReader
            });
            this.osdState.update({ hasText: true });
        }).catch(err => console.warn('[PdfPlayer] failed to look for text', err));
    }

    openSpeedReader() {
        if (!this.loaded || !this.speedReader) return;

        this.osdRef?.current?.hide();
        const page = this.pdfViewer.currentPageNumber;
        // with two pages side by side the current page is the left one
        const last = this.useSpread() ? this.visibleRange?.last ?? page : page;
        this.speedReader.open(page, Math.max(page, last));
    }

    closeSpeedReader() {
        this.speedReader?.close();
        this.container?.focus({ preventScroll: true });
    }

    setUpHighlights(elem, store, book) {
        this.highlights = new PdfHighlights(elem.querySelector('.readerSelection'), store, {
            viewer: this.pdfViewer,
            book,
            isSelecting: () => !!this.gestures?.isSelecting(),
            isBlocked: () => !!this.noteEditor?.isOpen() || this.isPanelOpen(),
            onNote: target => {
                this.highlights.clearSelection();
                this.noteEditor.open(target);
            },
            onOpen: () => this.osdRef?.current?.hide(),
            onClose: () => {
                this.highlights.clearSelection();
                this.container?.focus({ preventScroll: true });
            }
        });
        this.noteEditor = new NoteEditor(elem.querySelector('.readerNote'), store, {
            onClose: () => {
                if (this.bookmarks?.isOpen()) this.bookmarks.focus();
                else this.container?.focus({ preventScroll: true });
            }
        });
        store.onChange = () => {
            this.updateMarks();
            this.bookmarks?.render();
            this.updateTicks(store.entries);
        };
    }

    isPanelOpen() {
        return !!this.thumbnails?.isOpen() || !!this.speedReader?.isOpen() || !!this.bookmarks?.isOpen();
    }

    setUpBookmarks(elem, store, book) {
        this.bookmarks = new Bookmarks(elem, store, {
            getPosition: async () => {
                const page = this.pdfViewer.currentPageNumber;
                // only to recognize the page in the list, a scanned page has no text and a damaged one cannot be read
                const text = await book.getPage(page).then(p => p.getTextContent()).then(({ items }) => itemsToText(items)).catch(() => '');
                const quote = cutText(text.replace(/\s+/g, ' ').trim(), QUOTE_LENGTH);
                return { type: 'bookmark', page, ...(quote && { quote }) };
            },
            getIsHere: () => {
                const current = this.pdfViewer?.currentPageNumber;
                // with two pages side by side the current page is the left one
                const last = current && this.useSpread() ? Math.min(current + 1, this.visibleRange?.last || current) : current;
                return ({ page }) => !!current && page >= current && page <= last;
            },
            getLabel: ({ page }) => translate('ReaderPage', page),
            goTo: async entry => {
                const { page } = entry;
                if (!(page <= this.numPages)) return false;
                if (entry.type === 'highlight' && !await this.highlights.contains(entry)) return false;
                if (!this.bookmarks) return true;
                this.closeBookmarks();
                this.goToPage(page);
                return true;
            },
            onNote: entry => this.noteEditor.open({ entry }),
            onHere: hasBookmark => this.osdState.update({ hasBookmark }),
            onClose: this.closeBookmarks,
            onMessage: text => showToast(this.mediaElement, text)
        });
    }

    /** Show on the slider where the bookmarks and highlights are. */
    updateTicks(entries) {
        const getPlaces = name => {
            const pages = entries.filter(({ type, page }) => type === name && page <= this.numPages).map(({ page }) => page);
            return [...new Set(pages)].map(page => (page - 1) / Math.max(this.numPages - 1, 1));
        };
        this.osdState.update({ bookmarks: getPlaces('bookmark'), highlights: getPlaces('highlight') });
    }

    toggleBookmark() {
        if (this.loaded) this.bookmarks?.toggleHere();
    }

    /** Change between the two lists, one of them stays open so that keys do not reach the book. */
    onTabClick(e) {
        const { panel } = e.currentTarget.dataset;
        if (panel === 'bookmarks' && !this.bookmarks?.isOpen()) {
            this.openBookmarks();
            this.thumbnails.close();
        } else if (panel === 'contents' && !this.thumbnails?.isOpen()) {
            this.openThumbnails();
            this.bookmarks.close();
        }
    }

    openBookmarks() {
        if (!this.loaded || !this.bookmarks) return;

        this.osdRef?.current?.hide();
        this.bookmarks.open();
    }

    closeBookmarks() {
        this.bookmarks?.close();
        this.container?.focus({ preventScroll: true });
    }

    goToPage(pageNumber) {
        if (!this.pdfViewer?.pdfDocument) return;
        this.pdfViewer.currentPageNumber = clamp(pageNumber, 1, this.numPages);
    }

    next() {
        if (!this.loaded) return;
        this.pdfViewer.nextPage();
    }

    previous() {
        if (!this.loaded) return;
        this.pdfViewer.previousPage();
    }

    getFitScale() {
        return this.fitScale || this.pdfViewer.currentScale;
    }

    isZoomed() {
        return this.pdfViewer.currentScale > this.getFitScale() * 1.01;
    }

    resetZoom() {
        if (!this.pdfViewer?.pdfDocument) return;
        this.pdfViewer.currentScaleValue = this.settings.fit;
    }

    /**
     * Find the point of the page below the given screen coordinates, as fraction of the page size.
     */
    getAnchor(x, y) {
        const pdfViewer = this.pdfViewer;
        const current = pdfViewer.currentPageNumber;
        let best = null;

        for (let pageNumber = Math.max(1, current - 2); pageNumber <= Math.min(this.numPages, current + 2); pageNumber++) {
            const div = pdfViewer.getPageView(pageNumber - 1)?.div;
            if (!div?.isConnected) continue;

            const rect = div.getBoundingClientRect();
            const distance = Math.hypot(
                Math.max(rect.left - x, 0, x - rect.right),
                Math.max(rect.top - y, 0, y - rect.bottom)
            );
            if (!best || distance < best.distance) {
                best = {
                    pageNumber,
                    distance,
                    fx: (x - rect.left) / rect.width,
                    fy: (y - rect.top) / rect.height
                };
            }
        }

        return best;
    }

    /**
     * Scroll so that the anchor ends up below the given screen coordinates again.
     */
    restoreAnchor(anchor, x, y) {
        if (!anchor) return;

        const div = this.pdfViewer.getPageView(anchor.pageNumber - 1)?.div;
        if (!div?.isConnected) return;

        const rect = div.getBoundingClientRect();
        this.container.scrollLeft += rect.left + anchor.fx * rect.width - x;
        this.container.scrollTop += rect.top + anchor.fy * rect.height - y;
    }

    /**
     * Zoom to the given scale keeping the anchor in place. Scales close to the fitted page snap back to fit mode.
     */
    zoomTo(scale, anchor, x, y) {
        const fitScale = this.getFitScale();
        const newScale = clamp(scale, fitScale, Math.min(fitScale * MAX_ZOOM, MAX_SCALE));

        if (newScale <= fitScale * 1.02) {
            this.resetZoom();
        } else {
            this.pdfViewer.currentScale = newScale;
        }

        this.restoreAnchor(anchor, x, y);
    }

    zoomBy(factor) {
        if (!this.loaded) return;

        const rect = this.container.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        this.zoomTo(this.pdfViewer.currentScale * factor, this.getAnchor(x, y), x, y);
    }

    onTap(x, y) {
        if (!this.loaded) return;

        if (this.highlights?.isOpen()) {
            this.highlights.close();
            return;
        }
        const entry = this.highlights?.findAt(x, y);
        if (entry) {
            this.highlights.pick(entry);
            return;
        }

        if (this.settings.mode === 'flip') {
            const rect = this.container.getBoundingClientRect();
            const action = getTapAction((x - rect.left) / rect.width, (y - rect.top) / rect.height);

            if (action < 0) {
                this.previous();
                return;
            }
            if (action > 0) {
                this.next();
                return;
            }
        }

        this.osdRef?.current?.toggle();
    }

    onDoubleTap(x, y) {
        if (!this.loaded) return;

        const anchor = this.getAnchor(x, y);
        if (this.isZoomed()) {
            this.zoomTo(this.getFitScale(), anchor, x, y);
        } else {
            this.zoomTo(this.getFitScale() * DOUBLE_TAP_ZOOM, anchor, x, y);
        }
    }

    onSwipe(direction, start) {
        if (!this.loaded || this.settings.mode !== 'flip') return;

        // a zoomed page is panned first, the page turns once its edge is reached
        if (direction === 'left' && start.scrollLeft >= start.maxScrollLeft - 2) {
            this.next();
        } else if (direction === 'right' && start.scrollLeft <= 2) {
            this.previous();
        }
    }

    onPinchStart(x, y) {
        if (!this.loaded) return;

        const rect = this.viewerElement.getBoundingClientRect();
        this.pinch = {
            anchor: this.getAnchor(x, y),
            x,
            y,
            scale: this.pdfViewer.currentScale
        };
        this.viewerElement.style.transformOrigin = `${x - rect.left}px ${y - rect.top}px`;
    }

    onPinchMove(scale, x, y) {
        const pinch = this.pinch;
        if (!pinch) return;

        // preview with a CSS transform, the pages are rendered again once the gesture ends
        const fitScale = this.getFitScale();
        const minScale = fitScale * MIN_ZOOM / pinch.scale;
        const maxScale = Math.min(fitScale * MAX_ZOOM, MAX_SCALE) / pinch.scale;
        const previewScale = clamp(scale, minScale, maxScale);
        this.viewerElement.style.transform = `translate(${x - pinch.x}px, ${y - pinch.y}px) scale(${previewScale})`;
    }

    onPinchEnd(scale, x, y) {
        const pinch = this.pinch;
        if (!pinch) return;
        this.pinch = null;

        this.viewerElement.style.transform = '';
        this.viewerElement.style.transformOrigin = '';
        this.zoomTo(pinch.scale * scale, pinch.anchor, x, y);
    }

    onWheel(e) {
        if (!this.loaded || this.settings.mode !== 'flip') return;
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;

        // turn the page with the mouse wheel once the page is scrolled to its end
        const container = this.container;
        const atTop = container.scrollTop <= 0;
        const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 1;
        if ((e.deltaY > 0 && !atBottom) || (e.deltaY < 0 && !atTop)) return;

        e.preventDefault();

        // one page per wheel gesture, touchpads keep sending events for a while
        const now = Date.now();
        const newGesture = now - (this.lastWheelTime || 0) > WHEEL_GESTURE_GAP;
        this.lastWheelTime = now;
        if (!newGesture) return;

        if (e.deltaY > 0) {
            this.next();
        } else {
            this.previous();
        }
    }

    canPlayMediaType(mediaType) {
        return (mediaType || '').toLowerCase() === 'book';
    }

    canPlayItem(item) {
        return item.Path ? item.Path.toLowerCase().endsWith('pdf') : false;
    }
}

export default PdfPlayer;
