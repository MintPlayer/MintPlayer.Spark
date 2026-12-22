namespace Mercator.Services;

/// <summary>
/// The limits of docs/mercator_PRD.md D29, enforced on the server. Since D33 nothing caps a drawing: not its entities, its
/// records, its file size or any one part of it. What stays is per user (drawings, and storage counted compressed) and
/// per request. The editor reads them from the drawing response, so its usage meter and the server never disagree.
/// </summary>
public sealed class MercatorQuotas
{
    /// <summary>Drawings per user, style drawings included; the PCB kinds have their own (docs/mercator_pcb_PRD.md D24).</summary>
    public int MaxDrawings { get; set; } = 100;

    /// <summary>PCB designs per user (docs/mercator_pcb_PRD.md D24).</summary>
    public int MaxPcbDesigns { get; set; } = 50;

    /// <summary>A user's own schematic symbols (D24). The built-in parts are static packs and count for nobody (D6).</summary>
    public int MaxPcbSymbols { get; set; } = 2_000;

    /// <summary>A user's own footprints (D24).</summary>
    public int MaxPcbFootprints { get; set; } = 2_000;

    /// <summary>A user's own PCB components (D24).</summary>
    public int MaxPcbComponents { get; set; } = 2_000;

    /// <summary>Projects per user, like drawings (docs/mercator_pcb_PRD.md D21, D24). A project takes no storage.</summary>
    public int MaxProjects { get; set; } = 100;

    /// <summary>
    /// Folders per user (docs/mercator_drawing_folders_PRD.md D4). A folder takes no storage; with at most 100 drawings, 200
    /// folders let the library load whole in one request.
    /// </summary>
    public int MaxFolders { get; set; } = 200;

    /// <summary>
    /// Code libraries per user (docs/mercator_surveying_PRD.md D13): one per way of coding, and an office has a few.
    /// </summary>
    public int MaxCodeLibraries { get; set; } = 50;

    /// <summary>Point clouds per user (docs/mercator_point_clouds_PRD.md D1). One takes no storage here: its points stay in the browser.</summary>
    public int MaxPointClouds { get; set; } = 200;

    /// <summary>Makers of circuit boards per user, apart from the shared ones (docs/mercator_pcb_quality_PRD.md Q-D21h).</summary>
    public int MaxPcbMakers { get; set; } = 50;

    /// <summary>Reports per user about a maker that is missing or wrong, until an administrator deletes them (Q-D21h).</summary>
    public int MaxPcbMakerReports { get; set; } = 20;

    /// <summary>
    /// Stored content over all of a user's drawings (500 MB): the cells gzip'd, the head and its chunks as JSON, and an
    /// open import's parts. The corpus's largest DXF (818 MB, 6.85M entities) takes 219 MB.
    /// </summary>
    public long MaxStorageBytes { get; set; } = 500L * 1024 * 1024;

    /// <summary>
    /// The accounts <see cref="MaxStorageBytes"/> doesn't hold for, each by its id or its e-mail address
    /// (docs/mercator_field_notes_PRD.md D54): for now, while the photographs and point clouds of a whole survey are kept on the server. The
    /// disk's floor (<see cref="MinFreeDiskBytes"/>) still holds for them.
    /// </summary>
    public List<string> UnlimitedStorageAccounts { get; set; } = [];

    /// <summary>
    /// The free disk no write may go below, for any account (D54): the server is shared with other sites, and a full disk once stopped them all.
    /// 0 checks nothing; the app's settings give 10 GB.
    /// </summary>
    public long MinFreeDiskBytes { get; set; }

    /// <summary>The path whose disk <see cref="MinFreeDiskBytes"/> is about; the app's own folder when not set.</summary>
    public string? DiskPath { get; set; }

    /// <summary>
    /// "Didn't open right" reports per user at a time (§5.28): a count, not a size cap, so that a user cannot fill the
    /// server with copies. A report counts until it expires (30 days) or the administrator deletes it.
    /// </summary>
    public int MaxReports { get; set; } = 3;

    /// <summary>
    /// One cell's records once decompressed. The server checks each cell's gzip as it streams, and the saves merge a cell
    /// as it streams, so this bounds the work a cell costs, not memory.
    /// </summary>
    public long MaxCellBytes { get; set; } = 1024L * 1024 * 1024;

    /// <summary>Operations in one save. A bigger change (an import) goes through an import session.</summary>
    public int MaxOpsPerSave { get; set; } = 10_000;

    /// <summary>
    /// A head chunk's JSON, in characters, above which a save splits the head's chunks one level deeper (S3): every save
    /// rewrites the chunks it touches, so their size sets the cost of a save.
    /// </summary>
    public long ChunkSplitBytes { get; set; } = 256 * 1024;

    /// <summary>
    /// The pixels a picture's header may claim (D27). A header that claims more is refused when the file is added: it is a
    /// decompression bomb for the viewer, and no scan has more (the corpus's largest has 313 megapixels).
    /// </summary>
    public long MaxFilePixels { get; set; } = 1_000_000_000;

    /// <summary>A TrueType or OpenType font (a CJK font is 10 to 20 MB).</summary>
    public long MaxFontBytes { get; set; } = 32L * 1024 * 1024;

    /// <summary>An SHX font (a big font is a few MB).</summary>
    public long MaxShxBytes { get; set; } = 16L * 1024 * 1024;

    /// <summary>A CTB or STB pen table (a few KB, 255 styles).</summary>
    public long MaxPenTableBytes { get; set; } = 2L * 1024 * 1024;

    /// <summary>
    /// Saves per user per minute. An import goes through Spark.Files' session routes (D34), which Spark's per-IP budget and
    /// the open-session limit per user bound instead.
    /// </summary>
    public int SavesPerMinute { get; set; } = 120;
}
