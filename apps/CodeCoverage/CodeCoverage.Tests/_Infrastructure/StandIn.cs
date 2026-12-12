using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Authorization.Identity;
using NSubstitute;

namespace CodeCoverage.Tests;

/// <summary>
/// A constructor argument for the tests that build a class by reflection, filling every parameter they don't supply.
/// </summary>
/// <remarks>
/// Those helpers used to pass <c>null</c> for any type NSubstitute could not create. The generated constructors refuse
/// <c>null</c> for a non-nullable dependency since MintPlayer.SourceGenerators 14 (#776), and the one type that hit it is
/// <see cref="UserManager{TUser}"/>: a concrete class whose constructor needs arguments. It gets a substitute built with
/// them, as the Spark tests' <c>NewUserManagerStub</c> does.
/// </remarks>
public static class StandIn
{
    public static object? For(Type type)
    {
        if (type == typeof(UserManager<SparkUser>))
            return UserManager();

        try { return Substitute.For([type], null); }
        catch { return null; }
    }

    /// <summary>A <see cref="UserManager{TUser}"/> substitute over a substituted store; its virtual members answer defaults.</summary>
    public static UserManager<SparkUser> UserManager() => Substitute.For<UserManager<SparkUser>>(
        Substitute.For<IUserStore<SparkUser>>(),
        Options.Create(new IdentityOptions()),
        Substitute.For<IPasswordHasher<SparkUser>>(),
        Array.Empty<IUserValidator<SparkUser>>(),
        Array.Empty<IPasswordValidator<SparkUser>>(),
        Substitute.For<ILookupNormalizer>(),
        new IdentityErrorDescriber(),
        Substitute.For<IServiceProvider>(),
        Substitute.For<ILogger<UserManager<SparkUser>>>());
}
