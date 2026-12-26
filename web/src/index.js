import { host, setHost } from './host';
import { PdfPlayer } from './plugins/pdfPlayer/plugin';

const REQUIRED = ['events', 'loading', 'appSettings', 'globalize', 'inputManager', 'ServerConnections'];

/** The reader as a plugin. The built-in player has priority 1, the player with the lowest number is used. */
export default class HeimstattPdfReader extends PdfPlayer {
    constructor(dependencies) {
        super();
        setHost(dependencies);

        this.name = 'Heimstatt Reader';
        // has to differ from the id of the built-in player, the plugin manager skips known ids
        this.id = 'heimstattpdfreader';
        this.priority = 0;

        const missing = REQUIRED.filter(name => !host[name]);
        this.usable = missing.length === 0;
        if (!this.usable) {
            console.warn('[HeimstattPdfReader] not available in this version of Jellyfin, missing:', missing);
        }
    }

    // without the expected host objects the built-in player takes over
    canPlayMediaType(mediaType) {
        return this.usable && super.canPlayMediaType(mediaType);
    }
}
