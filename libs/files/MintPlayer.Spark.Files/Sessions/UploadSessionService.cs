using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>A part as a batch's <c>parts</c> field declares it.</summary>
internal sealed record UploadPartDeclaration(string? Name, long Size, JsonElement? Meta);

/// <summary>
/// Upload sessions (D34 of docs/mercator_PRD.md, §5.15): opens them for the signed-in user, streams each batch's parts to
/// the kind's handler, commits and aborts them, and sweeps the idle ones. A session answers 404 to anyone but its user.
/// </summary>
[Register(ServiceLifetime.Scoped, "SparkUploadSessionsServices")]
internal sealed partial class UploadSessionService
{
    /// <summary>The <c>parts</c> field's JSON.</summary>
    internal const int MaxDeclarationBytes = 1024 * 1024;

    internal const int MaxNameLength = 200;

    /// <summary>The idle mark is written at most this often, so a stream of batches writes the session rarely.</summary>
    internal static readonly TimeSpan TouchInterval = TimeSpan.FromMinutes(1);

    /// <summary>How long after its idle deadline a session's document expires, should the sweeper never have run.</summary>
    internal static readonly TimeSpan ExpiryGrace = TimeSpan.FromDays(1);

    /// <summary>How long a committed session keeps its answer for a retried commit.</summary>
    internal static readonly TimeSpan CommittedRetention = TimeSpan.FromHours(1);

    [GeneratedRegex("^[0-9a-f]{32}$")]
    private static partial Regex TokenPattern();

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly IEnumerable<ISparkUploadSessionHandler> handlers;
    [Inject] private readonly IOptions<SparkUploadSessionOptions> options;
    [Inject] private readonly TimeProvider clock;
    [Inject] private readonly ILogger<UploadSessionService> logger;

    private SparkUploadSessionOptions O => options.Value;

    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    public async Task<IResult> OpenAsync(string? kind, string? target, JsonElement data, CancellationToken cancellationToken)
    {
        if (currentUser.Id is not { Length: > 0 } userId) return TypedResults.Unauthorized();
        if (kind is null || HandlerOf(kind) is not { } handler) return Refuse(400, "session.kind", "No upload handler serves this kind.");
        target ??= string.Empty;
        if (target.Length > MaxNameLength) return Refuse(400, "session.target", $"A target is at most {MaxNameLength} characters.");

        // A collection scan, no index: sessions are few and short-lived.
        var open = new List<SparkUploadSession>();
        await foreach (var row in session.StreamAsync(session.Query<SparkUploadSession>(), cancellationToken))
        {
            if (row.Document is { } other && other.UserId == userId && other.State == SparkUploadSessionState.Open)
                open.Add(other);
        }
        var replaced = open.Where(s => s.Kind == kind && s.Target == target).ToList();
        if (open.Count - replaced.Count >= O.MaxOpenSessionsPerUser)
            return Refuse(429, "session.limit", $"At most {O.MaxOpenSessionsPerUser} uploads may be open at once. Finish or cancel one first.");
        // The user started this upload over: the earlier one's parts go.
        foreach (var earlier in replaced)
            await EndAsync(earlier, cancellationToken);

        var now = Now;
        var token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var result = await handler.OpenAsync(new SparkUploadSessionInfo(token, kind, target, userId, null, now), data, cancellationToken);
        if (!result.Succeeded) return Refuse(result);

        var stored = new SparkUploadSession
        {
            Id = SparkUploadSession.IdFor(token),
            Token = token,
            UserId = userId,
            Kind = kind,
            Target = target,
            HandlerState = result.State,
            State = SparkUploadSessionState.Open,
            CreatedAtUtc = now,
            TouchedAtUtc = now,
            ExpiresAtUtc = now + O.IdleTimeout + ExpiryGrace,
        };
        await session.StoreAsync(stored, stored.Id.Value, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return TypedResults.Ok(new { id = token, data = result.Body });
    }

    /// <summary>
    /// A batch: the <c>parts</c> field first, a JSON list of <c>{ name, size, meta }</c>, then each part in that order,
    /// streamed to the handler; then the handler's flush. Nothing is buffered here.
    /// </summary>
    public async Task<IResult> ReceiveAsync(string token, HttpContext httpContext)
    {
        var cancellationToken = httpContext.RequestAborted;
        var (stored, error) = await LoadAsync(token, cancellationToken);
        if (stored is null) return error!;
        if (stored.State != SparkUploadSessionState.Open) return Refuse(409, "session.committed", "The upload is already committed.");
        if (HandlerOf(stored.Kind) is not { } handler) return Gone();

        var request = httpContext.Request;
        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("multipart/form-data", StringComparison.OrdinalIgnoreCase)
            || HeaderUtilities.RemoveQuotes(mediaType.Boundary).Value is not { Length: > 0 and <= 200 } boundary)
            return Refuse(400, "batch.format", "Send the parts as multipart/form-data.");

        var reader = new MultipartReader(boundary, request.Body);
        var info = Info(stored);
        long bytes = 0;
        try
        {
            if (await reader.ReadNextSectionAsync(cancellationToken) is not { } first || NameOf(first, file: false) != "parts")
                return Refuse(400, "batch.parts", "A batch starts with its parts field.");
            var declared = await DeclarationsAsync(first.Body, cancellationToken);
            if (Validate(declared) is { } invalid) return invalid;

            foreach (var part in declared!)
            {
                if (await reader.ReadNextSectionAsync(cancellationToken) is not { } section || NameOf(section, file: true) != "part")
                    return Refuse(400, "batch.parts", "A batch has fewer parts than its parts field declares.");
                var content = new PartStream(section.Body, part.Size);
                if (await handler.ReceivePartAsync(info, new SparkUploadPart(part.Name!, part.Size, part.Meta, content), cancellationToken) is { Succeeded: false } refused)
                    return Refuse(refused);
                await content.FinishAsync(cancellationToken);
                bytes += part.Size;
            }
            if (await reader.ReadNextSectionAsync(cancellationToken) is not null)
                return Refuse(400, "batch.parts", "A batch has more parts than its parts field declares.");

            if (await handler.FlushAsync(info, cancellationToken) is { Succeeded: false } flushRefused)
                return Refuse(flushRefused);
            await TouchAsync(stored, cancellationToken);
            return TypedResults.Ok(new { parts = declared.Count, bytes });
        }
        catch (InvalidDataException invalid)
        {
            return Refuse(400, "batch.format", invalid.Message);
        }
        catch (JsonException)
        {
            return Refuse(400, "batch.parts", "The parts field is a JSON list of { name, size, meta }.");
        }
        catch (BadHttpRequestException tooLarge) when (tooLarge.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return Refuse(413, "batch.size", $"A batch is at most {O.MaxBatchBytes / (1024 * 1024)} MB.");
        }
    }

    public async Task<IResult> CommitAsync(string token, JsonElement data, CancellationToken cancellationToken)
    {
        var (stored, error) = await LoadAsync(token, cancellationToken);
        if (stored is null) return error!;
        // A retried commit whose answer was lost gets the same answer.
        if (stored.State == SparkUploadSessionState.Committed) return Answer(stored.Result);
        if (HandlerOf(stored.Kind) is not { } handler) return Gone();

        var result = await handler.CommitAsync(Info(stored), data, cancellationToken);
        if (!result.Succeeded) return Refuse(result);
        var json = JsonSerializer.Serialize(result.Body, JsonSerializerOptions.Web);
        stored.State = SparkUploadSessionState.Committed;
        stored.Result = json;
        stored.HandlerState = result.State ?? stored.HandlerState;
        stored.ExpiresAtUtc = Now + CommittedRetention;
        // No version check: the idle mark is written only with one, so it can never undo this.
        await session.SaveChangesAsync(cancellationToken);
        return Answer(json);
    }

    public async Task<IResult> AbortAsync(string token, CancellationToken cancellationToken)
    {
        var (stored, error) = await LoadAsync(token, cancellationToken);
        if (stored is null) return error!;
        await EndAsync(stored, cancellationToken);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Aborts every session idle past <see cref="SparkUploadSessionOptions.IdleTimeout"/> and drops every committed one
    /// whose answer expired. Each in a scope of its own, through <paramref name="inScope"/>, so a handler's requests are
    /// counted per session.
    /// </summary>
    public async Task<int> SweepAsync(Func<string, CancellationToken, Task> inScope, CancellationToken cancellationToken)
    {
        var now = Now;
        var stale = new List<string>();
        await foreach (var row in session.StreamAsync(session.Query<SparkUploadSession>(), cancellationToken))
        {
            if (row.Document is { } candidate && IsDue(candidate, now)) stale.Add(candidate.Token);
        }
        var ended = 0;
        foreach (var token in stale)
        {
            try
            {
                await inScope(token, cancellationToken);
                ended++;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Ending the idle upload session {Token} failed; the next sweep retries it.", token);
            }
        }
        return ended;
    }

    /// <summary>
    /// Ends one session the sweeper found, in this scope, if it is still due (a batch may have come since): its handler
    /// aborts it unless it was committed.
    /// </summary>
    public async Task EndIdleAsync(string token, CancellationToken cancellationToken)
    {
        if (await session.LoadAsync<SparkUploadSession>(SparkUploadSession.IdFor(token).Value, cancellationToken) is { } stored && IsDue(stored, Now))
            await EndAsync(stored, cancellationToken);
    }

    private bool IsDue(SparkUploadSession stored, DateTime now) => stored.State == SparkUploadSessionState.Open
        ? stored.TouchedAtUtc + O.IdleTimeout <= now
        : stored.ExpiresAtUtc is { } expires && expires <= now;

    private async Task EndAsync(SparkUploadSession stored, CancellationToken cancellationToken)
    {
        if (stored.State == SparkUploadSessionState.Open && HandlerOf(stored.Kind) is { } handler)
            await handler.AbortAsync(Info(stored), cancellationToken);
        session.Delete(SparkUploadSession.IdFor(stored.Token));
        await session.SaveChangesAsync(cancellationToken);
    }

    private async Task<(SparkUploadSession? Stored, IResult? Error)> LoadAsync(string token, CancellationToken cancellationToken)
    {
        if (currentUser.Id is not { Length: > 0 } userId) return (null, TypedResults.Unauthorized());
        if (!TokenPattern().IsMatch(token)) return (null, Gone());
        var stored = await session.LoadAsync<SparkUploadSession>(SparkUploadSession.IdFor(token).Value, cancellationToken);
        // Another user's session is as absent as an ended one.
        if (stored is null || stored.UserId != userId) return (null, Gone());
        if (stored.State == SparkUploadSessionState.Open && stored.TouchedAtUtc + O.IdleTimeout <= Now) return (null, Gone());
        return (stored, null);
    }

    /// <summary>Writes the idle mark, at most once a minute, with the version it was read at: a commit in between wins.</summary>
    private async Task TouchAsync(SparkUploadSession stored, CancellationToken cancellationToken)
    {
        var now = Now;
        if (now - stored.TouchedAtUtc < TouchInterval) return;
        var version = session.GetVersion(stored);
        stored.TouchedAtUtc = now;
        stored.ExpiresAtUtc = now + O.IdleTimeout + ExpiryGrace;
        await session.StoreAsync(stored, version, stored.Id.Value, cancellationToken);
        try
        {
            await session.SaveChangesAsync(cancellationToken);
        }
        catch (SparkStoreConcurrencyException)
        {
            // Another batch marked it, or the commit ended it; either way its write stands.
        }
    }

    private static async Task<List<UploadPartDeclaration>?> DeclarationsAsync(Stream body, CancellationToken cancellationToken)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int read;
        while ((read = await body.ReadAsync(chunk, cancellationToken)) > 0)
        {
            if (buffer.Length + read > MaxDeclarationBytes) throw new InvalidDataException("The parts field is too long.");
            buffer.Write(chunk, 0, read);
        }
        return JsonSerializer.Deserialize<List<UploadPartDeclaration>>(buffer.GetBuffer().AsSpan(0, (int)buffer.Length), JsonSerializerOptions.Web);
    }

    private IResult? Validate(List<UploadPartDeclaration>? declared)
    {
        if (declared is not { Count: > 0 }) return Refuse(400, "batch.parts", "A batch has at least one part.");
        if (declared.Count > O.MaxPartsPerBatch) return Refuse(400, "batch.parts", $"A batch has at most {O.MaxPartsPerBatch} parts.");
        var names = new HashSet<string>(StringComparer.Ordinal);
        long total = 0;
        foreach (var part in declared)
        {
            if (part.Name is not { Length: > 0 and <= MaxNameLength } name) return Refuse(400, "batch.parts", $"A part's name is 1 to {MaxNameLength} characters.");
            if (!names.Add(name)) return Refuse(400, "batch.parts", $"The part {name} is in the batch twice.");
            if (part.Size < 0) return Refuse(400, "batch.parts", "A part's size is a number of bytes.");
            total += part.Size;
        }
        return total > O.MaxBatchBytes ? Refuse(413, "batch.size", $"A batch is at most {O.MaxBatchBytes / (1024 * 1024)} MB.") : null;
    }

    private static string? NameOf(MultipartSection section, bool file)
    {
        if (!ContentDispositionHeaderValue.TryParse(section.ContentDisposition, out var disposition) || !disposition.DispositionType.Equals("form-data"))
            return null;
        var isFile = disposition.FileName.HasValue || disposition.FileNameStar.HasValue;
        return isFile == file ? HeaderUtilities.RemoveQuotes(disposition.Name).Value : null;
    }

    private ISparkUploadSessionHandler? HandlerOf(string kind) => handlers.FirstOrDefault(h => h.Kind == kind);

    private static SparkUploadSessionInfo Info(SparkUploadSession stored)
        => new(stored.Token, stored.Kind, stored.Target, stored.UserId, stored.HandlerState, stored.CreatedAtUtc);

    private static IResult Answer(string? json) => TypedResults.Text(json ?? "null", "application/json", System.Text.Encoding.UTF8);

    private static IResult Gone() => Refuse(404, "session.gone", "The upload is gone: it was finished, cancelled, replaced or idle too long.");

    private static IResult Refuse(SparkUploadResult refused) => Refuse(refused.Status, refused.Code ?? "upload.refused", refused.Error ?? "The upload was refused.");

    private static IResult Refuse(int status, string code, string error) => TypedResults.Json(new { error, code }, statusCode: status);
}
