using Jellyfin.Data.Events.Users;
using Jellyfin.Plugin.HeimstattPdfReader.Notes;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Events;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Plugins;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.HeimstattPdfReader;

public class ServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddSingleton<IStartupFilter, WebClientStartupFilter>();

        // not in the folder of the plugin, Jellyfin deletes that one with the plugin
        serviceCollection.AddSingleton(services => new NoteStore(
            Path.Combine(services.GetRequiredService<IApplicationPaths>().DataPath, "heimstatt-reader", "notes"),
            id => services.GetRequiredService<IUserManager>().GetUserById(id) is not null));
        serviceCollection.AddScoped<IEventConsumer<UserDeletedEventArgs>, NoteUserDeletedConsumer>();
        serviceCollection.AddHostedService<NoteCleanup>();
    }
}
