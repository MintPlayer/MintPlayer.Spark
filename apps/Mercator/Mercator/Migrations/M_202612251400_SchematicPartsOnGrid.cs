using System.IO.Compression;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Migrations;

namespace Mercator.Migrations;

/// <summary>
/// Puts the parts that an edit left between two points of the schematic's 1.27 mm grid back on it, where a wire drawn on the grid meets their pins
/// (docs/mercator_pcb_followups_PRD.md D32). The editor does this itself for every edit from now on.
/// </summary>
/// <remarks>
/// <para>
/// Only a part that nothing is joined to moves, and only when it joins nothing in its new place, so no net changes. A part that is wired works where it
/// is, and the editor's WIRE reaches a pin that is off the grid. A part whose pins the grid can't take together stays too. Snapshots stay as they
/// were taken.
/// </para>
/// <para>It goes through the app's own stores, so it corrects a server on any database, with its files in a folder or beside its documents.</para>
/// </remarks>
public partial class M_202612251400_SchematicPartsOnGrid : ISparkMigration
{
    public static long Version => 202612251400;

    public static string? Description => "PCB: a schematic part that nothing is joined to stands on the grid, where it can be wired";

    /// <summary>The schematic's grid, in mm.</summary>
    private const double Grid = 1.27;

    /// <summary>How close two points must come to be one, in mm: the netlist's tolerance.</summary>
    private const double Joins = 1e-6;

    // Names and texts stay as the editor wrote them, not as \u escapes.
    private static readonly JsonSerializerOptions AsWritten = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly ISparkEntityFiles entityFiles;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        var designs = new List<string>();
        using (var session = store.OpenSession())
        {
            await foreach (var row in session.StreamStartingWithAsync<Drawing>("Drawings/", cancellationToken))
                if (row.Document.Kind == EMercatorDrawingKind.PcbDesign) designs.Add(row.Id!);
        }

        foreach (var design in designs) await CorrectAsync(design, cancellationToken);
    }

    private async Task CorrectAsync(string drawingId, CancellationToken cancellationToken)
    {
        var key = drawingId[(drawingId.IndexOf('/') + 1)..];
        string generation;
        var cells = new List<string>();
        var bases = new Dictionary<string, Point>();
        using (var session = store.OpenSession())
        {
            // A design that was never saved has no content.
            if (await session.LoadAsync<DrawingContent>(DrawingService.ContentId(key), cancellationToken) is not { } content) return;
            generation = content.Generation;
            await foreach (var row in session.StreamStartingWithAsync<DrawingCell>(DrawingService.CellPrefix(key, generation), cancellationToken)) cells.Add(row.Id!);
            await foreach (var row in session.StreamStartingWithAsync<DrawingChunk>(DrawingService.ChunkPrefix(key, generation), cancellationToken))
                if (row.Document.Key.Length == content.ChunkDepth) ReadBases(row.Document.Json, bases);
        }

        var design = new Design();
        foreach (var cell in cells) await ReadAsync(cell, design, cancellationToken);
        if (Moves(design, bases) is not { Count: > 0 } moves) return;
        foreach (var cell in cells) await WriteAsync(drawingId, key, cell, moves, cancellationToken);
    }

    // ---- What a design's cells hold ----

    private readonly record struct Point(double X, double Y)
    {
        public bool Is(Point other) => Math.Abs(X - other.X) <= Joins && Math.Abs(Y - other.Y) <= Joins;
        public static Point operator +(Point a, Point b) => new(a.X + b.X, a.Y + b.Y);
    }

    private sealed record Gate(string Handle, string Sheet, string Block, JsonObject Record);
    private sealed record Wire(string Sheet, Point A, Point B);

    private sealed class Design
    {
        public List<Gate> Gates { get; } = [];
        public List<Wire> Wires { get; } = [];
        /// <summary>The points of the labels, junctions, flags and symbols, each with its sheet.</summary>
        public List<(string Sheet, Point At)> Points { get; } = [];
        /// <summary>The free ends of each block's pins.</summary>
        public Dictionary<string, List<Point>> Pins { get; } = [];
    }

    private static void ReadBases(string json, Dictionary<string, Point> bases)
    {
        if (JsonNode.Parse(json) is not JsonObject records) return;
        foreach (var (_, node) in records)
            if (node is JsonObject record && Text(record, "$t") == "Block" && record["basePoint"] is JsonObject) bases[Reference(record, "owner")] = At(record, "basePoint");
    }

    private async Task ReadAsync(string cell, Design design, CancellationToken cancellationToken)
    {
        await using var stored = await files.OpenReadAsync(files.EntityKey(cell, DrawingCell.RecordsAttachment), cancellationToken);
        if (stored is null) return;
        await using var inflate = new GZipStream(stored, CompressionMode.Decompress);
        using var reader = new StreamReader(inflate, new UTF8Encoding(false));
        while (await reader.ReadLineAsync(cancellationToken) is { } line)
        {
            // Every record this is about names something of a PCB; the rest of a drawing is not parsed.
            if (!line.Contains("\"Pcb", StringComparison.Ordinal) || Parse(line) is not var (_, handle, record)) continue;
            var owner = Reference(record, "owner");
            switch (Text(record, "$t"))
            {
                case "PcbPin":
                    if (!design.Pins.TryGetValue(owner, out var pins)) design.Pins[owner] = pins = [];
                    pins.Add(PinEnd(record));
                    break;
                // A gate on a sheet; a footprint on a board has none.
                case "Insert" when record["pcb"] is JsonObject shape && shape["part"] is JsonObject part && Text(part, "gate").Length > 0:
                    design.Gates.Add(new Gate(handle, owner, Reference(record, "block"), record));
                    break;
                case "Line" when record["pcb"] is JsonObject pcb && (Is(pcb, "wire") || Is(pcb, "bus")):
                    design.Wires.Add(new Wire(owner, At(record, "startPoint"), At(record, "endPoint")));
                    break;
                case "PcbLabel" or "PcbJunction" or "PcbNoConnect":
                    design.Points.Add((owner, At(record, "location")));
                    break;
                case "PcbSheetSymbol":
                    foreach (var port in Objects(record, "ports")) design.Points.Add((owner, At(record, "location") + new Point(Number(port, "x", 0), Number(port, "y", 0))));
                    break;
                // Each of its signals joins its two ends, as a wire does.
                case "PcbBoardSymbol":
                    foreach (var signal in Objects(record, "signals"))
                    {
                        var at = At(record, "location");
                        design.Wires.Add(new Wire(owner, at + new Point(Number(signal, "ax", 0), Number(signal, "ay", 0)), at + new Point(Number(signal, "bx", 0), Number(signal, "by", 0))));
                    }
                    break;
            }
        }
    }

    /// <summary>A pin's free end in its block: exact for a quarter turn, as the editor reads it.</summary>
    private static Point PinEnd(JsonObject pin)
    {
        var rotation = Number(pin, "rotation", 0);
        var length = Number(pin, "length", 2.54);
        var turns = Math.Round(rotation / (Math.PI / 2));
        var way = Math.Abs(rotation - turns * (Math.PI / 2)) > 1e-6
            ? new Point(Math.Cos(rotation), Math.Sin(rotation))
            : (((int)turns % 4 + 4) % 4) switch { 0 => new Point(1, 0), 1 => new Point(0, 1), 2 => new Point(-1, 0), _ => new Point(0, -1) };
        return At(pin, "location") + new Point(way.X * length, way.Y * length);
    }

    /// <summary>A placed gate's pin ends on its sheet (`insertSimilarity` in the editor).</summary>
    private static List<Point> Placed(Gate gate, Design design, Dictionary<string, Point> bases)
    {
        var record = gate.Record;
        var mirrored = record["normal"] is JsonObject normal && Number(normal, "z", 0) < 0 ? -1 : 1;
        var (sin, cos) = Math.SinCos(Number(record, "rotation", 0));
        var (xScale, yScale) = (Number(record, "xScale", 1), Number(record, "yScale", 1));
        var at = At(record, "insertPoint");
        var origin = bases.GetValueOrDefault(gate.Block);
        return [.. (design.Pins.GetValueOrDefault(gate.Block) ?? []).Select(pin =>
        {
            var (x, y) = ((pin.X - origin.X) * xScale, (pin.Y - origin.Y) * yScale);
            return new Point(mirrored * (cos * x - sin * y + at.X), sin * x + cos * y + at.Y);
        })];
    }

    // ---- Which parts move ----

    /// <summary>How far each record goes, by its handle: a loose part off the grid, and the texts that are its own.</summary>
    private static Dictionary<string, Point> Moves(Design design, Dictionary<string, Point> bases)
    {
        var moves = new Dictionary<string, Point>();
        var ends = design.Gates.Select(gate => Placed(gate, design, bases)).ToList();
        for (var i = 0; i < design.Gates.Count; i++)
        {
            var gate = design.Gates[i];
            if (ends[i] is not [var first, ..] pins) continue;
            var by = new Point(ToGrid(first.X) - first.X, ToGrid(first.Y) - first.Y);
            if (by.Is(default)) continue;
            List<Point> moved = [.. pins.Select(pin => pin + by)];
            if (!moved.All(pin => OnGrid(pin.X) && OnGrid(pin.Y)) || JoinsAny(pins) || JoinsAny(moved)) continue;

            ends[i] = moved;
            moves[gate.Handle] = by;
            foreach (var attribute in Objects(gate.Record, "attributes")) moves[Text(attribute, "$h")] = by;

            bool JoinsAny(List<Point> points) => points.Any(point =>
                design.Points.Any(other => other.Sheet == gate.Sheet && other.At.Is(point))
                || design.Wires.Any(wire => wire.Sheet == gate.Sheet && OnWire(point, wire))
                || ends.Where((_, other) => other != i && design.Gates[other].Sheet == gate.Sheet).Any(others => others.Any(other => other.Is(point))));
        }
        return moves;
    }

    /// <summary>The nearest value on the grid; halfway goes down, whatever the rounding before it, so all pins of a part go the same way.</summary>
    private static double ToGrid(double value) => OnGrid(value) ? value : Math.Floor(value / Grid - 1e-5 + 0.5) * Grid;

    private static bool OnGrid(double value) => Math.Abs(value - Math.Round(value / Grid) * Grid) < Joins;

    private static bool OnWire(Point point, Wire wire)
    {
        var (dx, dy) = (wire.B.X - wire.A.X, wire.B.Y - wire.A.Y);
        var length = Math.Sqrt(dx * dx + dy * dy);
        if (length <= Joins) return point.Is(wire.A);
        if (Math.Abs((point.X - wire.A.X) * dy - (point.Y - wire.A.Y) * dx) / length > Joins) return false;
        var along = ((point.X - wire.A.X) * dx + (point.Y - wire.A.Y) * dy) / length;
        return along >= -Joins && along <= length + Joins;
    }

    // ---- Writing them ----

    private async Task WriteAsync(string drawingId, string key, string cellId, Dictionary<string, Point> moves, CancellationToken cancellationToken)
    {
        // A session per cell: a design has more of them than one session's requests.
        using var session = store.OpenSession();
        await using var gzip = new MemoryStream();
        long bytes = 0;
        var changed = false;
        await using (var stored = await files.OpenReadAsync(files.EntityKey(cellId, DrawingCell.RecordsAttachment), cancellationToken))
        {
            if (stored is null) return;
            await using var inflate = new GZipStream(stored, CompressionMode.Decompress);
            await using var deflate = new GZipStream(gzip, CompressionLevel.Fastest, leaveOpen: true);
            using var reader = new StreamReader(inflate, new UTF8Encoding(false));
            while (await reader.ReadLineAsync(cancellationToken) is { } line)
            {
                var moved = Move(line, moves);
                changed |= moved is not null;
                var written = Encoding.UTF8.GetBytes((moved ?? line) + "\n");
                await deflate.WriteAsync(written, cancellationToken);
                bytes += written.Length;
            }
        }
        if (!changed) return;
        gzip.Position = 0;

        var cell = (await session.LoadAsync<DrawingCell>(cellId, cancellationToken))!;
        var content = (await session.LoadAsync<DrawingContent>(DrawingService.ContentId(key), cancellationToken))!;
        var drawing = (await session.LoadAsync<Drawing>(drawingId, cancellationToken))!;
        content.Bytes += gzip.Length - cell.GzipBytes;
        drawing.ContentBytes = content.Bytes;
        cell.Bytes = bytes;
        cell.GzipBytes = gzip.Length;
        // Browsers keep a cell by its generation and version, and a tab that is open must not save over this (409).
        cell.Version = ++content.Version;
        // A part goes half a step of the grid at most. The box may be larger than what is in it; the editor measures it again at the next save.
        if (cell.Box is [var minX, var minY, var maxX, var maxY]) cell.Box = [minX - Grid, minY - Grid, maxX + Grid, maxY + Grid];
        await entityFiles.StoreAsync(session, cellId, DrawingCell.RecordsAttachment, gzip, "application/gzip", cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
    }

    /// <summary>The line with its record moved; null for a record that stays.</summary>
    private static string? Move(string line, Dictionary<string, Point> moves)
    {
        if (Parse(line) is not var (entry, handle, record) || !moves.TryGetValue(handle, out var by)) return null;
        // A record leaves out a point at the origin. An attribute without an alignment point has none that counts.
        if (record["insertPoint"] is not JsonObject) record["insertPoint"] = new JsonObject { ["$t"] = "XYZ", ["x"] = 0, ["y"] = 0, ["z"] = 0 };
        Shift(record, "insertPoint");
        Shift(record, "alignmentPoint");
        if (record["mText"] is JsonObject text) Shift(text, "insertPoint");
        return entry.ToJsonString(AsWritten);

        void Shift(JsonObject of, string name)
        {
            if (of[name] is not JsonObject point) return;
            var mirrored = of["normal"] is JsonObject normal && Number(normal, "z", 0) < 0 ? -1 : 1;
            point["x"] = Number(point, "x", 0) + mirrored * by.X;
            point["y"] = Number(point, "y", 0) + by.Y;
        }
    }

    private static (JsonArray Entry, string Handle, JsonObject Record)? Parse(string line)
        => line.Length > 0 && JsonNode.Parse(line) is JsonArray { Count: 2 } entry && entry[0] is JsonValue handle && entry[1] is JsonObject record ? (entry, (string)handle!, record) : null;

    // A record leaves out what has its default.
    private static string Text(JsonObject record, string name) => record[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : "";
    private static string Reference(JsonObject record, string name) => record[name] is JsonObject reference ? Text(reference, "$h") : "";
    private static bool Is(JsonObject record, string name) => record[name] is JsonValue value && value.TryGetValue<bool>(out var yes) && yes;
    private static double Number(JsonObject record, string name, double otherwise) => record[name] is JsonValue value && value.TryGetValue<double>(out var number) ? number : otherwise;
    private static Point At(JsonObject record, string name) => record[name] is JsonObject point ? new Point(Number(point, "x", 0), Number(point, "y", 0)) : default;
    private static IEnumerable<JsonObject> Objects(JsonObject record, string name) => (record[name] as JsonArray ?? []).OfType<JsonObject>();
}
