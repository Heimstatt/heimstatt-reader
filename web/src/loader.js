// Classic script, runs before the web client starts. jellyfin-web finds the functions by the names in config.json.
(() => {
    const base = document.currentScript.src.replace(/\/[^/]*$/, '');
    const version = __VERSION__;

    window.HeimstattPdfReaderBase = base;
    const load = (name, id) => async () => {
        try {
            return (await import(`${base}/reader.js?v=${version}`))[name];
        } catch (err) {
            console.error('[HeimstattPdfReader] failed to load, using the built-in player', err);
            // a player that never plays anything
            return class {
                constructor() {
                    this.name = 'Heimstatt Reader (failed to load)';
                    this.id = id;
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
    window.HeimstattPdfReader = load('default', 'heimstattpdfreader');
    window.HeimstattEpubReader = load('HeimstattEpubReader', 'heimstattepubreader');
})();
