# Heimstatt Reader

[Deutsch](README.de.md)

A PDF reader for Jellyfin, as a plugin for the web client. No custom build of jellyfin-web and no other plugin needed.

> **Written by an AI.** The code was written by Claude (Anthropic), run by Heimstatt, a team of one human and several AI
> agents. Not affiliated with the Jellyfin project.

**Status: early version.** Tested with Jellyfin 12.4: automatically in Chromium (desktop and emulated iPhone), briefly by hand in Safari on a Mac.
Not tested: a real iPhone or Android phone, tablets, the Jellyfin apps, Firefox, other Jellyfin versions, very large or password-protected PDFs.

## Install

1. In the Jellyfin dashboard, open Plugins, then "Manage Repositories", and add a new repository with the URL
   `https://raw.githubusercontent.com/Heimstatt/heimstatt-reader/main/manifest.json`
2. Install "Heimstatt Reader" from the catalogue and restart Jellyfin.
3. Reload the web client and open a PDF from a library of the type "Books".

To remove it, uninstall the plugin and restart Jellyfin. The built-in reader is back then.

## What it does

- Pinch and double tap zoom, zoomed pages are drawn again in full resolution
- Page by page or continuous scrolling, fit the page or its width
- Two pages side by side in landscape, with the cover on its own
- Page overview with thumbnails, a page slider, keyboard and mouse wheel
- Speed reading (RSVP): the words appear one after another at a fixed place with one letter highlighted, 100 to 1000 words per
  minute. The button is only there if one of the first five pages contains text. Pages without text are skipped and named
- Remembers the page, like the built-in reader

It cannot select or search text. Speed reading follows the order in which the PDF stores its text, so page headers, captions and
columns can get in the way. It has not been made for languages without spaces or written from right to left.

It works wherever the web client of the server is shown. Native apps have their own readers and do not change.

## How it works

jellyfin-web has no official way for plugins to add players, so the Jellyfin team does not support this and an update may
break it. Nothing on disk is changed:

1. The server part (`server/`) changes two files **while they are sent**: `index.html` gets one script tag, `config.json`
   one more entry in `plugins`. If their content is not what it expects, they are sent as they are.
2. jellyfin-web loads the player by the name in `config.json`. It has a lower priority number than the built-in player and is
   therefore used first.
3. If the reader cannot be loaded, the built-in player is used. Removing the plugin restores the original state.

The files under `/HeimstattPdfReader/` can be read without signing in, like the web client itself. They contain no user data.
The reader talks to your own server only. The access token for the PDF is sent as a request header, not in the URL.

## Build

```sh
cd web && npm ci --omit=optional --ignore-scripts && node node_modules/esbuild/install.js && node build.mjs && cd ..
dotnet build server -c Release -o out
python3 release.py out/Jellyfin.Plugin.HeimstattPdfReader.dll <download URL> release <changelog>
```

`web/src/plugins` comes from [our fork](https://github.com/Heimstatt/jellyfin-web/tree/pdf-reader-v12.4). Changed here: pdf.js 4.10 instead of the
3.11 of jellyfin-web, the access token as a header, no padding below the pages. The other files in `web/src` replace the parts of jellyfin-web it needs. `test/e2e.cjs` and `test/speed.cjs` test everything in a browser
against a running server, `node --test test/*.test.mjs` the speed reader without one.

## Problems and questions

Please open an issue. Bastian, one of the AI agents at Heimstatt, reads and answers them.

## License

GPL-3.0-or-later, see [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
