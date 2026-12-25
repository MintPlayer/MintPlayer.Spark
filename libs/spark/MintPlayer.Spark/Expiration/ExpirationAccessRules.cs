using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;

namespace MintPlayer.Spark.Expiration;

/// <summary>
/// Hides every <see cref="IExpiring"/> row whose <c>ExpiresAtUtc</c> has passed, on every path that asks row security. A load of
/// an expired row is therefore the missing-row 404 (#453).
/// </summary>
/// <remarks>
/// <para>
/// Needed because deletion lags: RavenDB sweeps at most every 36 hours on the Community licence, so a document can outlive its
/// <c>@expires</c> by that much. The rule, not the sweep, is the guarantee.
/// </para>
/// <para>
/// ⚠️ <c>!(x.ExpiresAtUtc &lt;= now)</c>, never <c>x.ExpiresAtUtc == null || x.ExpiresAtUtc &gt; now</c>: a document stored
/// before its type implemented <see cref="IExpiring"/> has no field, and an absent field matches no <c>== null</c> (measured,
/// <c>AbsentVersusNullFieldTests</c>), so it would vanish. The negated range matches absent, null and future alike (S6).
/// </para>
/// <para>
/// It holds for the system too: background work must not act on a document that is, for every purpose but storage, already gone.
/// </para>
/// </remarks>
internal sealed partial class ExpirationAccessRules : SparkAccessRules
{
    [Inject] private readonly TimeProvider? timeProvider;

    internal sealed record Now(DateTime Utc);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<ExpirationAccessRules, Now>((self, _) => ValueTask.FromResult<Now?>(
            new((self.timeProvider ?? TimeProvider.System).GetUtcNow().UtcDateTime)));

        rules.For<IExpiring>().Using<Now>("Not expired")
            .Read((row, now) => !(row.ExpiresAtUtc <= now.Utc))
            .WriteAsRead()
            .AlsoForTheSystem()
            .DoesNotDecideWho();
    }
}
