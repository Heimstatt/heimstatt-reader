using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;

namespace Jellyfin.Plugin.HeimstattPdfReader;

/// <summary>Puts <see cref="WebClientMiddleware"/> in front of the request pipeline of the server.</summary>
public class WebClientStartupFilter : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
        => app =>
        {
            app.UseMiddleware<WebClientMiddleware>();
            next(app);
        };
}
