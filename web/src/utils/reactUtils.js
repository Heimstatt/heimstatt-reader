import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

export function renderComponent(Component, props, element) {
    const root = createRoot(element);
    flushSync(() => root.render(React.createElement(Component, props)));
    return () => setTimeout(() => root.unmount());
}
