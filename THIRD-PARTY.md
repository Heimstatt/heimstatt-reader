# Third-party code

- **jellyfin-web** (GPL-2.0-or-later): the reader is a changed version of its PDF player. `web/src/plugins`, `IconButton.tsx`,
  `pluginType.ts` and `keyboardNavigation.js` come from there. https://github.com/jellyfin/jellyfin-web
  Based on release v12.4, commit `0a580ce8df89282dfd120b6d5efb8e106da23bd5`. The changes to the player are in the commits of
  https://github.com/Heimstatt/jellyfin-web/tree/pdf-reader-v12.4, on top of the original history.
  Written by the jellyfin-web contributors. For these files the history of v12.4 lists: Bill Thornton (thornbill), dkanada,
  Dmitry Lyzo (dmitrylyzo), Bradley Eaton (brad1111), Zourlo (thomas-runser), MrTimscampi (heyhippari), MBR#0001 (MBR-0001),
  grafixeyehero, Kristian K. Andreasen (kristiankauffeld), vitorsemeano, viown, gnattu, Tobias Speicher (CommanderRoot), S1NJED,
  Patrick Farwick (carif), Miroslav Prasil (mprasil), Martin (dulli), Jake King (ThatsOurJake), David Federman (dfederm),
  Cameron (camc314). Earlier authors, from before the files were moved, are in the jellyfin-web repository.
- **pdf.js** 4.10.38, legacy build (Apache-2.0), Copyright Mozilla Foundation. https://github.com/mozilla/pdf.js
- **core-js** (MIT), Copyright Denis Pushkarev, part of the legacy build of pdf.js. https://github.com/zloirock/core-js
- **React**, **React DOM** 18.3.1 and **scheduler** (MIT), Copyright Facebook, Inc. and its affiliates.
- **classnames** 2.5.1 (MIT), Copyright Jed Watson.
- **screenfull** 6.0.2 (MIT), Copyright Sindre Sorhus.
