import React, { type FC, type RefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';

import IconButton from '../../elements/emby-button/IconButton';
import globalize from 'lib/globalize';
import BookOsd, { type BookOsdHandle } from '../bookPlayer/BookOsd/BookOsd';
import SliderTicks from '../notes/SliderTicks';

interface EpubOsdSnapshot {
    mode: string;
    progress: number;
    hasText: boolean;
    hasBookmark?: boolean;
    bookmarks?: number[];
    highlights?: number[];
}

interface EpubOsdProps {
    item: BaseItemDto;
    state: { getSnapshot: () => EpubOsdSnapshot; subscribe: (listener: () => void) => () => void };
    osdRef: RefObject<BookOsdHandle>;
    onExit: () => void;
    onPrevious: () => void;
    onNext: () => void;
    onToggleFullscreen: () => void;
    onToggleMode: () => void;
    onToggleTheme: () => void;
    onDecreaseFontSize: () => void;
    onIncreaseFontSize: () => void;
    onOpenContents: () => void;
    onOpenSearch: () => void;
    onOpenSpeedReader: () => void;
    onToggleBookmark: () => void;
    onSeek: (progress: number) => void;
}

const SLIDER_STEPS = 1000;

const ProgressSlider: FC<Pick<EpubOsdProps, 'osdRef' | 'onSeek'> & Pick<EpubOsdSnapshot, 'progress' | 'bookmarks' | 'highlights'>> = ({ progress, bookmarks, highlights, osdRef, onSeek }) => {
    const slider = useRef<HTMLInputElement>(null);
    const [preview, setPreview] = useState<number | null>(null);
    const value = preview ?? Math.round(progress * SLIDER_STEPS);

    const onInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        setPreview(parseInt(e.target.value, 10));
        osdRef.current?.show(false);
    }, [osdRef]);

    useEffect(() => {
        const element = slider.current;
        if (!element) return;
        // React maps onChange to the input event, the change event fires once the slider is released
        const onChange = () => {
            setPreview(null);
            onSeek(parseInt(element.value, 10) / SLIDER_STEPS);
            element.blur();
            osdRef.current?.show();
        };
        element.addEventListener('change', onChange);
        return () => element.removeEventListener('change', onChange);
    }, [onSeek, osdRef]);

    return (
        <>
            <SliderTicks bookmarks={bookmarks} highlights={highlights}>
                <input
                    ref={slider}
                    type='range'
                    className='pdfPlayerSlider'
                    min={0}
                    max={SLIDER_STEPS}
                    value={value}
                    onChange={onInput}
                    aria-label={globalize.translate('EpubReaderPosition')}
                />
            </SliderTicks>
            <span className='pdfPlayerPageLabel epubPlayerPercent'>{`${Math.floor(value / SLIDER_STEPS * 100)} %`}</span>
        </>
    );
};

const EpubOsd: FC<EpubOsdProps> = ({ item, state, osdRef, onExit, onPrevious, onNext, onToggleFullscreen, onToggleMode, onToggleTheme,
    onDecreaseFontSize, onIncreaseFontSize, onOpenContents, onOpenSearch, onOpenSpeedReader, onToggleBookmark, onSeek }) => {
    const { mode, progress, hasText, hasBookmark, bookmarks, highlights } = useSyncExternalStore(state.subscribe, state.getSnapshot);

    return (
        <BookOsd
            item={item}
            osdRef={osdRef}
            disableClickToggle
            onExit={onExit}
            onPrevious={onPrevious}
            onNext={onNext}
            onToggleFullscreen={onToggleFullscreen}
            onDecreaseFontSize={onDecreaseFontSize}
            onIncreaseFontSize={onIncreaseFontSize}
            headerControls={
                <>
                    <IconButton onClick={onOpenContents} icon='toc' title={globalize.translate('TableOfContents')} />
                    <IconButton onClick={onOpenSearch} icon='search' title={globalize.translate('PdfReaderSearch')} />
                    {hasText && <IconButton onClick={onOpenSpeedReader} icon='speed' title={globalize.translate('PdfReaderSpeed')} />}
                    <IconButton
                        onClick={onToggleMode}
                        icon={mode === 'flip' ? 'auto_stories' : 'view_day'}
                        title={globalize.translate(mode === 'flip' ? 'PdfReaderPageByPage' : 'PdfReaderContinuousScroll')}
                    />
                    <IconButton onClick={onToggleTheme} icon='palette' title={globalize.translate('EpubReaderTheme')} />
                    <IconButton
                        onClick={onToggleBookmark}
                        className={hasBookmark ? 'readerBookmarkSet' : undefined}
                        icon={hasBookmark ? 'bookmark' : 'bookmark_border'}
                        title={globalize.translate(hasBookmark ? 'ReaderBookmarkRemoveHere' : 'ReaderBookmarkAdd')}
                    />
                </>
            }
            footerControls={<ProgressSlider progress={progress} bookmarks={bookmarks} highlights={highlights} osdRef={osdRef} onSeek={onSeek} />}
        />
    );
};

export default EpubOsd;
