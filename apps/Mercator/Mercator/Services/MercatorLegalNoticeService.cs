using System.Globalization;
using Mercator.Entities;
using Mercator.Legal;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Notifications;

namespace Mercator.Services;

/// <summary>
/// Announces a new version of the terms and the privacy policy in Spark's notification bell (docs/mercator_leftovers_PRD.md D31,
/// owner G8): one notification per account and version, whoever signs in when. An account made on or after the version's
/// effective date accepted that text at sign-up and gets none.
/// </summary>
/// <remarks>
/// <para>
/// <b>Asked when the app is opened by someone signed in, and right after a sign-in</b> (<c>POST /api/mercator/legal-notice</c>,
/// which the shell posts whenever it becomes signed in), as the CodeCoverage app does for its ruleset notices. Not an
/// <c>ISparkSignedInHandler</c>: that misses everyone who stays signed in across visits.
/// </para>
/// <para>
/// <b>Once, even for two tabs at the same moment.</b> The account's marker document (<see cref="MercatorLegalNotice"/>) is stored
/// with the notification in one save, and only when nothing is stored under its id yet. The second save is refused, so the
/// second tab sends nothing.
/// </para>
/// </remarks>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MercatorLegalNoticeService
{
    /// <summary>The notifications' category, also the push topic.</summary>
    public const string Category = "legal-version";

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkNotifier notifier;
    [Inject] private readonly IManager manager;
    [Inject] private readonly ISparkAccountDirectory directory;
    [Inject] private readonly TimeProvider time;

    /// <summary>Tells the signed-in caller about the current version, once. Answers how many notifications were sent (0 or 1).</summary>
    public Task<int> DeliverAsync(CancellationToken cancellationToken = default)
        => DeliverAsync(MercatorLegalPages.Version, MercatorLegalPages.EffectiveDate, cancellationToken);

    /// <summary>The same for a given version and effective date (<c>yyyy-MM-dd</c>): the tests' door.</summary>
    internal async Task<int> DeliverAsync(string version, string effectiveDate, CancellationToken cancellationToken)
    {
        if (access.UserId is not { Length: > 0 } userId)
            return 0;

        var id = MercatorLegalNotice.IdOf(userId, version);
        if (await session.LoadAsync<MercatorLegalNotice>(id, cancellationToken) is not null)
            return 0;

        var accounts = await directory.FindAsync([userId], cancellationToken);
        var created = accounts.GetValueOrDefault(userId) is SparkUserAccount { User.CreatedAtUtc: { } at } ? at : (DateTime?)null;
        var since = DateTime.ParseExact(effectiveDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
        // Made on or after the day the version took effect: the sign-up showed this text. An account without a date is an old one.
        var acceptedAtSignUp = created is { } made && made >= since;

        if (!acceptedAtSignUp)
        {
            await notifier.NotifyAsync(new SparkNotification
            {
                UserIds = [userId],
                Title = manager.GetTranslatedMessage("app.legalNoticeTitle"),
                Body = manager.GetTranslatedMessage("app.legalNoticeBody", version, effectiveDate),
                Url = "/terms",
                Category = Category,
            }, cancellationToken);
        }

        // Empty expected version: stored only when nothing is there yet. A second request in flight saves its notification and
        // this document together too, so one of the two saves fails and sends nothing.
        await session.StoreAsync(
            new MercatorLegalNotice { UserId = userId, Version = version, Announced = !acceptedAtSignUp, At = time.GetUtcNow() },
            expectedVersion: string.Empty,
            id,
            cancellationToken);
        try
        {
            await session.SaveChangesAsync(cancellationToken);
        }
        catch (SparkStoreConcurrencyException)
        {
            // Another request told them first.
            session.Clear();
            return 0;
        }
        return acceptedAtSignUp ? 0 : 1;
    }
}
