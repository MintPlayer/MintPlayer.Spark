namespace Mercator.Entities;

/// <summary>
/// What pictures are made from, and which (docs/mercator_image_icon_export_PRD.md D3, D4, docs/mercator_3d_views_PRD.md D6–D9): image zones,
/// cameras and named exports, in one document per drawing or project. The lists are saved whole (the editor sends what it has), so a save is
/// one write and the lists always agree with each other. It is deleted with its drawing or project and with the account, and listed in
/// "Download my data".
/// </summary>
/// <remarks>
/// Outside Spark's model, like <see cref="DrawingFile"/>: only <see cref="Services.DrawingImageSetupService"/> reads and writes it.
/// It is not in the drawing's records, so a DXF or DWG download carries none of it (D4). An absent document means empty lists.
/// </remarks>
public abstract class ImageSetup
{
    public string? Id { get; set; }

    public List<ImageZone> Zones { get; set; } = [];

    public List<ImageCamera> Cameras { get; set; } = [];

    public List<ImageExport> Exports { get; set; } = [];

    /// <summary>The cuts that were kept with a name (3D views PRD D36). A camera has copies of its own, so none of these is in a picture.</summary>
    public List<SceneSection> Sections { get; set; } = [];

    /// <summary>The views that pictures are made of (3D views PRD D38): each a direction, without a place.</summary>
    public List<ImageView> Views { get; set; } = [];

    /// <summary>Goes up by one with every save, so that a page that saves an older copy is told (3D views PRD D37).</summary>
    public int Revision { get; set; }

    public DateTimeOffset ModifiedAt { get; set; }
}

/// <summary>A drawing's, <c>DrawingImageSetups/{drawing key}</c>.</summary>
public class DrawingImageSetup : ImageSetup
{
    /// <summary>The drawing's document id, <c>Drawings/{key}</c>.</summary>
    public string DrawingId { get; set; } = string.Empty;

    public static string IdOf(string drawingKey) => $"DrawingImageSetups/{drawingKey}";
}

/// <summary>A project's, <c>ProjectImageSetups/{project key}</c>. It has no zones: a project has no drawing of its own.</summary>
public class ProjectImageSetup : ImageSetup
{
    /// <summary>The project's document id, <c>Projects/{key}</c>.</summary>
    public string ProjectId { get; set; } = string.Empty;

    public static string IdOf(string projectKey) => $"ProjectImageSetups/{projectKey}";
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

/// <summary>A camera in 3D (3D views PRD D6): always with perspective. Its numbers are millimetres, as everything is in a 3D window, with z up.</summary>
public class ImageCamera
{
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary>Where it stands.</summary>
    public ScenePoint Position { get; set; } = new();

    /// <summary>What it looks at.</summary>
    public ScenePoint Aim { get; set; } = new();

    public ScenePoint Up { get; set; } = new() { Z = 1 };

    /// <summary>The focal length in mm, as on a camera whose film is 36 mm along the picture's longer side.</summary>
    public double Lens { get; set; }

    /// <summary>Its picture's shape and size, in pixels.</summary>
    public int Width { get; set; }

    public int Height { get; set; }

    /// <summary><c>#rrggbb</c>; null for none, which is transparent where a format can be.</summary>
    public string? Background { get; set; }

    public CameraScene Scene { get; set; } = new();
}

public class ScenePoint
{
    public double X { get; set; }

    public double Y { get; set; }

    public double Z { get; set; }
}

/// <summary>What a camera sees (3D views PRD D29).</summary>
public class CameraScene
{
    /// <summary>The board that it was placed by, alone and lying where the board's own drawing has it; null: everything that belongs together.</summary>
    public int? Board { get; set; }

    /// <summary><c>solid</c>, <c>clear</c> (see-through) or <c>off</c>.</summary>
    public string Cases { get; set; } = "clear";

    public bool Lids { get; set; } = true;

    /// <summary>0: as it is put together; 1: as far apart as it goes.</summary>
    public double Apart { get; set; }

    /// <summary>What is left out. Something that is added to the model later is in the picture.</summary>
    public List<SceneRef> Hidden { get; set; } = [];

    /// <summary>Of a design with several implementations, the one that is shown.</summary>
    public List<SceneImplementation> Implementations { get; set; } = [];

    /// <summary>Of a camera in the drawing's own 3D window (D24): how its heights are shown. Null: it was placed among boards and cases.</summary>
    public CameraDrawing? Drawing { get; set; }

    /// <summary>What its picture is cut open by (D21). The model isn't changed by it.</summary>
    public List<SceneCut> Cuts { get; set; } = [];
}

/// <summary>A cut in 3D (3D views PRD D19), in millimetres, with heights as they are and not as large as they are shown.</summary>
public class SceneCut
{
    /// <summary><c>plane</c>, <c>slice</c> or <c>box</c>.</summary>
    public string Kind { get; set; } = string.Empty;

    /// <summary>Where a plane or a slice is held, or the middle of a box.</summary>
    public ScenePoint At { get; set; } = new();

    /// <summary>Of a plane it points to what is taken away; a slice lies as much on one side as on the other. A box has none.</summary>
    public ScenePoint? Normal { get; set; }

    /// <summary>Of a slice.</summary>
    public double? Thickness { get; set; }

    /// <summary>Of a box: what lies in it stays.</summary>
    public ScenePoint? Size { get; set; }

    /// <summary>How far a box is turned round the way up, in radians.</summary>
    public double? Turn { get; set; }

    /// <summary>Of a box that was drawn as a strip (3D views PRD D43): whether that is a level one (a floor plan), or an upright one.</summary>
    public bool? Level { get; set; }
}

/// <summary>A view that pictures are made of, without perspective (3D views PRD D38).</summary>
public class ImageView
{
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary>From the eye into the scene.</summary>
    public ScenePoint Direction { get; set; } = new();

    public ScenePoint Up { get; set; } = new();

    /// <summary>So many pixels for a millimetre; null: as large as it fits in the picture.</summary>
    public double? Scale { get; set; }

    /// <summary><c>#rrggbb</c>; null for none.</summary>
    public string? Background { get; set; }

    public CameraScene Scene { get; set; } = new();
}

/// <summary>A cut with a name, kept beside the cameras (3D views PRD D36).</summary>
public class SceneSection
{
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary>The board whose own numbers the cut is in; null: those of everything that belongs together, or of the drawing.</summary>
    public int? Board { get; set; }

    /// <summary>It was made in the drawing's own 3D window, or among a project's drawings, and not among boards and cases.</summary>
    public bool Drawing { get; set; }

    public SceneCut Cut { get; set; } = new();

    /// <summary>The drawing that was made of it, of a strip of a point cloud (3D views PRD D44); null: none.</summary>
    public SectionDrawing? Made { get; set; }
}

/// <summary>The drawing of a strip of a point cloud.</summary>
public class SectionDrawing
{
    /// <summary>Its key.</summary>
    public string Drawing { get; set; } = string.Empty;

    /// <summary>The cut as it was when its points were collected: another one says that the drawing is out of date.</summary>
    public SceneCut Cut { get; set; } = new();
}

/// <summary>How a camera shows a drawing's heights (3D views PRD D24).</summary>
public class CameraDrawing
{
    /// <summary>How many times larger they are shown than they are.</summary>
    public double Stretch { get; set; } = 1;

    /// <summary>They are shown in colour.</summary>
    public bool ByHeight { get; set; }

    /// <summary>What the colours of point clouds say: <c>own</c>, <c>brightness</c>, <c>kind</c> or <c>part</c> (docs/mercator_point_clouds_PRD.md D10). Null: their own.</summary>
    public string? CloudColors { get; set; }
}

/// <summary>One thing in 3D, by its kind and what it is called there. New kinds can follow (terrain).</summary>
public class SceneRef
{
    /// <summary><c>board</c>, <c>drawing</c> or <c>cloud</c>.</summary>
    public string Kind { get; set; } = string.Empty;

    /// <summary>Of a board: its design, its number, and its copy in the enclosure's drawing. Of a drawing: its id.</summary>
    public string Id { get; set; } = string.Empty;

    /// <summary>Only these layers of it; empty: all of it.</summary>
    public List<string> Layers { get; set; } = [];
}

public class SceneImplementation
{
    /// <summary>The design's key.</summary>
    public string Design { get; set; } = string.Empty;

    public int Implementation { get; set; }
}

/// <summary>A named export (D3): a format and rows of size, source and, in an icon or a cursor, the image's own format (D12).</summary>
public class ImageExport
{
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary><c>ico</c>, <c>cur</c>, <c>png</c>, <c>webset</c>, <c>ani</c>, <c>gif</c>, <c>apng</c>, <c>svg</c>, <c>webp</c>, <c>bmp</c> or <c>jpeg</c>.</summary>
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

/// <summary>One image of an export. A <see cref="Source"/> that is no longer there is allowed: the client reports it as missing (D3).</summary>
public class ImageExportRow
{
    public int Width { get; set; }

    public int Height { get; set; }

    public ImageSource Source { get; set; } = new();

    /// <summary><c>bmp</c> or <c>png</c>, for a row of an icon, a cursor or an animated cursor (D12).</summary>
    public string? ImageFormat { get; set; }
}

/// <summary>What an image is made from (3D views PRD D8): one field with a kind, so that more kinds can follow.</summary>
public class ImageSource
{
    /// <summary><c>zone</c> or <c>camera</c>.</summary>
    public string Kind { get; set; } = string.Empty;

    public string Id { get; set; } = string.Empty;
}
