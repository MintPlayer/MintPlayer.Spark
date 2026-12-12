using System.Reflection;
using MintPlayer.Spark.Abstractions.Builder;

namespace MintPlayer.Spark.Replication;

/// <summary>
/// Replication between Spark modules (#766), bound from <c>Spark:Replication</c>: every store, ETL where RavenDB offers
/// it, HTTP everywhere else.
/// </summary>
/// <remarks>
/// ⚠️ Never give a collection property here a non-empty initializer. The configuration binder appends to an existing
/// collection rather than replacing it, so a default would survive every configured value.
/// </remarks>
public class SparkReplicationOptions
{
    /// <summary>This module's name, unique among the modules that share the registry. A copy's <c>SourceModule</c> names it.</summary>
    public required string ModuleName { get; set; }

    /// <summary>The URL the other modules reach this module at (its <c>/spark/sync/apply</c> and <c>/spark/replication/*</c>).</summary>
    public required string ModuleUrl { get; set; }

    /// <summary>The assemblies holding this module's <c>[Replicated]</c> copies. Empty means the entry assembly.</summary>
    public Assembly[] AssembliesToScan { get; set; } = [];

    /// <summary>The module certificate: what this module presents, and how a caller's is checked.</summary>
    public SparkReplicationCertificateOptions ClientCertificate { get; set; } = new();

    /// <summary>
    /// Whether this module, as an owner on RavenDB, may feed a RavenDB consumer through RavenDB ETL (D13). Default
    /// <see langword="true"/>: ETL is used when the licence reports it and deploying it succeeds. <see langword="false"/>
    /// feeds every consumer over HTTP.
    /// </summary>
    public bool AllowEtl { get; set; } = true;

    /// <summary>How often an owner reads the registry, checks its ETL tasks and starts due reconciliations. Default 30 s.</summary>
    public TimeSpan FeedCheckInterval { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>How often an owner reconciles each consumer (D8). Default 1 h.</summary>
    public TimeSpan ReconcileInterval { get; set; } = TimeSpan.FromHours(1);

    /// <summary>How long an ETL feed must be unhealthy before its pair falls back to HTTP (D13). Default 2 min.</summary>
    public TimeSpan EtlUnhealthyBeforeSwitch { get; set; } = TimeSpan.FromMinutes(2);

    /// <summary>How long ETL must stay available before an HTTP pair switches back to it (D13). Default 10 min.</summary>
    public TimeSpan EtlHealthyBeforeSwitch { get; set; } = TimeSpan.FromMinutes(10);

    /// <summary>The timeout of a call to another module. Default 30 s.</summary>
    public TimeSpan HttpTimeout { get; set; } = TimeSpan.FromSeconds(30);

    internal Action<ISparkBuilder>? RegistryStore { get; private set; }
    internal string? InMemoryRegistryName { get; private set; }

    /// <summary>
    /// The shared registry the modules report to and discover each other in (D11): a Spark store of its own, on any
    /// provider, separate from this module's store. For example
    /// <c>UseRegistry(registry =&gt; registry.UseRavenDb(o =&gt; { o.Urls = [...]; o.Database = "SparkModules"; }))</c>, or
    /// <c>registry.UseSqlServer(o =&gt; o.ConnectionString = ...)</c>. Every module that shares it configures the same.
    /// </summary>
    /// <remarks>Only the store's compare-and-swap values are used, so a relational registry needs its framework tables and no migrations of its own.</remarks>
    public SparkReplicationOptions UseRegistry(Action<ISparkBuilder> configure)
    {
        ArgumentNullException.ThrowIfNull(configure);
        RegistryStore = configure;
        InMemoryRegistryName = null;
        return this;
    }

    /// <summary>
    /// A registry in this process's memory, shared by the modules of one process that name it alike: for tests only.
    /// A warning is logged when it is used outside <c>Development</c>.
    /// </summary>
    public SparkReplicationOptions UseInMemoryRegistry(string name = "default")
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        InMemoryRegistryName = name;
        RegistryStore = null;
        return this;
    }
}

/// <summary>How a module certificate is checked.</summary>
public enum SparkReplicationCertificateMode
{
    /// <summary><see cref="Development"/> in the Development environment, <see cref="Production"/> elsewhere.</summary>
    Auto = 0,

    /// <summary>The caller presents a certificate whose SHA-256 thumbprint is the one the registry pinned for it.</summary>
    Production = 1,

    /// <summary>The caller only has to be a registered module. Never in production.</summary>
    Development = 2,

    /// <summary>No check at all. Never in production.</summary>
    Disabled = 3,
}

/// <summary>The module certificate.</summary>
public class SparkReplicationCertificateOptions
{
    public SparkReplicationCertificateMode Mode { get; set; } = SparkReplicationCertificateMode.Auto;

    /// <summary>The SHA-256 thumbprint of this module's certificate, pinned in the registry at its first registration.</summary>
    public string? Thumbprint { get; set; }

    /// <summary>The PKCS#12 file this module presents to the others.</summary>
    public string? CertificateFile { get; set; }

    public string? CertificatePassword { get; set; }

    /// <summary>Another certificate for calls to one module, keyed by its name.</summary>
    public Dictionary<string, SparkOutboundCertificate> PerTargetOverrides { get; set; }
        = new(StringComparer.OrdinalIgnoreCase);
}

/// <summary>A certificate presented to one module.</summary>
public class SparkOutboundCertificate
{
    public required string CertificateFile { get; set; }
    public string? CertificatePassword { get; set; }
}
