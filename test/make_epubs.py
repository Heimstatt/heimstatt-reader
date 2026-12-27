#!/usr/bin/env python3
"""Write the books for test/epub.cjs: make_epubs.py <directory>"""
import pathlib, struct, sys, zipfile, zlib

def png(w, h, rgb):
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress((b"\0" + bytes(rgb) * w) * h)) + chunk(b"IEND", b"")

def epub(path, title, chapters, toc, meta="", files={}, spine=""):
    ids = [f"c{i}" for i in range(len(chapters))]
    items = "".join(f'<item id="{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>' for i in ids)
    refs = "".join(f'<itemref idref="{i}"/>' for i in ids)
    page = lambda b: f'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title><script>top.hacked=1</script></head><body>{b}</body></html>'
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("mimetype", "application/epub+zip", zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="O/p.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        z.writestr("O/p.opf", f'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">{title}</dc:identifier><dc:title>{title}</dc:title><dc:language>de</dc:language>{meta}</metadata><manifest>{items}<item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/></manifest><spine{spine}>{refs}</spine></package>')
        z.writestr("O/nav.xhtml", page('<nav epub:type="toc"><ol>' + "".join(f'<li><a href="{h}">{t}</a></li>' for t, h in toc) + "</ol></nav>"))
        for i, c in zip(ids, chapters):
            z.writestr(f"O/{i}.xhtml", c if c.startswith("RAW") else page(c))
        for name, data in files.items():
            z.writestr(name, data)

out = pathlib.Path(sys.argv[1])
long = lambda c, n: "".join(f"<p>Kapitel {c}, Absatz {i}. Der Fluss zieht ruhig durch das Tal, und am Ufer stehen alte Weiden im Wind.</p>" for i in range(1, n + 1))
evil = ('<h1>Drei</h1><p onclick="top.hacked=2">Text mit <a href="javascript:top.hacked=3">falschem Link</a> und <a id="web" href="https://example.org/seite">echtem Link</a>.</p>'
        '<script>top.hacked=4</script><img src="https://example.org/track.png" alt="fern" onerror="top.hacked=5"/><iframe src="https://example.org/"></iframe>'
        '<div id="content" class="x" style="position:fixed">Tarnung</div><svg xmlns="http://www.w3.org/2000/svg" onload="top.hacked=6"><script>top.hacked=7</script></svg>')
epub(out / "Epub Test" / "Epub Test.epub", "Epub Test",
     ['<div><img src="cover.png" alt="Titelbild"/></div>',
      "<h1>Eins</h1><p>Hier beginnt das Buch. Ein Leucht\u00adturm steht im <em>Süden</em>.</p>" + long(1, 60) + '<p>Weiter bei <a href="c2.xhtml#mitte">der Mitte</a>.</p>',
      "<h1>Zwei</h1>" + long(2, 40) + '<h2 id="mitte">Mitte</h2><p>Noch ein leuchtturm, diesmal im SUDEN.</p>' + long(3, 20),
      evil, "", "<h1>Schluss</h1><p>Das letzte Wort heißt Ende.</p>"],
     [("Eins", "c1.xhtml"), ("Zwei", "c2.xhtml"), ("Mitte", "c2.xhtml#mitte"), ("Schluss", "c5.xhtml")], files={"O/cover.png": png(600, 900, (40, 90, 140))})
epub(out / "Epub Fixed" / "Epub Fixed.epub", "Epub Fixed", ["<p>Festes Layout</p>"], [("A", "c0.xhtml")], meta='<meta property="rendition:layout">pre-paginated</meta>')
epub(out / "Epub Rtl" / "Epub Rtl.epub", "Epub Rtl", ["<h1>שלום</h1>" + "".join(f"<p>פסקה {i}. הנהר זורם בשקט בעמק והעצים עומדים ברוח.</p>" for i in range(60)), "<p>סוף</p>"], [("A", "c0.xhtml")], spine=' page-progression-direction="rtl"')
epub(out / "Epub Large" / "Epub Large.epub", "Epub Large", ["<h1>Start</h1>" + long(1, 30000) + "<p>Schlusswort</p>"], [("Start", "c0.xhtml")])
