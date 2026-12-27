using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Jellyfin.Plugin.HeimstattPdfReader;

/// <summary>The two changes to the files of the web client. Unexpected content is left alone (null).</summary>
public static class WebClientPatcher
{
    /// <summary>The name of the function in loader.js, jellyfin-web looks it up on the window object.</summary>
    public const string PlayerName = "HeimstattPdfReader";

    /// <summary>The players in config.json, one for each format. loader.js defines a function for each of them.</summary>
    private static readonly string[] _players = [PlayerName, "HeimstattEpubReader"];

    private static readonly JsonSerializerOptions _jsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly JsonDocumentOptions _documentOptions = new()
    {
        CommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true
    };

    /// <summary>Adds the loader script in front of the scripts of the web client.</summary>
    public static string? PatchIndex(string html, string version)
    {
        if (html.Contains(PlayerName, StringComparison.Ordinal))
        {
            return null;
        }

        var head = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        if (head < 0)
        {
            return null;
        }

        // relative to /web/, so it works with a base URL and behind a reverse proxy
        var script = $"<script defer src=\"../{PlayerName}/loader.js?v={version}\"></script>";
        return html.Insert(head, script);
    }

    /// <summary>Adds the reader to the players the web client loads.</summary>
    public static string? PatchConfig(string json)
    {
        JsonNode? config;
        try
        {
            config = JsonNode.Parse(json, documentOptions: _documentOptions);
        }
        catch (JsonException)
        {
            return null;
        }

        if (config is not JsonObject root || root["plugins"] is not JsonArray plugins)
        {
            return null;
        }

        if (plugins.Any(plugin => plugin is JsonValue value && value.TryGetValue<string>(out var name) && _players.Contains(name)))
        {
            return null;
        }

        foreach (var player in _players)
        {
            plugins.Add(player);
        }

        return config.ToJsonString(_jsonOptions);
    }
}
