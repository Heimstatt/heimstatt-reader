using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.HeimstattPdfReader;

/// <summary>Replaces the PDF reader of jellyfin-web without changing its files.</summary>
public class Plugin : BasePlugin<BasePluginConfiguration>
{
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
    }

    public override string Name => "Heimstatt Reader";

    public override Guid Id => new("ab41d719-820b-4e75-89ee-a262e5c37682");

    public override string Description => "A reader for PDF and EPUB books in the web client, with search, speed reading, bookmarks, highlights and notes.";
}
