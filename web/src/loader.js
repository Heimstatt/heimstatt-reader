// Classic script, runs before the web client starts. jellyfin-web finds the function by the name in config.json.
(() => {
    const base = document.currentScript.src.replace(/\/[^/]*$/, '');
    const version = __VERSION__;

    window.HeimstattPdfReaderBase = base;
    window.HeimstattPdfReader = async () => {
        try {
            return (await import(`${base}/reader.js?v=${version}`)).default;
        } catch (err) {
            console.error('[HeimstattPdfReader] failed to load, using the built-in player', err);
            // a player that never plays anything
            return class {
                constructor() {
                    this.name = 'Heimstatt Reader (failed to load)';
                    this.id = 'heimstattpdfreader';
                    this.type = 'mediaplayer';
                    this.priority = 100;
                }

                canPlayMediaType() {
                    return false;
                }

                canPlayItem() {
                    return false;
                }
            };
        }
    };
})();
