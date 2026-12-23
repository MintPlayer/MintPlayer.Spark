using Fleet.Entities;
using Fleet.Security;
using MintPlayer.Spark.Testing;

namespace Fleet.Tests;

/// <summary>Who reaches which car, written out from the rule that was on the actions class (#912, M2).</summary>
public class FleetAccessRulesTests
{
    private static readonly AccessRulesEvaluator Rules = AccessRulesEvaluator.Of<FleetAccessRules>();

    [Theory]
    // A driver reaches the cars they made, and nobody else's.
    [InlineData("users/alice", false, "users/alice", true)]
    [InlineData("users/bob", false, "users/alice", false)]
    // An administrator, and a machine account, which has no user id.
    [InlineData("users/admin", true, "users/alice", true)]
    [InlineData(null, true, "users/alice", true)]
    // Without an identity nothing matches, also not a car that nobody made.
    [InlineData(null, false, "users/alice", false)]
    [InlineData(null, false, null, false)]
    [InlineData("users/bob", false, null, false)]
    public void A_car_is_its_makers_for_every_action(string? userId, bool readsAll, string? createdBy, bool expected)
    {
        var car = new Car { CreatedBy = createdBy };
        var driver = new FleetAccessRules.Driver(userId, readsAll);

        foreach (var action in (string[])["Query", "Read", "New", "Edit", "Delete", "CarCopy"])
            Rules.Allows(car, driver, action).Should().Be(expected, action);
    }
}
