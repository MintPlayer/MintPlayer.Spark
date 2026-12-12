using System.Globalization;
using System.Text.Json;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// The upload of a "didn't open right" report (docs/mercator_PRD.md §5.28): the open makes the <see cref="ImportReport"/>
/// (after the per-user count), each part becomes one of its objects in Files' store as it arrives (on RavenDB, an
/// attachment, as before #756), and the commit checks the parts against what the browser declared. Nothing caps the
/// file's size (D33).
/// </summary>
public sealed partial class ImportReportUploadHandler : ISparkUploadSessionHandler
{
    public const string ReportKind = "mercator.report";
    public const int MaxFileName = 255;
    public const int MaxText = 4000;

    /// <summary>How long a report lives (§5.28).</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(30);

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    private sealed record OpenData(string? FileName, string? Note, string? Error);

    private sealed record CommitData(int? Parts, long? Bytes);

    public string Kind => ReportKind;

    public async Task<SparkUploadResult> OpenAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        var request = data.ValueKind == JsonValueKind.Object ? data.Deserialize<OpenData>(JsonSerializerOptions.Web) : null;
        var fileName = request?.FileName?.Trim();
        if (string.IsNullOrEmpty(fileName) || fileName.Length > MaxFileName)
            return Invalid($"A report needs the file's name, at most {MaxFileName} characters.");

        var now = DateTime.UtcNow;
        var live = await ImportReportService.CountAsync(store, upload.UserId, cancellationToken);
        var max = quotas.Value.MaxReports;
        if (live >= max)
            return SparkUploadResult.Refused(409, "quota.reports",
                $"You have {live} reports waiting, the most allowed is {max}. A report is deleted 30 days after it was sent.");

        var key = Guid.NewGuid().ToString("N");
        var report = new ImportReport
        {
            Id = ImportReportService.Id(key),
            FileName = fileName,
            Note = Clip(request?.Note),
            Error = Clip(request?.Error),
            ReportedBy = upload.UserId,
            ReportedAtUtc = now,
            Download = ImportReportService.DownloadPath(key),
            ExpiresAtUtc = now + Lifetime,
        };
        using var session = store.OpenSession();
        await session.StoreAsync(report, report.Id, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return SparkUploadResult.Success(new { key }, report.Id);
    }

    /// <summary>
    /// Writes the part as the report's object of its number. It goes to a temporary file first, so a part shorter than
    /// declared fails here (the library answers it) and not inside the store's request, and so no part is held in memory.
    /// A report that is gone (given up, or expired) answers 404: before the write, and after a write that failed.
    /// </summary>
    public async Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo upload, SparkUploadPart part, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return Gone();
        if (!int.TryParse(part.Name, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
            || index is < 1 or > 999_999
            || part.Name != index.ToString(CultureInfo.InvariantCulture))
            return Invalid("A part is named by its number, from 1.");
        if (!await ExistsAsync(id, cancellationToken)) return Gone();

        var path = Path.Combine(Path.GetTempPath(), "mercator-report-" + Path.GetRandomFileName());
        await using var buffer = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920,
            FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        await part.Content.CopyToAsync(buffer, cancellationToken);
        buffer.Position = 0;
        try
        {
            await files.WriteAsync(files.EntityKey(id, ImportReport.PartName(index)), buffer, "application/octet-stream", cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // RavenDB refuses an attachment of a document deleted since the check above.
            if (await ExistsAsync(id, cancellationToken)) throw;
            return Gone();
        }
        return null;
    }

    private async Task<bool> ExistsAsync(string id, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        return await session.ExistsAsync(typeof(ImportReport), id, cancellationToken);
    }

    /// <summary>Each part is stored as it arrives: nothing waits for the flush.</summary>
    public Task<SparkUploadResult?> FlushAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
        => Task.FromResult<SparkUploadResult?>(null);

    public async Task<SparkUploadResult> CommitAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return Gone();
        var request = data.ValueKind == JsonValueKind.Object ? data.Deserialize<CommitData>(JsonSerializerOptions.Web) : null;
        if (request is not { Parts: > 0 and var parts, Bytes: >= 0 and var bytes })
            return Invalid("The commit names how many parts there are and their bytes.");

        using var session = store.OpenSession();
        var report = await session.LoadAsync<ImportReport>(id, cancellationToken);
        if (report is null) return Gone();
        var key = id[ImportReportService.Prefix.Length..];
        if (report.Complete) return SparkUploadResult.Success(new { key });

        var stored = (await ImportReportService.PartsAsync(files, id, cancellationToken))
            .ToDictionary(p => p.Name, p => p.Length, StringComparer.Ordinal);
        long total = 0;
        for (var i = 1; i <= parts; i++)
        {
            if (!stored.TryGetValue(ImportReport.PartName(i), out var size))
                return SparkUploadResult.Refused(400, "report.parts", $"Part {i} of {parts} has not arrived.");
            total += size;
        }
        if (stored.Count != parts)
            return SparkUploadResult.Refused(400, "report.parts", $"More than {parts} parts arrived.");
        if (total != bytes)
            return SparkUploadResult.Refused(400, "report.bytes", $"The parts hold {total} bytes, not {bytes}.");

        report.Complete = true;
        report.FileBytes = total;
        await session.SaveChangesAsync(cancellationToken);
        return SparkUploadResult.Success(new { key });
    }

    /// <summary>Deletes a report whose upload did not complete, with whatever parts it has.</summary>
    public async Task AbortAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return;
        using var session = store.OpenSession();
        var report = await session.LoadAsync<ImportReport>(id, cancellationToken);
        if (report is null || report.Complete) return;
        session.Delete(report);
        await session.SaveChangesAsync(cancellationToken);
    }

    private static string? Clip(string? text)
    {
        var trimmed = text?.Trim();
        return string.IsNullOrEmpty(trimmed) ? null : trimmed.Length <= MaxText ? trimmed : trimmed[..MaxText];
    }

    private static SparkUploadResult Gone() => SparkUploadResult.Refused(404, "report.gone", "The report is gone: it was sent, given up or deleted.");

    private static SparkUploadResult Invalid(string message) => SparkUploadResult.Refused(400, "report.invalid", message);
}

/// <summary>Reading, streaming and deleting reports (§5.28), for the administrator's download and the account hooks.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class ImportReportService
{
    public const string Prefix = "ImportReports/";

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly MercatorAccess access;

    public static string Id(string key) => Prefix + key;

    public static string DownloadPath(string key) => $"/api/mercator/reports/{Uri.EscapeDataString(key)}/file";

    /// <summary>A user's reports that have not expired, of at most a page: the count is a handful (MaxReports).</summary>
    public static async Task<IReadOnlyList<ImportReport>> OfAsync(ISparkStore store, string userId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        using var session = store.OpenSession();
        return await session.ToListAsync(session.Query<ImportReport>(DrawingService.IndexWait)
            .Where(r => r.ReportedBy == userId && !(r.ExpiresAtUtc <= now))
            .OrderBy(r => r.ReportedAtUtc)
            .Take(1024), ct);
    }

    public static async Task<int> CountAsync(ISparkStore store, string userId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        using var session = store.OpenSession();
        return await session.CountAsync(session.Query<ImportReport>(DrawingService.IndexWait)
            .Where(r => r.ReportedBy == userId && !(r.ExpiresAtUtc <= now)), ct);
    }

    /// <summary>Whether <paramref name="key"/> is a complete, live report <paramref name="userId"/> sent.</summary>
    public static async Task<bool> IsSentByAsync(ISparkStore store, string key, string userId, CancellationToken ct)
    {
        using var session = store.OpenSession();
        var report = await session.LoadAsync<ImportReport>(Id(key), ct);
        return report is { Complete: true } && report.ReportedBy == userId && !(report.ExpiresAtUtc <= DateTime.UtcNow);
    }

    /// <summary>
    /// Deletes every report of <paramref name="userId"/>, expired or not. Its file goes with it on RavenDB; on another
    /// store Files' reconcile removes the parts of a report that is gone.
    /// </summary>
    public static async Task DeleteAllOfAsync(ISparkStore store, string userId, CancellationToken ct)
    {
        using var session = store.OpenSession();
        var reports = await session.ToListAsync(session.Query<ImportReport>(DrawingService.IndexWait)
            .Where(r => r.ReportedBy == userId)
            .Take(1024), ct);
        foreach (var report in reports)
            session.Delete(report);
        if (reports.Count > 0)
            await session.SaveChangesAsync(ct);
    }

    /// <summary>The report's parts in Files' store, in order: each one's name (<see cref="ImportReport.PartName"/>), key and size.</summary>
    internal static async Task<IReadOnlyList<(string Name, string Key, long Length)>> PartsAsync(IFileStore files, string reportId, CancellationToken ct)
    {
        var prefix = files.EntityPrefix(reportId);
        var parts = new List<(string Name, string Key, long Length)>();
        await foreach (var item in files.ListAsync(prefix, ct))
        {
            var name = item.Key[prefix.Length..];
            if (name.StartsWith("part-", StringComparison.Ordinal))
                parts.Add((name, item.Key, item.Length));
        }
        return [.. parts.OrderBy(p => p.Name, StringComparer.Ordinal)];
    }

    /// <summary>
    /// <c>GET /api/mercator/reports/{key}/file</c>: the file, its parts in order, for the administrator. Anyone else, an
    /// unknown, expired or incomplete report: 404.
    /// </summary>
    public async Task<IResult> DownloadAsync(string key, HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        if (!await access.IsAdministratorAsync()) return Results.NotFound();

        ImportReport? report;
        using (var session = store.OpenSession())
            report = await session.LoadAsync<ImportReport>(Id(key), ct);
        if (report is not { Complete: true } || report.ExpiresAtUtc <= DateTime.UtcNow) return Results.NotFound();
        var parts = await PartsAsync(files, report.Id!, ct);

        httpContext.Response.Headers.CacheControl = "private, no-store";
        // One read per part, outside any session: a file has any number of parts, and a RavenDB session allows 30 requests.
        return Results.Stream(async body =>
        {
            foreach (var part in parts)
            {
                await using var stream = await files.OpenReadAsync(part.Key, ct)
                    ?? throw new InvalidOperationException($"Part {part.Name} of the report is gone.");
                await stream.CopyToAsync(body, ct);
            }
        }, "application/octet-stream", report.FileName);
    }
}
