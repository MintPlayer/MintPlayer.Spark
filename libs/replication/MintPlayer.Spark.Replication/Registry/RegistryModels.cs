using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;

namespace MintPlayer.Spark.Replication.Registry;

/// <summary>What a module reports to the registry at boot (D11), and what the others read there.</summary>
internal sealed record RegisteredModule
{
    public required string Name { get; init; }

    /// <summary>Where the others reach it.</summary>
    public required string Url { get; init; }

    /// <summary>The SHA-256 thumbprint of its module certificate, pinned at its first registration.</summary>
    public string? CertificateThumbprint { get; init; }

    /// <summary>Its store's provider (<c>RavenDB</c>, <c>SqlServer</c>, <c>PostgreSql</c>, <c>InMemory</c>): an owner feeds it with ETL only on RavenDB (D13).</summary>
    public required string StoreProvider { get; init; }

    /// <summary>On RavenDB: the server URLs and database an owner's ETL task writes to.</summary>
    public string[]? RavenUrls { get; init; }

    public string? RavenDatabase { get; init; }

    /// <summary>The copies it keeps, each with its projection.</summary>
    public IReadOnlyList<RegisteredFeed> Feeds { get; init; } = [];

    public DateTime RegisteredAtUtc { get; init; }
}

/// <summary>One copy a consumer keeps: the source module and collection, and the members it projects (D10).</summary>
internal sealed record RegisteredFeed
{
    public required string SourceModule { get; init; }
    public required string Collection { get; init; }
    public required IReadOnlyList<RegisteredMember> Members { get; init; }

    /// <summary>Changes when the projection does, which makes the owner reconcile the copy again (D8).</summary>
    [JsonIgnore]
    public string ProjectionHash
    {
        get
        {
            var text = string.Join('\n', Members.OrderBy(m => m.Copy, StringComparer.Ordinal).Select(m => $"{m.Copy}={m.Source}"));
            return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{Collection}\n{text}")), 0, 8);
        }
    }
}

/// <summary>A member of a copy (<see cref="Copy"/>) and the source property it holds (<see cref="Source"/>).</summary>
internal sealed record RegisteredMember(string Copy, string Source);

/// <summary>How an owner feeds a consumer (D13).</summary>
internal enum ReplicationMode
{
    Http,
    Etl,
}

/// <summary>The state of one owner → consumer pair, kept in the registry so it is visible (fixes F-D).</summary>
internal sealed record PairState
{
    public required string Owner { get; init; }
    public required string Consumer { get; init; }
    public ReplicationMode Mode { get; init; } = ReplicationMode.Http;

    /// <summary>Why the pair has its mode: the licence, a failed deploy, an unhealthy task, the options.</summary>
    public string? Reason { get; init; }

    public DateTime ModeSinceUtc { get; init; }

    /// <summary>Since when the ETL task of an ETL pair has been unhealthy (the hysteresis).</summary>
    public DateTime? EtlUnhealthySinceUtc { get; init; }

    /// <summary>Since when an HTTP pair could use ETL (the hysteresis).</summary>
    public DateTime? EtlEligibleSinceUtc { get; init; }

    public DateTime? LastReconciledUtc { get; init; }

    /// <summary>The projections of the pair's feeds when it was last reconciled.</summary>
    public string? ProjectionHash { get; init; }

    /// <summary>How many rows the last reconciliation repaired.</summary>
    public int LastRepairs { get; init; }

    /// <summary>On an ETL pair, since when reconciliations keep repairing rows; cleared by one that repairs none (D13).</summary>
    public DateTime? DriftSinceUtc { get; init; }

    /// <summary>
    /// The rows the last reconciliation repaired, <c>{collection}/{id}</c>, at most <see cref="MaxRepairedIds"/>. A row
    /// repaired again on the next tick is a fidelity error (D16): the copy cannot hold the owner's value.
    /// </summary>
    public IReadOnlyList<string> RepairedIds { get; init; } = [];

    /// <summary>What is wrong with the pair's feeds: a member with no source property, an unknown collection.</summary>
    public IReadOnlyList<string> Errors { get; init; } = [];

    /// <summary>Rows that differed again right after a repair (D16), <c>{collection}/{id}</c>.</summary>
    public IReadOnlyList<string> FidelityErrors { get; init; } = [];

    internal const int MaxRepairedIds = 1000;
}
