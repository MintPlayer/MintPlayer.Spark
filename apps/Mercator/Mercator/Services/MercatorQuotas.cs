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

    /// <summary>
    /// Records per drawing (D32): D29's 1M entities, the S1 target. The server cannot tell an entity's record from a
    /// table entry's or an object's, so it counts them all. On the real-survey corpus the drawings past 100,000 entities
    /// have 1.01 records per entity, so where the quota binds it is D29's; smaller drawings have up to 4.8 (an old-style
    /// polyline keeps each vertex as a record) and stay far below it (PRD §5.9).
    /// </summary>
    public long MaxRecords { get; set; } = 1_000_000;

    /// <summary>
    /// An import's body once decompressed, in bytes (D13, D32): the request decompression stops past it, so a small gzip
    /// cannot unpack into more than this. It bounds the compressed body too. It sits just above the storage quota, which
    /// an import cannot pass anyway. On the real-survey corpus the densest drawing needs 129 MB, and 1M records at the
    /// large drawings' 307 bytes a record need 307 MB (PRD §5.9). The import holds the decompressed records in memory
    /// until its one transaction, so this also bounds the server's memory per import.
    /// </summary>
    public long MaxImportBytes { get; set; } = 512L * 1024 * 1024;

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
