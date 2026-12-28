using System.Globalization;
using System.Text.Json;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.HeimstattPdfReader.Notes;

/// <summary>
/// The notes of the signed-in user. There is no way to name another user, not even for administrators.
/// </summary>
[ApiController]
[Authorize]
[Route("HeimstattReaderNotes/{book:guid}")]
[ApiExplorerSettings(IgnoreApi = true)]
public class NotesController : ControllerBase
{
    // the longest quote and text, six bytes for each character if a client escapes them all
    private const int MaxRequest = 32 * 1024;

    private readonly NoteStore _store;
    private readonly ILibraryManager _library;
    private readonly ILogger<NotesController> _logger;

    public NotesController(NoteStore store, ILibraryManager library, ILogger<NotesController> logger)
    {
        _store = store;
        _library = library;
        _logger = logger;
    }

    [HttpGet]
    public Task<ActionResult> Get([FromRoute] Guid book)
        => RunAsync(book, async user =>
        {
            var file = await _store.GetAsync(user, book).ConfigureAwait(false);
            return Reply(StatusCodes.Status200OK, new { file.Entries });
        });

    [HttpPut("{id:guid}")]
    [RequestSizeLimit(MaxRequest)]
    public Task<ActionResult> Put([FromRoute] Guid book, [FromRoute] Guid id)
        => RunAsync(book, async user =>
        {
            var isNew = Request.Headers.IfNoneMatch == "*" && Request.Headers.IfMatch.Count == 0;
            var revision = GetRevision();
            if (!isNew && revision is null)
            {
                return Error(StatusCodes.Status428PreconditionRequired, "revision-missing");
            }

            NoteInput? input;
            try
            {
                input = await JsonSerializer.DeserializeAsync<NoteInput>(Request.Body, NoteStore.Json, HttpContext.RequestAborted).ConfigureAwait(false);
            }
            catch (JsonException)
            {
                return Error(StatusCodes.Status400BadRequest, "invalid");
            }
            catch (BadHttpRequestException e)
            {
                return Error(e.StatusCode, "invalid");
            }

            if (id == Guid.Empty || input?.IsValid() != true)
            {
                return Error(StatusCodes.Status400BadRequest, "invalid");
            }

            return Reply(await _store.PutAsync(user, book, id, input, revision).ConfigureAwait(false));
        });

    [HttpDelete("{id:guid}")]
    public Task<ActionResult> Delete([FromRoute] Guid book, [FromRoute] Guid id)
        => RunAsync(book, async user => GetRevision() is { } revision
            ? Reply(await _store.DeleteAsync(user, book, id, revision).ConfigureAwait(false))
            : Error(StatusCodes.Status428PreconditionRequired, "revision-missing"));

    private async Task<ActionResult> RunAsync(Guid book, Func<Guid, Task<ActionResult>> action)
    {
        Response.Headers.CacheControl = "no-store";

        // An API key counts as an administrator without a user. This has to be the first check: without a user
        // the library does not check whether the book may be seen.
        if (!Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out var user) || user == Guid.Empty)
        {
            return Error(StatusCodes.Status403Forbidden, "no-user");
        }

        // the same answer for books that do not exist and books this user must not see
        if (book == Guid.Empty || _library.GetItemById<Book>(book, user) is null)
        {
            return Error(StatusCodes.Status404NotFound, "no-book");
        }

        try
        {
            return await action(user).ConfigureAwait(false);
        }
        catch (InvalidDataException e)
        {
            _logger.LogError(e, "The notes of a book are damaged, the file is left as it is");
            return Error(StatusCodes.Status500InternalServerError, "damaged");
        }
    }

    private long? GetRevision()
        => Request.Headers.IfNoneMatch.Count == 0
            && EntityTagHeaderValue.TryParse(Request.Headers.IfMatch.ToString(), out var tag)
            && !tag.IsWeak
            && long.TryParse(tag.Tag.AsSpan().Trim('"'), NumberStyles.None, CultureInfo.InvariantCulture, out var revision)
                ? revision
                : null;

    private static JsonResult Reply(NoteResult result) => result.Status switch
    {
        NoteStatus.Ok => Reply(StatusCodes.Status200OK, new { Entry = result.Note }),
        NoteStatus.Conflict => Reply(StatusCodes.Status412PreconditionFailed, new { Error = "conflict", Entry = result.Note }),
        NoteStatus.BookFull => Error(StatusCodes.Status413PayloadTooLarge, "book-full"),
        NoteStatus.UserFull => Error(StatusCodes.Status413PayloadTooLarge, "user-full"),
        _ => Error(StatusCodes.Status403Forbidden, "no-user")
    };

    private static JsonResult Error(int status, string error) => Reply(status, new { Error = error });

    // not the options of the server, the reader expects the same names in every version
    private static JsonResult Reply(int status, object value) => new(value, NoteStore.Json) { StatusCode = status };
}
