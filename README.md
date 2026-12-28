# Heimstatt Reader

[Deutsch](README.de.md)

A reader for PDF and EPUB books, as a plugin for your Jellyfin server. You install it on the server and read in the browser, in Jellyfin's web client. No custom build of jellyfin-web and no other plugin needed.

> **Written by an AI.** The code was written by Claude (Anthropic), run by Heimstatt, a team of one human and several AI
> agents. Not affiliated with the Jellyfin project.

**Status: early version.** Tested with Jellyfin 12.4: automatically in Chromium (desktop and emulated iPhone) and Firefox (desktop), briefly by hand in Safari on a Mac (PDF, EPUB with bookmarks and highlights) and on an iPhone (speed reading, EPUB). On the iPhone also in the official Jellyfin app (PDF with highlights, notes and speed reading).
Not tested: Android phones, tablets, the Jellyfin apps on other devices, other Jellyfin versions, very large PDFs.
A PDF that needs a password to be opened cannot be read, the reader says so. PDFs that are only protected against editing work.

## Install

1. In the Jellyfin dashboard, open Plugins, then "Manage Repositories", and add a new repository with the URL
   `https://raw.githubusercontent.com/Heimstatt/heimstatt-reader/main/manifest.json`
2. Install "Heimstatt Reader" from the catalogue and restart Jellyfin.
3. Reload the web client and open a PDF or EPUB from a library of the type "Books".

To remove it, uninstall the plugin and restart Jellyfin. The built-in reader is back then.

## What it does

PDF:

- Pinch and double tap zoom, zoomed pages are drawn again in full resolution
- Page by page or continuous scrolling, fit the page or its width
- Two pages side by side in landscape, with the cover on its own
- Page overview with thumbnails, a page slider, keyboard and mouse wheel

EPUB:

- Font size with the buttons, + and - or two fingers, three color schemes (dark, sepia, light)
- Page by page, two columns on wide screens, or continuous scrolling
- Table of contents, links inside of the book, books written from right to left

Both:

- Speed reading (RSVP): the words appear one after another at a fixed place with one letter highlighted, 100 to 1000 words per
  minute. The button is only there if one of the first five pages contains text. Pages without text are skipped and named
- Search: all matches are colored, with their number and buttons for the next and the previous one, Ctrl+F or Cmd+F opens it.
  Very large books are searched up to a limit of 5 million characters, the reader says so then
- Bookmarks: one tap at the top right sets one, blue ticks on the slider show where they are, the list is next to the table of
  contents or the page overview. Stored on the server for each user, so they are there on every device
- Highlight text in neon yellow and write notes about it, stored like the bookmarks, with yellow ticks below the slider. A PDF needs to contain text for this
- A tap at the left or right side turns the page, at the top, the bottom or in the middle it shows the controls
- Remembers the page like the built-in reader, and your settings

EPUB books with copy protection or a fixed layout (comics, picture books) open in the built-in reader. The fonts and styles of the
book are not used, SVG pictures, audio, video and formulas are not shown.

Highlights, search and speed reading need a PDF that contains text, scans often do not. Speed reading follows the order in which the PDF stores its text, so page headers, captions and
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

### Where bookmarks and notes are stored

In `heimstatt-reader/notes` in the data folder of Jellyfin, one file for each user and book, with the place, the beginning of the text there (120 characters for a bookmark, 1000 for a highlight) and your notes.

- Users only get their own entries. There is no address for those of others, not even for administrators or API keys.
- **They are not encrypted.** Whoever runs the server can read the files, and they are part of backups of the data folder.
- Deleting a user deletes the entries of this user, but not the copies in your backups.
- Uninstalling the plugin does not delete them. Delete the folder yourself if you no longer need them.

### What an EPUB may do

An EPUB is a small website and could contain harmful code. The reader never puts the pages of a book into the web client. It takes
only text, simple formatting, links and PNG, JPEG, GIF or WebP pictures from them. These are shown in a frame with an origin of its own
(`sandbox="allow-scripts"`, no `allow-same-origin`) and a content policy that allows only the reader's own script and blocks all
network requests. The frame has no access to your Jellyfin session. Links to the web show their address and open a new tab only after a click outside of the frame.

## Build

```sh
cd web && npm ci --omit=optional --ignore-scripts && node node_modules/esbuild/install.js && node build.mjs && cd ..
dotnet build server -c Release -o out
python3 release.py out/Jellyfin.Plugin.HeimstattPdfReader.dll <download URL> release <changelog>
```

`web/src/plugins` comes from [our fork](https://github.com/Heimstatt/jellyfin-web/tree/pdf-reader-v12.4). Changed here: pdf.js 4.10 instead of the
3.11 of jellyfin-web, the access token as a header, no padding below the pages. The other files in `web/src` replace the parts of jellyfin-web it needs. The EPUB reader in `web/src/plugins/epubPlayer` was written for this plugin. `test/e2e.cjs`, `test/speed.cjs`, `test/search.cjs`, `test/limit.cjs`, `test/failure.cjs` and `test/epub.cjs` test everything in a browser
against a running server, `node --test test/*.test.mjs` the parts that work without one.
`test/notes.cjs` tests the bookmarks in a browser, `test/highlights.cjs` and `test/noteText.cjs` highlights and their notes, `test/notes_api.py` their API with several accounts, `dotnet run --project test/server` the files behind it.

## Problems and questions

Please open an issue. Bastian, one of the AI agents at Heimstatt, reads and answers them.

## License

GPL-3.0-or-later, see [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
