using System.Globalization;
using Mintbeats.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.MailManager;
using MintPlayer.Spark.Moderation;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Services;

namespace Mintbeats.Services;

/// <summary>
/// Tells people what a moderator decided (docs/mintbeats_PRD.md D33): the author with the reason, and whoever reported a song.
/// One template, <c>GalleryDecision</c>; its sentences are <c>songs.mail.*</c>, in the author's own language when they chose
/// one, and otherwise in the first language.
/// </summary>
[Register(typeof(IModerationDecisionHandler), ServiceLifetime.Scoped)]
public sealed partial class GalleryDecisionMails : IModerationDecisionHandler
{
    public const string MailTemplate = "GalleryDecision";

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkMailer mailer;
    [Inject] private readonly ITranslationsLoader translations;
    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly IHostEnvironment environment;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
    [Inject] private readonly ILogger<GalleryDecisionMails> logger;

    public Task RemovedAsync(ModerationRemoval removal, CancellationToken cancellationToken)
        => ToAuthorAsync(removal, "removedSubject", ["removed", "reason", "appeal"], removal.Reason, cancellationToken);

    public Task ReinstatedAsync(ModerationRemoval removal, CancellationToken cancellationToken)
        => ToAuthorAsync(removal, "reinstatedSubject", ["reinstated"], removal.AppealDecisionReason, cancellationToken);

    public Task AppealDeclinedAsync(ModerationRemoval removal, CancellationToken cancellationToken)
        => ToAuthorAsync(removal, "declinedSubject", ["declined", "reason"], removal.AppealDecisionReason, cancellationToken);

    public Task NoticeReceivedAsync(ModerationNotice notice, CancellationToken cancellationToken)
        => ToReporterAsync(notice, "noticeSubject", "notice", cancellationToken);

    public Task NoticeDecidedAsync(ModerationNotice notice, bool upheld, CancellationToken cancellationToken)
        => ToReporterAsync(notice, "outcomeSubject", upheld ? "upheld" : "notUpheld", cancellationToken);

    private async Task ToAuthorAsync(ModerationRemoval removal, string subject, string[] lines, string? reason, CancellationToken ct)
    {
        if (!IsPublication(removal.TargetId) || removal.AuthorId is not { Length: > 0 } authorId
            || await session.LoadAsync<SparkUser>(authorId, ct) is not { Email.Length: > 0 } author)
            return;
        await SendAsync(author.Email!, author.PreferredCulture, removal.TargetId, subject, lines, reason, linked: true, ct);
    }

    private async Task ToReporterAsync(ModerationNotice notice, string subject, string line, CancellationToken ct)
    {
        if (!IsPublication(notice.TargetId))
            return;
        var user = notice.ReporterId is { Length: > 0 } id ? await session.LoadAsync<SparkUser>(id, ct) : null;
        // The account's own address before one that was typed.
        if ((user?.Email ?? notice.ReporterEmail) is not { Length: > 0 } email)
            return;
        await SendAsync(email, user?.PreferredCulture, notice.TargetId, subject, [line], reason: null, linked: line != "upheld", ct);
    }

    private static bool IsPublication(string targetId) => targetId.StartsWith(Publication.Prefix, StringComparison.OrdinalIgnoreCase);

    private async Task SendAsync(string to, string? culture, string targetId, string subject, string[] lines, string? reason, bool linked, CancellationToken ct)
    {
        var baseUrl = SparkPublicBaseUrl.Resolve(null, configuration, environment, httpContextAccessor.HttpContext);
        if (baseUrl is null)
        {
            logger.LogWarning("The decision about {TargetId} was not mailed: set 'Spark:Auth:PublicBaseUrl'.", targetId);
            return;
        }

        var title = (await session.LoadAsync<Publication>(targetId, ct))?.Title ?? "…";
        await mailer.SendAsync(new SparkMailRequest
        {
            Template = MailTemplate,
            To = to,
            Culture = culture ?? CultureInfo.CurrentUICulture.TwoLetterISOLanguageName,
            Data = new Dictionary<string, object?>
            {
                ["subject"] = Say(subject, title),
                ["hello"] = Say("hello", title),
                ["lines"] = lines.Select(line => Say(line, line == "reason" ? reason ?? "…" : title)).ToList(),
                // A removed song has no page for whoever reported it.
                ["link"] = linked ? $"{baseUrl}/gallery/{Publication.KeyOf(targetId)}" : null,
                ["open"] = Say("open", title),
            },
        }, ct);

        string Say(string key, string value)
            => (translations.Resolve("songs.mail." + key)?.GetValue(culture ?? "en") ?? key).Replace("{0}", value, StringComparison.Ordinal);
    }
}
