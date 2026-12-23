using MintPlayer.Spark.Abstractions.Authorization;

namespace MintPlayer.Spark.MailManager.Deliveries;

/// <summary>States that the mail log has no rows of anyone's own.</summary>
internal sealed class MailAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
        => rules.NoRowRule("The mail log, addresses included: grant the right on it to administrators only.", typeof(SparkMailDelivery));
}
