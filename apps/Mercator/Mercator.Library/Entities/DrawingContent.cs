namespace Mercator.Entities;

/// <summary>
/// The head of a drawing's content (docs/mercator_PRD.md D13, D32, S3): the version, the records' head as JSON, the chunk
/// depth and the totals. One per drawing, <c>DrawingContents/{key}</c> beside <c>Drawings/{key}</c>. Every save rewrites
/// it, so it stays small: the chunks are found by id prefix, not listed here (S3 measured a 4,096-entry list at 110 ms
/// per save). It is not in the Spark model: only the editor's endpoints read and write it. A drawing has none until its
/// first save: until then it reads as version 1 with an empty head.
/// </summary>
public class DrawingContent
{
    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;

    /// <summary>Raised by every write. A write names the version it started from, so two tabs never overwrite each other (409).</summary>
    public long Version { get; set; }

    /// <summary>
    /// How many leading hex digits of a record's chunk hash choose its chunk (S3, D32): 1 gives up to 16 chunks, 3 up to
    /// 4,096. The current chunks are exactly those whose key has this length; a split replaces them all in one
    /// transaction.
    /// </summary>
    public int ChunkDepth { get; set; } = 1;

    /// <summary>
    /// The records' head as the editor's JSON (D32): the schema and the document's own members (its header, classes,
    /// tables and root dictionary, the last three as handles). Empty until the first import or save.
    /// </summary>
    public string Head { get; set; } = "{}";

    /// <summary>The number of records over all chunks: every object with a handle. The quota counts these.</summary>
    public long RecordCount { get; set; }

    /// <summary>The size of <see cref="Head"/> plus every chunk's JSON, in characters.</summary>
    public long Bytes { get; set; }
}

/// <summary>
/// A share of a drawing's records: those whose handle's hash starts with <see cref="Key"/> (S3, D32).
/// <c>DrawingChunks/{key}/{chunk}</c>. The records are a JSON object keyed by handle, stored as text, so a load passes it
/// through without parsing.
/// </summary>
public class DrawingChunk
{
    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string Key { get; set; } = string.Empty;

    /// <summary>The number of records in <see cref="Json"/>, so a save keeps the head's totals without counting the others.</summary>
    public long Count { get; set; }

    public string Json { get; set; } = "{}";
}
