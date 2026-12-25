using Fleet.Entities;
using Fleet.Replicated;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;

namespace Fleet.Security;

/// <summary>
/// Which rows a caller reaches (docs/guide-row-security.md). Rights on types and attributes are in security.json; this class
/// holds the rest, and Spark applies it to lists, pages, saves, deletes and custom actions alike.
/// </summary>
public sealed partial class FleetAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkCurrentPrincipal principal;
    [Inject] private readonly IPermissionService permissions;

    /// <param name="UserId">The signed-in user. A machine has none.</param>
    /// <param name="ReadsAll">Holds <c>ReadAll/Car</c>: administrators, and the machine accounts, which are no person to have cars of their own.</param>
    public sealed record Driver(string? UserId, bool ReadsAll);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<FleetAccessRules, Driver>(async (self, ct) => new(
            self.principal.IsAuthenticated ? self.principal.Id : null,
            await self.permissions.IsAllowedAsync("ReadAll", nameof(Car), ct)));

        rules.For<Car>().Using<Driver>("Own cars")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .WriteAsRead();

        rules.NoRowRule("Companies are the tenant boundary, not something inside it: a driver sees the company they belong to, and the cars under it are scoped.", typeof(Company));
        // An open end of the demo, stated as it is.
        rules.NoRowRule("Every Fleet role sees every person copied from HR.", typeof(Person));
    }
}
