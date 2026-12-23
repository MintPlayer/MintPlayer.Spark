using Mercator.Security;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests._Infrastructure;

/// <summary>What <see cref="MercatorAccessRules"/> answers about one row, without a database.</summary>
internal static class DeclaredRules
{
    private static readonly AccessRulesEvaluator rules = AccessRulesEvaluator.Of<MercatorAccessRules>();

    /// <param name="row">The row.</param>
    /// <param name="action">A built-in action, or the name of a custom one.</param>
    /// <param name="userId">Who asks. Null is a visitor.</param>
    /// <param name="administrator">Whether they hold <c>ReadAll/Drawing</c>.</param>
    public static bool Allows(object row, string action, string? userId, bool administrator = false)
        => rules.Allows(row, new MercatorAccessRules.Viewer(userId, administrator), action);
}
