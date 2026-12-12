using MintPlayer.AspNetCore.Endpoints;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>The owner's side: write-backs from consumers (D12).</summary>
internal class SparkSyncGroup : IEndpointGroup
{
    public static string Prefix => "/spark/sync";
}

/// <summary>The consumer's side: an owner's changes (D9) and reconciliation's digests (D8).</summary>
internal class SparkReplicationGroup : IEndpointGroup
{
    public static string Prefix => "/spark/replication";
}
