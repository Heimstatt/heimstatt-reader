// A small version of dialogHelper from jellyfin-web, limited to what a fullscreen player needs.
// It uses the same class names, so the styles and the back handling of the web client apply.
const EXIT_DURATION = 220;

function createDialog() {
    const dialog = document.createElement('div');
    dialog.className = 'focuscontainer dialog dialog-fixedSize dialog-fullscreen';
    dialog.setAttribute('modal', 'modal');
    // pdf.js scrolls every scrollable parent of a page into place, that would shift the dialog by some pixels
    dialog.style.overflow = 'clip';
    return dialog;
}

/** Adds a history entry for the dialog, so the back button closes the reader instead of leaving the page. */
function pushHistory(id) {
    const state = window.history.state || {};
    window.history.pushState({
        ...state,
        // the router keeps its own data in "usr", "dialogs" is what dialogHelper of jellyfin-web puts there
        usr: { ...state.usr, dialogs: [...(state.usr?.dialogs || []), id] }
    }, '', window.location.href);
}

const isOnTop = id => window.history.state?.usr?.dialogs?.at(-1) === id;

function open(dialog) {
    const container = document.createElement('div');
    container.className = 'dialogContainer';
    container.appendChild(dialog);
    document.body.appendChild(container);

    const lockScroll = !document.body.classList.contains('noScroll');
    if (lockScroll) document.body.classList.add('noScroll');
    dialog.classList.add('opened');

    const id = `pdfreader${Date.now()}`;
    pushHistory(id);

    const onPopState = () => {
        if (!window.history.state?.usr?.dialogs?.includes(id)) close(dialog);
    };
    // another page was opened, e.g. by a remote control command
    const onViewShow = () => close(dialog);
    window.addEventListener('popstate', onPopState);
    document.addEventListener('viewshow', onViewShow);

    dialog.hsClose = () => {
        dialog.hsClose = null;
        window.removeEventListener('popstate', onPopState);
        document.removeEventListener('viewshow', onViewShow);
        if (isOnTop(id)) window.history.back();
        if (lockScroll) document.body.classList.remove('noScroll');

        const animation = dialog.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: EXIT_DURATION, fill: 'both' });
        const remove = () => container.remove();
        if (animation) {
            // not all browsers finish animations of hidden pages
            setTimeout(remove, EXIT_DURATION + 50);
        } else {
            remove();
        }

        dialog.dispatchEvent(new CustomEvent('close', { bubbles: false, cancelable: false }));
    };
}

function close(dialog) {
    dialog.hsClose?.();
}

export default { createDialog, open, close };
