using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.SourceGenerators.Attributes;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Messages;

/// <summary>What happened to a row (D5). Named on the wire, whatever the app's own JSON options say.</summary>
[System.Text.Json.Serialization.JsonConverter(typeof(System.Text.Json.Serialization.JsonStringEnumConverter<ReplicaChangeKind>))]
internal enum ReplicaChangeKind
{
    /// <summary>Created, or replaced whole: <see cref="ReplicaChange.Values"/> holds the full projection.</summary>
    Upsert,

    /// <summary>Changed: <see cref="ReplicaChange.Values"/> holds the attributes the write changed.</summary>
    Update,

    Delete,
}

/// <summary>
/// A change to one row, travelling between modules in either direction (D5). Its values are captured when the write
/// happens, keyed by the <b>source</b> property's name, so neither side needs the other's renames.
/// </summary>
internal sealed class ReplicaChange
{
    public ReplicaChangeKind Kind { get; set; }
    public required string Collection { get; set; }
    public required string Id { get; set; }

    /// <summary>Source property name → its new value, as JSON text (<see cref="Projection.ReplicaValues"/>).</summary>
    public Dictionary<string, string> Values { get; set; } = new(StringComparer.Ordinal);

    /// <summary>
    /// A write-back's base values (D18): what each attribute held before the consumer's edit. The owner drops the
    /// attributes whose value equals their base, which the consumer did not change.
    /// </summary>
    public Dictionary<string, string>? Base { get; set; }

    /// <summary>A write-back's editing user, whom the owner stamps and a refusal notifies (D12).</summary>
    public string? InitiatorId { get; set; }

    /// <summary>
    /// A push of the owner's row after it refused a write-back of it (D12). The consumer applies it over the write-back
    /// being answered, which it still counts as open until the answer is back, but never over a newer one (D17).
    /// </summary>
    public bool Reverts { get; set; }

    /// <summary>
    /// <paramref name="older"/> and <paramref name="newer"/> as one change (D7): a delete then a create is a full upsert,
    /// a create then a delete is a delete, and two updates are the union of their attributes with the newer values
    /// winning. A base keeps the older value, which is what the row held before either edit. A merge that holds a
    /// revert still reverts.
    /// </summary>
    public static ReplicaChange Merge(ReplicaChange older, ReplicaChange newer)
    {
        if (newer.Kind == ReplicaChangeKind.Delete || older.Kind == ReplicaChangeKind.Delete)
        {
            return newer.Kind == ReplicaChangeKind.Delete
                ? newer
                : Copy(newer, ReplicaChangeKind.Upsert, new(newer.Values, StringComparer.Ordinal), newer.Base, newer.Reverts);
        }

        var values = new Dictionary<string, string>(older.Values, StringComparer.Ordinal);
        foreach (var (name, value) in newer.Values)
            values[name] = value;

        Dictionary<string, string>? baseValues = null;
        if (older.Base is not null || newer.Base is not null)
        {
            baseValues = new Dictionary<string, string>(newer.Base ?? [], StringComparer.Ordinal);
            foreach (var (name, value) in older.Base ?? [])
                baseValues[name] = value;
        }

        var kind = older.Kind == ReplicaChangeKind.Upsert || newer.Kind == ReplicaChangeKind.Upsert
            ? ReplicaChangeKind.Upsert
            : ReplicaChangeKind.Update;
        return Copy(newer, kind, values, baseValues, older.Reverts || newer.Reverts);
    }

    private static ReplicaChange Copy(ReplicaChange source, ReplicaChangeKind kind, Dictionary<string, string> values, Dictionary<string, string>? baseValues, bool reverts) => new()
    {
        Kind = kind,
        Collection = source.Collection,
        Id = source.Id,
        Values = values,
        Base = baseValues,
        InitiatorId = source.InitiatorId,
        Reverts = reverts,
    };
}

/// <summary>A consumer's edit of a copy, on its way to the owner (D12): one queue per owner, coalesced per row.</summary>
internal sealed class ReplicaWriteBack
{
    public required string Owner { get; set; }
    public required ReplicaChange Change { get; set; }

    public static string Queue(string owner) => ReplicationQueues.Name("writeback", owner);
    public static string Key(string owner, string collection, string id) => $"wb|{owner.ToLowerInvariant()}|{collection.ToLowerInvariant()}|{id}";
}

/// <summary>An owner's change, on its way to a consumer over HTTP (D2, D5): one queue per consumer, coalesced per row.</summary>
internal sealed class ReplicaPush
{
    public required string Consumer { get; set; }

    /// <summary>The change. With <see cref="WholeRow"/>, only the row it names and <see cref="ReplicaChange.Reverts"/> count.</summary>
    public required ReplicaChange Change { get; set; }

    /// <summary>
    /// Sends the row as the owner holds it when this push is sent, or a delete when it holds none (D20). For the pushes no
    /// write captured: a row read before its message was published could be older than an edit sent in between, and
    /// brought the old value back (#808).
    /// </summary>
    public bool WholeRow { get; set; }

    /// <summary>A push of the whole row, read when it is sent (<see cref="WholeRow"/>).</summary>
    public static ReplicaPush Row(string consumer, string collection, string id, bool reverts) => new()
    {
        Consumer = consumer,
        Change = new ReplicaChange
        {
            Kind = ReplicaChangeKind.Update,
            Collection = collection,
            Id = id,
            Reverts = reverts,
        },
        WholeRow = true,
    };

    public static string Queue(string consumer) => ReplicationQueues.Name("push", consumer);
    public static string Key(string consumer, string collection, string id) => $"push|{consumer.ToLowerInvariant()}|{collection.ToLowerInvariant()}|{id}";
}

[Register(typeof(IMessageCoalescer<ReplicaWriteBack>), ServiceLifetime.Singleton)]
internal sealed class ReplicaWriteBackCoalescer : IMessageCoalescer<ReplicaWriteBack>
{
    public ReplicaWriteBack Merge(ReplicaWriteBack older, ReplicaWriteBack newer)
        => new() { Owner = newer.Owner, Change = ReplicaChange.Merge(older.Change, newer.Change) };
}

/// <summary>
/// Merges two pushes of one row. With a whole-row push on either side the result is one too: the row read when it is sent
/// already holds what the other push carries, a delete included (D20).
/// </summary>
[Register(typeof(IMessageCoalescer<ReplicaPush>), ServiceLifetime.Singleton)]
internal sealed class ReplicaPushCoalescer : IMessageCoalescer<ReplicaPush>
{
    public ReplicaPush Merge(ReplicaPush older, ReplicaPush newer)
        => older.WholeRow || newer.WholeRow
            ? ReplicaPush.Row(newer.Consumer, newer.Change.Collection, newer.Change.Id, older.Change.Reverts || newer.Change.Reverts)
            : new() { Consumer = newer.Consumer, Change = ReplicaChange.Merge(older.Change, newer.Change) };
}

/// <summary>The queues: one per peer, created on demand in the single subscription (no declaration needed).</summary>
internal static class ReplicationQueues
{
    public const string Prefix = "spark-replication.";

    public static string Name(string direction, string module)
        => $"{Prefix}{direction}.{new string(module.Select(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' ? char.ToLowerInvariant(c) : '-').ToArray())}";
}
