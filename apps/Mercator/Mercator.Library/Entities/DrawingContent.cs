namespace Mercator.Entities;

/// <summary>
/// The head of a drawing's content (docs/mercator_PRD.md D13, S3): the version, the tables as JSON, the chunk depth and the
/// totals. One per drawing, <c>DrawingContents/{key}</c> beside <c>Drawings/{key}</c>. Every save rewrites it, so it stays
/// small: the chunks are found by id prefix, not listed here (S3 measured a 4,096-entry list at 110 ms per save).
/// It is not in the Spark model: only the editor's endpoints read and write it.
/// </summary>
public class DrawingContent
{
    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string? OwnerId { get; set; }

    /// <summary>Raised by every write. A write names the version it started from, so two tabs never overwrite each other (409).</summary>
    public long Version { get; set; }

    /// <summary>
    /// How many leading characters of an entity id choose its chunk (S3): 1 gives up to 16 chunks, 3 up to 4,096. The
    /// current chunks are exactly those whose key has this length; a split replaces them all in one transaction.
    /// </summary>
    public int ChunkDepth { get; set; } = 1;

    /// <summary>The tables (layers, linetypes, styles, blocks, …) as the editor's JSON.</summary>
    public string Tables { get; set; } = "{}";

    /// <summary>The number of entities over all chunks.</summary>
    public long EntityCount { get; set; }

    /// <summary>The size of <see cref="Tables"/> plus every chunk's JSON, in characters.</summary>
    public long Bytes { get; set; }
}

/// <summary>
/// A share of a drawing's entities: those whose id starts with <see cref="Key"/> (S3). <c>DrawingChunks/{key}/{chunk}</c>.
/// The entities are a JSON object keyed by entity id, stored as text, so a load passes it through without parsing.
/// </summary>
public class DrawingChunk
{
    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string Key { get; set; } = string.Empty;

    /// <summary>The number of entities in <see cref="Json"/>, so a save keeps the head's totals without counting the others.</summary>
    public long Count { get; set; }

    public string Json { get; set; } = "{}";
}
