namespace MintPlayer.Spark.Replication.Messages;

/// <summary>A consumer's write-backs, posted to the owner's <c>/spark/sync/apply</c> (D12).</summary>
internal sealed class WriteBackRequest
{
    public string? RequestingModule { get; set; }
    public List<ReplicaChange> Changes { get; set; } = [];
}

/// <summary>An owner's changes, posted to the consumer's <c>/spark/replication/apply</c> (D9).</summary>
internal sealed class PushRequest
{
    public string? SourceModule { get; set; }
    public List<ReplicaChange> Changes { get; set; } = [];
}

/// <summary>What became of one change (fixes F-A: the sender reads it per change, never from the status code).</summary>
[System.Text.Json.Serialization.JsonConverter(typeof(System.Text.Json.Serialization.JsonStringEnumConverter<ReplicaOutcome>))]
internal enum ReplicaOutcome
{
    Applied,

    /// <summary>An update named a row the consumer does not have: the owner sends the whole row.</summary>
    Missing,

    /// <summary>Refused for good: a right, a validation rule, a reference, a deleted row. Never retried.</summary>
    Refused,

    /// <summary>Not applied now (a conflict, a store that was busy): the sender retries.</summary>
    Retry,
}

internal sealed class ReplicaResult
{
    public required string Collection { get; set; }
    public required string Id { get; set; }
    public ReplicaOutcome Outcome { get; set; }

    /// <summary>Why, for a refusal: meant for the user who made the edit.</summary>
    public string? Reason { get; set; }
}

internal sealed class ReplicaResults
{
    public List<ReplicaResult> Results { get; set; } = [];
}

/// <summary>An owner asking a consumer for its digests (D8): the 256 bucket digests, or the rows of some buckets.</summary>
internal sealed class DigestRequest
{
    public string? SourceModule { get; set; }
    public required string Collection { get; set; }
    public int[]? Buckets { get; set; }
}

internal sealed class DigestResponse
{
    /// <summary>The 256 bucket digests, when no buckets were asked for.</summary>
    public string[]? Buckets { get; set; }

    /// <summary>Id → row digest, for the rows of the buckets asked for.</summary>
    public Dictionary<string, string>? Rows { get; set; }
}
