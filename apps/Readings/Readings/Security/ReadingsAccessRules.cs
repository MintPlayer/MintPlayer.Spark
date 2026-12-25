using MintPlayer.Spark.Abstractions.Authorization;
using Readings.Entities;
using Readings.Replicated;

namespace Readings.Security;

/// <summary>Which rows a caller reaches: the whole programme.</summary>
public sealed class ReadingsAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.NoRowRule("A public programme: every visitor sees every reading, and a reading has no owner.", typeof(Reading));
        rules.NoRowRule("A copy of the SQL demo's public authors, listed beside their readings.", typeof(Author));
    }
}
