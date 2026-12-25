namespace MintPlayer.Spark.Abstractions.Authorization;

/// <summary>
/// Names the access rules a library ships for its own types (#912, D8). They hold as soon as the application references the
/// library, as its model does, also when the application never calls the library's <c>Add…()</c>.
/// </summary>
/// <param name="rules">A class deriving from <see cref="SparkAccessRules"/>. The services it injects are optional ones: they are
/// missing when the library is referenced and not added, and its scope then answers null, which denies.</param>
[AttributeUsage(AttributeTargets.Assembly, AllowMultiple = true)]
public sealed class SparkLibraryAccessRulesAttribute(Type rules) : Attribute
{
    public Type Rules { get; } = rules;
}
