using Jellyfin.Data.Events.Users;
using MediaBrowser.Controller.Events;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.HeimstattPdfReader.Notes;

/// <summary>Deletes the notes of an account together with the account.</summary>
public class NoteUserDeletedConsumer : IEventConsumer<UserDeletedEventArgs>
{
    private readonly NoteStore _store;

    public NoteUserDeletedConsumer(NoteStore store) => _store = store;

    public Task OnEvent(UserDeletedEventArgs eventArgs) => _store.DeleteUserAsync(eventArgs.Argument.Id);
}

/// <summary>The event is sent only once and after the account is gone. If the server stops in between, this finds the rest.</summary>
public class NoteCleanup : IHostedService
{
    private readonly NoteStore _store;
    private readonly IUserManager _users;
    private readonly ILogger<NoteCleanup> _logger;

    public NoteCleanup(NoteStore store, IUserManager users, ILogger<NoteCleanup> logger)
    {
        _store = store;
        _users = users;
        _logger = logger;
    }

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        // whatever goes wrong here must not keep the server from starting, and it must not delete anything
        try
        {
            var known = _users.GetUsersIds().ToHashSet();
            if (known.Count == 0)
            {
                return;
            }

            foreach (var user in _store.GetUsers().Where(id => !known.Contains(id)))
            {
                if (await _store.DeleteUserAsync(user).ConfigureAwait(false))
                {
                    _logger.LogInformation("Deleted the notes of an account that no longer exists");
                }
            }
        }
        catch (Exception e)
        {
            _logger.LogError(e, "Could not look for notes of deleted accounts");
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
