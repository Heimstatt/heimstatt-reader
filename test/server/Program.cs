using System.Diagnostics;
using System.Text.Json;
using Jellyfin.Plugin.HeimstattPdfReader.Notes;

var root = Path.Combine(Path.GetTempPath(), "notes-" + Guid.NewGuid().ToString("N"));
var failed = 0;
var users = new HashSet<Guid>();
Guid NewUser()
{
    var id = Guid.NewGuid();
    lock (users) users.Add(id);
    return id;
}

NoteStore Store(NoteLimits? limits = null) => new(root, id => { lock (users) return users.Contains(id); }, limits);
NoteInput Page(int page, string? quote = null) => new() { Type = "bookmark", Page = page, Quote = quote };
string FileOf(Guid user, Guid book) => Path.Combine(root, user.ToString("N"), book.ToString("N") + ".json");
void Check(string name, bool ok)
{
    Console.WriteLine($"{(ok ? "ok" : "FAILED")} {name}");
    if (!ok) failed++;
}

async Task<bool> Throws<T>(Func<Task> action)
    where T : Exception
{
    try
    {
        await action();
        return false;
    }
    catch (T)
    {
        return true;
    }
}

try
{
    var store = Store();
    var (a, b, book, id) = (NewUser(), NewUser(), Guid.NewGuid(), Guid.NewGuid());

    // create, change, delete
    var created = await store.PutAsync(a, book, id, Page(3, "Anfang"), null);
    Check("an entry is created", created is { Status: NoteStatus.Ok, Note.Revision: 1 });
    Check("creating it again is a conflict and returns the stored one", await store.PutAsync(a, book, id, Page(4), null) is { Status: NoteStatus.Conflict, Note.Page: 3 });
    var changed = await store.PutAsync(a, book, id, Page(5), 1);
    Check("it can be changed with its revision", changed is { Status: NoteStatus.Ok, Note: { Revision: 2, Page: 5, Quote: null } } && changed.Note.Created == created.Note!.Created);
    Check("an old revision is a conflict", await store.PutAsync(a, book, id, Page(6), 1) is { Status: NoteStatus.Conflict, Note.Page: 5 });
    Check("deleting with an old revision is a conflict", await store.DeleteAsync(a, book, id, 1) is { Status: NoteStatus.Conflict, Note.Page: 5 });
    Check("another user sees nothing", (await store.GetAsync(b, book)).Entries.Count == 0);
    Check("a new store reads the file", (await Store().GetAsync(a, book)).Entries is [{ Page: 5 }]);
    Check("deleting works", (await store.DeleteAsync(a, book, id, 2)).Status == NoteStatus.Ok && (await store.GetAsync(a, book)).Entries.Count == 0);
    Check("deleting twice is fine", (await store.DeleteAsync(a, book, id, 2)).Status == NoteStatus.Ok);
    Check("changing a deleted entry is a conflict without an entry", await store.PutAsync(a, book, id, Page(6), 2) is { Status: NoteStatus.Conflict, Note: null });
    Check("a revision is never used again", (await store.PutAsync(a, book, id, Page(6), null)).Note?.Revision > 2);
    if (!OperatingSystem.IsWindows())
    {
        Check("only the owner can read the files", File.GetUnixFileMode(FileOf(a, book)) == (UnixFileMode.UserRead | UnixFileMode.UserWrite)
            && (File.GetUnixFileMode(Path.GetDirectoryName(FileOf(a, book))!) & (UnixFileMode)0b111_111) == 0);
    }

    // values
    Check("values out of range are invalid", new[] { Page(0), Page(-1), Page(NoteInput.MaxPage + 1), Page(1) with { Chapter = 1 }, Page(1) with { Offset = 1 },
        Page(1) with { Page = null }, Page(1) with { Page = null, Chapter = 1 }, Page(1) with { Type = "other" }, Page(1, new string('x', 1001)) }.All(n => !n.IsValid()));
    Check("values at the limits are valid", Page(NoteInput.MaxPage, new string('x', 1000)).IsValid() && new NoteInput { Type = "bookmark", Chapter = 0, Offset = 0 }.IsValid());

    var mark = new NoteInput { Type = "highlight", Chapter = 2, Offset = 10, End = 11, Quote = "x" };
    Check("highlights at the limits are valid", new[] { mark, mark with { End = 20_010 }, mark with { Text = new string('x', 4000) }, mark with { Text = string.Empty } }.All(n => n.IsValid()));
    Check("highlights out of range are invalid", new[] { mark with { End = null }, mark with { End = 10 }, mark with { End = 9 }, mark with { End = 20_011 }, mark with { Quote = null }, mark with { Text = new string('x', 4001) },
        mark with { Chapter = null }, mark with { Page = 1 }, mark with { Chapter = null, Offset = null, Page = 1 }, mark with { Type = "bookmark" }, Page(1) with { Text = "x" }, Page(1) with { End = 5 } }.All(n => !n.IsValid()));
    var marked = await store.PutAsync(a, book, Guid.NewGuid(), mark with { Text = "Notiz" }, null);
    var onPage = new NoteInput { Type = "highlight", Page = 3, Offset = 0, End = 5, Quote = "x" };
    Check("highlights in a PDF at the limits are valid", new[] { onPage, onPage with { End = 20_000 }, onPage with { Text = "Notiz" } }.All(n => n.IsValid()));
    Check("highlights in a PDF out of range are invalid", new[] { onPage with { Offset = null }, onPage with { End = null }, onPage with { End = 0 }, onPage with { End = 20_001 }, onPage with { Page = 0 }, onPage with { Page = null },
        onPage with { Chapter = 1 }, onPage with { Quote = null }, onPage with { Offset = -1 } }.All(n => !n.IsValid()));
    Check("a bookmark in a PDF has no offset", !new NoteInput { Type = "bookmark", Page = 3, Offset = 0 }.IsValid() && new NoteInput { Type = "bookmark", Page = 3 }.IsValid());
    Check("a highlight is stored with its text", (await Store().GetAsync(a, book)).Entries.Single(x => x.Id == marked.Note!.Id) is { End: 11, Text: "Notiz", Offset: 10 });
    var emptied = await store.PutAsync(a, book, marked.Note!.Id, mark, marked.Note.Revision);
    Check("the text can be removed again", emptied is { Status: NoteStatus.Ok, Note.Text: null });

    // many at the same time: nothing is lost
    var c = NewUser();
    await Task.WhenAll(Enumerable.Range(1, 100).Select(i => Task.Run(() => store.PutAsync(c, book, Guid.NewGuid(), Page(i), null))));
    var all = await store.GetAsync(c, book);
    Check("100 entries at the same time are all stored", all.Entries.Select(e => e.Page).Distinct().Count() == 100 && all.Entries.Select(e => e.Revision).Distinct().Count() == 100);
    var target = all.Entries[0];
    var results = await Task.WhenAll(Enumerable.Range(1, 20).Select(i => Task.Run(() => store.PutAsync(c, book, target.Id, Page(i + 200), target.Revision))));
    Check("of 20 changes of one entry exactly one wins", results.Count(r => r.Status == NoteStatus.Ok) == 1 && results.Count(r => r.Status == NoteStatus.Conflict) == 19);

    // limits, exact and one above
    var d = NewUser();
    var small = Store(new NoteLimits(EntriesPerBook: 5));
    results = await Task.WhenAll(Enumerable.Range(1, 9).Select(i => Task.Run(() => small.PutAsync(d, book, Guid.NewGuid(), Page(i), null))));
    Check("the number of entries is limited", results.Count(r => r.Status == NoteStatus.Ok) == 5 && results.Count(r => r.Status == NoteStatus.BookFull) == 4);
    var kept = (await small.GetAsync(d, book)).Entries[0];
    Check("a full book can still be changed", (await small.PutAsync(d, book, kept.Id, Page(77), kept.Revision)).Status == NoteStatus.Ok);

    var e = NewUser();
    var bytes = Store(new NoteLimits(BytesPerBook: 3000));
    var stored = 0;
    while ((await bytes.PutAsync(e, book, Guid.NewGuid(), Page(1, new string('ä', 200)), null)).Status == NoteStatus.Ok) stored++;
    Check("the size of a book is limited", stored > 1 && new FileInfo(FileOf(e, book)).Length <= 3000 && (await bytes.GetAsync(e, book)).Entries.Count == stored);

    var f = NewUser();
    var quota = Store(new NoteLimits(BytesPerUser: 4000));
    results = await Task.WhenAll(Enumerable.Range(1, 40).Select(i => Task.Run(() => quota.PutAsync(f, Guid.NewGuid(), Guid.NewGuid(), Page(i, new string('x', 100)), null))));
    var used = new DirectoryInfo(Path.Combine(root, f.ToString("N"))).EnumerateFiles().Sum(x => x.Length);
    Check($"different books at the same time stay within the size for a user ({used} bytes)", used is > 3000 and <= 4000 && results.Any(r => r.Status == NoteStatus.UserFull));
    var tight = Store(new NoteLimits(BytesPerUser: 10));
    var first = Directory.EnumerateFiles(Path.Combine(root, f.ToString("N"))).First();
    var firstBook = Guid.Parse(Path.GetFileNameWithoutExtension(first));
    var entry = (await tight.GetAsync(f, firstBook)).Entries[0];
    Check("deleting works above the limits", (await tight.DeleteAsync(f, firstBook, entry.Id, entry.Revision)).Status == NoteStatus.Ok);

    // the real limits, the files are prepared because writing them entry by entry takes long
    async Task Prepare(Guid user, Guid target, int count, int quote)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(FileOf(user, target))!);
        var entries = Enumerable.Range(1, count).Select(i => new Note { Id = Guid.NewGuid(), Revision = i, Created = DateTime.UtcNow, Modified = DateTime.UtcNow, Type = "bookmark", Page = i, Quote = new string('x', quote) });
        await File.WriteAllBytesAsync(FileOf(user, target), JsonSerializer.SerializeToUtf8Bytes(new NoteFile { Version = 1, Revision = count, Entries = entries.ToArray() }, NoteStore.Json));
    }

    var h = NewUser();
    await Prepare(h, book, 1999, 1000);
    var watch = Stopwatch.StartNew();
    var at2000 = await store.PutAsync(h, book, Guid.NewGuid(), Page(1), null);
    Check($"entry 2000 is stored ({watch.ElapsedMilliseconds} ms)", at2000.Status == NoteStatus.Ok);
    Check("entry 2001 is refused", (await store.PutAsync(h, book, Guid.NewGuid(), Page(1), null)).Status == NoteStatus.BookFull && (await store.GetAsync(h, book)).Entries.Count == 2000);

    // letters like ä take six bytes in the file, only such a book can reach 4 MB
    var wide = Guid.NewGuid();
    await Prepare(h, wide, 600, 1000);
    var full = (await store.GetAsync(h, wide)).Entries.Select(x => x with { Quote = new string('ä', 1000) }).ToArray();
    await File.WriteAllBytesAsync(FileOf(h, wide), JsonSerializer.SerializeToUtf8Bytes(new NoteFile { Version = 1, Revision = 600, Entries = full }, NoteStore.Json));
    var added = 0;
    while (added < 200 && (await store.PutAsync(h, wide, Guid.NewGuid(), Page(1, new string('ä', 1000)), null)).Status == NoteStatus.Ok) added++;
    var size = new FileInfo(FileOf(h, wide)).Length;
    Check($"a book stops right below 4 MB ({size} bytes)", added is > 0 and < 200 && size <= 4 * 1024 * 1024 && size > (4 * 1024 * 1024) - 7000);

    var k = NewUser();
    for (var i = 0; i < 20; i++) await Prepare(k, Guid.NewGuid(), 1999, 1000);
    long Used() => new DirectoryInfo(Path.Combine(root, k.ToString("N"))).EnumerateFiles().Sum(x => x.Length);
    var rest = (50 * 1024 * 1024) - Used();
    var fill = Path.Combine(root, k.ToString("N"), Guid.NewGuid().ToString("N") + ".json");
    await File.WriteAllBytesAsync(fill, new byte[rest - 2000]);
    added = 0;
    var last = Guid.NewGuid();
    while (added < 50 && (await store.PutAsync(k, last, Guid.NewGuid(), Page(1, new string('x', 100)), null)).Status == NoteStatus.Ok) added++;
    Check($"a user stops right below 50 MB ({Used()} bytes)", added is > 0 and < 50 && Used() <= 50 * 1024 * 1024 && Used() > (50 * 1024 * 1024) - 400);

    // a full disk: NOTES_SMALL names a directory on a file system of a few megabytes
    if (Environment.GetEnvironmentVariable("NOTES_SMALL") is { Length: > 0 } small2)
    {
        var tiny = new NoteStore(small2, _ => true);
        var stopped = false;
        var written = 0;
        while (!stopped && written < 5000)
        {
            try
            {
                await tiny.PutAsync(a, book, Guid.NewGuid(), Page(1, new string('x', 1000)), null);
                written++;
                if (written == 200) await File.WriteAllBytesAsync(Path.Combine(small2, "ballast"), new byte[new DriveInfo(small2).AvailableFreeSpace - 300_000]);
            }
            catch (IOException)
            {
                stopped = true;
            }
        }

        var after = await tiny.GetAsync(a, book);
        Check($"a full disk loses nothing that was stored ({written} entries)", stopped && written > 200 && after.Entries.Count == written);
        Check("and leaves no half file", Directory.GetFiles(Path.Combine(small2, a.ToString("N"))).Length == 1);
        File.Delete(Path.Combine(small2, "ballast"));
        Check("it goes on once there is space", (await tiny.PutAsync(a, book, Guid.NewGuid(), Page(1), null)).Status == NoteStatus.Ok);
    }

    // damaged files
    foreach (var (name, content) in new[]
    {
        ("empty", string.Empty), ("cut off", "{\"version\":1,\"revision\":1,\"entr"), ("null", "null"), ("newer version", "{\"version\":2,\"revision\":0,\"entries\":[]}"),
        ("unknown field", "{\"version\":1,\"revision\":0,\"entries\":[],\"x\":1}"), ("empty entry", "{\"version\":1,\"revision\":0,\"entries\":[null]}"), ("no entries", "{\"version\":1,\"revision\":0,\"entries\":null}")
    })
    {
        var other = Guid.NewGuid();
        File.WriteAllText(FileOf(a, other), content);
        var refused = await Throws<InvalidDataException>(() => store.GetAsync(a, other)) && await Throws<InvalidDataException>(() => store.PutAsync(a, other, id, Page(1), null));
        Check($"a damaged file is an error and stays as it is: {name}", refused && File.ReadAllText(FileOf(a, other)) == content);
    }

    // a write that is interrupted
    var g = NewUser();
    await store.PutAsync(g, book, id, Page(1), null);
    var before = File.ReadAllText(FileOf(g, book));
    File.WriteAllText(FileOf(g, book) + ".tmp", "{\"vers");
    Check("a rest of an interrupted write does not matter", (await store.GetAsync(g, book)).Entries is [{ Page: 1 }] && (await store.PutAsync(g, book, Guid.NewGuid(), Page(2), null)).Status == NoteStatus.Ok
        && !File.Exists(FileOf(g, book) + ".tmp"));
    before = File.ReadAllText(FileOf(g, book));
    Directory.CreateDirectory(FileOf(g, book) + ".tmp");
    var failedWrite = false;
    try
    {
        await store.PutAsync(g, book, Guid.NewGuid(), Page(3), null);
    }
    catch (Exception)
    {
        failedWrite = true;
    }

    Check("a write that fails keeps the old file", failedWrite && File.ReadAllText(FileOf(g, book)) == before);

    // accounts
    Check("the notes of an existing account are not deleted", !await store.DeleteUserAsync(a) && File.Exists(FileOf(a, book)));
    var writing = Enumerable.Range(1, 200).Select(i => Task.Run(() => store.PutAsync(c, Guid.NewGuid(), Guid.NewGuid(), Page(i), null))).ToArray();
    await writing[20];
    lock (users) users.Remove(c);
    var deleted = await store.DeleteUserAsync(c);
    results = await Task.WhenAll(writing);
    Check($"writes that are still running do not bring back a deleted account ({results.Count(r => r.Status == NoteStatus.NoUser)} refused)", deleted && !Directory.Exists(Path.Combine(root, c.ToString("N"))));
    Directory.CreateDirectory(Path.Combine(root, "something else"));
    Check("other folders are not taken for accounts", store.GetUsers().Count > 0 && store.GetUsers().All(u => u == a || u == d || u == e || u == f || u == g || u == h || u == k));
    Check("an empty user id is refused", await Throws<ArgumentOutOfRangeException>(() => store.GetAsync(Guid.Empty, book)));
}
finally
{
    Directory.Delete(root, true);
}

Console.WriteLine(failed == 0 ? "all passed" : $"{failed} failed");
return failed == 0 ? 0 : 1;
