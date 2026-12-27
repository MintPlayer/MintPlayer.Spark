using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.EditorHosting;

namespace Mintbeats.Services;

/// <summary>A save that is about to be made. <paramref name="Parts"/>: <c>song</c> and/or track ids (D7), worked out by the server.</summary>
public sealed record SongEdit(string Key, EditorHolder Holder, string? UserName, IReadOnlyCollection<string> Parts);

/// <summary>What a tab hears back about the parts it asked for. The names are the shared client's (<c>LeaseAnswer</c>).</summary>
/// <param name="Version">The content's version, when the tab got a part it did not have: it needs that version before it changes the part.</param>
public sealed record SongLeaseAnswer(
    IReadOnlyList<string> Held,
    IReadOnlyList<EditorPartElsewhere> Elsewhere,
    DateTimeOffset Expires,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] long? Version);

/// <summary>
/// Working together in a song (docs/mintbeats_PRD.md D7, D11, D36 to D39): who holds which part, and the news of saves and leases. Both are the shared
/// editor-hosting library's; here is what a song has of its own. A lease belongs to a tab and a user. In memory: Mintbeats runs as one instance.
/// Whoever calls this has checked the user's role (<see cref="SongAccess"/>).
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class SongEditing
{
    [Inject] private readonly TimeProvider time;

    /// <summary>The most parts one call names: more than a song has tracks.</summary>
    public const int MaxParts = 128;

    /// <summary>A part that was handed over is kept this long for whoever asked for it.</summary>
    private static readonly TimeSpan Reservation = TimeSpan.FromSeconds(10);

    private EditorLeases<object>? leases;
    private EditorNews<object>? news;

    // Made on first use: a field initializer runs before the injected clock is set.
    private EditorLeases<object> Leases => LazyInitializer.EnsureInitialized(ref leases, () => new(time) { Options = new() { Reservation = Reservation } });

    private EditorNews<object> News => LazyInitializer.EnsureInitialized(ref news, () => new(time));

    /// <summary>The tab's name, as the browser makes it.</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{1,64}$")]
    public static partial Regex TabName();

    /// <summary><c>song</c> or a track's id.</summary>
    [GeneratedRegex("^[a-z0-9_-]{1,64}$")]
    public static partial Regex PartName();

    public EditorLeaseState Take(string key, EditorHolder holder, string? name, IReadOnlyCollection<string> parts, bool force)
    {
        var state = Leases.Take(key, holder, parts, name: name, force: force);
        if (state.Gained.Count > 0)
            News.PublishLease(key, "taken", holder.Tab, state.Gained, userId: holder.UserId, name: name);
        return state;
    }

    /// <summary>Asks the holders for these parts.</summary>
    public void Ask(string key, EditorHolder holder, string? name, IReadOnlyCollection<string> parts, string? purpose)
        => News.PublishLease(key, "request", holder.Tab, parts, purpose, userId: holder.UserId, name: name);

    /// <summary>Lets the tab's parts go; all of them when <paramref name="parts"/> is null.</summary>
    public void Release(string key, EditorHolder holder, IReadOnlyCollection<string>? parts, string? purpose = null, string? recipient = null)
    {
        if (Leases.Release(key, holder, parts, recipient) is { Count: > 0 } released)
            News.PublishLease(key, "released", holder.Tab, released, purpose, recipient, holder.UserId);
    }

    /// <summary>
    /// The save gets the parts it changes that are free, and those are the answer. Null: somebody else holds one of them. After it comes
    /// <see cref="Saved"/> or <see cref="NotSaved"/>.
    /// </summary>
    public IReadOnlyList<string>? Claim(SongEdit edit) => Leases.ClaimForSave(edit.Key, edit.Holder, edit.Parts, edit.UserName);

    /// <summary>Who holds what, beside this tab.</summary>
    public IReadOnlyList<EditorPartElsewhere> Elsewhere(string key, EditorHolder holder) => Leases.Elsewhere(key, holder);

    /// <summary>The save is stored as <paramref name="version"/>: everybody who has the song open hears of it.</summary>
    public void Saved(SongEdit edit, long version, IReadOnlyCollection<string> removedTracks, IReadOnlyCollection<string> gained)
    {
        Leases.Saved(edit.Key, edit.Parts, removedTracks);
        // The saves themselves are in the store (SongSave), so nothing of them is kept here.
        News.PublishSave(edit.Key, version, edit.Holder.Tab, save: _ => { });
        if (gained.Count > 0)
            News.PublishLease(edit.Key, "taken", edit.Holder.Tab, gained, userId: edit.Holder.UserId, name: edit.UserName);
    }

    /// <summary>The save did not go through: what it got is free again.</summary>
    public void NotSaved(SongEdit edit, IReadOnlyCollection<string> gained)
    {
        if (gained.Count > 0)
            Release(edit.Key, edit.Holder, gained);
    }

    /// <summary>D39: the user may not edit the song any more. Their leases end, and so does the live connection of each of their tabs.</summary>
    public void DropUser(string songId, string userId)
    {
        var key = KeyOf(songId);
        if (Leases.DropUser(key, userId) is { Count: > 0 } parts)
            News.PublishLease(key, "released", origin: null, parts);
        News.End(key, userId);
    }

    /// <summary>The song is gone: there is nothing left to follow.</summary>
    public void SongDeleted(string songId) => News.End(KeyOf(songId));

    public IDisposable Follow(string key, long version, ISparkLiveChannelWriter follower, string userId)
        => News.Follow(key, version, state: null, follower, userId);

    private static string KeyOf(string songId) => SongKeys.KeyOf(songId).ToLowerInvariant();
}
