using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>
/// The shared database of a class that works on the auth module's documents (users, roles, links) through the driver's
/// own store: it declares the module, so a relational store has their tables.
/// </summary>
public sealed class SparkAuthSharedDatabase : SparkSharedDatabase
{
    protected override void ConfigureSpark(ISparkBuilder spark) => spark.AddAuthentication<SparkUser>();
}
