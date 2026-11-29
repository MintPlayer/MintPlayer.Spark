namespace Mercator.Services;

/// <summary>
/// The limits of docs/mercator_PRD.md D29, enforced on the server. The editor reads them from the drawing response, so
/// its usage meter and the server never disagree.
/// </summary>
public sealed class MercatorQuotas
{
    /// <summary>Drawings per user.</summary>
    public int MaxDrawings { get; set; } = 100;

    /// <summary>Stored content over all of a user's drawings, in characters of JSON (500 MB).</summary>
    public long MaxStorageBytes { get; set; } = 500L * 1024 * 1024;

    /// <summary>Entities per drawing: the S1 target.</summary>
    public long MaxEntities { get; set; } = 1_000_000;

    /// <summary>Operations in one save. A bigger change (an import) goes through the import endpoint.</summary>
    public int MaxOpsPerSave { get; set; } = 10_000;

    /// <summary>
    /// A chunk's JSON, in characters, above which a save splits the drawing's chunks one level deeper (S3): every save
    /// rewrites the chunks it touches, so their size sets the cost of a save.
    /// </summary>
    public long ChunkSplitBytes { get; set; } = 256 * 1024;

    /// <summary>A chunk's JSON at the deepest level, in characters: under RavenDB's 5 MB huge-document threshold.</summary>
    public long MaxChunkBytes { get; set; } = 4L * 1024 * 1024;

    /// <summary>Saves per user per minute.</summary>
    public int SavesPerMinute { get; set; } = 120;
}
