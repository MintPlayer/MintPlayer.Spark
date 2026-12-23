namespace MintPlayer.Spark.Abstractions.Authorization;

/// <summary>
/// Switches off one rule that a library brings, so that the application's own rule decides (#912, D8). It is reported as a
/// warning at the attribute, and the security baseline shows it. A replaced rule misses every later fix of the library's own.
/// </summary>
/// <param name="rule">The name of the library's rule, which the library publishes as a constant.</param>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = true, Inherited = false)]
public sealed class ReplacesAccessRuleAttribute(string rule) : Attribute
{
    /// <summary>The name of the library's rule.</summary>
    public string Rule { get; } = rule;

    /// <summary>Why the application needs another rule. Required.</summary>
    public required string Reason { get; init; }
}
