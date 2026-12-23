using DemoApp.Library.Entities;
using MintPlayer.Spark.Abstractions.Authorization;

namespace DemoApp.Security;

/// <summary>
/// Which rows a caller reaches: here every row, on purpose. security.json grants these types to anonymous visitors, so that the
/// sample works without signing in, and Spark wants that written down for each type. The Fleet demo scopes its cars by owner,
/// which is what a real application wants.
/// </summary>
public sealed class DemoAppAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
        => rules.NoRowRule("Demo data without an owner, published in full on purpose.",
            typeof(Address), typeof(Bicycle), typeof(Car), typeof(Company), typeof(Motorcycle), typeof(Person), typeof(Stock));
}
