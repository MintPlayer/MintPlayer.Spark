using System.Globalization;
using System.Text.Json;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Files.Sessions;
using Raven.Client.Documents;
using Raven.Client.Documents.Attachments;
using Raven.Client.Documents.Operations.Attachments;
using Raven.Client.Exceptions.Documents;

namespace Mercator.Services;

/// <summary>
/// The upload of a "didn't open right" report (docs/mercator_PRD.md §5.28): the open makes the <see cref="ImportReport"/>
/// (after the per-user count), each part becomes one of its attachments as it arrives, and the commit checks the parts
/// against what the browser declared. Nothing caps the file's size (D33).
/// </summary>
public sealed partial class ImportReportUploadHandler : ISparkUploadSessionHandler
{
    public const string ReportKind = "mercator.report";
    public const int MaxFileName = 255;
    public const int MaxText = 4000;

    /// <summary>How long a report lives (§5.28).</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(30);

    [Inject] private readonly IDocumentStore store;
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
        using var session = store.OpenAsyncSession();
        await session.StoreAsync(report, report.Id, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return SparkUploadResult.Success(new { key }, report.Id);
    }

    /// <summary>
    /// Writes the part as the report's attachment of its number. It goes to a temporary file first, so a part shorter than
    /// declared fails here (the library answers it) and not inside RavenDB's request, and so no part is held in memory.
    /// </summary>
    public async Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo upload, SparkUploadPart part, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return Gone();
        if (!int.TryParse(part.Name, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
            || index is < 1 or > 999_999
            || part.Name != index.ToString(CultureInfo.InvariantCulture))
            return Invalid("A part is named by its number, from 1.");

        var path = Path.Combine(Path.GetTempPath(), "mercator-report-" + Path.GetRandomFileName());
        await using var buffer = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920,
            FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        await part.Content.CopyToAsync(buffer, cancellationToken);
        buffer.Position = 0;
        try
        {
            await store.Operations.SendAsync(
                new PutAttachmentOperation(id, ImportReport.PartName(index), buffer, "application/octet-stream"),
                token: cancellationToken);
        }
        catch (DocumentDoesNotExistException)
        {
            return Gone();
        }
        return null;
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

        using var session = store.OpenAsyncSession();
        var report = await session.LoadAsync<ImportReport>(id, cancellationToken);
        if (report is null) return Gone();
        var key = id[ImportReportService.Prefix.Length..];
        if (report.Complete) return SparkUploadResult.Success(new { key });

        var stored = session.Advanced.Attachments.GetNames(report)
            .Where(a => a.Name.StartsWith("part-", StringComparison.Ordinal))
            .ToDictionary(a => a.Name, a => a.Size, StringComparer.Ordinal);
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
        using var session = store.OpenAsyncSession();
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
public sealed partial class ImportReportService
{
    public const string Prefix = "ImportReports/";

    [Inject] private readonly IDocumentStore store;
    [Inject] private readonly MercatorAccess access;

    public static string Id(string key) => Prefix + key;

    public static string DownloadPath(string key) => $"/api/mercator/reports/{Uri.EscapeDataString(key)}/file";

    /// <summary>A user's reports that have not expired, of at most a page: the count is a handful (MaxReports).</summary>
    public static async Task<IReadOnlyList<ImportReport>> OfAsync(IDocumentStore store, string userId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        using var session = store.OpenAsyncSession();
        return await session.Query<ImportReport>()
            .Customize(x => x.WaitForNonStaleResults())
            .Where(r => r.ReportedBy == userId && !(r.ExpiresAtUtc <= now))
            .OrderBy(r => r.ReportedAtUtc)
            .Take(1024)
            .ToListAsync(ct);
    }

    public static async Task<int> CountAsync(IDocumentStore store, string userId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        using var session = store.OpenAsyncSession();
        return await session.Query<ImportReport>()
            .Customize(x => x.WaitForNonStaleResults())
            .Where(r => r.ReportedBy == userId && !(r.ExpiresAtUtc <= now))
            .CountAsync(ct);
    }

    /// <summary>Whether <paramref name="key"/> is a complete, live report <paramref name="userId"/> sent.</summary>
    public static async Task<bool> IsSentByAsync(IDocumentStore store, string key, string userId, CancellationToken ct)
    {
        using var session = store.OpenAsyncSession();
        var report = await session.LoadAsync<ImportReport>(Id(key), ct);
        return report is { Complete: true } && report.ReportedBy == userId && !(report.ExpiresAtUtc <= DateTime.UtcNow);
    }

    /// <summary>Deletes every report of <paramref name="userId"/>, expired or not, with its file.</summary>
    public static async Task DeleteAllOfAsync(IDocumentStore store, string userId, CancellationToken ct)
    {
        using var session = store.OpenAsyncSession();
        var ids = await session.Query<ImportReport>()
            .Customize(x => x.WaitForNonStaleResults())
            .Where(r => r.ReportedBy == userId)
            .Select(r => r.Id)
            .Take(1024)
            .ToListAsync(ct);
        foreach (var id in ids)
            session.Delete(id!);
        if (ids.Count > 0)
            await session.SaveChangesAsync(ct);
    }

    /// <summary>
    /// <c>GET /api/mercator/reports/{key}/file</c>: the file, its parts in order, for the administrator. Anyone else, an
    /// unknown, expired or incomplete report: 404.
    /// </summary>
    public async Task<IResult> DownloadAsync(string key, HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        if (!await access.IsAdministratorAsync()) return Results.NotFound();

        using var session = store.OpenAsyncSession();
        var report = await session.LoadAsync<ImportReport>(Id(key), ct);
        if (report is not { Complete: true } || report.ExpiresAtUtc <= DateTime.UtcNow) return Results.NotFound();
        var parts = session.Advanced.Attachments.GetNames(report)
            .Where(a => a.Name.StartsWith("part-", StringComparison.Ordinal))
            .Select(a => a.Name)
            .Order(StringComparer.Ordinal)
            .ToList();

        httpContext.Response.Headers.CacheControl = "private, no-store";
        // One operation per part, not a session: a file has any number of parts, and a session allows 30 requests.
        return Results.Stream(async body =>
        {
            foreach (var name in parts)
            {
                using var attachment = await store.Operations.SendAsync(
                    new GetAttachmentOperation(report.Id!, name, AttachmentType.Document, changeVector: null), token: ct);
                await attachment.Stream.CopyToAsync(body, ct);
            }
        }, "application/octet-stream", report.FileName);
    }
}
