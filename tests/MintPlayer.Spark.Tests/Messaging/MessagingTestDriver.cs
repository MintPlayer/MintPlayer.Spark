using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests;

/// <summary>
/// The provider-neutral fixture for messaging (#777): <c>AddMessaging</c> declares its documents and its view (D42) on
/// the case's store, as it does for an app, so the store under test serves them on every database.
/// </summary>
public abstract class MessagingTestDriver : MintPlayer.Spark.Testing.SparkTestDriver
{
    protected override void ConfigureSpark(ISparkBuilder spark) => spark.AddMessaging();

    /// <summary>The store's subscriptions, which the feeder reads.</summary>
    protected ISparkSubscriptions Subscriptions => Services.GetRequiredService<ISparkSubscriptions>();

    /// <summary>The store's atomic values, which hold the leases and the claims.</summary>
    protected ISparkAtomicValues AtomicValues => Services.GetRequiredService<ISparkAtomicValues>();

    /// <summary>A lease manager that holds the lease, for a test that runs one instance.</summary>
    private protected MessagingLeaseManager HeldLease() => new(AtomicValues, NullLogger<MessagingLeaseManager>.Instance) { IsHeld = true };

    /// <summary>The case's store in a container a test builds itself (<see cref="SparkTestHosting.AddStoreOf"/>).</summary>
    protected IServiceCollection AddStore(IServiceCollection services) => services.AddStoreOf(Services);
}
