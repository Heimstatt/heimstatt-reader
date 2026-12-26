import { host } from '../../host';

// Same keys as the user settings of jellyfin-web that are kept in the browser.
const userId = () => host.ServerConnections.currentApiClient()?.getCurrentUserId();

export const get = name => host.appSettings.get(name, userId());
export const set = (name, value) => host.appSettings.set(name, value, userId());
// only used by the other book players
export const getComicsPlayerSettings = () => ({});
