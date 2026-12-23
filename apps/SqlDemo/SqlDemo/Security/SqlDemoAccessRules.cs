using MintPlayer.Spark.Abstractions.Authorization;
using SqlDemo.Entities;

namespace SqlDemo.Security;

/// <summary>Which rows a caller reaches: the whole catalogue.</summary>
public sealed class SqlDemoAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
        => rules.NoRowRule("A public book catalogue: every visitor sees every book and author, and neither has an owner.",
            typeof(Author), typeof(Book));
}
