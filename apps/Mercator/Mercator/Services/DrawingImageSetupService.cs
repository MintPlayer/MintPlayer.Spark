using System.Globalization;
using System.Text.RegularExpressions;
using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

public sealed record ImagePointRequest(double? X, double? Y);

public sealed record ImageZoneRequest(string? Id, string? Name, ImagePointRequest? Centre, double? Width, double? Height, double? Angle);

public sealed record ScenePointRequest(double? X, double? Y, double? Z);

public sealed record SceneRefRequest(string? Kind, string? Id, List<string>? Layers = null);

public sealed record SceneImplementationRequest(string? Design, int? Implementation);

public sealed record CameraDrawingRequest(double? Stretch, bool? ByHeight, string? CloudColors = null);

public sealed record SceneCutRequest(
    string? Kind,
    ScenePointRequest? At,
    ScenePointRequest? Normal = null,
    double? Thickness = null,
    ScenePointRequest? Size = null,
    double? Turn = null,
    bool? Level = null);

public sealed record SceneSectionRequest(string? Id, string? Name, SceneCutRequest? Cut, int? Board = null, bool? Drawing = null, SectionDrawingRequest? Made = null);

/// <summary>The drawing of a strip, and the cut it was made with (3D views PRD D44).</summary>
public sealed record SectionDrawingRequest(string? Drawing, SceneCutRequest? Cut);

public sealed record CameraSceneRequest(
    int? Board,
    string? Cases,
    bool? Lids,
    double? Apart,
    List<SceneRefRequest>? Hidden = null,
    List<SceneImplementationRequest>? Implementations = null,
    CameraDrawingRequest? Drawing = null,
    List<SceneCutRequest>? Cuts = null);

public sealed record ImageViewRequest(string? Id, string? Name, ScenePointRequest? Direction, ScenePointRequest? Up, double? Scale, string? Background, CameraSceneRequest? Scene);

public sealed record ImageCameraRequest(
    string? Id,
    string? Name,
    ScenePointRequest? Position,
    ScenePointRequest? Aim,
    ScenePointRequest? Up,
    double? Lens,
    int? Width,
    int? Height,
    string? Background,
    CameraSceneRequest? Scene);

public sealed record ImageSourceRequest(string? Kind, string? Id);

public sealed record ImageExportRowRequest(int? Width, int? Height, ImageSourceRequest? Source, string? ImageFormat = null);

public sealed record ImageExportRequest(
    string? Id,
    string? Name,
    string? Format,
    List<ImageExportRowRequest>? Rows,
    string? Clip = null,
    double? Fps = null,
    bool? Loop = null,
    string? Matte = null,
    ImagePointRequest? Hotspot = null);

/// <summary>
/// The whole of a drawing's or a project's image zones, cameras and named exports, as the page saves them. <c>Revision</c> is the one that it
/// started from; a page from before it was asked for sends none, and is let through. Without <c>Sections</c> or <c>Views</c> the stored ones
/// stay, because such a page doesn't know of them.
/// </summary>
public sealed record ImageSetupRequest(List<ImageZoneRequest>? Zones, List<ImageCameraRequest>? Cameras, List<ImageExportRequest>? Exports, int? Revision = null, List<SceneSectionRequest>? Sections = null, List<ImageViewRequest>? Views = null);

/// <summary>
/// A drawing's image zones, cameras and named exports (docs/mercator_image_icon_export_PRD.md D3, D4, D12, docs/mercator_3d_views_PRD.md D6–D9):
/// read by whoever may read the drawing, saved whole by whoever may edit it, both through <see cref="MercatorAccess"/> (a refusal is a 404,
/// Mercator PRD D26). A project has the same, without zones, for its owner. The client's <c>image-setup.ts</c> mirrors these rules.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class DrawingImageSetupService
{
    public const int MaxZones = 200;
    public const int MaxCameras = 200;
    public const int MaxExports = 100;
    public const int MaxSections = 200;
    public const int MaxViews = 200;
    public const double MaxScale = 10_000;
    public const int MaxRowsPerExport = 64;
    public const int MaxNameLength = 80;
    /// <summary>The most pixels a side: what a picture in tiles is made of without trouble (3D views PRD S1).</summary>
    public const int MaxSize = 8192;
    public const int MaxIconSize = 256;
    public const double MaxCoordinate = 1e12;
    public const double MaxFps = 120;
    public const double MinLens = 8;
    public const double MaxLens = 600;
    public const int MaxHidden = 500;
    public const int MaxLayers = 32;
    public const int MaxDrawingLayers = 2000;
    public const double MaxStretch = 100;
    public const int MaxImplementations = 200;
    /// <summary>The most cutting planes that one picture is drawn with: a slice is two of them, and a box six.</summary>
    public const int MaxCutPlanes = 12;
    public const double ThinnestCut = 0.001;

    public static readonly string[] Formats = ["ico", "cur", "png", "webset", "ani", "gif", "apng", "svg", "webp", "bmp", "jpeg"];

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ProjectService projects;

    /// <summary>An id the client made: lower case letters, digits and hyphens.</summary>
    [GeneratedRegex(@"^[a-z0-9][a-z0-9-]{0,63}\z")]
    internal static partial Regex ItemId();

    [GeneratedRegex(@"^#[0-9a-f]{6}\z")]
    internal static partial Regex Matte();

    private static bool Sized(string format) => format is "ico" or "cur" or "ani";
    private static bool Square(string format) => Sized(format) || format is "webset";
    private static bool Animated(string format) => format is "ani" or "gif" or "apng" or "svg" or "webp";
    private static bool Cursor(string format) => format is "cur" or "ani";

    public async Task<IResult> GetAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await access.LoadReadableAsync(key, ct);
        if (drawing is null) return error!;
        return TypedResults.Ok(Shape(await session.LoadAsync<DrawingImageSetup>(DrawingImageSetup.IdOf(key), ct)));
    }

    public async Task<IResult> SetAsync(string key, ImageSetupRequest request, CancellationToken ct)
    {
        var (drawing, error) = await access.LoadEditableAsync(key, ct);
        if (drawing is null) return error!;
        if (Validate(request) is { } refusal) return refusal;

        var id = DrawingImageSetup.IdOf(key);
        var setup = await session.LoadAsync<DrawingImageSetup>(id, ct);
        if (setup is null)
        {
            setup = new DrawingImageSetup { Id = id, DrawingId = drawing.Id! };
            await session.StoreAsync(setup, expectedVersion: string.Empty, id, ct);
        }
        return await SaveAsync(setup, request, ct);
    }

    public async Task<IResult> GetOfProjectAsync(string key, CancellationToken ct)
    {
        if (access.UserId is null) return TypedResults.Unauthorized();
        if (await projects.LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();
        return TypedResults.Ok(Shape(await session.LoadAsync<ProjectImageSetup>(ProjectImageSetup.IdOf(ProjectService.KeyOfId(project.Id!)), ct)));
    }

    public async Task<IResult> SetOfProjectAsync(string key, ImageSetupRequest request, CancellationToken ct)
    {
        if (access.UserId is null) return TypedResults.Unauthorized();
        if (await projects.LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();
        if (Validate(request) is { } refusal) return refusal;
        if (request.Zones!.Count > 0) return Refuse("zones.project", "A project has no image zones.");

        var id = ProjectImageSetup.IdOf(ProjectService.KeyOfId(project.Id!));
        var setup = await session.LoadAsync<ProjectImageSetup>(id, ct);
        if (setup is null)
        {
            setup = new ProjectImageSetup { Id = id, ProjectId = project.Id! };
            await session.StoreAsync(setup, expectedVersion: string.Empty, id, ct);
        }
        return await SaveAsync(setup, request, ct);
    }

    /// <summary>A save that started from an older revision changes nothing: it is answered with a 409 and what is stored, and the page puts its own changes on top of that.</summary>
    private async Task<IResult> SaveAsync<T>(T setup, ImageSetupRequest request, CancellationToken ct) where T : ImageSetup
    {
        if (request.Revision is { } revision && revision != setup.Revision) return Changed(setup);
        if (session.GetVersion(setup) is { Length: > 0 } version) await session.StoreAsync(setup, version, setup.Id!, ct);
        setup.Zones = request.Zones!
            .Select(z => new ImageZone
            {
                Id = z.Id!,
                Name = z.Name!.Trim(),
                Centre = new ImagePoint { X = z.Centre!.X!.Value, Y = z.Centre.Y!.Value },
                Width = z.Width!.Value,
                Height = z.Height!.Value,
                Angle = z.Angle ?? 0,
            })
            .ToList();
        setup.Cameras = request.Cameras!
            .Select(c => new ImageCamera
            {
                Id = c.Id!,
                Name = c.Name!.Trim(),
                Position = PointOf(c.Position!),
                Aim = PointOf(c.Aim!),
                Up = PointOf(c.Up!),
                Lens = c.Lens!.Value,
                Width = c.Width!.Value,
                Height = c.Height!.Value,
                Background = c.Background,
                Scene = SceneOf(c.Scene!),
            })
            .ToList();
        setup.Exports = request.Exports!
            .Select(e => new ImageExport
            {
                Id = e.Id!,
                Name = e.Name!.Trim(),
                Format = e.Format!,
                Rows = e.Rows!
                    .Select(r => new ImageExportRow
                    {
                        Width = r.Width!.Value,
                        Height = r.Height!.Value,
                        Source = new ImageSource { Kind = r.Source!.Kind!, Id = r.Source.Id! },
                        ImageFormat = r.ImageFormat,
                    })
                    .ToList(),
                Clip = e.Clip?.Trim(),
                Fps = e.Fps,
                Loop = e.Loop,
                Matte = e.Matte,
                Hotspot = e.Hotspot is null ? null : new ImagePoint { X = e.Hotspot.X!.Value, Y = e.Hotspot.Y!.Value },
            })
            .ToList();
        if (request.Sections is { } sections)
        {
            setup.Sections = sections
                .Select(s => new SceneSection { Id = s.Id!, Name = s.Name!.Trim(), Board = s.Board, Drawing = s.Drawing ?? false, Cut = CutOf(s.Cut!), Made = s.Made is null ? null : new SectionDrawing { Drawing = s.Made.Drawing!, Cut = CutOf(s.Made.Cut!) } })
                .ToList();
        }
        if (request.Views is { } views)
        {
            setup.Views = views
                .Select(v => new ImageView { Id = v.Id!, Name = v.Name!.Trim(), Direction = PointOf(v.Direction!), Up = PointOf(v.Up!), Scale = v.Scale, Background = v.Background, Scene = SceneOf(v.Scene!) })
                .ToList();
        }
        setup.Revision++;
        setup.ModifiedAt = DateTimeOffset.UtcNow;
        try
        {
            await session.SaveChangesAsync(ct);
        }
        catch (SparkStoreConcurrencyException)
        {
            // Another save came between the read and this one.
            session.Clear();
            return Changed(await session.LoadAsync<T>(setup.Id!, ct));
        }
        return TypedResults.Ok(Shape(setup));
    }

    private static IResult Changed(ImageSetup? stored) => TypedResults.Json(Shape(stored), statusCode: StatusCodes.Status409Conflict);

    private static ScenePoint PointOf(ScenePointRequest point) => new() { X = point.X!.Value, Y = point.Y!.Value, Z = point.Z!.Value };

    private static object Shape(ScenePoint point) => new { x = point.X, y = point.Y, z = point.Z };

    private static CameraScene SceneOf(CameraSceneRequest scene) => new()
    {
        Board = scene.Board,
        Cases = scene.Cases!,
        Lids = scene.Lids ?? true,
        Apart = scene.Apart ?? 0,
        Hidden = [.. (scene.Hidden ?? []).Select(h => new SceneRef { Kind = h.Kind!, Id = h.Id!, Layers = [.. h.Layers ?? []] })],
        Implementations = [.. (scene.Implementations ?? []).Select(i => new SceneImplementation { Design = i.Design!, Implementation = i.Implementation!.Value })],
        Drawing = scene.Drawing is { } drawing ? new CameraDrawing { Stretch = drawing.Stretch!.Value, ByHeight = drawing.ByHeight ?? false, CloudColors = drawing.CloudColors } : null,
        Cuts = [.. (scene.Cuts ?? []).Select(CutOf)],
    };

    /// <summary>What a kind of cut has no use for isn't kept.</summary>
    private static SceneCut CutOf(SceneCutRequest cut) => cut.Kind == "box"
        ? new() { Kind = "box", At = PointOf(cut.At!), Size = PointOf(cut.Size!), Turn = cut.Turn ?? 0, Level = cut.Level }
        : new() { Kind = cut.Kind!, At = PointOf(cut.At!), Normal = PointOf(cut.Normal!), Thickness = cut.Kind == "slice" ? cut.Thickness : null };

    private static object Shape(SceneCut cut) => new
    {
        kind = cut.Kind,
        at = Shape(cut.At),
        normal = cut.Normal is null ? null : Shape(cut.Normal),
        thickness = cut.Thickness,
        size = cut.Size is null ? null : Shape(cut.Size),
        turn = cut.Turn,
        level = cut.Level,
    };

    private static object Shape(CameraScene scene) => new
    {
        board = scene.Board,
        cases = scene.Cases,
        lids = scene.Lids,
        apart = scene.Apart,
        hidden = scene.Hidden.Select(h => new { kind = h.Kind, id = h.Id, layers = h.Layers }),
        implementations = scene.Implementations.Select(i => new { design = i.Design, implementation = i.Implementation }),
        drawing = scene.Drawing is { } drawing ? new { stretch = drawing.Stretch, byHeight = drawing.ByHeight, cloudColors = drawing.CloudColors } : null,
        cuts = scene.Cuts.Select(Shape),
    };

    internal static object Shape(ImageSetup? setup) => new
    {
        revision = setup?.Revision ?? 0,
        zones = (setup?.Zones ?? []).Select(z => new
        {
            id = z.Id,
            name = z.Name,
            centre = new { x = z.Centre.X, y = z.Centre.Y },
            width = z.Width,
            height = z.Height,
            angle = z.Angle,
        }),
        cameras = (setup?.Cameras ?? []).Select(c => new
        {
            id = c.Id,
            name = c.Name,
            position = Shape(c.Position),
            aim = Shape(c.Aim),
            up = Shape(c.Up),
            lens = c.Lens,
            width = c.Width,
            height = c.Height,
            background = c.Background,
            scene = Shape(c.Scene),
        }),
        views = (setup?.Views ?? []).Select(v => new { id = v.Id, name = v.Name, direction = Shape(v.Direction), up = Shape(v.Up), scale = v.Scale, background = v.Background, scene = Shape(v.Scene) }),
        sections = (setup?.Sections ?? []).Select(s => new { id = s.Id, name = s.Name, board = s.Board, drawing = s.Drawing, cut = Shape(s.Cut), made = s.Made is null ? null : new { drawing = s.Made.Drawing, cut = Shape(s.Made.Cut) } }),
        exports = (setup?.Exports ?? []).Select(e => new
        {
            id = e.Id,
            name = e.Name,
            format = e.Format,
            rows = e.Rows.Select(r => new { width = r.Width, height = r.Height, source = new { kind = r.Source.Kind, id = r.Source.Id }, imageFormat = r.ImageFormat }),
            clip = e.Clip,
            fps = e.Fps,
            loop = e.Loop,
            matte = e.Matte,
            hotspot = e.Hotspot is null ? null : new { x = e.Hotspot.X, y = e.Hotspot.Y },
        }),
    };

    private static IResult Refuse(string what, string message) => DrawingService.Problem(400, $"imageSetup.{what}", message);

    private static bool Finite(double? value) => value is { } v && double.IsFinite(v) && Math.Abs(v) <= MaxCoordinate;

    private static bool Finite(ScenePointRequest? point) => point is not null && Finite(point.X) && Finite(point.Y) && Finite(point.Z);

    private static double Apart(ScenePointRequest one, ScenePointRequest other)
        => Math.Sqrt(Math.Pow(one.X!.Value - other.X!.Value, 2) + Math.Pow(one.Y!.Value - other.Y!.Value, 2) + Math.Pow(one.Z!.Value - other.Z!.Value, 2));

    private static bool GoodName(string? name)
        => name is not null && name.Trim() is { Length: > 0 and <= MaxNameLength } trimmed && !trimmed.Any(char.IsControl);

    internal static IResult? Validate(ImageSetupRequest request)
    {
        if (request.Zones is null || request.Cameras is null || request.Exports is null) return Refuse("shape", "Send the zones, the cameras and the exports.");
        if (request.Zones.Count > MaxZones) return Refuse("zones.count", $"A drawing has at most {MaxZones} image zones.");
        if (request.Cameras.Count > MaxCameras) return Refuse("cameras.count", $"A drawing has at most {MaxCameras} cameras.");
        if (request.Exports.Count > MaxExports) return Refuse("exports.count", $"A drawing has at most {MaxExports} exports.");
        if (request.Views is { Count: > MaxViews }) return Refuse("views.count", $"A drawing has at most {MaxViews} views.");
        if (request.Sections is { Count: > MaxSections }) return Refuse("sections.count", $"A drawing has at most {MaxSections} sections.");

        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var z in request.Zones)
        {
            if (z is null || z.Id is null || !ItemId().IsMatch(z.Id)) return Refuse("zone.id", "A zone's id is lower case letters, digits and hyphens, at most 64.");
            if (!ids.Add(z.Id)) return Refuse("zone.id", "Two zones have the same id.");
            if (!GoodName(z.Name)) return Refuse("zone.name", $"A zone's name is 1 to {MaxNameLength} characters.");
            if (z.Centre is null || !Finite(z.Centre.X) || !Finite(z.Centre.Y)) return Refuse("zone.centre", "A zone's centre is two finite numbers.");
            if (!Finite(z.Width) || z.Width <= 0 || !Finite(z.Height) || z.Height <= 0) return Refuse("zone.size", "A zone's width and height are above zero.");
            if (z.Angle is { } angle && !Finite(angle)) return Refuse("zone.angle", "A zone's angle is a finite number of radians.");
        }

        ids.Clear();
        foreach (var c in request.Cameras)
        {
            if (c is null || c.Id is null || !ItemId().IsMatch(c.Id)) return Refuse("camera.id", "A camera's id is lower case letters, digits and hyphens, at most 64.");
            if (!ids.Add(c.Id)) return Refuse("camera.id", "Two cameras have the same id.");
            if (Validate(c) is { } refusal) return refusal;
        }

        ids.Clear();
        foreach (var v in request.Views ?? [])
        {
            if (v is null || v.Id is null || !ItemId().IsMatch(v.Id)) return Refuse("view.id", "A view's id is lower case letters, digits and hyphens, at most 64.");
            if (!ids.Add(v.Id)) return Refuse("view.id", "Two views have the same id.");
            if (!GoodName(v.Name)) return Refuse("view.name", $"A view's name is 1 to {MaxNameLength} characters.");
            var nowhere = new ScenePointRequest(0, 0, 0);
            if (!Finite(v.Direction) || !Finite(v.Up) || Apart(v.Direction!, nowhere) < 1e-6 || Apart(v.Up!, nowhere) < 1e-6) return Refuse("view.direction", "A view looks somewhere, and its way up points somewhere.");
            if (v.Scale is { } scale && !(scale > 0 && scale <= MaxScale)) return Refuse("view.scale", $"A view's scale is above 0 and at most {MaxScale} pixels a millimetre.");
            if (v.Background is { } background && !Matte().IsMatch(background)) return Refuse("view.background", "A background is a colour as #rrggbb in lower case.");
            if (Validate(v.Scene) is { } refusal) return refusal;
        }

        ids.Clear();
        foreach (var s in request.Sections ?? [])
        {
            if (s is null || s.Id is null || !ItemId().IsMatch(s.Id)) return Refuse("section.id", "A section's id is lower case letters, digits and hyphens, at most 64.");
            if (!ids.Add(s.Id)) return Refuse("section.id", "Two sections have the same id.");
            if (!GoodName(s.Name)) return Refuse("section.name", $"A section's name is 1 to {MaxNameLength} characters.");
            if (s.Board is < 0) return Refuse("section.board", "A board has a number.");
            if (s.Board is not null && s.Drawing == true) return Refuse("section.board", "A section is of a board or of a drawing, not of both.");
            if (s.Cut is null) return Refuse("section.cut", "A section has a cut.");
            if (Validate([s.Cut], "section.cut") is { } refusal) return refusal;
            if (s.Made is not { } made) continue;
            if (made.Drawing is null || !ItemId().IsMatch(made.Drawing)) return Refuse("section.made", "A drawing has a key.");
            if (made.Cut is null) return Refuse("section.made", "The drawing of a section has the cut that it was made with.");
            if (Validate([made.Cut], "section.made") is { } refused) return refused;
        }

        ids.Clear();
        foreach (var e in request.Exports)
        {
            if (e is null || e.Id is null || !ItemId().IsMatch(e.Id)) return Refuse("export.id", "An export's id is lower case letters, digits and hyphens, at most 64.");
            if (!ids.Add(e.Id)) return Refuse("export.id", "Two exports have the same id.");
            if (!GoodName(e.Name)) return Refuse("export.name", $"An export's name is 1 to {MaxNameLength} characters.");
            if (e.Format is null || !Formats.Contains(e.Format)) return Refuse("export.format", $"An export's format is {string.Join(", ", Formats)}.");
            if (e.Rows is null || e.Rows.Count > MaxRowsPerExport) return Refuse("export.rows", $"An export has at most {MaxRowsPerExport} rows.");

            var images = new HashSet<(int, int, string?, string?)>();
            foreach (var r in e.Rows)
            {
                if (r is null || r.Width is not { } width || r.Height is not { } height || width < 1 || width > MaxSize || height < 1 || height > MaxSize)
                    return Refuse("row.size", $"A width and a height are 1 to {MaxSize} pixels.");
                if (Square(e.Format) && width != height) return Refuse("row.size", $"An image in {e.Format} is as wide as it is high.");
                if (Sized(e.Format) && width > MaxIconSize) return Refuse("row.size", $"A size in {e.Format} is at most {MaxIconSize} pixels.");
                if (r.Source is not { Kind: "zone" or "camera" or "view", Id: { } source } || !ItemId().IsMatch(source)) return Refuse("row.source", "A row names a zone, a camera or a view by its id.");
                if (!images.Add(Square(e.Format) ? (width, height, null, null) : (width, height, r.Source.Kind, source))) return Refuse("row.size", "An image appears once in an export.");
                if (r.ImageFormat is { } imageFormat && (!Sized(e.Format) || imageFormat is not ("bmp" or "png")))
                    return Refuse("row.imageFormat", "Only a row of an icon, a cursor or an animated cursor has an image format, bmp or png.");
            }

            if (e.Clip is { } clip && (!Animated(e.Format) || !GoodName(clip))) return Refuse("export.clip", $"Only an animated export names a clip, 1 to {MaxNameLength} characters.");
            if (e.Fps is { } fps && (!Animated(e.Format) || !double.IsFinite(fps) || fps <= 0 || fps > MaxFps)) return Refuse("export.fps", $"Only an animated export has a frame rate, above 0 and at most {MaxFps}.");
            if (e.Loop is not null && !Animated(e.Format)) return Refuse("export.loop", "Only an animated export loops.");
            if (e.Matte is { } matte && !Matte().IsMatch(matte)) return Refuse("export.matte", "A matte is a colour as #rrggbb in lower case.");
            if (e.Hotspot is { } hotspot)
            {
                if (!Cursor(e.Format)) return Refuse("export.hotspot", "Only a cursor has a hot spot.");
                if (hotspot.X is not { } x || hotspot.Y is not { } y || !(x >= 0 && x <= 1 && y >= 0 && y <= 1))
                    return Refuse("export.hotspot", "A hot spot is two fractions of the zone, from 0 to 1.");
            }
        }
        return null;
    }

    private static IResult? Validate(ImageCameraRequest c)
    {
        if (!GoodName(c.Name)) return Refuse("camera.name", $"A camera's name is 1 to {MaxNameLength} characters.");
        if (!Finite(c.Position) || !Finite(c.Aim) || !Finite(c.Up)) return Refuse("camera.place", "A camera's place, aim and way up are three finite numbers each.");
        if (Apart(c.Position!, c.Aim!) < 1e-6) return Refuse("camera.place", "A camera stands somewhere else than what it aims at.");
        if (Apart(c.Up!, new ScenePointRequest(0, 0, 0)) < 1e-6) return Refuse("camera.place", "A camera's way up points somewhere.");
        if (c.Lens is not { } lens || !(lens >= MinLens && lens <= MaxLens)) return Refuse("camera.lens", $"A lens is {MinLens} to {MaxLens} mm.");
        if (c.Width is not { } width || c.Height is not { } height || width < 1 || width > MaxSize || height < 1 || height > MaxSize)
            return Refuse("camera.size", $"A camera's width and height are 1 to {MaxSize} pixels.");
        if (c.Background is { } background && !Matte().IsMatch(background)) return Refuse("camera.background", "A background is a colour as #rrggbb in lower case.");

        return Validate(c.Scene);
    }

    /// <summary>What a camera or a view sees.</summary>
    private static IResult? Validate(CameraSceneRequest? seen3d)
    {
        if (seen3d is not { } scene) return Refuse("camera.scene", "A camera says what it sees.");
        if (scene.Board is < 0) return Refuse("camera.scene", "A board has a number.");
        if (scene.Cases is not ("solid" or "clear" or "off")) return Refuse("camera.scene", "The cases are solid, clear or off.");
        if (scene.Apart is { } apart && !(apart >= 0 && apart <= 1)) return Refuse("camera.scene", "How far apart things are is 0 to 1.");
        if (scene.Hidden is { } hidden && (hidden.Count > MaxHidden || !hidden.All(Good))) return Refuse("camera.scene", $"At most {MaxHidden} things are left out, each named by its kind and its id.");
        if (scene.Implementations is { } shown && (shown.Count > MaxImplementations || shown.Any(i => i is null || !GoodId(i.Design) || i.Implementation is null or < 0)))
            return Refuse("camera.scene", $"At most {MaxImplementations} designs name the implementation that is shown.");
        if (scene.Drawing is { } seen && !(seen.Stretch >= 1 && seen.Stretch <= MaxStretch)) return Refuse("camera.scene", $"Heights are shown 1 to {MaxStretch} times as large.");
        if (scene.Drawing?.CloudColors is not (null or "own" or "brightness" or "kind" or "part")) return Refuse("camera.scene", "Point clouds are coloured by their own colours, brightness, kind or part.");
        return Validate(scene.Cuts ?? []);
    }

    private static IResult? Validate(List<SceneCutRequest> cuts, string what = "camera.cut")
    {
        foreach (var cut in cuts)
        {
            if (cut is not { Kind: "plane" or "slice" or "box" } || !Finite(cut.At)) return Refuse(what, "A cut is a plane, a slice or a box, at three finite numbers.");
            if (cut.Kind == "box")
            {
                if (!Finite(cut.Size) || Math.Min(cut.Size!.X!.Value, Math.Min(cut.Size.Y!.Value, cut.Size.Z!.Value)) < ThinnestCut || !Finite(cut.Turn ?? 0))
                    return Refuse(what, $"A box is at least {ThinnestCut} mm large each way, and is turned by a number.");
                continue;
            }
            if (!Finite(cut.Normal) || Apart(cut.Normal!, new ScenePointRequest(0, 0, 0)) < 1e-6) return Refuse(what, "A cutting plane faces somewhere.");
            if (cut.Kind == "slice" && !(Finite(cut.Thickness) && cut.Thickness >= ThinnestCut)) return Refuse(what, $"A slice is at least {ThinnestCut} mm thick.");
        }
        return cuts.Sum(cut => cut.Kind switch { "box" => 6, "slice" => 2, _ => 1 }) > MaxCutPlanes
            ? Refuse(what, $"A picture takes {MaxCutPlanes} cutting planes: a slice is two of them, and a box six.")
            : null;
    }

    /// <summary>A board's layers have names of the app's own, a drawing's have the user's, and a point cloud's are the numbers of its parts.</summary>
    private static bool Good(SceneRefRequest? thing) => thing is not null && GoodId(thing.Id) && thing.Kind switch
    {
        "board" => (thing.Layers ?? []).Count <= MaxLayers && (thing.Layers ?? []).All(layer => layer is not null && ItemId().IsMatch(layer)),
        "cloud" => (thing.Layers ?? []).Count <= PointCloudService.MaxFiles && (thing.Layers ?? []).All(layer => int.TryParse(layer, NumberStyles.None, CultureInfo.InvariantCulture, out _)),
        "drawing" => (thing.Layers ?? []).Count <= MaxDrawingLayers && (thing.Layers ?? []).All(layer => layer is { Length: > 0 and <= 255 } && !layer.Any(char.IsControl)),
        _ => false,
    };

    private static bool GoodId(string? id) => id is { Length: > 0 and <= 200 } && !id.Any(char.IsControl);
}
