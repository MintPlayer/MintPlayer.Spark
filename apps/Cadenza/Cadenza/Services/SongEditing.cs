using MintPlayer.SourceGenerators.Attributes;

namespace Cadenza.Services;

/// <summary>A save somebody is about to make, or made. <paramref name="Parts"/>: <c>song</c> and/or track ids (D7), worked out by the server.</summary>
public sealed record SongEdit(string SongId, string UserId, string? UserName, string Tab, IReadOnlyCollection<string> Parts);

/// <summary>A part somebody else holds.</summary>
public sealed record SongPartHolder(string Part, string UserId, string? UserName);

/// <summary>
/// The seam for working together (D7, D11, D36–D39): the leases and live notices of the generic editor-hosting library,
/// which is being extracted from Mercator. Until it is here, <see cref="NoSongEditing"/> lets every save through and tells
/// nobody; the version check of a save still keeps two saves from overwriting each other.
/// </summary>
public interface ISongEditing
{
    /// <summary>
    /// The holders that keep this save out, or none. A lease belongs to a tab <b>and</b> a user (D36); a free part is taken by
    /// this save (D37).
    /// </summary>
    Task<IReadOnlyList<SongPartHolder>> CheckAsync(SongEdit edit, CancellationToken cancellationToken);

    /// <summary>The save is stored as <paramref name="version"/>: tell whoever has the song open.</summary>
    Task SavedAsync(SongEdit edit, long version, CancellationToken cancellationToken);

    /// <summary>D39: a member is gone. End their leases and their live connection to this song.</summary>
    Task MemberRemovedAsync(string songId, string userId, CancellationToken cancellationToken);

    /// <summary>The song is gone: drop its leases and tell whoever has it open.</summary>
    Task SongDeletedAsync(string songId, CancellationToken cancellationToken);
}

/// <summary>No leases, no notices. Replaced by registering another <see cref="ISongEditing"/>.</summary>
[Register(typeof(ISongEditing), ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAdd)]
public sealed class NoSongEditing : ISongEditing
{
    public Task<IReadOnlyList<SongPartHolder>> CheckAsync(SongEdit edit, CancellationToken cancellationToken)
        => Task.FromResult<IReadOnlyList<SongPartHolder>>([]);

    public Task SavedAsync(SongEdit edit, long version, CancellationToken cancellationToken) => Task.CompletedTask;

    public Task MemberRemovedAsync(string songId, string userId, CancellationToken cancellationToken) => Task.CompletedTask;

    public Task SongDeletedAsync(string songId, CancellationToken cancellationToken) => Task.CompletedTask;
}
