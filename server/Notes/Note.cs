namespace Jellyfin.Plugin.HeimstattPdfReader.Notes;

/// <summary>What a client may send. Everything else in an entry is set by the server.</summary>
public record NoteInput
{
    public const int MaxPage = 1_000_000;
    public const int MaxChapter = 100_000;
    public const int MaxOffset = 100_000_000;
    public const int MaxQuote = 1000;
    public const int MaxText = 4000;

    /// <summary>Longest highlight, about ten pages. Only its first characters are stored as the quote.</summary>
    public const int MaxLength = 20_000;

    public required string Type { get; init; }

    /// <summary>Gets the page of a PDF, starting with 1.</summary>
    public int? Page { get; init; }

    /// <summary>Gets the chapter of an EPUB, starting with 0.</summary>
    public int? Chapter { get; init; }

    /// <summary>Gets the position in the text of the chapter, for a highlight in a PDF in the text of the page.</summary>
    public int? Offset { get; init; }

    /// <summary>Gets the position behind the last character of a highlight.</summary>
    public int? End { get; init; }

    /// <summary>Gets what the user wrote about a highlight.</summary>
    public string? Text { get; init; }

    /// <summary>Gets the text at this position, to show it and to notice another edition of the book.</summary>
    public string? Quote { get; init; }

    public bool IsValid()
    {
        var isPdf = Page is >= 1 and <= MaxPage && Chapter is null;
        var isEpub = Page is null && Chapter is >= 0 and <= MaxChapter;
        var hasOffset = Offset is >= 0 and <= MaxOffset;
        var isKnown = Type switch
        {
            // a bookmark in a PDF is the whole page
            "bookmark" => ((isPdf && Offset is null) || (isEpub && hasOffset)) && End is null && Text is null,
            "highlight" => (isPdf || isEpub) && hasOffset && End > Offset && End - Offset <= MaxLength && Quote is not null && (Text is null || Text.Length <= MaxText),
            _ => false
        };
        return isKnown && (Quote is null || Quote.Length <= MaxQuote);
    }
}

/// <summary>A stored entry.</summary>
public record Note : NoteInput
{
    public required Guid Id { get; init; }

    /// <summary>Gets the number of the change that wrote this entry, a client has to name it to change the entry.</summary>
    public required long Revision { get; init; }

    public required DateTime Created { get; init; }

    public required DateTime Modified { get; init; }
}

/// <summary>The file of one user and one book.</summary>
public record NoteFile
{
    public const int CurrentVersion = 1;

    public required int Version { get; init; }

    /// <summary>Gets the number of changes so far. It never goes back, so a revision is never used twice.</summary>
    public required long Revision { get; init; }

    public required IReadOnlyList<Note> Entries { get; init; }

    public bool IsValid()
        => Version == CurrentVersion
            && Revision >= 0
            && Entries.All(e => e is not null && e.IsValid() && e.Id != Guid.Empty && e.Revision >= 1 && e.Revision <= Revision)
            && Entries.DistinctBy(e => e.Id).Count() == Entries.Count;
}

public record NoteLimits(int EntriesPerBook = 2000, int BytesPerBook = 4 * 1024 * 1024, long BytesPerUser = 50 * 1024 * 1024);

public enum NoteStatus
{
    /// <summary>The change is stored.</summary>
    Ok,

    /// <summary>The entry was changed or deleted by someone else, nothing is stored.</summary>
    Conflict,

    /// <summary>The book has too many entries or too much text.</summary>
    BookFull,

    /// <summary>The books of this user have too much text together.</summary>
    UserFull,

    /// <summary>The account does not exist any more.</summary>
    NoUser
}

/// <param name="Note">The stored entry, for a conflict the current one or null if there is none.</param>
public readonly record struct NoteResult(NoteStatus Status, Note? Note = null);
