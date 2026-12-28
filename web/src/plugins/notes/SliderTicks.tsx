import React, { type FC, type ReactNode } from 'react';

interface SliderTicksProps {
    /** Places of the bookmarks, 0 is the start and 1 the end of the slider. */
    bookmarks?: number[];
    /** Places of the highlights and notes. */
    highlights?: number[];
    children: ReactNode;
}

const createTicks = (places: number[], className: string) => places.map(place => (
    <span key={place} className={className} style={{ insetInlineStart: `${place * 100}%` }} />
));

/** Shows on a slider where the bookmarks (above) and the highlights (below) are. */
const SliderTicks: FC<SliderTicksProps> = ({ bookmarks = [], highlights = [], children }) => (
    <div className='readerSlider'>
        {children}
        <div className='readerTicks' aria-hidden='true'>
            {createTicks(bookmarks, 'readerTick')}
        </div>
        <div className='readerTicks' aria-hidden='true'>
            {createTicks(highlights, 'readerTick highlight')}
        </div>
    </div>
);

export default SliderTicks;
