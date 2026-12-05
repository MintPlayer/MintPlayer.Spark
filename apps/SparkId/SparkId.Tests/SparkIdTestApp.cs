using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace SparkId.Tests;

/// <summary>
/// SparkId's real <c>Program</c> on the test's database, with the E2E host's settings (<c>SparkIdTestHost</c>): the
/// identity provider needs a signing key outside Development.
/// </summary>
internal static class SparkIdTestApp
{
    public const string Directory = "SparkId/SparkId";

    public static Dictionary<string, string?> Settings() => new()
    {
        ["SparkIdentityProvider:Issuer"] = "http://localhost",
        ["SparkIdentityProvider:SigningKeyPath"] = SparkAppSigningKey.NewFile(),
    };

    public static SparkAppRouteHost<global::SparkId.SparkIdContext> Start(ISparkTestDatabase database)
        => SparkAppRouteHost<global::SparkId.SparkIdContext>.Start(Directory, database, Settings());
}
