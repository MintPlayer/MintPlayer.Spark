namespace Mercator.Services;

/// <summary>
/// Where the tiles of large scans are kept and when none are made (annotation PRD D27), from <c>Mercator:Tiles</c>.
/// </summary>
/// <remarks>
/// <b>The file system, not RavenDB.</b> A tile is a temporary, regenerable copy: a 267-megapixel scan is about 1,400 files of
/// 5 to 30 KB. As attachments they would be 1,400 attachments on one document (or 1,400 documents), replicated and backed up
/// with the database on a VPS with little disk; in a folder they cost nothing to back up, are deleted by removing a directory,
/// and the free space where they live can be asked of the operating system, which is the check D27 needs. Nothing is lost when the
/// folder is: the next request for a tile makes them again.
/// </remarks>
public sealed class MercatorTileOptions
{
    /// <summary>
    /// The folder. Unset, a <c>mercator-tiles</c> folder under the system's temporary folder. Production names a folder on the
    /// disk that has room (<c>Mercator:Tiles:Root</c>).
    /// </summary>
    public string? Root { get; set; }

    /// <summary>
    /// No tiles are made, and a job stops, when the disk where they are kept has less free than this. The VPS has little disk,
    /// and the tiles of one large scan take about as much as the scan itself.
    /// </summary>
    public long MinFreeBytes { get; set; } = 2L * 1024 * 1024 * 1024;

    /// <summary>
    /// The largest picture that is cut, in pixels. Beyond it the file is kept and no tiles are made. The corpus's largest scan has
    /// 313 megapixels; at 4 s per 267 megapixels this is a few minutes of work at most.
    /// </summary>
    public long MaxPixels { get; set; } = 700_000_000;

    /// <summary>
    /// The most pixels of a picture that cannot be read by rows (WebP, GIF, BMP) and is decoded whole: 4 bytes each, so 80 MB
    /// at 20 megapixels, which keeps a job under 100 MB.
    /// </summary>
    public long MaxWholePixels { get; set; } = 20_000_000;

    /// <summary>Days a drawing may go unopened before its tiles are deleted.</summary>
    public int UnopenedDays { get; set; } = 30;

    /// <summary>How often the folder is swept for tiles whose drawing was not opened.</summary>
    public TimeSpan SweepInterval { get; set; } = TimeSpan.FromHours(1);

    /// <summary>Lossy WebP quality of a tile.</summary>
    public int Quality { get; set; } = 80;

    /// <summary>A tile's width and height in pixels.</summary>
    public int TileSize { get; set; } = 512;

    /// <summary>The pictures smaller than this (in pixels) need no tiles: the viewer shows them whole (D27: 10 megapixels).</summary>
    public long MinTilePixels { get; set; } = 10_000_000;
}
