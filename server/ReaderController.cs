using System.Collections.Frozen;
using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.HeimstattPdfReader;

/// <summary>
/// Serves the scripts of the reader. They contain no user data and are needed before anybody is signed in,
/// like the files of the web client.
/// </summary>
[ApiController]
[AllowAnonymous]
[Route(WebClientPatcher.PlayerName)]
[ApiExplorerSettings(IgnoreApi = true)]
public class ReaderController : ControllerBase
{
    private const string Prefix = "web/";

    private static readonly Assembly _assembly = typeof(ReaderController).Assembly;

    // only the embedded files can be requested, the name is never used as a path
    private static readonly FrozenSet<string> _files = _assembly.GetManifestResourceNames()
        .Where(name => name.StartsWith(Prefix, StringComparison.Ordinal))
        .Select(name => name[Prefix.Length..])
        .ToFrozenSet(StringComparer.Ordinal);

    [HttpGet("{**file}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult Get([FromRoute] string? file)
    {
        if (file is null || !_files.Contains(file))
        {
            return NotFound();
        }

        // revalidated on every start of the web client, the build id changes with every build
        Response.Headers.CacheControl = "no-cache";
        Response.Headers.XContentTypeOptions = "nosniff";
        var etag = new Microsoft.Net.Http.Headers.EntityTagHeaderValue($"\"{_assembly.ManifestModule.ModuleVersionId:N}\"");
        return File(_assembly.GetManifestResourceStream(Prefix + file)!, "text/javascript; charset=utf-8", null, etag);
    }
}
