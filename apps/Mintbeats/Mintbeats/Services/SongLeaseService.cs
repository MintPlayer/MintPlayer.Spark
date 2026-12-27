using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.EditorHosting;

namespace Mintbeats.Services;

/// <summary>A call about the parts of a song a tab edits, as the shared client makes it (<c>LeaseCall</c>).</summary>
public sealed class LeaseRequest
{
    /// <summary>The tab's name.</summary>
    public string? Origin { get; set; }

    /// <summary><c>song</c> and track ids. Only a release may leave it out: it then lets everything go.</summary>
    public List<string?>? Parts { get; set; }

    /// <summary>What a part is asked or let go for: <c>edit</c> or <c>command</c>.</summary>
    public string? For { get; set; }

    /// <summary>The tab that a part is let go for.</summary>
    public string? Recipient { get; set; }

    /// <summary>Takes the parts from whoever holds them. The song's owner may (D38).</summary>
    public bool Force { get; set; }
}

/// <summary>The leases of a song's parts, for those who may edit it.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongLeaseService
{
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongEditing editing;
    [Inject] private readonly ISparkSession session;

    /// <summary>Takes or renews parts: 200 with what the tab holds and what others hold.</summary>
    public async Task<IResult> TakeAsync(string key, LeaseRequest request, CancellationToken ct)
        => (await TakeCoreAsync(key, request, ct)).Result;

    /// <summary>Takes what is free, and asks the holders for the rest (202). The song's owner may take it from them.</summary>
    public async Task<IResult> AskAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var (result, answer) = await TakeCoreAsync(key, request, ct);
        if (answer is not { Elsewhere.Count: > 0 })
            return result;

        editing.Ask(key.ToLowerInvariant(), HolderOf(request), access.UserName, [.. answer.Elsewhere.Select(other => other.Part)], request.For);
        return TypedResults.Json(answer, statusCode: StatusCodes.Status202Accepted);
    }

    public async Task<IResult> ReleaseAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return error;
        if (Check(request, partsRequired: false) is { } invalid)
            return invalid.ToResult();

        editing.Release(key.ToLowerInvariant(), HolderOf(request), request.Parts is null ? null : PartsOf(request), request.For, request.Recipient);
        return TypedResults.NoContent();
    }

    private async Task<(IResult Result, SongLeaseAnswer? Answer)> TakeCoreAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return (error, null);
        if (Check(request, partsRequired: true) is { } invalid)
            return (invalid.ToResult(), null);
        if (request.Force && reach.Role != ESongRole.Owner)
            return (TypedResults.StatusCode(StatusCodes.Status403Forbidden), null);

        key = key.ToLowerInvariant();
        var state = editing.Take(key, HolderOf(request), access.UserName, PartsOf(request), request.Force);
        // Read after the lease is taken: nobody else changes these parts from here on.
        long? version = state.Gained.Count > 0 ? (await session.LoadAsync<SongContent>(SongContent.IdOf(key), ct))?.Version ?? 0 : null;
        var answer = new SongLeaseAnswer(state.Held, state.Elsewhere, state.Expires, version);
        return (TypedResults.Json(answer), answer);
    }

    private EditorHolder HolderOf(LeaseRequest request) => new(request.Origin, access.UserId);

    private static List<string> PartsOf(LeaseRequest request) => [.. request.Parts!.Select(part => part!)];

    private static SongRefusal? Check(LeaseRequest request, bool partsRequired)
    {
        if (request.Origin is not { } origin || !SongEditing.TabName().IsMatch(origin))
            return SongRefusal.Invalid("invalid", "origin");
        if (request.Recipient is { } recipient && !SongEditing.TabName().IsMatch(recipient))
            return SongRefusal.Invalid("invalid", "recipient");
        if (request.For is not (null or "edit" or "command"))
            return SongRefusal.Invalid("invalid", "for");
        if (request.Parts is null)
            return partsRequired ? SongRefusal.Invalid("invalid", "parts") : null;
        return request.Parts.Count is > 0 and <= SongEditing.MaxParts && request.Parts.All(part => part is not null && SongEditing.PartName().IsMatch(part))
            ? null
            : SongRefusal.Invalid("invalid", "parts");
    }
}

/// <summary>A song's news for a tab that has it open: its owner's and its members' only (D40).</summary>
public sealed partial class SongChannel : ISparkLiveChannel
{
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongEditing editing;
    [Inject] private readonly ISparkSession session;

    private long version;

    public static string Kind => "song";

    public async Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken)
    {
        if ((await access.ReachAsync(key, ESongRole.Viewer, cancellationToken)).Error is not null)
            return false;
        version = (await session.LoadAsync<SongContent>(SongContent.IdOf(key.ToLowerInvariant()), cancellationToken))?.Version ?? 0;
        return true;
    }

    public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => editing.Follow(key.ToLowerInvariant(), version, writer, access.UserId!);
}
