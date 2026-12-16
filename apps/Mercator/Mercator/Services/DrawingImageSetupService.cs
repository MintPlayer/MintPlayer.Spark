using System.Text.RegularExpressions;
using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

public sealed record ImagePointRequest(double? X, double? Y);

public sealed record ImageZoneRequest(string? Id, string? Name, ImagePointRequest? Centre, double? Width, double? Height, double? Angle);

public sealed record ImageExportRowRequest(int? Size, string? Zone, string? ImageFormat = null);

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

/// <summary>The whole of a drawing's image zones and named exports, as the editor saves them.</summary>
public sealed record ImageSetupRequest(List<ImageZoneRequest>? Zones, List<ImageExportRequest>? Exports);

/// <summary>
/// A drawing's image zones and named exports (docs/mercator_image_icon_export_PRD.md D3, D4, D12): read by whoever may read the
/// drawing, saved whole by whoever may edit it, both through <see cref="MercatorAccess"/> (a refusal is a 404, Mercator PRD D26).
/// The client's <c>image-setup.ts</c> mirrors these rules.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class DrawingImageSetupService
{
    public const int MaxZones = 200;
    public const int MaxExports = 100;
    public const int MaxRowsPerExport = 64;
    public const int MaxNameLength = 80;
    public const int MaxSize = 1024;
    public const int MaxIconSize = 256;
    public const double MaxCoordinate = 1e12;
    public const double MaxFps = 120;

    public static readonly string[] Formats = ["ico", "cur", "png", "webset", "ani", "gif", "apng", "svg", "webp"];

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MercatorAccess access;

    /// <summary>An id the client made: lower case letters, digits and hyphens.</summary>
    [GeneratedRegex(@"^[a-z0-9][a-z0-9-]{0,63}\z")]
    internal static partial Regex ItemId();

    [GeneratedRegex(@"^#[0-9a-f]{6}\z")]
    internal static partial Regex Matte();

    private static bool Sized(string format) => format is "ico" or "cur" or "ani";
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
            await session.StoreAsync(setup, id, ct);
        }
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
        setup.Exports = request.Exports!
            .Select(e => new ImageExport
            {
                Id = e.Id!,
                Name = e.Name!.Trim(),
                Format = e.Format!,
                Rows = e.Rows!
                    .Select(r => new ImageExportRow { Size = r.Size!.Value, Zone = r.Zone!, ImageFormat = r.ImageFormat })
                    .ToList(),
                Clip = e.Clip?.Trim(),
                Fps = e.Fps,
                Loop = e.Loop,
                Matte = e.Matte,
                Hotspot = e.Hotspot is null ? null : new ImagePoint { X = e.Hotspot.X!.Value, Y = e.Hotspot.Y!.Value },
            })
            .ToList();
        setup.ModifiedAt = DateTimeOffset.UtcNow;
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(Shape(setup));
    }

    internal static object Shape(DrawingImageSetup? setup) => new
    {
        zones = (setup?.Zones ?? []).Select(z => new
        {
            id = z.Id,
            name = z.Name,
            centre = new { x = z.Centre.X, y = z.Centre.Y },
            width = z.Width,
            height = z.Height,
            angle = z.Angle,
        }),
        exports = (setup?.Exports ?? []).Select(e => new
        {
            id = e.Id,
            name = e.Name,
            format = e.Format,
            rows = e.Rows.Select(r => new { size = r.Size, zone = r.Zone, imageFormat = r.ImageFormat }),
            clip = e.Clip,
            fps = e.Fps,
            loop = e.Loop,
            matte = e.Matte,
            hotspot = e.Hotspot is null ? null : new { x = e.Hotspot.X, y = e.Hotspot.Y },
        }),
    };

    private static IResult Refuse(string what, string message) => DrawingService.Problem(400, $"imageSetup.{what}", message);

    private static bool Finite(double? value) => value is { } v && double.IsFinite(v) && Math.Abs(v) <= MaxCoordinate;

    private static bool GoodName(string? name)
        => name is not null && name.Trim() is { Length: > 0 and <= MaxNameLength } trimmed && !trimmed.Any(char.IsControl);

    internal static IResult? Validate(ImageSetupRequest request)
    {
        if (request.Zones is null || request.Exports is null) return Refuse("shape", "Send both the zones and the exports.");
        if (request.Zones.Count > MaxZones) return Refuse("zones.count", $"A drawing has at most {MaxZones} image zones.");
        if (request.Exports.Count > MaxExports) return Refuse("exports.count", $"A drawing has at most {MaxExports} exports.");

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
        foreach (var e in request.Exports)
        {
            if (e is null || e.Id is null || !ItemId().IsMatch(e.Id)) return Refuse("export.id", "An export's id is lower case letters, digits and hyphens, at most 64.");
            if (!ids.Add(e.Id)) return Refuse("export.id", "Two exports have the same id.");
            if (!GoodName(e.Name)) return Refuse("export.name", $"An export's name is 1 to {MaxNameLength} characters.");
            if (e.Format is null || !Formats.Contains(e.Format)) return Refuse("export.format", $"An export's format is {string.Join(", ", Formats)}.");
            if (e.Rows is null || e.Rows.Count > MaxRowsPerExport) return Refuse("export.rows", $"An export has at most {MaxRowsPerExport} rows.");

            var sizes = new HashSet<int>();
            foreach (var r in e.Rows)
            {
                if (r is null || r.Size is not { } size || size < 1 || size > MaxSize) return Refuse("row.size", $"A size is 1 to {MaxSize} pixels.");
                if (Sized(e.Format) && size > MaxIconSize) return Refuse("row.size", $"A size in {e.Format} is at most {MaxIconSize} pixels.");
                if (!sizes.Add(size)) return Refuse("row.size", "A size appears once in an export.");
                if (r.Zone is null || !ItemId().IsMatch(r.Zone)) return Refuse("row.zone", "A row names a zone by its id.");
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
}
