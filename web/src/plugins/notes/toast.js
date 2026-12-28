const DURATION = 4000;
const timeouts = new WeakMap();

/** Shows a short text above the page, for a problem without a place of its own. */
export default function showToast(elem, text) {
    const toast = elem.querySelector('.readerToast');
    toast.textContent = text;
    clearTimeout(timeouts.get(toast));
    timeouts.set(toast, setTimeout(() => {
        toast.textContent = '';
    }, DURATION));
}
