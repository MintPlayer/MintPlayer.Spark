using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Interceptors;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>
/// Moderation's audit of moderator actions on satellite documents (contributions M5b: a removed
/// version, a revert): one append-only <c>ModerationAuditEntry</c> per action, actor = the caller.
/// <c>Details</c> lists every document the action hid or deleted.
/// </summary>
[Register(typeof(ISatelliteAuditSink), ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAddEnumerable)]
internal sealed partial class ModerationSatelliteAuditSink : ISatelliteAuditSink
{
    [Inject] private readonly ModerationAudit audit;

    public async ValueTask RecordAsync(SatelliteAuditEntry entry, CancellationToken cancellationToken = default)
        => await audit.WriteAsync(
            entry.Action,
            targetId: entry.DocumentId,
            targetType: entry.DocumentType.Name,
            subjectUserId: null,
            reason: entry.Reason,
            details: $"{entry.TargetType.Name} {entry.TargetId}: {string.Join(", ", entry.AffectedDocumentIds)}",
            cancellationToken: cancellationToken);
}
