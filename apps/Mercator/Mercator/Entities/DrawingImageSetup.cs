namespace Mercator.Entities;

/// <summary>
/// A drawing's image zones and named exports (docs/mercator_image_icon_export_PRD.md D3, D4): one document per drawing,
/// <c>DrawingImageSetups/{drawing key}</c>, holding both lists. They are saved whole (the editor sends the lists it has), so one
/// document keeps a save one write, and zones and exports always agree with each other. It is deleted with the drawing
/// (<see cref="Services.DrawingService.DeleteContentAsync"/>) and with the account, and listed in "Download my data".
/// </summary>
/// <remarks>
/// Outside Spark's model, like <see cref="DrawingFile"/>: only <see cref="Services.DrawingImageSetupService"/> reads and writes it.
/// It is not in the drawing's records, so a DXF or DWG download carries none of it (D4). An absent document means no zones and no exports.
/// </remarks>
public class DrawingImageSetup
{
    public string? Id { get; set; }

    /// <summary>The drawing's document id, <c>Drawings/{key}</c>.</summary>
    public string DrawingId { get; set; } = string.Empty;

    public List<ImageZone> Zones { get; set; } = [];

    public List<ImageExport> Exports { get; set; } = [];

    public DateTimeOffset ModifiedAt { get; set; }

    public static string IdOf(string drawingKey) => $"DrawingImageSetups/{drawingKey}";
}

/// <summary>The area of the drawing an image is made from: a page placed on it, in model units, turned by <see cref="Angle"/> radians.</summary>
public class ImageZone
{
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public ImagePoint Centre { get; set; } = new();

    public double Width { get; set; }

    public double Height { get; set; }

    public double Angle { get; set; }
}

public class ImagePoint
{
    public double X { get; set; }

    public double Y { get; set; }
}

/// <summary>A named export (D3): a format and rows of size, zone and, in an icon or a cursor, the image's own format (D12).</summary>
public class ImageExport
{
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary><c>ico</c>, <c>cur</c>, <c>png</c>, <c>webset</c>, <c>ani</c>, <c>gif</c>, <c>apng</c>, <c>svg</c> or <c>webp</c>.</summary>
    public string Format { get; set; } = string.Empty;

    public List<ImageExportRow> Rows { get; set; } = [];

    /// <summary>The animation clip of an animated format (D16, D18).</summary>
    public string? Clip { get; set; }

    public double? Fps { get; set; }

    public bool? Loop { get; set; }

    /// <summary>The colour an animated image's transparent pixels are flattened onto where the format has no alpha, as <c>#rrggbb</c>.</summary>
    public string? Matte { get; set; }

    /// <summary>A cursor's hot spot, as a fraction of the zone.</summary>
    public ImagePoint? Hotspot { get; set; }
}

/// <summary>One image of an export. A <see cref="Zone"/> that is no longer there is allowed: the client reports it as missing (D3).</summary>
public class ImageExportRow
{
    public int Size { get; set; }

    public string Zone { get; set; } = string.Empty;

    /// <summary><c>bmp</c> or <c>png</c>, for a row of an icon, a cursor or an animated cursor (D12).</summary>
    public string? ImageFormat { get; set; }
}
