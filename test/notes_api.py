"""Tests the notes of the server against a running Jellyfin. Runs on the server itself as root:
python3 notes_api.py <id of a book> [restart]
Creates a temporary API key and three accounts and deletes them again. "restart" also restarts the service jellyfin."""
import datetime, json, os, secrets, sqlite3, subprocess, sys, threading, time, urllib.error, urllib.request, uuid

DATA = os.environ.get("JF_DATA", "/var/lib/jellyfin/data"); B = os.environ.get("JF_URL", "http://127.0.0.1:8096")
BOOK = sys.argv[1]; NOTES = f"{DATA}/heimstatt-reader/notes"; K = secrets.token_hex(16); results = []


def check(name, ok, info=""):
    results.append(bool(ok)); print("ok  " if ok else "FAIL", name, "" if ok else info)


def call(method, path, token=None, body=None, headers=None, raw=None):
    data = raw if raw is not None else None if body is None else json.dumps(body).encode()
    auth = 'MediaBrowser Client="test", Device="test", DeviceId="%s", Version="1"' % (token or "none")[:8] + (f', Token="{token}"' if token else "")
    request = urllib.request.Request(B + path, method=method, data=data, headers={"Content-Type": "application/json", "Authorization": auth, **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=30) as r: status, text = r.status, r.read()
    except urllib.error.HTTPError as e: status, text = e.code, e.read()
    try: return status, json.loads(text) if text else None
    except ValueError: return status, text


def notes(method, token, entry=None, body=None, book=BOOK, rev=None, **kw):
    headers = {"If-None-Match": "*"} if rev is None else {"If-Match": f'"{rev}"'}
    return call(method, f"/HeimstattReaderNotes/{book}" + (f"/{entry}" if entry else ""), token, body, {} if method == "GET" else headers, **kw)


def wait():
    for _ in range(60):
        try:
            if call("GET", "/System/Info/Public")[0] == 200: return
        except OSError: pass
        time.sleep(1)
    raise SystemExit("server does not answer")


db = sqlite3.connect(f"{DATA}/jellyfin.db", timeout=20); now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S.0000000")
db.execute("insert into ApiKeys(DateCreated,DateLastActivity,Name,AccessToken) values(?,?,?,?)", (now, now, "notes-test", K)); db.commit()
users = {}
try:
    for name in ("notes-a", "notes-b", "notes-c"):
        pw = secrets.token_urlsafe(16); status, user = call("POST", "/Users/New", K, {"Name": name, "Password": pw})
        assert status == 200, (name, status, user)
        users[name] = [user["Id"], call("POST", "/Users/AuthenticateByName", body={"Username": name, "Pw": pw})[1]["AccessToken"]]
        if name == "notes-c":  # may not see any library
            assert call("POST", f"/Users/{user['Id']}/Policy", K, {**user["Policy"], "EnableAllFolders": False, "EnabledFolders": []})[0] == 204
    (ida, a), (idb, b), (idc, c) = users.values(); one = str(uuid.uuid4()); mark = {"type": "bookmark", "page": 3, "quote": "<b>Text</b> & Umlaute äöü 😀"}

    check("without signing in", [notes(m, None, None if m == "GET" else one, mark if m == "PUT" else None)[0] for m in ("GET", "PUT", "DELETE")] == [401] * 3)
    check("an API key has no notes and is refused", [notes(m, K, None if m == "GET" else one, mark if m == "PUT" else None, rev=1)[0] for m in ("GET", "PUT", "DELETE")] == [403] * 3)
    s, r = notes("GET", a); check("no notes at the start", s == 200 and r == {"entries": []}, (s, r))
    s, r = notes("PUT", a, one, mark); check("a bookmark is stored", s == 200 and r["entry"]["quote"] == mark["quote"] and r["entry"]["id"] == one, (s, r)); rev = r["entry"]["revision"]
    s, r = notes("GET", a); check("and read again", s == 200 and [e["id"] for e in r["entries"]] == [one], (s, r))
    check("another user does not see it", notes("GET", b) == (200, {"entries": []}))
    s, r = notes("PUT", b, one, {"type": "bookmark", "page": 9}); check("the same id of another user is another entry", s == 200, (s, r))
    check("another user cannot delete it", notes("DELETE", b, one, rev=r["entry"]["revision"])[0] == 200 and len(notes("GET", a)[1]["entries"]) == 1)
    for extra in (f"?userId={ida}", f"?UserId={ida}&api_key={b}"):
        s, r = call("GET", f"/HeimstattReaderNotes/{BOOK}{extra}", b); check("a user id in the address changes nothing", (s, r) == (200, {"entries": []}), (s, r))
    s, r = notes("PUT", b, str(uuid.uuid4()), {**mark, "userId": ida}); check("nor one in the entry", s == 400, (s, r))
    hidden = [notes("GET", c), notes("PUT", c, one, mark), notes("DELETE", c, one, rev=1)]; unknown = notes("GET", a, book=str(uuid.uuid4()))
    check("a book the user must not see looks like one that does not exist", all(h == unknown for h in hidden) and unknown[0] == 404, (hidden, unknown))
    folder = next(i["Id"] for i in call("GET", f"/Users/{ida}/Views", a)[1]["Items"]); check("only for books", notes("GET", a, book=folder)[0] == 404)
    check("no files for refused requests", not os.path.exists(f"{NOTES}/{idc}") and not os.path.exists(f"{NOTES}/{'0' * 32}"))

    s, r = notes("PUT", a, one, mark); check("creating it twice is a conflict with the stored one", s == 412 and r["entry"]["revision"] == rev, (s, r))
    s, r = notes("PUT", a, one, {"type": "bookmark", "page": 4}, rev=rev); check("changing it", s == 200 and r["entry"]["page"] == 4, (s, r)); new = r["entry"]["revision"]
    check("with an old revision", notes("PUT", a, one, mark, rev=rev)[0] == 412 and notes("DELETE", a, one, rev=rev)[0] == 412)
    bare = [call("PUT", f"/HeimstattReaderNotes/{BOOK}/{one}", a, mark, h)[0] for h in ({}, {"If-Match": "*"}, {"If-Match": f'W/"{new}"'}, {"If-Match": "x"}, {"If-Match": f'"{new}"', "If-None-Match": "*"})] + [call("DELETE", f"/HeimstattReaderNotes/{BOOK}/{one}", a)[0]]
    check("without naming the revision", bare == [428] * 6, bare)

    base = {"type": "bookmark", "page": 1}; two = str(uuid.uuid4())
    bad = {"empty": b"", "null": b"null", "no JSON": b"{", "list": b"[]", "unknown field": {**base, "x": 1}, "page 0": {**base, "page": 0}, "page as text": {**base, "page": "1"}, "page and chapter": {**base, "chapter": 1, "offset": 0},
           "no place": {"type": "bookmark"}, "chapter only": {"type": "bookmark", "chapter": 1}, "negative": {"type": "bookmark", "chapter": -1, "offset": 0}, "other type": {**base, "type": "x"}, "no type": {"page": 1}, "own revision": {**base, "revision": 5},
           "long quote": {**base, "quote": "x" * 1001}, "field twice": b'{"type":"bookmark","page":1,"page":2}', "half a character": b'{"type":"bookmark","page":1,"quote":"\\ud83d"}', "nested": b'{"type":' + b"[" * 5000 + b"]" * 5000 + b"}"}
    for name, value in bad.items():
        s, r = notes("PUT", a, two, **({"raw": value} if isinstance(value, bytes) else {"body": value})); check(f"refused: {name}", s == 400, (s, r))
    s, r = notes("PUT", a, two, {**base, "quote": "x" * 40000}); check("a large request is refused", s == 413, (s, r))
    check("bad ids", notes("PUT", a, "x", base)[0] == 404 and notes("PUT", a, str(uuid.UUID(int=0)), base)[0] == 400 and notes("GET", a, book="..%2f..%2fx")[0] == 404)
    s, r = notes("PUT", a, two, {**base, "quote": "😀" * 500}); check("a quote at the limit is stored", s == 200, (s, r)); check("nothing else was stored", len(notes("GET", a)[1]["entries"]) == 2)
    mark = {"type": "highlight", "chapter": 1, "offset": 5, "end": 9, "quote": "Text"}; three = str(uuid.uuid4())
    for name, value in {"highlight without end": {k: v for k, v in mark.items() if k != "end"}, "highlight backwards": {**mark, "end": 5}, "text too long": {**mark, "text": "x" * 4001}, "text for a bookmark": {**base, "text": "x"}, "highlight in a PDF without offset": {"type": "highlight", "page": 1, "end": 3, "quote": "x"}}.items():
        s, r = notes("PUT", a, three, value); check(f"refused: {name}", s == 400, (s, r))
    s, r = notes("PUT", a, three, {**mark, "end": 1005, "quote": "\u00e4" * 1000, "text": "\u00f6" * 4000}); check("the longest highlight, every letter escaped", s == 200 and len(r["entry"]["text"]) == 4000, (s, str(r)[:200]))
    check("another user does not see the note", all(e["type"] == "bookmark" for e in notes("GET", b)[1]["entries"])); check("deleted again", notes("DELETE", a, three, rev=r["entry"]["revision"])[0] == 200)
    path = f"{NOTES}/{ida}/{BOOK}.json"
    check("one file, only for the server", os.path.isfile(path) and oct(os.stat(path).st_mode & 0o777) == "0o600" and oct(os.stat(os.path.dirname(path)).st_mode & 0o777) == "0o700", os.listdir(NOTES))

    got = []; ts = [threading.Thread(target=lambda n=n: got.append(notes("PUT", b, str(uuid.uuid4()), {"type": "bookmark", "page": n})[0])) for n in range(1, 41)]
    [t.start() for t in ts]; [t.join() for t in ts]
    check("40 requests at the same time", got == [200] * 40 and {e["page"] for e in notes("GET", b)[1]["entries"]} == set(range(1, 41)), got)

    content = open(path).read(); open(path, "w").write(content[:50])
    check("a damaged file is an error", notes("GET", a) == (500, {"error": "damaged"}) and notes("PUT", a, str(uuid.uuid4()), base)[0] == 500 and open(path).read() == content[:50]); open(path, "w").write(content)
    if "restart" in sys.argv:
        orphan = f"{NOTES}/{uuid.uuid4().hex}"; os.mkdir(orphan); open(f"{orphan}/{BOOK}.json", "w").write(content); keep = f"{NOTES}/not-ours"; os.mkdir(keep)
        subprocess.run(["chown", "-R", "jellyfin:jellyfin", orphan], check=True); subprocess.run(["systemctl", "restart", "jellyfin"], check=True); time.sleep(3); wait(); time.sleep(3)
        check("still there after a restart", len(notes("GET", a)[1]["entries"]) == 2 and len(notes("GET", b)[1]["entries"]) == 40)
        check("a restart deletes what belongs to no account, and nothing else", not os.path.exists(orphan) and os.path.isdir(keep) and os.path.isfile(path)); os.rmdir(keep)
    call("DELETE", f"/Users/{ida}", K); time.sleep(1)
    check("deleting the account deletes its notes only", not os.path.exists(f"{NOTES}/{ida}") and os.path.isdir(f"{NOTES}/{idb}"))
    check("its session is over", notes("GET", a)[0] == 401)
finally:
    for user, _ in users.values(): call("DELETE", f"/Users/{user}", K)
    db.execute("delete from ApiKeys where AccessToken=?", (K,)); db.commit()
    left = [i for i, _ in users.values() if os.path.exists(f"{NOTES}/{i}")]; check("nothing is left behind", not left, left)
print(f"{sum(results)}/{len(results)}"); sys.exit(0 if all(results) else 1)
