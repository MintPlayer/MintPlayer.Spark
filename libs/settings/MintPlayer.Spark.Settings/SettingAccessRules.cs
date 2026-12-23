using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Settings.Models;

namespace MintPlayer.Spark.Settings;

/// <summary>States that settings have no rows of anyone's own.</summary>
internal sealed class SettingAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
        => rules.NoRowRule("Application settings: the right QueryReadEdit/Setting goes to the administrators the application names.", typeof(Setting));
}
