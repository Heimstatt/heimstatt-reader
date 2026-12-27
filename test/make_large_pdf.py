#!/usr/bin/env python3
"""A PDF with 6 million characters for test/limit.cjs: make_large_pdf.py <file>. "Grenzwort" is on page 2 and on the last page."""
import random, sys, zlib
PAGES = 1000
random.seed(1); words = ["fluss", "weide", "abend", "leise", "wasser", "holz", "stein", "licht", "wolke", "garten"]
out = bytearray(b"%PDF-1.5\n"); offsets = []
def obj(data): offsets.append(len(out)); out.extend(b"%d 0 obj\n" % len(offsets) + data + b"\nendobj\n")
obj(b"<</Type/Catalog/Pages 2 0 R>>")
obj(b"<</Type/Pages/Count %d/Kids[%s]>>" % (PAGES, b" ".join(b"%d 0 R" % (4 + 2 * i) for i in range(PAGES))))
obj(b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>")
for i in range(PAGES):
    lines = [" ".join(random.choices(words, k=17)) for _ in range(60)]
    if i in (1, PAGES - 1): lines[3] = "Grenzwort " + lines[3]
    s = zlib.compress(("BT /F1 6 Tf 40 800 Td 12 TL " + " ".join(f"({l}) Tj T*" for l in lines) + " ET").encode())
    obj(b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents %d 0 R>>" % (5 + 2 * i))
    obj(b"<</Length %d/Filter/FlateDecode>>stream\n" % len(s) + s + b"\nendstream")
xref = len(out)
out.extend(b"xref\n0 %d\n0000000000 65535 f \n" % (len(offsets) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets) + b"trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % (len(offsets) + 1, xref))
open(sys.argv[1], "wb").write(out)
