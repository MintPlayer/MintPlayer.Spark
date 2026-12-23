using System.Security.Claims;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Authorization.Identity;

namespace MintPlayer.Spark.Authorization.Services;

/// <summary>
/// An account is readable by its owner alone, so granting <c>Read/SparkUser</c> never publishes every user. An application that
/// shows its users' names to others, authors say, replaces the rule and states who is shown.
/// </summary>
internal sealed class AccountAccessRules : SparkAccessRules
{
    internal sealed record Caller(string? UserId);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<AccountAccessRules, Caller>((_, context, _) => ValueTask.FromResult<Caller?>(
            new(context.User?.FindFirstValue(ClaimTypes.NameIdentifier))));

        rules.For<SparkUser>().Using<Caller>(AccountRules.OwnAccount)
            .Read((row, me) => row.Id == me.UserId)
            .WriteAsRead();
    }
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class AccountRules
{
    /// <summary>An account is its owner's alone.</summary>
    public const string OwnAccount = "Own account";
}
