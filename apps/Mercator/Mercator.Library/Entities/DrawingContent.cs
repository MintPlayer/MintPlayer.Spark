namespace Mercator.Entities;

/// <summary>
/// The head of a drawing's content (docs/mercator_PRD.md D33, §5.14): its version, the generation its parts are stored
/// under, the document's own members, and the totals. One per drawing, <c>DrawingContents/{key}</c> beside
/// <c>Drawings/{key}</c>. It lists neither its chunks nor its cells: both are found by id prefix, so every save writes a
/// small document (S3 measured a 4,096-entry list at 110 ms per save). It is not in the Spark model: only the editor's
/// endpoints read and write it. A drawing has none until its first save or import: until then it reads as version 1,
/// generation <see cref="EmptyGeneration"/>, with an empty head.
/// </summary>
public class DrawingContent
{
    /// <summary>The generation of a drawing that was never imported: its first saves store their parts under it.</summary>
    public const string EmptyGeneration = "0";

    /// <summary>
    /// A snapshot's frozen generation starts with this (D35, §5.44): <c>snap-</c> and 16 hex digits. Nothing edits it, and
    /// it never matches a live generation's name, so an import's cleanup of stale generations and the cell and raster
    /// endpoints leave it alone. Its head is a <see cref="DrawingContent"/> stored as <c>DrawingContents/{key}/{generation}</c>.
    /// </summary>
    public const string FrozenPrefix = "snap-";

    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;

    /// <summary>Raised by every write. A write names the version it started from, so two tabs never overwrite each other (409).</summary>
    public long Version { get; set; }

    /// <summary>
    /// The generation of the content: the import session that made it, or <see cref="EmptyGeneration"/>. The head's chunks
    /// and the cells are stored under it, so an import's commit swaps the whole content by writing this one value.
    /// </summary>
    public string Generation { get; set; } = EmptyGeneration;

    /// <summary>
    /// How many leading hex digits of a head record's chunk hash choose its chunk (S3, D32): 1 gives up to 16 chunks, 3
    /// up to 4,096. The current chunks are exactly those whose key has this length; a split replaces them all in one
    /// transaction.
    /// </summary>
    public int ChunkDepth { get; set; } = 1;

    /// <summary>
    /// The document's own members as the editor's JSON (D32): the schema and the document (its header, classes, tables and
    /// root dictionary, the last three as handles). Empty until the first import or save.
    /// </summary>
    public string Head { get; set; } = "{}";

    /// <summary>The head's records over all chunks: every object with a handle that is not in a cell.</summary>
    public long HeadRecords { get; set; }

    /// <summary>The cells (D33): each block record's tree nodes and the packs of small blocks.</summary>
    public long Cells { get; set; }

    /// <summary>The rasters (D33, §5.16): one per tree node that draws more than T primitives.</summary>
    public long Rasters { get; set; }

    /// <summary>
    /// What the content takes in storage, against the storage quota (D29, counted compressed since D33): the head and its
    /// chunks as JSON, the cells gzip'd, the rasters' images as encoded.
    /// </summary>
    public long Bytes { get; set; }

    /// <summary>
    /// The coordinate system the coordinates are in, kept on a snapshot's frozen head alone: a drawing that was converted since
    /// has another one, and restoring old coordinates under the new system would move the drawing 500 km (surveying PRD D26). The
    /// live content's system is its drawing's. Null for a snapshot from before this was kept.
    /// </summary>
    public string? Crs { get; set; }
}

/// <summary>
/// A share of a drawing's head records: those whose handle's hash starts with <see cref="Key"/> (S3, D32), in one
/// generation. <c>DrawingChunks/{key}/{generation}/{chunk}</c>. The records are a JSON object keyed by handle, stored as
/// text, so a load passes it through without parsing.
/// </summary>
public class DrawingChunk
{
    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string Generation { get; set; } = DrawingContent.EmptyGeneration;
    public string Key { get; set; } = string.Empty;

    /// <summary>The number of records in <see cref="Json"/>, so a save keeps the head's totals without counting the others.</summary>
    public long Count { get; set; }

    public string Json { get; set; } = "{}";
}

/// <summary>
/// A cell (D33, §5.11): a node of a block record's tree, or a pack of small blocks, in one generation.
/// <c>DrawingCells/{key}/{generation}/{cell}</c>. Its records are the attachment <see cref="RecordsAttachment"/>, one
/// <c>[handle, record]</c> per line, gzip'd as the editor made them; this document is its line in the index.
/// </summary>
public class DrawingCell
{
    /// <summary>The attachment that holds the records.</summary>
    public const string RecordsAttachment = "records.gz";

    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string Generation { get; set; } = DrawingContent.EmptyGeneration;

    /// <summary>The cell's name: <c>{owner}:{level}:{ix}:{iy}</c> for a tree node, <c>pack:{n}</c> for a pack.</summary>
    public string Cell { get; set; } = string.Empty;

    /// <summary>The entities in the cell, as the editor counts them.</summary>
    public long Entities { get; set; }

    /// <summary>
    /// What the cell's entities draw, as the editor counts them (§5.16): segments, arcs, points, glyphs and fill vertices,
    /// an INSERT's block included. A node's rasters are planned from its cells' counts.
    /// </summary>
    public long Primitives { get; set; }

    /// <summary>The records' lines, as the server counts them.</summary>
    public long Records { get; set; }

    /// <summary>The records' size, decompressed.</summary>
    public long Bytes { get; set; }

    /// <summary>The attachment's size: the records gzip'd.</summary>
    public long GzipBytes { get; set; }

    /// <summary>The entities' box, <c>[minX, minY, maxX, maxY]</c>, or null when none has one.</summary>
    public double[]? Box { get; set; }

    /// <summary>The content version that last wrote the cell, so a cache keeps a cell by generation and version.</summary>
    public long Version { get; set; }
}

/// <summary>
/// A raster (D33, §5.16): a tree node's square at 256 pixels, in one generation. <c>DrawingRasters/{key}/{generation}/{raster}</c>.
/// Its two images are the attachments <see cref="ColourAttachment"/> (colour with coverage) and <see cref="LayerAttachment"/>
/// (each pixel's layer and ByLayer flag), encoded as the browser drew them; this document is its line in the index.
/// </summary>
public class DrawingRaster
{
    public const string ColourAttachment = "colour";
    public const string LayerAttachment = "layer";

    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string Generation { get; set; } = DrawingContent.EmptyGeneration;

    /// <summary>The node's name: <c>{owner}:{level}:{ix}:{iy}</c>, as a tree cell's.</summary>
    public string Raster { get; set; } = string.Empty;

    /// <summary>The primitives the node's subtree draws, as the editor counted them when it drew the raster.</summary>
    public long Count { get; set; }

    /// <summary>The images' type: <c>image/webp</c>, or <c>image/png</c> from a browser that writes no WebP.</summary>
    public string Type { get; set; } = string.Empty;

    public long ColourBytes { get; set; }
    public long LayerBytes { get; set; }

    /// <summary>The content version that last wrote the raster, so a cache keeps it by generation and version.</summary>
    public long Version { get; set; }
}

/// <summary>
/// An open import (D33, §5.14): <c>DrawingImports/{key}/{generation}</c>. Its parts are stored under its own generation as
/// they arrive, and its commit makes that generation the content's.
/// </summary>
public class DrawingImport
{
    public string? Id { get; set; }
    public string DrawingId { get; set; } = string.Empty;
    public string Generation { get; set; } = string.Empty;

    /// <summary>The importing user: opening an import removes the user's other open imports, so at most one waits.</summary>
    public string OwnerId { get; set; } = string.Empty;

    /// <summary>The content version the import replaces; the commit answers 409 if the content moved on.</summary>
    public long BaseVersion { get; set; }

    /// <summary>The head chunks' depth, set by the first head part: every part must agree.</summary>
    public int ChunkDepth { get; set; }

    /// <summary>The parts' bytes so far, as the storage quota counts them; the commit counts them again exactly.</summary>
    public long Bytes { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}
