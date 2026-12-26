import { host } from '../../host';
import strings from './strings';

function ownString(key) {
    const locale = (host.globalize.getCurrentLocale?.() || 'en').toLowerCase();
    const translated = strings[locale] || strings[locale.split('-')[0]];
    return translated?.[key] ?? strings.en[key];
}

/** Strings of the reader itself, all others are known to the web client. */
export function translate(key, ...args) {
    const text = ownString(key);
    if (text === undefined) return host.globalize.translate(key, ...args);
    return args.reduce((result, value, index) => result.replaceAll(`{${index}}`, String(value)), text);
}

const escapeHtml = text => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export const translateHtml = html => html.replace(/\$\{(\w+)\}/g, (_match, key) => escapeHtml(translate(key)));

export default { translate, translateHtml };
