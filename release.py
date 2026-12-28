#!/usr/bin/env python3
"""Pack a built plugin into an installable ZIP and write the repository manifest.

Usage: release.py <Jellyfin.Plugin.HeimstattPdfReader.dll> <base URL of the download> <output directory> <changelog>

Versions already listed in manifest.json next to this script are kept.
"""
import hashlib, json, pathlib, re, sys, zipfile
from datetime import datetime, timezone

dll, base_url, out = pathlib.Path(sys.argv[1]), sys.argv[2].rstrip("/"), pathlib.Path(sys.argv[3])
root = pathlib.Path(__file__).resolve().parent
version = re.search(r"<Version>([\d.]+)</Version>", (root / "server/Jellyfin.Plugin.HeimstattPdfReader.csproj").read_text())[1]
abi = re.search(r"<JellyfinVersion>([\d.]+)</JellyfinVersion>", (root / "server/Jellyfin.Plugin.HeimstattPdfReader.csproj").read_text())[1] + ".0"
guid = re.search(r'Id => new\("([0-9a-f-]+)"\)', (root / "server/Plugin.cs").read_text())[1]
web = json.loads((root / "web/package.json").read_text())["version"]
if version != web + ".0":
    sys.exit(f"version mismatch: server {version}, web {web}")

now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
about = {
    "guid": guid,
    "name": "Heimstatt Reader",
    "description": "A reader for PDF and EPUB books in the Jellyfin web client: zoom and font size, page by page or "
                   "continuous scrolling, search, speed reading, bookmarks, highlights and notes. Written by an AI (Claude), see the README.",
    "overview": "A better reader for PDF and EPUB books in the web client",
    "owner": "Heimstatt",
    "category": "Books",
}
out.mkdir(parents=True, exist_ok=True)
archive = out / f"heimstatt-reader_{version}.zip"
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
    z.write(dll, dll.name)
    z.write(root / "LICENSE", "LICENSE")
    z.write(root / "THIRD-PARTY.md", "THIRD-PARTY.md")
    z.writestr("meta.json", json.dumps({**about, "version": version, "targetAbi": abi, "timestamp": now, "changelog": sys.argv[4]}, indent=2))
old = root / "manifest.json"
old = [v for v in json.loads(old.read_text())[0]["versions"] if v["version"] != version] if old.exists() else []
manifest = [{**about, "versions": [{
    "version": version, "changelog": sys.argv[4], "targetAbi": abi, "sourceUrl": f"{base_url}/{archive.name}",
    # Jellyfin only knows MD5 here
    "checksum": hashlib.md5(archive.read_bytes()).hexdigest(), "timestamp": now}] + old}]
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(archive, archive.stat().st_size, "bytes, sha256", hashlib.sha256(archive.read_bytes()).hexdigest())
