using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.HeimstattPdfReader.Notes;

/// <summary>
/// One file for each user and book. Everything about a user happens under one lock: reading, comparing the revision,
/// checking the limits, replacing the file and deleting the account.
/// </summary>
public sealed class NoteStore
{
    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties = false,
        RespectNullableAnnotations = true,
        MaxDepth = 8
    };

    private readonly ConcurrentDictionary<Guid, SemaphoreSlim> _locks = new();
    private readonly string _root;
    private readonly Func<Guid, bool> _userExists;
    private readonly NoteLimits _limits;

    public NoteStore(string root, Func<Guid, bool> userExists, NoteLimits? limits = null)
    {
        _root = root;
        _userExists = userExists;
        _limits = limits ?? new NoteLimits();
    }

    /// <exception cref="InvalidDataException">The file is damaged. It must never be treated as an empty one.</exception>
    public Task<NoteFile> GetAsync(Guid user, Guid book)
        => LockedAsync(user, () => ReadAsync(GetPath(user, book)));

    /// <param name="revision">The revision the client knows, null to create an entry.</param>
    public Task<NoteResult> PutAsync(Guid user, Guid book, Guid id, NoteInput input, long? revision)
        => LockedAsync(user, async () =>
        {
            if (!_userExists(user))
            {
                return new NoteResult(NoteStatus.NoUser);
            }

            var file = await ReadAsync(GetPath(user, book)).ConfigureAwait(false);
            var current = file.Entries.FirstOrDefault(e => e.Id == id);
            if (current?.Revision != revision)
            {
                return new NoteResult(NoteStatus.Conflict, current);
            }

            if (current is null && file.Entries.Count >= _limits.EntriesPerBook)
            {
                return new NoteResult(NoteStatus.BookFull);
            }

            var now = DateTime.UtcNow;
            var note = new Note
            {
                Id = id,
                Revision = file.Revision + 1,
                Created = current?.Created ?? now,
                Modified = now,
                Type = input.Type,
                Page = input.Page,
                Chapter = input.Chapter,
                Offset = input.Offset,
                End = input.End,
                Text = input.Text,
                Quote = input.Quote
            };
            var entries = current is null ? file.Entries.Append(note) : file.Entries.Select(e => e.Id == id ? note : e);
            var status = await WriteAsync(user, book, file with { Revision = note.Revision, Entries = entries.ToArray() }, true).ConfigureAwait(false);
            return new NoteResult(status, status == NoteStatus.Ok ? note : null);
        });

    public Task<NoteResult> DeleteAsync(Guid user, Guid book, Guid id, long revision)
        => LockedAsync(user, async () =>
        {
            if (!_userExists(user))
            {
                return new NoteResult(NoteStatus.NoUser);
            }

            var file = await ReadAsync(GetPath(user, book)).ConfigureAwait(false);
            var current = file.Entries.FirstOrDefault(e => e.Id == id);
            if (current is null)
            {
                return new NoteResult(NoteStatus.Ok);
            }

            if (current.Revision != revision)
            {
                return new NoteResult(NoteStatus.Conflict, current);
            }

            // the file stays even without entries, it knows the last revision. Deleting works above the limits too
            var entries = file.Entries.Where(e => e.Id != id).ToArray();
            return new NoteResult(await WriteAsync(user, book, file with { Revision = file.Revision + 1, Entries = entries }, false).ConfigureAwait(false));
        });

    /// <summary>Deletes everything of an account, but only if the account is really gone.</summary>
    /// <returns>Whether something was deleted.</returns>
    public Task<bool> DeleteUserAsync(Guid user)
        => LockedAsync(user, () =>
        {
            var directory = GetDirectory(user);
            if (_userExists(user) || !Directory.Exists(directory))
            {
                return Task.FromResult(false);
            }

            Directory.Delete(directory, true);
            return Task.FromResult(true);
        });

    /// <summary>Finds the accounts notes are stored for. Directories with other names are not ours and are left alone.</summary>
    public IReadOnlyList<Guid> GetUsers()
        => !Directory.Exists(_root)
            ? []
            : Directory.EnumerateDirectories(_root)
                .Select(path => Guid.TryParseExact(Path.GetFileName(path), "N", out var id) ? id : Guid.Empty)
                .Where(id => id != Guid.Empty)
                .ToArray();

    private static async Task<NoteFile> ReadAsync(string path)
    {
        byte[] data;
        try
        {
            data = await File.ReadAllBytesAsync(path).ConfigureAwait(false);
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException)
        {
            return new NoteFile { Version = NoteFile.CurrentVersion, Revision = 0, Entries = [] };
        }

        try
        {
            var file = JsonSerializer.Deserialize<NoteFile>(data, Json);
            return file?.IsValid() == true ? file : throw new InvalidDataException($"unexpected content in {path}");
        }
        catch (JsonException e)
        {
            throw new InvalidDataException($"cannot read {path}", e);
        }
    }

    private async Task<NoteStatus> WriteAsync(Guid user, Guid book, NoteFile file, bool checkLimits)
    {
        var data = JsonSerializer.SerializeToUtf8Bytes(file, Json);
        var directory = GetDirectory(user);
        var path = GetPath(user, book);
        var temporary = path + ".tmp";
        if (checkLimits)
        {
            if (data.Length > _limits.BytesPerBook)
            {
                return NoteStatus.BookFull;
            }

            var others = !Directory.Exists(directory)
                ? 0
                : new DirectoryInfo(directory).EnumerateFiles().Where(f => f.FullName != path && f.FullName != temporary).Sum(f => f.Length);
            if (others + data.Length > _limits.BytesPerUser)
            {
                return NoteStatus.UserFull;
            }
        }

        // only the account of the server may read them
        var options = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write, Share = FileShare.None };
        if (OperatingSystem.IsWindows())
        {
            Directory.CreateDirectory(directory);
        }
        else
        {
            const UnixFileMode Owner = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            Directory.CreateDirectory(directory, Owner | UnixFileMode.UserExecute);
            options.UnixCreateMode = Owner;
        }

        try
        {
            var stream = new FileStream(temporary, options);
            await using (stream.ConfigureAwait(false))
            {
                await stream.WriteAsync(data).ConfigureAwait(false);
                stream.Flush(true);
            }

            File.Move(temporary, path, true);
        }
        catch
        {
            File.Delete(temporary);
            throw;
        }

        return NoteStatus.Ok;
    }

    private async Task<T> LockedAsync<T>(Guid user, Func<Task<T>> action)
    {
        // an API key has no user, see NotesController
        ArgumentOutOfRangeException.ThrowIfEqual(user, Guid.Empty);
        var gate = _locks.GetOrAdd(user, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            return await action().ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    // the names consist of parsed ids only, nothing a client sent becomes part of a path
    private string GetDirectory(Guid user) => Path.Combine(_root, user.ToString("N"));

    private string GetPath(Guid user, Guid book) => Path.Combine(GetDirectory(user), book.ToString("N") + ".json");
}
