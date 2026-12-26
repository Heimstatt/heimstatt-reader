using System.Text;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.HeimstattPdfReader;

/// <summary>
/// Changes index.html and config.json of the web client while they are sent. The files on disk stay as they are,
/// every other request passes through untouched.
/// </summary>
public class WebClientMiddleware
{
    // both files are a few kilobytes, anything much larger is not what we expect
    private const int MaxSize = 1024 * 1024;

    private readonly RequestDelegate _next;
    private readonly IServerConfigurationManager _configuration;
    private readonly ILogger<WebClientMiddleware> _logger;
    private readonly string _version;

    public WebClientMiddleware(RequestDelegate next, IServerConfigurationManager configuration, ILogger<WebClientMiddleware> logger)
    {
        _next = next;
        _configuration = configuration;
        _logger = logger;
        _version = typeof(WebClientMiddleware).Assembly.GetName().Version!.ToString(3);
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var file = HttpMethods.IsGet(context.Request.Method) ? GetWebFile(context.Request) : null;
        var isIndex = file is "" or "index.html";
        if (!isIndex && file is not "config.json")
        {
            await _next(context).ConfigureAwait(false);
            return;
        }

        // we need the complete and uncompressed file: no "304 not modified", no ranges, no compression
        var headers = context.Request.Headers;
        headers.Remove(HeaderNames.IfNoneMatch);
        headers.Remove(HeaderNames.IfModifiedSince);
        headers.Remove(HeaderNames.IfMatch);
        headers.Remove(HeaderNames.IfUnmodifiedSince);
        headers.Remove(HeaderNames.IfRange);
        headers.Remove(HeaderNames.Range);
        headers.Remove(HeaderNames.AcceptEncoding);

        var original = context.Response.Body;
        using var buffer = new LimitedBufferStream(original, MaxSize);
        context.Response.Body = buffer;
        try
        {
            await _next(context).ConfigureAwait(false);
        }
        finally
        {
            context.Response.Body = original;
        }

        if (buffer.PassedThrough)
        {
            _logger.LogWarning("The web client file {Path} is larger than expected and was not changed", isIndex ? "index.html" : "config.json");
            return;
        }

        var body = buffer.GetBufferedData();
        var patched = context.Response.StatusCode == StatusCodes.Status200OK && body.Length > 0
            ? Patch(body, isIndex)
            : null;

        if (patched is not null)
        {
            // these describe the file on disk
            context.Response.Headers.Remove(HeaderNames.ETag);
            context.Response.Headers.Remove(HeaderNames.LastModified);
            context.Response.Headers.Remove(HeaderNames.AcceptRanges);
            context.Response.Headers.CacheControl = "no-cache";
            context.Response.ContentLength = patched.Length;
            body = patched;
        }

        if (body.Length > 0)
        {
            await original.WriteAsync(body, context.RequestAborted).ConfigureAwait(false);
        }
    }

    /// <summary>Gets the path below /web/ of the configured base URL, null for everything else.</summary>
    private string? GetWebFile(HttpRequest request)
    {
        // depending on the position in the pipeline the base URL is part of PathBase or of the path
        var path = request.PathBase.Add(request.Path);
        var web = new PathString(_configuration.GetNetworkConfiguration().BaseUrl).Add("/web/");
        return path.Value?.StartsWith(web.Value!, StringComparison.OrdinalIgnoreCase) == true
            ? path.Value[web.Value!.Length..].ToLowerInvariant()
            : null;
    }

    private byte[]? Patch(byte[] body, bool isIndex)
    {
        try
        {
            var text = Encoding.UTF8.GetString(body);
            var patched = isIndex ? WebClientPatcher.PatchIndex(text, _version) : WebClientPatcher.PatchConfig(text);
            if (patched is null)
            {
                _logger.LogWarning("{File} of the web client has an unexpected format, the PDF reader is not available", isIndex ? "index.html" : "config.json");
                return null;
            }

            return Encoding.UTF8.GetBytes(patched);
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
        {
            _logger.LogError(ex, "Changing the web client failed, the PDF reader is not available");
            return null;
        }
    }
}
