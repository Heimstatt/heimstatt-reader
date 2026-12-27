import { host, setHost } from './host';
import { EpubPlayer } from './plugins/epubPlayer/plugin';
import { PdfPlayer } from './plugins/pdfPlayer/plugin';

const REQUIRED = ['events', 'loading', 'appSettings', 'globalize', 'inputManager', 'ServerConnections'];

/** A reader as a plugin. The built-in players have priority 1, the player with the lowest number is used. */
const asPlugin = (Player, name, id, required) => class extends Player {
    constructor(dependencies) {
        super();
        setHost(dependencies);

        this.name = name;
        // has to differ from the ids of the built-in players, the plugin manager skips known ids
        this.id = id;
        this.priority = 0;

        const missing = required.filter(key => !host[key]);
        this.usable = missing.length === 0;
        if (!this.usable) {
            console.warn(`[${name}] not available in this version of Jellyfin, missing:`, missing);
        }
    }

    // without the expected host objects the built-in player takes over
    canPlayMediaType(mediaType) {
        return this.usable && super.canPlayMediaType(mediaType);
    }
};

export default asPlugin(PdfPlayer, 'Heimstatt Reader', 'heimstattpdfreader', REQUIRED);
export const HeimstattEpubReader = asPlugin(EpubPlayer, 'Heimstatt Reader (EPUB)', 'heimstattepubreader', [...REQUIRED, 'playbackManager']);
