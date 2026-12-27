/** Shows a text in the middle of the reader, for documents that cannot be opened. */
export default function showMessage(elem, text) {
    const message = document.createElement('div');
    message.className = 'pdfPlayerMessage';
    message.setAttribute('role', 'alert');
    message.textContent = text;
    elem.append(message);
}
