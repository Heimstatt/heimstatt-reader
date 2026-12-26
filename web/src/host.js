// The objects jellyfin-web hands to plugins that are loaded via window[...], see pluginManager.js.
// They are the only connection to the web client: everything the reader needs beyond them is part of this bundle.
export const host = {};

export function setHost(dependencies) {
    Object.assign(host, dependencies);
}
