namespace MintPlayer.Spark.Replication.Abstractions;

/// <summary>
/// Marks a class as a copy of another Spark module's data (#766). The class is the projection (D10): every member
/// except <c>Id</c> is a property of the source type, matched by name or renamed with
/// <see cref="ReplicatedFromAttribute"/>, and the copy holds nothing else. Data that belongs to this module goes in a
/// companion type that references the copy.
/// </summary>
/// <remarks>
/// <para>
/// At startup the module reports its copies to the shared registry. The source module reads them there and feeds
/// each consumer: with RavenDB ETL when both run on RavenDB and its licence has ETL, otherwise over HTTP (D13). An edit
/// of the copy is saved locally and sent back to the source module asynchronously (D12).
/// </para>
/// <para>
/// The copy's collection is the source collection: under ETL the owner writes into the collection of that name. Name
/// the class after the source type, or map it to the source collection in the store's conventions.
/// </para>
/// </remarks>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = false, Inherited = false)]
public sealed class ReplicatedAttribute : Attribute
{
    /// <summary>The name of the module that owns the data: its <c>Spark:Replication:ModuleName</c>.</summary>
    public required string SourceModule { get; init; }

    /// <summary>
    /// The source collection. Optional: it defaults to this class's own collection, and it must equal it when set,
    /// since the owner writes into the collection of that name.
    /// </summary>
    public string? SourceCollection { get; init; }
}

/// <summary>
/// Maps a member of a <see cref="ReplicatedAttribute">[Replicated]</see> copy to a source property with another name.
/// </summary>
[AttributeUsage(AttributeTargets.Property, AllowMultiple = false, Inherited = true)]
public sealed class ReplicatedFromAttribute(string sourceProperty) : Attribute
{
    /// <summary>The property of the source type this member copies.</summary>
    public string SourceProperty { get; } = sourceProperty;
}
