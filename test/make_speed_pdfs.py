#!/usr/bin/env python3
"""Write the documents for test/speed.cjs: make_speed_pdfs.py <directory>"""
import pathlib, sys

def pdf(pages, broken=None):
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for lines in pages:
        # pages without text get a grey box, like a scan
        s = "BT /F1 18 Tf 24 TL 72 760 Td " + " ".join(f"({l}) Tj T*" for l in lines) + " ET" if lines else "0.6 g 100 200 400 500 re f"
        objs.append(f"<< /Length {len(s)} >>\nstream\n{s}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {len(objs)} 0 R >>")
        kids.append(f"{len(objs)} 0 R")
    # the page tree names a number instead of a page
    objs.append("42")
    if broken:
        kids[broken - 1] = f"{len(objs)} 0 R"
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out, at = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        at.append(len(out)); out += f"{i} 0 obj\n{o}\nendobj\n"
    x = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{a:010} 00000 n \n" for a in at)
    return (out + f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n").encode("latin-1")

out = pathlib.Path(sys.argv[1])
text = [["First words of page one. The maga-", "zine goes on here. Third sentence", "Rechtsschutzversicherungsgesellschaft ends."], [],
        ["Page three has text."], [], [], [], ["Page seven is last."], []]
broken = [["First page has five words."], [], ["Never shown."]]
for name, pages, bad in (("Speed Mixed", text, None), ("Speed Scan", [[]] * 6, None), ("Speed Broken", broken, 3)):
    (out / name).mkdir(parents=True, exist_ok=True)
    (out / name / f"{name}.pdf").write_bytes(pdf(pages, bad))
