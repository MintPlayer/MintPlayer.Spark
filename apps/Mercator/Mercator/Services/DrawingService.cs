using System.Buffers;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Mercator.Indexes;
using Mercator.LookupReferences;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// <see cref="Kind"/> is <c>Drawing</c> (the default) or <c>StyleDrawing</c> (styles PRD D23); it is set here and never
/// changes. <see cref="FolderId"/> files the drawing into a folder of the caller's (docs/mercator_drawing_folders_PRD.md
/// D16), or at the top level when it is null.
/// </summary>
public sealed record CreateDrawingRequest(
    string? Name,
    string? Crs,
    string? VerticalDatum,
    [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework,
    [property: JsonConverter(typeof(JsonStringEnumConverter<EMercatorDrawingKind>))] EMercatorDrawingKind? Kind = null,
    string? FolderId = null,
    // A PCB symbol's or footprint's library, and the built-in part it copies (docs/mercator_pcb_PRD.md D6, D8, §5.4 L8).
    string? Library = null,
    string? Upstream = null,
    // The version of the origin the copy was made from (#903, D28): the pack's hash of the part. Only with an Upstream.
    string? UpstreamVersion = null);
public sealed record UpdateDrawingRequest(
    string? Name,
    string? Crs,
    string? VerticalDatum,
    [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework,
    // A PCB symbol's or footprint's library; empty takes it out of every library (PCB PRD §5.4 L8).
    string? Library = null,
    // The origin's version a copy now stands at, after "update from the pack" (#903, D28). Only a part that has an Upstream.
    string? UpstreamVersion = null);

/// <summary>
/// One change to a drawing's content (D12, D13, D32, D33): <c>upsert</c> or <c>delete</c> a record by its
/// <see cref="Handle"/>, in the cell <see cref="Cell"/> names, or in the head when it names none; or <c>head</c>, the
/// document's own members as <see cref="Value"/>.
/// </summary>
public sealed record DrawingOp(string? Op, string? Handle, string? Cell, JsonElement? Value);

/// <summary>
/// A cell a save touched, as the editor counts it afterwards: its entities, what they draw (§5.16) and their box
/// (<c>[minX, minY, maxX, maxY]</c>, or empty when none has one). The server never parses a record, so it takes them from
/// the editor (D33).
/// </summary>
public sealed record DrawingCellState(string? Cell, long? Entities, double[]? Box, long? Primitives = null);

/// <summary>
/// A save: the operations since the version the editor started from, the touched cells' counts and boxes, and the number
/// of entities after them, which the drawing list shows. <see cref="Origin"/> names the editor's tab, so it skips its own
/// echo on the live channel.
/// </summary>
/// <remarks>
/// <see cref="Links"/> is the whole list of links the drawing holds after the save (docs/mercator_pcb_PRD.md D22, §5.8 J2): none
/// sent leaves the stored list as it is, an empty list takes every link away. The editor states it with every save, so undo keeps
/// it true. <see cref="Parts"/> are the parts of the drawing the operations change, as its leases name them
/// (docs/mercator_multi_board_PRD.md §8.2); none named is the whole drawing. <see cref="Gone"/> are those the operations delete.
/// </remarks>
public sealed record ApplyOpsRequest(
    long Version,
    List<DrawingOp>? Ops,
    List<DrawingCellState>? Cells,
    long? EntityCount,
    string? Origin,
    List<DrawingLinkState>? Links = null,
    List<string>? Parts = null,
    List<string>? Gone = null,
    DrawingDesignState? Design = null);

/// <summary>
/// What a PCB design holds after a save (docs/mercator_multi_board_PRD.md D27), as the editor states it: none sent leaves the stored one as
/// it is. Without operations, <see cref="ApplyOpsRequest"/> states only this and the links: the version and the modified time stay.
/// </summary>
public sealed record DrawingDesignState(List<DrawingBoardState>? Boards, List<DrawingConnectionState>? Connections);

/// <summary>A board of the design: see <see cref="DrawingBoard"/>.</summary>
public sealed record DrawingBoardState(
    int Id,
    string? Name,
    int Implementation,
    string? ImplementationName,
    double Width = 0,
    double Height = 0,
    int Parts = 0,
    int Unplaced = 0,
    bool Frozen = false,
    int Waiting = 0);

/// <summary>A connection between boards of the design: see <see cref="DrawingConnection"/>.</summary>
public sealed record DrawingConnectionState(int Id, string? Name, bool Cable, int Pins, int Signals, List<int>? Boards);

/// <summary>
/// One link as the editor states it (docs/mercator_pcb_PRD.md D22): the source drawing (its key or its id), the kind
/// (<c>reference</c> or <c>boardOutline</c>), the source's modified time the copy was taken at, whether it is frozen, its
/// number of conflicts, and the board it is about, if any.
/// </summary>
public sealed record DrawingLinkState(string? SourceId, string? Kind, DateTimeOffset? SourceModified, bool? Frozen, int? Conflicts, int? Board = null);

/// <summary>
/// A call about the editing leases (D4, §5.36): <see cref="Origin"/> names the tab, as a save's does, and <see cref="Parts"/> the parts of
/// the drawing it is about (docs/mercator_multi_board_PRD.md §8.2), none for the whole drawing, or for all a tab holds when it lets go.
/// </summary>
/// <param name="Next">The next handle the tab would give, when it takes a lease.</param>
/// <param name="End">Where the tab's range of handles ends, when it knows that.</param>
/// <param name="Seed">The drawing's handle seed as the tab knows it.</param>
/// <param name="For">What it asks for a part for, or lets one go for: <c>edit</c>, or <c>command</c> for one command, after which it is given back.</param>
/// <param name="Recipient">The tab it lets a part go for; the others leave it.</param>
public sealed record LeaseRequest(
    string? Origin,
    List<string>? Parts = null,
    long? Next = null,
    long? End = null,
    long? Seed = null,
    string? For = null,
    string? Recipient = null);

/// <summary>
/// A raster the editor drew again after a save (D33, §5.36): the content version it was drawn at, the primitives under it,
/// where its colour image ends and its layer image starts in the body, and the images' type.
/// </summary>
public sealed record RasterPut(long? Version, long? Count, long? ColourBytes, string? Type);

/// <summary>
/// The editor's server side (docs/mercator_PRD.md D13, D14, D29, D32, D33, §5.14): drawings, their content (the head's
/// records in chunks, the entities in cells, both under the content's generation), saves as operations, and the live
/// channel. The server never parses a record: it stores each as the editor's JSON, keyed by handle. It runs on any store
/// Spark runs on (#756 M7): documents through <see cref="ISparkSession"/>, a cell's records and a raster's images as
/// objects of Files' store (RavenDB: attachments, as before). Every value reaches the store as a parameter; nothing is
/// spliced into a query (CLAUDE.md, "RavenDB queries").
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class DrawingService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly ISparkEntityFiles entityFiles;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly FolderService folders;
    [Inject] private readonly DrawingChannels channels;
    [Inject] private readonly DrawingLeases leases;
    [Inject] private readonly TileStore tiles;
    [Inject] private readonly ITileDisk disk;
    [Inject] private readonly IServiceProvider services;

    private MercatorQuotas Q => quotas.Value;

    /// <summary>
    /// How long a query that must count a write just made waits for the indexes: RavenDB's own default for
    /// <c>WaitForNonStaleResults</c>, which these queries used before #756.
    /// </summary>
    internal static readonly TimeSpan IndexWait = TimeSpan.FromSeconds(15);

    /// <summary>Ids deleted per save when a drawing's content goes (<see cref="DeletePrefixAsync{T}"/>).</summary>
    private const int DeleteBatch = 512;

    /// <summary>
    /// A drawing key: the part after <c>Drawings/</c>, which the editor's URLs carry. It is the GUID Spark's id convention
    /// gives every document (<c>SparkDocumentStoreConventions</c>), for Spark's New and this API's create alike.
    /// </summary>
    [GeneratedRegex(@"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")]
    internal static partial Regex DrawingKey();

    /// <summary>A record's handle, as the library writes it (D32): upper-case hex without leading zeros, at most 64 bits.</summary>
    [GeneratedRegex(@"^[1-9A-F][0-9A-F]{0,15}$")]
    internal static partial Regex Handle();

    /// <summary>A cell's name (D33): <c>{owner}:{level}:{ix}:{iy}</c> for a tree node, <c>pack:{n}</c> for a pack.</summary>
    [GeneratedRegex(@"^(?:[1-9A-F][0-9A-F]{0,15}:-?[0-9]{1,4}:-?[0-9]{1,16}:-?[0-9]{1,16}|pack:[0-9]{1,9})$")]
    internal static partial Regex CellName();

    /// <summary>A raster's name (§5.16): its tree node's, <c>{owner}:{level}:{ix}:{iy}</c>; a pack has none.</summary>
    [GeneratedRegex(@"^[1-9A-F][0-9A-F]{0,15}:-?[0-9]{1,4}:-?[0-9]{1,16}:-?[0-9]{1,16}$")]
    internal static partial Regex RasterName();

    /// <summary>A content generation: <see cref="DrawingContent.EmptyGeneration"/>, or an import's 16 hex digits.</summary>
    [GeneratedRegex(@"^(?:0|[0-9a-f]{16})$")]
    internal static partial Regex GenerationName();

    /// <summary>A coordinate reference system as an EPSG code (D6).</summary>
    [GeneratedRegex(@"^EPSG:[0-9]{4,6}$")]
    internal static partial Regex EpsgCode();

    /// <summary>Depth 1 gives up to 16 chunks, 3 up to 4,096.</summary>
    internal const int MaxChunkDepth = 3;

    /// <summary>The chunk size a whole head aims for: a save rewrites each chunk it touches, so small chunks keep saves fast (S3).</summary>
    private const long TargetChunkBytes = 64 * 1024;

    /// <summary>The shallowest depth whose chunks average at most <see cref="TargetChunkBytes"/>.</summary>
    internal static int DepthFor(long bytes)
    {
        var depth = 1;
        while (depth < MaxChunkDepth && bytes / (1L << (4 * depth)) > TargetChunkBytes) depth++;
        return depth;
    }

    /// <summary>
    /// A head record's chunk: the first <paramref name="depth"/> hex digits of a 32-bit hash of its handle (D32). Handles
    /// count up from 1, so their own leading digits would crowd the records into a few chunks; the hash spreads them as
    /// evenly as D13's random ids did. A chunk of one depth is the union of the deeper chunks it prefixes. The browser
    /// computes the same (<c>libs/mercator/render/src/chunks.ts</c>, with a shared golden), as an upload sends the head
    /// chunked (§5.14).
    /// </summary>
    /// <remarks>
    /// FNV-1a, then MurmurHash3's finalizer: FNV-1a alone mixes the top bits of short, similar strings poorly, and the
    /// leading digits are those bits. For handles 1 to n, χ²/df over the chunks was 10.0 at depth 1 (n = 16,000), 2.1 at
    /// depth 2 (n = 600) and 1.5 at depth 3 (n = 1M); with the finalizer 1.04, 1.02 and 0.99, as random ids give.
    /// </remarks>
    internal static string ChunkKeyOf(string handle, int depth) => HashOf(handle)[..depth];

    /// <summary>The whole 32-bit hash of <see cref="ChunkKeyOf"/>, as eight hex digits.</summary>
    internal static string HashOf(string handle)
    {
        var hash = 2166136261u;
        foreach (var c in handle)
        {
            hash ^= c;
            hash *= 16777619u;
        }
        hash ^= hash >> 16;
        hash *= 0x85ebca6bu;
        hash ^= hash >> 13;
        hash *= 0xc2b2ae35u;
        hash ^= hash >> 16;
        return hash.ToString("x8");
    }

    internal static string DrawingId(string key) => $"Drawings/{key}";
    internal static string ContentId(string key) => $"DrawingContents/{key}";
    internal static string ChunkPrefix(string key, string generation) => $"DrawingChunks/{key}/{generation}/";
    internal static string ChunkId(string key, string generation, string chunk) => $"{ChunkPrefix(key, generation)}{chunk}";
    internal static string CellPrefix(string key, string generation) => $"DrawingCells/{key}/{generation}/";
    internal static string CellId(string key, string generation, string cell) => $"{CellPrefix(key, generation)}{cell}";
    internal static string RasterPrefix(string key, string generation) => $"DrawingRasters/{key}/{generation}/";
    internal static string RasterId(string key, string generation, string raster) => $"{RasterPrefix(key, generation)}{raster}";
    internal static string ImportId(string key, string generation) => $"DrawingImports/{key}/{generation}";
    private static string KeyOf(string drawingId) => drawingId["Drawings/".Length..];

    // ---------------------------------------------------------------- drawings

    public async Task<IResult> CreateAsync(CreateDrawingRequest request, CancellationToken ct)
    {
        var (drawing, refusal) = await MakeAsync(request, ct);
        if (drawing is null) return refusal!;
        // The content is made by the first save or import (EmptyContent), as for a drawing Spark's New stored.
        return TypedResults.Ok(new { key = KeyOf(drawing.Id!), id = drawing.Id, kind = drawing.Kind.ToString(), version = 1L });
    }

    /// <summary>
    /// Makes the caller's drawing under the quotas (D29): the drawing, or the refusal. A style drawing counts against the
    /// quota as any drawing does (styles PRD D23).
    /// </summary>
    internal async Task<(Drawing? Drawing, IResult? Refusal)> MakeAsync(CreateDrawingRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return (null, TypedResults.Unauthorized());
        if (request.Crs is { } crs && !EpsgCode().IsMatch(crs)) return (null, new MercatorRefusal(400, "drawing.crs", "The coordinate system is an EPSG code, such as EPSG:31370.").ToResult());
        if (request.VerticalDatum is { Length: > 0 } vd && !EpsgCode().IsMatch(vd)) return (null, new MercatorRefusal(400, "drawing.verticalDatum", "The vertical datum is an EPSG code, such as EPSG:5710.").ToResult());
        var kind = request.Kind ?? EMercatorDrawingKind.Drawing;
        // A PCB kind needs its right (docs/mercator_pcb_PRD.md D25), and answers as an unknown kind without it.
        if (!Enum.IsDefined(kind) || !await PcbKinds.MayAsync(permissions, kind, ct))
            return (null, UnknownKind());
        // Only a library part has a library and an upstream part (PCB PRD D6, D8, §5.4 L8).
        if (PartFieldsRefusal(kind, request.Library, request.Upstream, out var library, request.UpstreamVersion) is { } partRefusal)
            return (null, partRefusal.ToResult());

        if (await DrawingQuotaRefusalAsync(userId, kind, ct) is { } refusal)
            return (null, refusal.ToResult());
        // As the list withholds New and Upload past it (PRD §5.26).
        // A new drawing takes a byte at least.
        if (await RoomRefusalAsync(userId, await StorageBytesAsync(userId, ct, fresh: true) + 1, 1, ct) is { } room)
            return (null, room.ToResult());
        // Into a folder of the caller's only (folders PRD D2, D16). This store is not Spark's save, so DrawingActions'
        // before-save hook does not run here. Another user's folder answers as a missing one (D26).
        if (!await folders.IsOwnersFolderAsync(request.FolderId, userId, FolderService.ScopeOf(kind), ct))
            return (null, FolderService.NoSuchFolder.ToResult());

        var now = DateTimeOffset.UtcNow;
        var drawing = new Drawing
        {
            Name = CleanName(request.Name),
            Kind = kind,
            Crs = request.Crs ?? "EPSG:31370",
            VerticalDatum = request.VerticalDatum is { Length: > 0 } v ? v : null,
            Linework = request.Linework ?? LineworkMode.Linked,
            FolderId = request.FolderId,
            Library = library,
            Upstream = request.Upstream,
            UpstreamVersion = request.Upstream is null ? null : request.UpstreamVersion,
            // The owner (D26): what History stamps on a drawing Spark's New stores; this write is not Spark's.
            CreatedBy = userId,
            CreatedAt = now,
            ModifiedBy = userId,
            ModifiedAt = now,
        };
        await session.StoreAsync(drawing, ct);
        await session.SaveChangesAsync(ct);
        return (drawing, null);
    }

    /// <summary>
    /// "Copy to my style drawings" (styles PRD D46): the caller's own, empty style drawing, named as the starter, under
    /// the quotas. The starter is no stored content, so the copy's content is not copied here: the browser imports the
    /// starter's source (<see cref="MercatorStarter.SourcePath"/>) into the new drawing through the upload session, as
    /// Upload does (S10). The answer carries the source's version for the browser's cache.
    /// </summary>
    public async Task<IResult> CopyStarterAsync(CancellationToken ct)
    {
        var (drawing, refusal) = await MakeAsync(new CreateDrawingRequest(StarterCatalogue.GroupName, null, null, null, EMercatorDrawingKind.StyleDrawing), ct);
        if (drawing is null) return refusal!;
        return TypedResults.Ok(new
        {
            key = KeyOf(drawing.Id!),
            id = drawing.Id,
            kind = drawing.Kind.ToString(),
            version = 1L,
            source = MercatorStarter.SourcePath,
            sourceVersion = MercatorStarter.Version,
        });
    }

    /// <summary>The starter's source for the browser: the DXF, with an ETag of its version, for anyone (D46).</summary>
    public static IResult StarterSource()
        => TypedResults.File(MercatorStarter.Source, "image/vnd.dxf", entityTag: new Microsoft.Net.Http.Headers.EntityTagHeaderValue($"\"{MercatorStarter.Version}\""));

    /// <summary>
    /// Why <paramref name="userId"/> may not make another drawing, or null while one more fits the drawing quota (D29).
    /// The one rule for both ways a drawing is made: this API's create, and Spark's New (<c>DrawingActions</c>).
    /// </summary>
    public Task<MercatorRefusal?> DrawingQuotaRefusalAsync(string userId, CancellationToken ct)
        => DrawingQuotaRefusalAsync(userId, EMercatorDrawingKind.Drawing, ct);

    /// <summary>
    /// The quota of <paramref name="kind"/>: drawings and style drawings count together, and each PCB kind on its own
    /// (docs/mercator_pcb_PRD.md D24).
    /// </summary>
    public async Task<MercatorRefusal?> DrawingQuotaRefusalAsync(string userId, EMercatorDrawingKind kind, CancellationToken ct)
    {
        // Not stale: a drawing made a moment ago must count, or quick creates pass the quota (seen: 6 of 5).
        var count = await session.CountAsync(session.Query<Drawing>(IndexWait)
            .Where(MercatorAccess.StoredFor(userId))
            .Where(PcbKinds.CountedWith(kind)), ct);
        var max = PcbKinds.QuotaOf(kind, Q);
        return count >= max
            ? new MercatorRefusal(409, PcbKinds.QuotaCode(kind), PcbKinds.QuotaEnglish(kind, count, max), count, max)
            : null;
    }

    /// <summary>
    /// Why <paramref name="userId"/> may not make or upload another drawing, or null: the drawing quota, then the storage
    /// quota (D29). New and Upload both make a drawing (PRD §5.26).
    /// </summary>
    public Task<MercatorRefusal?> NewDrawingRefusalAsync(string userId, CancellationToken ct)
        => NewDrawingRefusalAsync(userId, EMercatorDrawingKind.Drawing, ct);

    /// <summary>The same for a drawing of <paramref name="kind"/>, whose own quota counts (docs/mercator_pcb_PRD.md D24).</summary>
    public async Task<MercatorRefusal?> NewDrawingRefusalAsync(string userId, EMercatorDrawingKind kind, CancellationToken ct)
        => await DrawingQuotaRefusalAsync(userId, kind, ct)
            ?? await RoomRefusalAsync(userId, await StorageBytesAsync(userId, ct, fresh: true) + 1, 1, ct);

    /// <summary>
    /// The viewer's path for a drawing: Spark's link for the type's route, <c>d/{id}</c> without a slug, in
    /// App_Data/Model/Drawing.json (PRD §5.26). <c>The_viewer_path_is_the_drawing_types_route</c> keeps the two together.
    /// </summary>
    internal static string ViewerPath(string key) => $"/d/{Uri.EscapeDataString(DrawingId(key))}";

    /// <summary>Whether <paramref name="key"/> names one of the caller's drawings.</summary>
    internal async Task<bool> IsOwnedAsync(string key, CancellationToken ct) => (await LoadOwnedAsync(key, ct)).Drawing is not null;

    /// <summary>The caller's drawings for the library page, newest change first, with the quota they count against.</summary>
    /// <summary>
    /// The caller's drawings for the library page, newest change first, with the quota they count against. <paramref name="kind"/>
    /// (<c>Drawing</c> or <c>StyleDrawing</c>) keeps one kind (styles PRD D23); without it every drawing is listed. The
    /// quota's usage always counts all of them. The shared starter (D46) is no drawing of the caller's: it is answered
    /// apart, as <c>starter</c>, for anyone. <c>folder</c> is the name of the folder a drawing is in, which tells two
    /// libraries of the same name apart (docs/mercator_library_update_PRD.md D9); null at the top level.
    /// </summary>
    public async Task<IResult> ListAsync(string? kind, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        EMercatorDrawingKind? only = null;
        if (kind is { Length: > 0 })
        {
            // A PCB kind without its right answers as an unknown one (docs/mercator_pcb_PRD.md D25).
            if (!Enum.TryParse<EMercatorDrawingKind>(kind, ignoreCase: false, out var parsed) || !Enum.IsDefined(parsed)
                || !await PcbKinds.MayAsync(permissions, parsed, ct))
                return UnknownKind();
            only = parsed;
        }
        // Without a kind, the drawings and style drawings: the PCB kinds have lists of their own (PCB PRD D1), and their
        // thousands of parts would push drawings out of a list cut at the quota. The cut is the kind's own quota.
        var listed = only ?? EMercatorDrawingKind.Drawing;
        // With a drawing made just before: the editor asks once, and takes a library that isn't listed for gone (library update PRD D21).
        var drawings = await session.ToListAsync(session.Query<Drawing>(IndexWait)
            .Where(MercatorAccess.StoredFor(userId))
            .Where(PcbKinds.CountedWith(listed))
            .OrderByDescending(d => d.ModifiedAt)
            .Take(PcbKinds.QuotaOf(listed, Q)), ct);
        var folderIds = drawings.Select(d => d.FolderId).OfType<string>().Distinct().ToList();
        var folders = folderIds.Count == 0 ? null : await session.LoadAsync<Folder>(folderIds, ct);
        var storageBytes = await StorageBytesAsync(userId, ct);
        return TypedResults.Ok(new
        {
            drawings = drawings.Where(d => only is null || d.Kind == only).Select(d => new
            {
                key = KeyOf(d.Id!),
                d.Name,
                kind = d.Kind.ToString(),
                d.Crs,
                d.EntityCount,
                d.ContentBytes,
                d.ModifiedAt,
                // When its entities last changed (PCB PRD §5.8, the settle rule): what a link to it compares with. A drawing saved
                // before that time was kept takes its last change.
                entitiesModifiedAt = d.EntitiesModifiedAt ?? d.ModifiedAt,
                // The documents it copies from, as its last save said (command UI PRD D56): a design finds its enclosure, and an
                // enclosure its designs, without reading another drawing.
                links = d.Links.Select(link => new { sourceId = link.SourceId, kind = link.Kind }),
                folder = d.FolderId is { } id ? folders?.GetValueOrDefault(id)?.Name : null,
                // The folder's id (PCB PRD §5.4 L8): the PCB lists share one tree and each shows its own kind, so a folder's
                // delete counts the other kinds in it from here.
                folderId = d.FolderId,
                // A PCB part's library and the built-in part it copies (PCB PRD §5.4 L8): the parts page groups by the one and
                // marks copied parts by the other.
                d.Library,
                d.Upstream,
                // The origin's version the copy stands at (#903, D28): null for a copy made before, "version unknown".
                d.UpstreamVersion,
            }),
            // Every kind's bytes, the PCB kinds' too: they share the storage quota (PCB PRD D24).
            storageBytes,
            maxStorageBytes = await ShownMaxStorageBytesAsync(userId, storageBytes, ct),
            // How many drawings the caller has of the kinds that share the listed kind's quota, and how many they may have: a
            // library upload counts the style drawings it makes against the room left before it makes the first (leftovers
            // PRD D18).
            drawingCount = drawings.Count,
            maxDrawings = PcbKinds.QuotaOf(listed, Q),
            starter = StarterInfo(),
        });
    }

    /// <summary>What a client needs to list the starter and open it (styles PRD D46): its key, name and source.</summary>
    internal static object StarterInfo() => new
    {
        key = MercatorStarter.Key,
        name = StarterCatalogue.GroupName,
        kind = EMercatorDrawingKind.StyleDrawing.ToString(),
        readOnly = true,
        source = MercatorStarter.SourcePath,
        sourceVersion = MercatorStarter.Version,
    };

    public async Task<IResult> UpdateAsync(string key, UpdateDrawingRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        var system = drawing.Crs;
        if (request.Crs is { } crs)
        {
            if (!EpsgCode().IsMatch(crs)) return new MercatorRefusal(400, "drawing.crs", "The coordinate system is an EPSG code, such as EPSG:31370.").ToResult();
            drawing.Crs = crs;
        }
        if (request.VerticalDatum is { } vd)
        {
            if (vd.Length > 0 && !EpsgCode().IsMatch(vd)) return new MercatorRefusal(400, "drawing.verticalDatum", "The vertical datum is an EPSG code, such as EPSG:5710.").ToResult();
            drawing.VerticalDatum = vd.Length > 0 ? vd : null;
        }
        if (request.Name is not null) drawing.Name = CleanName(request.Name);
        if (request.Linework is { } linework) drawing.Linework = linework;
        if (request.Library is not null)
        {
            if (PartFieldsRefusal(drawing.Kind, request.Library, null, out var library) is { } refusal) return refusal.ToResult();
            drawing.Library = library;
        }
        if (request.UpstreamVersion is not null)
        {
            // Only a copy has an origin to be at a version of; empty forgets the stamp.
            if (drawing.Upstream is null) return new MercatorRefusal(400, "drawing.notPart", "Only a copy of a built-in part has an origin version.").ToResult();
            if (request.UpstreamVersion.Length > 0 && !PcbKinds.TryVersion(request.UpstreamVersion))
                return new MercatorRefusal(400, "drawing.upstreamVersion", "An origin's version is a hash of hexadecimal digits.").ToResult();
            drawing.UpstreamVersion = request.UpstreamVersion.Length > 0 ? request.UpstreamVersion : null;
        }
        Touch(drawing);
        await session.SaveChangesAsync(ct);
        // Every tab reads the drawing with its system once, when it opens: it opens the drawing again (surveying PRD D25).
        if (drawing.Crs != system) channels.PublishRestored(key, await CurrentVersionAsync(key, ct), drawing.Crs);
        return TypedResults.Ok(new { drawing.Name, drawing.Crs, drawing.VerticalDatum, linework = drawing.Linework.ToString(), drawing.Library });
    }

    /// <summary>
    /// A library and an upstream part, for a drawing of <paramref name="kind"/> (PCB PRD D6, D8, §5.4 L8): only a symbol or a
    /// footprint has them; a library is at most 200 characters, and an upstream part is <c>source/library:name</c>. An empty
    /// library is none.
    /// </summary>
    private static MercatorRefusal? PartFieldsRefusal(EMercatorDrawingKind kind, string? library, string? upstream, out string? cleaned, string? upstreamVersion = null)
    {
        cleaned = null;
        if (library is null && upstream is null && upstreamVersion is null) return null;
        if (!PcbKinds.IsPart(kind))
            return new MercatorRefusal(400, "drawing.notPart", "Only a schematic symbol or a footprint has a library.");
        if (!PcbKinds.TryLibrary(library, out cleaned))
            return new MercatorRefusal(400, "drawing.library", $"A library's name has at most {PcbKinds.MaxLibraryLength} characters.", PcbKinds.MaxLibraryLength);
        if (upstream is not null && !PcbKinds.TryUpstream(upstream, out _))
            return new MercatorRefusal(400, "drawing.upstream", "A built-in part is named as source/library:name.");
        if (upstreamVersion is not null && (upstream is null || !PcbKinds.TryVersion(upstreamVersion)))
            return new MercatorRefusal(400, "drawing.upstreamVersion", "An origin's version is a hash of hexadecimal digits, and a part that is no copy has none.");
        return null;
    }

    public async Task<IResult> DeleteAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        session.Delete(drawing);
        await session.SaveChangesAsync(ct);
        await DeleteContentAsync(drawing.Id!, ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// The content of a drawing that is gone (also after a delete through the Spark page): its head, and every generation
    /// of its chunks, cells and rasters, an open import's included. Each cell's records and each raster's images go with
    /// its document on RavenDB; on another store Files' reconcile removes the files of a document that is gone.
    /// </summary>
    public async Task DeleteContentAsync(string drawingId, CancellationToken ct)
    {
        var key = KeyOf(drawingId);
        channels.End(key);
        // Its own unit of work, as is every prefix below: the cleanup follows the drawing's own commit, and it spends none
        // of the request session's 30 requests, however many documents the drawing had.
        using (var s = store.OpenSession())
        {
            s.Delete(typeof(DrawingContent), ContentId(key));
            await s.SaveChangesAsync(ct);
        }
        await DeletePrefixAsync<DrawingChunk>($"DrawingChunks/{key}/", ct);
        await DeletePrefixAsync<DrawingCell>($"DrawingCells/{key}/", ct);
        await DeletePrefixAsync<DrawingRaster>($"DrawingRasters/{key}/", ct);
        await DeletePrefixAsync<DrawingImport>($"DrawingImports/{key}/", ct);
        // The snapshots (§5.44): their frozen generations went with the prefixes above; these are their heads and their documents.
        await DeletePrefixAsync<DrawingContent>($"DrawingContents/{key}/", ct);
        await DeletePrefixAsync<EditorSnapshot>($"EditorSnapshots/{key}/", ct);
        // The drawing's files (D17); on RavenDB their bytes go with the documents, and elsewhere Files' reconcile removes them.
        await DeletePrefixAsync<DrawingFile>(DrawingFile.PrefixOf(key), ct);
        // The image zones and named exports (image export PRD D4): one document.
        using (var s = store.OpenSession())
        {
            s.Delete(typeof(DrawingImageSetup), DrawingImageSetup.IdOf(key));
            await s.SaveChangesAsync(ct);
        }
        // And their tiles (D27).
        tiles.DeleteDrawing(key);
    }

    /// <summary>Every import document of the drawing: a new import replaces whatever import was open before it.</summary>
    internal Task DeleteImportsAsync(string key, CancellationToken ct) => DeletePrefixAsync<DrawingImport>($"DrawingImports/{key}/", ct);

    /// <summary>One generation's chunks, cells and rasters: an old one after a commit, or an import that was given up.</summary>
    internal async Task DeleteGenerationAsync(string key, string generation, CancellationToken ct)
    {
        await DeletePrefixAsync<DrawingChunk>(ChunkPrefix(key, generation), ct);
        await DeletePrefixAsync<DrawingCell>(CellPrefix(key, generation), ct);
        await DeletePrefixAsync<DrawingRaster>(RasterPrefix(key, generation), ct);
    }

    /// <summary>
    /// Every generation of a drawing's cells and chunks but <paramref name="keep"/>'s and <paramref name="open"/>'s: an
    /// abandoned import's, or an old one a crash left behind between a commit and its cleanup.
    /// </summary>
    internal async Task DeleteOtherGenerationsAsync(string key, string keep, string? open, CancellationToken ct)
    {
        var stale = new HashSet<string>(StringComparer.Ordinal);
        // Streamed apart from the request, like the deletes it leads to (DeletePrefixAsync).
        using (var s = store.OpenSession())
        {
            await foreach (var row in s.StreamStartingWithAsync<DrawingCell>($"DrawingCells/{key}/", ct)) stale.Add(row.Document.Generation);
            await foreach (var row in s.StreamStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/", ct)) stale.Add(row.Document.Generation);
            await foreach (var row in s.StreamStartingWithAsync<DrawingRaster>($"DrawingRasters/{key}/", ct)) stale.Add(row.Document.Generation);
        }
        stale.Remove(keep);
        if (open is not null) stale.Remove(open);
        // A snapshot's frozen generation is kept until the snapshot is deleted (§5.44).
        stale.RemoveWhere(generation => generation.StartsWith(DrawingContent.FrozenPrefix, StringComparison.Ordinal));
        foreach (var generation in stale) await DeleteGenerationAsync(key, generation, ct);
    }

    /// <summary>
    /// Deletes every <typeparamref name="T"/> whose id starts with <paramref name="prefix"/>: their ids streamed, then
    /// deleted <see cref="DeleteBatch"/> to a save. An id prefix matches as each store compares ids (RavenDB and InMemory
    /// ignore case, a relational store holds them in lower case), where a field compared in a query would not.
    /// </summary>
    internal async Task DeletePrefixAsync<T>(string prefix, CancellationToken ct) where T : class
    {
        var ids = new List<string>();
        // Apart from the request: a drawing's prefix has no bound on its documents, so every batch is a save of its own,
        // and none of them spends the request session's requests.
        using (var read = store.OpenSession())
        {
            await foreach (var row in read.StreamStartingWithAsync<T>(prefix, ct))
                ids.Add(row.Id!);
        }
        foreach (var batch in ids.Chunk(DeleteBatch))
        {
            using var s = store.OpenSession();
            foreach (var id in batch) s.Delete(typeof(T), id);
            await s.SaveChangesAsync(ct);
        }
    }

    // ---------------------------------------------------------------- content

    /// <summary>
    /// The drawing with its head and its index (D33), written as it streams from the database: the head's members and
    /// chunks, then each cell's line. The cells' records are fetched one cell at a time (<see cref="GetCellAsync"/>). The
    /// head is read first and the rest after it, so a save in between leaves the editor at an older version than what it
    /// read: its next save answers 409 and it reloads. The reverse order could hide a lost update.
    /// </summary>
    public async Task<IResult> GetAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await LoadReadableAsync(key, ct);
        if (drawing is null) return error!;
        var content = await session.LoadAsync<DrawingContent>(ContentId(key), ct) ?? EmptyContent(drawing, key);
        // The starter is the system's: it counts against nobody, and an anonymous visitor reads it without a meter.
        var storage = MercatorStarter.IsStarter(key) ? 0 : await StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, ct);
        // Opening a drawing keeps the tiles of its files (D27): they are deleted after 30 days of it not being opened.
        tiles.Touch(key);
        var max = MercatorStarter.IsStarter(key) ? Q.MaxStorageBytes : await ShownMaxStorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, storage, ct);
        return new DrawingContentResult(store, key, drawing, content, Usage(drawing, storage, max));
    }

    /// <summary>
    /// A cell's records as stored: one <c>[handle, record]</c> per line, gzip'd, sent with <c>Content-Encoding: gzip</c> so
    /// the browser inflates it. The ETag is the generation and the cell's version, which a cache keeps it by (S17).
    /// </summary>
    public async Task<IResult> GetCellAsync(string key, string generation, string cell, CancellationToken ct)
    {
        var (drawing, error) = await LoadReadableAsync(key, ct);
        if (drawing is null) return error!;
        if (!GenerationName().IsMatch(generation) || !CellName().IsMatch(cell)) return TypedResults.NotFound();
        var id = CellId(key, generation, cell);
        var stored = await session.LoadAsync<DrawingCell>(id, ct);
        if (stored is null) return TypedResults.NotFound();
        return new CellRecordsResult(files, id, $"{generation}.{stored.Version}");
    }

    /// <summary>
    /// One of a raster's images as stored (§5.16): <c>colour</c> or <c>layer</c>, in its type, with an ETag of the
    /// generation and the raster's version, which a cache keeps it by (S17).
    /// </summary>
    public async Task<IResult> GetRasterAsync(string key, string generation, string raster, string image, CancellationToken ct)
    {
        var (drawing, error) = await LoadReadableAsync(key, ct);
        if (drawing is null) return error!;
        if (!GenerationName().IsMatch(generation) || !RasterName().IsMatch(raster)) return TypedResults.NotFound();
        if (image is not (DrawingRaster.ColourAttachment or DrawingRaster.LayerAttachment)) return TypedResults.NotFound();
        var id = RasterId(key, generation, raster);
        var stored = await session.LoadAsync<DrawingRaster>(id, ct);
        if (stored is null) return TypedResults.NotFound();
        return new RasterImageResult(files, id, image, stored.Type, $"\"{generation}.{stored.Version}\"");
    }

    /// <summary>
    /// Applies the editor's operations since <see cref="ApplyOpsRequest.Version"/> (D12, D13, D33). A head record's chunk
    /// and a cell's records are read, merged without parsing the records they leave alone, and written in one transaction
    /// with optimistic concurrency: every save changes the content document, so two saves of the same version cannot both
    /// commit. A head chunk that outgrows <see cref="MercatorQuotas.ChunkSplitBytes"/> splits the head's chunks one level
    /// deeper in the same transaction.
    /// </summary>
    /// <remarks>
    /// S3 measured the alternative, one patch script doing the same inside RavenDB: a 100-entity save took 320 ms at
    /// 100,000 entities, and 1,000 operations passed RavenDB's 10,000-statement limit for a script.
    /// </remarks>
    public async Task<IResult> ApplyAsync(string key, ApplyOpsRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        var ops = request.Ops ?? [];
        var states = request.Cells ?? [];
        if (ops.Count == 0 && request.Links is null && request.Design is null) return Problem(400, "ops.empty", "No changes to apply.");
        if (ops.Count > Q.MaxOpsPerSave) return Problem(400, "ops.large", $"At most {Q.MaxOpsPerSave} changes in one save.");
        foreach (var op in ops)
        {
            if (Validate(op) is { } invalid) return invalid;
        }
        foreach (var state in states)
        {
            if (Validate(state) is { } invalid) return invalid;
        }
        if (request.EntityCount is < 0) return Problem(400, "content.entityCount", "The entity count is a number of entities.");
        List<DrawingLink>? links = null;
        if (request.Links is not null)
        {
            var (checkedLinks, linksRefusal) = await CheckLinksAsync(drawing, request.Links, ct);
            if (linksRefusal is not null) return linksRefusal.ToResult();
            links = checkedLinks;
        }
        if ((InvalidParts(request.Parts) ?? InvalidParts(request.Gone)) is { } invalidParts) return invalidParts;
        if (DesignRefusal(drawing, request.Design) is { } designRefusal) return designRefusal.ToResult();
        if (ops.Count == 0)
        {
            // Only what the drawing holds is said: it must be about the content as it is. It changes no part, so it needs no lease.
            var current = await CurrentVersionAsync(key, ct);
            if (current != request.Version) return VersionConflict(current);
            State(drawing, links, request.Design);
            await session.SaveChangesAsync(ct);
            return TypedResults.Ok(new { version = current });
        }

        var otherDrawings = await StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, ct) - drawing.ContentBytes;
        // D4: while a tab holds the lease of a part, only that tab changes it. A part that is free is this save's, and its tab's after it.
        if (leases.ClaimForSave(key, request.Origin, request.Parts) is not { } gained)
            return TypedResults.Json(new { code = "lease", message = LeaseHeldMessage }, statusCode: 409);
        var committed = false;
        var streams = new List<Stream>();
        try
        {
            // A raster stored or removed after a save (§5.36) writes the content document without moving its version: a
            // save that loaded it before then fails its concurrency check at the same version, and tries again.
            // The content commits in a unit of work of its own, before the drawing's save in the request session: only it
            // is under the version check, and the request session never tracks the content, whose size has no cap (D33).
            for (var attempt = 1; ; attempt++)
            {
                using var s = store.OpenSession();
                s.OptimisticConcurrency = true;
                var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct) ?? await StoreEmptyContentAsync(s, drawing, key, ct);
                if (content.Version != request.Version) return VersionConflict(content.Version);
                var version = content.Version + 1;

                var headBefore = content.Head.Length;
                if (ops.LastOrDefault(o => o.Op == "head") is { Value: { } head }) content.Head = head.GetRawText();
                content.Bytes += content.Head.Length - headBefore;

                // The last operation on a record wins; null deletes it.
                var headChanges = new Dictionary<string, Dictionary<string, JsonElement?>>(StringComparer.Ordinal);
                var cellChanges = new Dictionary<string, Dictionary<string, JsonElement?>>(StringComparer.Ordinal);
                foreach (var op in ops.Where(o => o.Op is "upsert" or "delete"))
                {
                    var (changes, group) = op.Cell is { } cell ? (cellChanges, cell) : (headChanges, ChunkKeyOf(op.Handle!, content.ChunkDepth));
                    if (!changes.TryGetValue(group, out var groupChanges)) changes[group] = groupChanges = [];
                    groupChanges[op.Handle!] = op.Op == "upsert" ? op.Value : null;
                }

                if (headChanges.Count > 0) await SaveHeadRecordsAsync(s, key, content, headChanges, ct);
                if ((cellChanges.Count > 0 || states.Count > 0)
                    && await SaveCellsAsync(s, key, content, cellChanges, states, version, streams, ct) is { } refused)
                    return refused;

                if (await RoomRefusalAsync(MercatorAccess.StorageOwnerOf(drawing)!, otherDrawings + content.Bytes, 0, ct) is { } room) return room.ToResult();
                content.Version = version;
                try
                {
                    // Once it is asked to store it, this has to know whether it did: the other tabs need a stored save, also when the caller is gone.
                    ct.ThrowIfCancellationRequested();
                    await s.SaveChangesAsync(CancellationToken.None);
                }
                catch (SparkStoreConcurrencyException)
                {
                    var current = await CurrentVersionAsync(key, ct);
                    if (current == request.Version && attempt < 3) continue;
                    return VersionConflict(current);
                }
                committed = true;
                leases.Saved(key, request.Parts, request.Gone);

                try
                {
                    if (request.EntityCount is { } entities) drawing.EntityCount = entities;
                    State(drawing, links, request.Design);
                    drawing.ContentBytes = content.Bytes;
                    Touch(drawing, entities: cellChanges.Count > 0);
                    // The content is stored: the rest follows, also when the caller is gone.
                    await session.SaveChangesAsync(CancellationToken.None);
                }
                finally
                {
                    // Whatever happens, every other tab needs this save before it can make one of its own.
                    channels.Publish(
                        key,
                        content.Version,
                        request.Origin,
                        JsonSerializer.Serialize(ops.Select(o => new { op = o.Op, handle = o.Handle, cell = o.Cell, value = o.Value })),
                        JsonSerializer.Serialize(states.Select(c => new { cell = c.Cell, entities = c.Entities, primitives = c.Primitives, box = c.Box })),
                        request.EntityCount,
                        entities: cellChanges.Count > 0);
                    if (gained.Count > 0) channels.PublishLease(key, "taken", request.Origin, gained);
                }
                return TypedResults.Ok(new { version = content.Version, gained, usage = Usage(drawing, otherDrawings + content.Bytes, await ShownMaxStorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, otherDrawings + content.Bytes, ct)) });
            }
        }
        finally
        {
            if (!committed && gained.Count > 0 && leases.Release(key, request.Origin!, gained) is { Count: > 0 } released)
                channels.PublishLease(key, "released", request.Origin, released);
            foreach (var stream in streams) await stream.DisposeAsync();
        }
    }

    /// <summary>The drawing as the store has it, for a caller who may follow it (<see cref="DrawingChannel"/>); null for anyone else.</summary>
    internal async Task<StoredDrawing?> StoredAsync(string key, CancellationToken ct)
        => (await LoadOwnedAsync(key, ct)).Drawing is { } drawing ? new StoredDrawing(await CurrentVersionAsync(key, ct), drawing.Crs) : null;

    /// <summary>How often a save that is stored and not told yet is looked for again, a tenth of a second apart.</summary>
    private const int UntoldSaves = 5;

    /// <summary>
    /// The saves after the version <paramref name="since"/> that the caller's tab has (docs/spark_live_channels_PRD.md D8): the live channel only tells that there
    /// are some. 409 when they are not all kept any more, or the drawing got other content: the tab opens it again.
    /// </summary>
    public async Task<IResult> SavesAsync(string key, long? since, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (since is not { } version) return Problem(400, "saves.since", "The saves after a version are asked for, which is a number.");
        var stored = await CurrentVersionAsync(key, ct);
        for (var attempt = 0; ; attempt++)
        {
            if (channels.SavesAfter(key, version, stored) is { } saves) return new DrawingSavesResult(saves);
            if (attempt == UntoldSaves) return Problem(409, "saves.gone", "The drawing has changed more than is remembered here. Open it again.");
            await Task.Delay(TimeSpan.FromMilliseconds(100), ct);
        }
    }

    /// <summary>The most boards, and the most connections between them, that a design states (docs/mercator_multi_board_PRD.md D27).</summary>
    public const int MaxBoards = 200;

    /// <summary>The longest name the editor gives a board or an implementation.</summary>
    private const int MaxBoardName = 120;

    /// <summary>Why the server does not take what a save says the design holds, or null. It reads no content (D32), so it checks the shape only.</summary>
    private static MercatorRefusal? DesignRefusal(Drawing drawing, DrawingDesignState? design)
    {
        if (design is null) return null;
        var (boards, connections) = (design.Boards ?? [], design.Connections ?? []);
        if (drawing.Kind != EMercatorDrawingKind.PcbDesign || boards.Count > MaxBoards || connections.Count > MaxBoards) return Invalid();
        static bool Named(string? name) => name is not { Length: > MaxBoardName };
        static bool Size(double value) => double.IsFinite(value) && value >= 0;
        var ids = boards.Select(b => b.Id).ToHashSet();
        if (ids.Count != boards.Count || connections.Select(c => c.Id).Distinct().Count() != connections.Count) return Invalid();
        if (!boards.All(b => Named(b.Name) && Named(b.ImplementationName) && Size(b.Width) && Size(b.Height) && b.Parts >= 0 && b.Unplaced >= 0 && b.Waiting >= 0)) return Invalid();
        return connections.All(c => Named(c.Name) && c.Pins >= 0 && c.Signals >= 0 && c.Boards is { Count: <= MaxBoards } joined && joined.All(ids.Contains)) ? null : Invalid();

        static MercatorRefusal Invalid() => new(400, "design.shape", "A PCB design states its boards and what joins them.");
    }

    /// <summary>Keeps what a save says the drawing holds; null leaves what is stored.</summary>
    private static void State(Drawing drawing, List<DrawingLink>? links, DrawingDesignState? design)
    {
        if (links is not null) drawing.Links = links;
        if (design is null) return;
        drawing.Boards = [.. (design.Boards ?? []).Select(b => new DrawingBoard
        {
            Board = b.Id,
            Name = b.Name ?? string.Empty,
            Implementation = b.Implementation,
            ImplementationName = b.ImplementationName ?? string.Empty,
            Width = b.Width,
            Height = b.Height,
            Parts = b.Parts,
            Unplaced = b.Unplaced,
            Frozen = b.Frozen,
            Waiting = b.Waiting,
        })];
        drawing.Connections = [.. (design.Connections ?? []).Select(c => new DrawingConnection
        {
            Connection = c.Id,
            Name = c.Name ?? string.Empty,
            Cable = c.Cable,
            Pins = c.Pins,
            Signals = c.Signals,
            Boards = [.. c.Boards ?? []],
        })];
    }

    /// <summary>The most links one drawing holds (docs/mercator_pcb_PRD.md D22, §5.8 J2).</summary>
    public const int MaxLinks = 100;

    /// <summary>The kinds of link (D22): a reference shows the source's content; a board outline is taken from it.</summary>
    public static readonly string[] LinkKinds = ["reference", "boardOutline"];

    /// <summary>
    /// The links a save states, checked (docs/mercator_pcb_PRD.md D22, §5.8 J2): at most <see cref="MaxLinks"/>, a known kind, a
    /// source that is a drawing's key or id and never the drawing itself. A source that exists must be the caller's own drawing
    /// (404-like refusal for another user's, so ids stay private, D26); one that does not exist is kept, shown as no longer
    /// available. The server reads no content (D32): only whether the source exists and whose it is.
    /// </summary>
    private async Task<(List<DrawingLink>? Links, MercatorRefusal? Refusal)> CheckLinksAsync(Drawing holder, List<DrawingLinkState> states, CancellationToken ct)
    {
        if (states.Count > MaxLinks)
            return (null, new MercatorRefusal(400, "links.count", $"A drawing holds at most {MaxLinks} links.", MaxLinks));
        var ids = new List<string>();
        foreach (var state in states)
        {
            var key = state.SourceId is { } raw ? raw[(raw.LastIndexOf('/') + 1)..].ToLowerInvariant() : null;
            if (key is null || !DrawingKey().IsMatch(key) || !LinkKinds.Contains(state.Kind) || state.SourceModified is null)
                return (null, new MercatorRefusal(400, "links.shape", "A link names its source drawing, its kind and the source's modified time."));
            var id = DrawingId(key);
            if (string.Equals(id, holder.Id, StringComparison.OrdinalIgnoreCase))
                return (null, new MercatorRefusal(400, "links.self", "A drawing cannot link to itself."));
            ids.Add(id);
        }
        var userId = access.UserId;
        var existing = ids.Count == 0 ? [] : (await session.LoadAsync<Drawing>(ids.Distinct(StringComparer.OrdinalIgnoreCase).ToList(), ct)).Values.OfType<Drawing>().ToList();
        var links = new List<DrawingLink>();
        for (var n = 0; n < states.Count; n++)
        {
            var found = existing.FirstOrDefault(d => string.Equals(d.Id, ids[n], StringComparison.OrdinalIgnoreCase));
            if (found is not null && !MercatorAccess.CanEdit(found, userId))
                return (null, new MercatorRefusal(400, "links.source", "A link's source is one of your own drawings."));
            links.Add(new DrawingLink
            {
                Kind = states[n].Kind!,
                // Lower case, as every store keeps an id (a relational one keeps a reference so), so a link reads the same on each.
                SourceId = (found?.Id ?? ids[n]).ToLowerInvariant(),
                SourceModified = states[n].SourceModified!.Value,
                Frozen = states[n].Frozen ?? false,
                Conflicts = Math.Max(0, states[n].Conflicts ?? 0),
                Board = states[n].Board,
            });
        }
        return (links, null);
    }

    // ---------------------------------------------------------------- the rasters after a save (D33, §5.36)

    /// <summary>
    /// Stores a raster the editor drew again after a save (D33, §5.36): its two images, joined in the body, colour first.
    /// It is taken at the content version it was drawn at, never at one the content hasn't reached and never over a raster
    /// drawn at a newer one (409). Its bytes count to the drawing's, in the content document, so a save that loaded the
    /// content before it retries (see <see cref="ApplyAsync"/>).
    /// </summary>
    public async Task<IResult> PutRasterAsync(string key, string generation, string raster, RasterPut put, Stream body, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (!GenerationName().IsMatch(generation)) return TypedResults.NotFound();
        if (!RasterName().IsMatch(raster)) return Problem(400, "raster.name", "A raster is named {owner}:{level}:{ix}:{iy}.");
        if (put.Version is not { } version || version < 1) return Problem(400, "raster.version", "A raster states the content version it was drawn at.");
        if (put.Count is not { } count || count < 0) return Problem(400, "raster.count", "A raster states its count.");
        if (put.Type is not ({ } type and ("image/webp" or "image/png"))) return Problem(400, "raster.type", "A raster's images are image/webp or image/png.");
        var bytes = await ReadAtMostAsync(body, DrawingUploadHandler.MaxRasterBytes, ct);
        if (bytes is null) return Problem(400, "raster.size", $"A raster is at most {DrawingUploadHandler.MaxRasterBytes} bytes.");
        if (put.ColourBytes is not { } colourBytes || colourBytes <= 0 || colourBytes >= bytes.Length)
            return Problem(400, "raster.colourBytes", "A raster states where its colour image ends and its layer image starts.");
        var colour = bytes[..(int)colourBytes];
        var layer = bytes[(int)colourBytes..];
        if (!DrawingUploadHandler.IsImage(colour, type) || !DrawingUploadHandler.IsImage(layer, type))
            return Problem(400, "raster.image", $"A raster's images are {type}, as it says.");

        var otherDrawings = await StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, ct) - drawing.ContentBytes;
        // The raster commits apart, before the drawing's save, as the content's operations do (ApplyAsync).
        using var s = store.OpenSession();
        s.OptimisticConcurrency = true;
        var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct);
        if (content is null || content.Generation != generation) return TypedResults.NotFound();
        if (version > content.Version) return VersionConflict(content.Version);
        var id = RasterId(key, generation, raster);
        var stored = await s.LoadAsync<DrawingRaster>(id, ct);
        if (stored is not null && stored.Version > version) return RasterConflict(stored.Version);
        if (stored is null)
        {
            stored = new DrawingRaster
            {
                Id = id,
                DrawingId = drawing.Id!,
                Generation = generation,
                Raster = raster,
            };
            await s.StoreAsync(stored, id, ct);
            content.Rasters++;
        }
        else
        {
            content.Bytes -= stored.ColourBytes + stored.LayerBytes;
        }
        content.Bytes += colour.Length + layer.Length;
        if (await RoomRefusalAsync(MercatorAccess.StorageOwnerOf(drawing)!, otherDrawings + content.Bytes, colour.Length + layer.Length, ct) is { } room) return room.ToResult();
        stored.Count = count;
        stored.Type = type;
        stored.ColourBytes = colour.Length;
        stored.LayerBytes = layer.Length;
        stored.Version = version;
        using var colourStream = new MemoryStream(colour);
        using var layerStream = new MemoryStream(layer);
        await entityFiles.StoreAsync(s, id, DrawingRaster.ColourAttachment, colourStream, type, ct);
        await entityFiles.StoreAsync(s, id, DrawingRaster.LayerAttachment, layerStream, type, ct);
        try
        {
            await s.SaveChangesAsync(ct);
        }
        catch (SparkStoreConcurrencyException)
        {
            return VersionConflict(await CurrentVersionAsync(key, ct));
        }
        drawing.ContentBytes = content.Bytes;
        await session.SaveChangesAsync(ct);
        channels.PublishRaster(key, raster, version, type);
        return TypedResults.Ok(new { version, usage = Usage(drawing, otherDrawings + content.Bytes, await ShownMaxStorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, otherDrawings + content.Bytes, ct)) });
    }

    /// <summary>
    /// Removes a raster whose node fell to T or under after a save (D33, §5.36), as of the content version
    /// <paramref name="version"/>: never one drawn at a newer version (409). A raster that is gone already answers 204.
    /// </summary>
    public async Task<IResult> DeleteRasterAsync(string key, string generation, string raster, long? version, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (!GenerationName().IsMatch(generation)) return TypedResults.NotFound();
        if (!RasterName().IsMatch(raster)) return Problem(400, "raster.name", "A raster is named {owner}:{level}:{ix}:{iy}.");
        if (version is not { } at || at < 1) return Problem(400, "raster.version", "A raster's removal states the content version it is of.");

        // The removal commits apart, before the drawing's save, as the content's operations do (ApplyAsync).
        using var s = store.OpenSession();
        s.OptimisticConcurrency = true;
        var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct);
        if (content is null || content.Generation != generation) return TypedResults.NotFound();
        if (at > content.Version) return VersionConflict(content.Version);
        var stored = await s.LoadAsync<DrawingRaster>(RasterId(key, generation, raster), ct);
        if (stored is null) return TypedResults.NoContent();
        if (stored.Version > at) return RasterConflict(stored.Version);
        s.Delete(stored);
        content.Rasters--;
        content.Bytes -= stored.ColourBytes + stored.LayerBytes;
        try
        {
            await s.SaveChangesAsync(ct);
        }
        catch (SparkStoreConcurrencyException)
        {
            return VersionConflict(await CurrentVersionAsync(key, ct));
        }
        drawing.ContentBytes = content.Bytes;
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    private static IResult RasterConflict(long version)
        => TypedResults.Json(new { code = "raster.version", message = "This raster was drawn again at a newer version.", version }, statusCode: 409);

    /// <summary>The body's bytes, or null when it holds more than <paramref name="limit"/>.</summary>
    private static async Task<byte[]?> ReadAtMostAsync(Stream body, long limit, CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await body.ReadAsync(chunk, ct)) > 0)
        {
            if (buffer.Length + read > limit) return null;
            buffer.Write(chunk, 0, read);
        }
        return buffer.ToArray();
    }

    // ---------------------------------------------------------------- the editing lease (D4, §5.36)

    /// <summary>
    /// Takes or renews the leases of the parts the caller's tab names: 200 with those it holds, those another tab holds and their expiry,
    /// its range of handles, and, when it got a part it did not hold, the content's version, which it has to have before it changes it.
    /// </summary>
    public async Task<IResult> TakeLeaseAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (InvalidLease(request) is { } invalid) return invalid;
        return TypedResults.Ok(await TakeAsync(key, request, ct));
    }

    /// <summary>Lets the caller's tab's parts go, and tells the drawing's other tabs: 204.</summary>
    public async Task<IResult> ReleaseLeaseAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (InvalidLease(request) is { } invalid) return invalid;
        if (leases.Release(key, request.Origin!, request.Parts) is { Count: > 0 } parts) channels.PublishLease(key, "released", request.Origin, parts, purpose: request.For, recipient: request.Recipient);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Asks for parts: the free ones are taken (200 when that is all of them). One another tab holds is asked of its holder on the live
    /// channel (202); the holder's page lets it go, or asks its user.
    /// </summary>
    public async Task<IResult> RequestLeaseAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (InvalidLease(request) is { } invalid) return invalid;
        var answer = await TakeAsync(key, request, ct);
        if (answer.Elsewhere.Count == 0) return TypedResults.Ok(answer);
        channels.PublishLease(key, "request", request.Origin, [.. answer.Elsewhere.Select(other => other.Part)], purpose: request.For);
        return TypedResults.Json(answer, statusCode: 202);
    }

    /// <summary>What the tab holds now, as the calls above answer it. <see cref="Version"/> comes with a part it did not hold before.</summary>
    private sealed record LeaseAnswer(IReadOnlyList<string> Held, IReadOnlyList<PartElsewhere> Elsewhere, DateTimeOffset Expires, HandleRange Handles, long? Version);

    private async Task<LeaseAnswer> TakeAsync(string key, LeaseRequest request, CancellationToken ct)
    {
        var state = leases.Take(key, request.Origin!, request.Parts, request.Next ?? 0, request.End, request.Seed ?? 0);
        if (state.Gained.Count > 0) channels.PublishLease(key, "taken", request.Origin, state.Gained);
        // Read after the lease is taken: nobody else changes these parts from here on.
        return new LeaseAnswer(state.Held, state.Elsewhere, state.Expires, state.Handles, state.Gained.Count > 0 ? await CurrentVersionAsync(key, ct) : null);
    }

    private static IResult? InvalidLease(LeaseRequest request)
    {
        if (request.Origin is not { Length: > 0 and <= 64 }) return Problem(400, "lease.origin", "A lease names its tab in at most 64 characters.");
        if (request.Recipient is { Length: > 64 }) return Problem(400, "lease.recipient", "A lease goes to a tab of at most 64 characters.");
        if (request.For is not (null or "edit" or "command")) return Problem(400, "lease.for", "A part is asked for to edit it, or for a command.");
        if (request.Next is < 0 or > MaxHandle || request.End is < 0 or > MaxHandle || request.Seed is < 0 or > MaxHandle) return Problem(400, "lease.handles", "A handle is a positive number.");
        return InvalidParts(request.Parts);
    }

    /// <summary>The largest handle: what a JavaScript number holds exactly.</summary>
    private const long MaxHandle = (1L << 53) - 1;

    private static IResult? InvalidParts(List<string>? parts)
        => parts is null || (parts.Count is > 0 and <= DrawingLeases.MaxParts && parts.All(part => part is not null && DrawingLeases.PartName().IsMatch(part)))
            ? null
            : Problem(400, "lease.parts", $"A part's name is at most 16 small letters and digits, and there are 1 to {DrawingLeases.MaxParts} of them.");

    private const string LeaseHeldMessage = "The drawing is open for editing in another tab or on another device.";

    /// <summary>The head records a save changes, chunk by chunk, splitting the chunks deeper when one outgrows the split size.</summary>
    private async Task SaveHeadRecordsAsync(ISparkSession s, string key, DrawingContent content, Dictionary<string, Dictionary<string, JsonElement?>> changes, CancellationToken ct)
    {
        var generation = content.Generation;
        var stored = await s.LoadAsync<DrawingChunk>(changes.Keys.Select(k => ChunkId(key, generation, k)), ct);
        var merged = changes.ToDictionary(c => c.Key, c => Merge(stored[ChunkId(key, generation, c.Key)]?.Json, c.Value));

        if (content.ChunkDepth < MaxChunkDepth && merged.Values.Any(m => m.Json.Length > Q.ChunkSplitBytes))
        {
            await SplitDeeperAsync(s, key, content, merged, ct);
            return;
        }
        // The totals move by what each touched chunk gained or lost; the others are not read.
        foreach (var (chunkKey, chunk) in merged)
        {
            var existing = stored[ChunkId(key, generation, chunkKey)];
            content.HeadRecords += chunk.Count - (existing?.Count ?? 0);
            content.Bytes += (chunk.Count == 0 ? 0 : chunk.Json.Length) - (existing?.Json.Length ?? 0);
            if (chunk.Count == 0)
            {
                if (existing is not null) s.Delete(existing);
            }
            else if (existing is null)
            {
                var id = ChunkId(key, generation, chunkKey);
                await s.StoreAsync(new DrawingChunk { Id = id, DrawingId = content.DrawingId, Generation = generation, Key = chunkKey, Count = chunk.Count, Json = chunk.Json }, id, ct);
            }
            else
            {
                existing.Count = chunk.Count;
                existing.Json = chunk.Json;
            }
        }
    }

    /// <summary>
    /// Moves every head record one level deeper, or more, until each chunk is under the split size or the depth is the
    /// deepest, and recounts the totals: the chunks this save changed come from <paramref name="merged"/>, the others from
    /// the database. Only a depth of 1 or 2 splits, so this reads at most 256 chunks of the head's depth.
    /// </summary>
    private async Task SplitDeeperAsync(ISparkSession s, string key, DrawingContent content, Dictionary<string, (string Json, long Count)> merged, CancellationToken ct)
    {
        var generation = content.Generation;
        var all = await s.LoadStartingWithAsync<DrawingChunk>(ChunkPrefix(key, generation), pageSize: 4096, cancellationToken: ct);
        var current = all.Where(c => c.Key.Length == content.ChunkDepth).ToList();
        // A chunk of another depth is no part of the head; one whose key a new chunk takes is written over.
        var others = all.Where(c => c.Key.Length != content.ChunkDepth).ToDictionary(c => c.Key, StringComparer.Ordinal);
        var documents = merged.Values.Select(m => m.Json)
            .Concat(current.Where(c => !merged.ContainsKey(c.Key)).Select(c => c.Json))
            .Select(json => JsonDocument.Parse(json))
            .ToList();
        try
        {
            IEnumerable<JsonProperty> All() => documents.SelectMany(d => d.RootElement.EnumerateObject());
            var depth = content.ChunkDepth;
            Dictionary<string, (string Json, long Count)> chunks;
            do chunks = Split(All(), ++depth);
            while (depth < MaxChunkDepth && chunks.Values.Any(c => c.Json.Length > Q.ChunkSplitBytes));

            // The keys of different depths differ in length, so no new chunk reuses an old chunk's id.
            foreach (var old in current)
                s.Delete(old);
            foreach (var (chunkKey, chunk) in chunks)
            {
                if (others.TryGetValue(chunkKey, out var existing))
                {
                    existing.Count = chunk.Count;
                    existing.Json = chunk.Json;
                    continue;
                }
                var id = ChunkId(key, generation, chunkKey);
                await s.StoreAsync(new DrawingChunk { Id = id, DrawingId = content.DrawingId, Generation = generation, Key = chunkKey, Count = chunk.Count, Json = chunk.Json }, id, ct);
            }
            content.ChunkDepth = depth;
            content.HeadRecords = chunks.Values.Sum(c => c.Count);
            content.Bytes += chunks.Values.Sum(c => (long)c.Json.Length) - current.Sum(c => (long)c.Json.Length);
        }
        finally
        {
            foreach (var document in documents) document.Dispose();
        }
    }

    /// <summary>
    /// The cells a save touches (D33, saves by cell): each one's records merged as they stream and gzip'd again, its
    /// version raised, and its entity count and box as the editor states them. A cell left with no records goes; a cell
    /// an operation names that doesn't exist yet is made. The gzip'd streams stay open until the transaction is saved.
    /// </summary>
    private async Task<IResult?> SaveCellsAsync(ISparkSession s, string key, DrawingContent content, Dictionary<string, Dictionary<string, JsonElement?>> changes,
        List<DrawingCellState> states, long version, List<Stream> streams, CancellationToken ct)
    {
        var names = changes.Keys.Concat(states.Select(state => state.Cell!)).Distinct(StringComparer.Ordinal).ToList();
        var ids = names.ToDictionary(name => name, name => CellId(key, content.Generation, name), StringComparer.Ordinal);
        var loaded = await s.LoadAsync<DrawingCell>(ids.Values, ct);
        var cells = ids.ToDictionary(pair => pair.Key, pair => loaded.GetValueOrDefault(pair.Value), StringComparer.Ordinal);
        var gone = new HashSet<string>(StringComparer.Ordinal);

        foreach (var (name, cellChanges) in changes)
        {
            var id = ids[name];
            var cell = cells[name];
            MemoryStream gzip;
            long records, bytes;
            try
            {
                if (cell is null)
                {
                    (gzip, records, bytes) = await CellRecords.MergeAsync(null, cellChanges, Q.MaxCellBytes, ct);
                }
                else
                {
                    // Outside the session, so a save that touches many cells stays within its request budget.
                    await using var stored = await files.OpenReadAsync(files.EntityKey(id, DrawingCell.RecordsAttachment), ct);
                    (gzip, records, bytes) = await CellRecords.MergeAsync(stored, cellChanges, Q.MaxCellBytes, ct);
                }
            }
            catch (CellRecords.InvalidCellException invalid)
            {
                return Problem(413, "content.cell", invalid.Message);
            }
            streams.Add(gzip);

            if (records == 0)
            {
                if (cell is not null)
                {
                    s.Delete(cell);
                    content.Cells--;
                    content.Bytes -= cell.GzipBytes;
                }
                gone.Add(name);
                continue;
            }
            if (cell is null)
            {
                cell = new DrawingCell { Id = id, DrawingId = content.DrawingId, Generation = content.Generation, Cell = name };
                await s.StoreAsync(cell, id, ct);
                cells[name] = cell;
                content.Cells++;
            }
            else
            {
                content.Bytes -= cell.GzipBytes;
            }
            cell.Records = records;
            cell.Bytes = bytes;
            cell.GzipBytes = gzip.Length;
            cell.Version = version;
            content.Bytes += cell.GzipBytes;
            await entityFiles.StoreAsync(s, id, DrawingCell.RecordsAttachment, gzip, "application/gzip", ct);
        }

        foreach (var state in states)
        {
            if (gone.Contains(state.Cell!)) continue;
            if (cells[state.Cell!] is not { } cell) return Problem(400, "cells.unknown", $"The drawing has no cell {state.Cell}.");
            if (state.Entities is { } entities) cell.Entities = entities;
            if (state.Primitives is { } primitives) cell.Primitives = primitives;
            if (state.Box is { } box) cell.Box = box.Length == 0 ? null : box;
            cell.Version = version;
        }
        return null;
    }

    /// <summary>Writes <paramref name="json"/>'s records with <paramref name="changes"/> applied, copying the others as they are.</summary>
    internal static (string Json, long Count) Merge(string? json, IReadOnlyDictionary<string, JsonElement?> changes)
    {
        var pending = new Dictionary<string, JsonElement?>(changes);
        var buffer = new ArrayBufferWriter<byte>(json?.Length + 256 ?? 256);
        var count = 0L;
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            if (json is not null)
            {
                using var document = JsonDocument.Parse(json);
                foreach (var record in document.RootElement.EnumerateObject())
                {
                    if (!pending.Remove(record.Name, out var change)) record.WriteTo(writer);
                    else if (change is { } value)
                    {
                        writer.WritePropertyName(record.Name);
                        value.WriteTo(writer);
                    }
                    else continue;
                    count++;
                }
            }
            foreach (var (handle, change) in pending)
            {
                if (change is not { } value) continue;
                writer.WritePropertyName(handle);
                value.WriteTo(writer);
                count++;
            }
            writer.WriteEndObject();
        }
        return (System.Text.Encoding.UTF8.GetString(buffer.WrittenSpan), count);
    }

    /// <summary>Groups records by their chunk at <paramref name="depth"/>, each group as one JSON object.</summary>
    internal static Dictionary<string, (string Json, long Count)> Split(IEnumerable<JsonProperty> records, int depth)
    {
        var writers = new Dictionary<string, (ArrayBufferWriter<byte> Buffer, Utf8JsonWriter Writer, long Count)>();
        foreach (var record in records)
        {
            var chunkKey = ChunkKeyOf(record.Name, depth);
            if (!writers.TryGetValue(chunkKey, out var w))
            {
                var buffer = new ArrayBufferWriter<byte>();
                var writer = new Utf8JsonWriter(buffer);
                writer.WriteStartObject();
                w = (buffer, writer, 0);
            }
            record.WriteTo(w.Writer);
            writers[chunkKey] = (w.Buffer, w.Writer, w.Count + 1);
        }
        var result = new Dictionary<string, (string Json, long Count)>();
        foreach (var (chunkKey, w) in writers)
        {
            w.Writer.WriteEndObject();
            w.Writer.Flush();
            result[chunkKey] = (System.Text.Encoding.UTF8.GetString(w.Buffer.WrittenSpan), w.Count);
            w.Writer.Dispose();
        }
        return result;
    }

    private IResult? Validate(DrawingOp op)
    {
        if (op.Cell is { } cell && !CellName().IsMatch(cell)) return Problem(400, "ops.cell", "A cell is named {owner}:{level}:{ix}:{iy} or pack:{n}.");
        switch (op.Op)
        {
            case "upsert":
                if (op.Handle is null || !Handle().IsMatch(op.Handle)) return Problem(400, "ops.handle", "A record's handle is upper-case hex.");
                if (op.Value is not { ValueKind: JsonValueKind.Object }) return Problem(400, "ops.value", "An upsert needs the record as an object.");
                return null;
            case "delete":
                return op.Handle is not null && Handle().IsMatch(op.Handle) ? null : Problem(400, "ops.handle", "A record's handle is upper-case hex.");
            case "head":
                return op.Value is { ValueKind: JsonValueKind.Object } ? null : Problem(400, "ops.value", "The head is an object.");
            default:
                return Problem(400, "ops.op", "Each change is upsert, delete or head.");
        }
    }

    private IResult? Validate(DrawingCellState state)
    {
        if (state.Cell is null || !CellName().IsMatch(state.Cell)) return Problem(400, "cells.cell", "A cell is named {owner}:{level}:{ix}:{iy} or pack:{n}.");
        if (state.Entities is < 0) return Problem(400, "cells.entities", "A cell's entity count is a number of entities.");
        if (state.Primitives is < 0) return Problem(400, "cells.primitives", "A cell's primitives are a count.");
        if (state.Box is { Length: > 0 } box && !IsBox(box)) return Problem(400, "cells.box", "A cell's box is [minX, minY, maxX, maxY], or empty.");
        return null;
    }

    /// <summary>Four finite numbers, each minimum at most its maximum.</summary>
    internal static bool IsBox(double[] box)
        => box.Length == 4 && box.All(double.IsFinite) && box[0] <= box[2] && box[1] <= box[3];

    // ---------------------------------------------------------------- helpers

    /// <summary>
    /// A drawing the caller may EDIT (every write path: save, rename, delete, lease, import, snapshot, files). The rule is
    /// <see cref="MercatorAccess"/>'s (D18); the name stays for the callers that ask "is it theirs".
    /// </summary>
    internal Task<(Drawing? Drawing, IResult? Error)> LoadOwnedAsync(string key, CancellationToken ct)
        => access.LoadEditableAsync(key, ct);

    /// <summary>A drawing the caller may READ (open, cells, rasters, files, tiles): <see cref="MercatorAccess.LoadReadableAsync"/>.</summary>
    internal Task<(Drawing? Drawing, IResult? Error)> LoadReadableAsync(string key, CancellationToken ct)
        => access.LoadReadableAsync(key, ct);

    private async Task<long> CurrentVersionAsync(string key, CancellationToken ct)
    {
        // A fresh session after a lost write: the winner's version, not the one the losing session loaded.
        using var fresh = store.OpenSession();
        return (await fresh.LoadAsync<DrawingContent>(ContentId(key), ct))?.Version ?? 1;
    }

    /// <summary>
    /// The content of a drawing nothing has saved or imported yet: version 1, the empty generation and an empty head. A
    /// drawing is made without one (this API's create, Spark's New); its first save or import stores it.
    /// </summary>
    internal static DrawingContent EmptyContent(Drawing drawing, string key) => new() { Id = ContentId(key), DrawingId = drawing.Id!, Version = 1, Bytes = 2 };

    /// <summary>
    /// Stores <see cref="EmptyContent"/> in <paramref name="s"/> for the save to fill. Under the session's optimistic
    /// concurrency it is stored as new, so two first saves at once conflict (409) instead of one overwriting the other.
    /// </summary>
    internal static async Task<DrawingContent> StoreEmptyContentAsync(ISparkSession s, Drawing drawing, string key, CancellationToken ct)
    {
        var content = EmptyContent(drawing, key);
        await s.StoreAsync(content, content.Id!, ct);
        return content;
    }

    /// <summary>
    /// What <paramref name="ownerId"/>'s drawings and their snapshots' frozen content store (§5.44): one row of
    /// <see cref="Storage_ByOwner"/>. <paramref name="fresh"/> waits for the index, so a save a moment ago counts; a
    /// quota's refusal asks for it, as the drawing count does.
    /// </summary>
    internal async Task<long> StorageBytesAsync(string ownerId, CancellationToken ct, bool fresh = false)
    {
        var query = fresh ? session.Query<StorageByOwner, Storage_ByOwner>(IndexWait) : session.Query<StorageByOwner, Storage_ByOwner>();
        var row = await session.FirstOrDefaultAsync(query.Where(r => r.OwnerId == ownerId), ct);
        return row?.Bytes ?? 0;
    }

    /// <summary>
    /// The drawing as it is stored now, after a session of its own wrote it: a relational store refuses a write on the row as
    /// this session read it before. Null when it is gone.
    /// </summary>
    internal async Task<Drawing?> ReloadAsync(Drawing drawing, CancellationToken ct)
    {
        session.Evict(drawing);
        return await session.LoadAsync<Drawing>(drawing.Id!, ct);
    }

    /// <summary>
    /// The drawing changed now, by the caller; with <paramref name="entities"/>, its entities did (<see cref="Drawing.EntitiesModifiedAt"/>,
    /// what a link to it compares with).
    /// </summary>
    internal void Touch(Drawing drawing, bool entities = false)
    {
        drawing.ModifiedAt = DateTimeOffset.UtcNow;
        drawing.ModifiedBy = access.UserId;
        if (entities) drawing.EntitiesModifiedAt = drawing.ModifiedAt;
    }

    private static string CleanName(string? name)
        => string.IsNullOrWhiteSpace(name) ? "Untitled" : name.Trim()[..Math.Min(name.Trim().Length, 200)];

    internal object Usage(Drawing drawing, long storageBytes, long maxStorageBytes) => new
    {
        entityCount = drawing.EntityCount,
        contentBytes = drawing.ContentBytes,
        storageBytes,
        maxStorageBytes,
        maxDrawings = Q.MaxDrawings,
        maxOpsPerSave = Q.MaxOpsPerSave,
    };

    internal static IResult VersionConflict(long current)
        => TypedResults.Json(new { code = "content.version", message = "The drawing changed elsewhere (another tab?). Reload to continue.", version = current }, statusCode: 409);

    internal static IResult Problem(int status, string code, string message)
        => TypedResults.Json(new { code, message }, statusCode: status);

    // Names only the kinds every user has: a PCB kind the caller lacks the right of answers this way too (PCB PRD D25).
    internal static IResult UnknownKind() => Problem(400, "drawing.kind", "The kind is Drawing or StyleDrawing.");

    /// <summary>
    /// Whether a write may go ahead that leaves <paramref name="ownerId"/> storing <paramref name="storedAfter"/> bytes and adds
    /// <paramref name="adding"/> to the server's disk (docs/mercator_field_notes_PRD.md D54): null when it may, else the refusal. Nothing that
    /// adds may leave the disk with less than <see cref="MercatorQuotas.MinFreeDiskBytes"/>, whose account it is; the storage limit holds for
    /// every account but those <see cref="MercatorQuotas.UnlimitedStorageAccounts"/> names.
    /// </summary>
    internal async Task<MercatorRefusal?> RoomRefusalAsync(string ownerId, long storedAfter, long adding, CancellationToken ct)
    {
        if (adding > 0 && Q.MinFreeDiskBytes > 0 && FreeDiskBytes() - adding < Q.MinFreeDiskBytes) return DiskRefusal;
        return storedAfter > await MaxStorageBytesAsync(ownerId, ct) ? StorageRefusal : null;
    }

    /// <summary>The storage limit of <paramref name="ownerId"/>: none (<see cref="long.MaxValue"/>) for an account named by its id or e-mail address (D54).</summary>
    internal async Task<long> MaxStorageBytesAsync(string ownerId, CancellationToken ct)
    {
        if (unlimited.TryGetValue(ownerId, out var known)) return known ? long.MaxValue : Q.MaxStorageBytes;
        var named = Q.UnlimitedStorageAccounts;
        var isNamed = named.Contains(ownerId, StringComparer.OrdinalIgnoreCase);
        if (!isNamed && named.Any(n => n.Contains('@')) && services.GetService<UserManager<SparkUser>>() is { } users)
            isNamed = (await users.FindByIdAsync(ownerId))?.Email is { } email && named.Contains(email, StringComparer.OrdinalIgnoreCase);
        unlimited[ownerId] = isNamed;
        return isNamed ? long.MaxValue : Q.MaxStorageBytes;
    }

    private readonly Dictionary<string, bool> unlimited = new(StringComparer.Ordinal);

    /// <summary>
    /// The limit a meter shows <paramref name="ownerId"/>, who stores <paramref name="storageBytes"/>: the storage limit, or for an account
    /// without one what the disk leaves above its floor (D54), so the meter tells how much more fits.
    /// </summary>
    internal async Task<long> ShownMaxStorageBytesAsync(string ownerId, long storageBytes, CancellationToken ct)
    {
        var max = await MaxStorageBytesAsync(ownerId, ct);
        return max != long.MaxValue ? max : storageBytes + Math.Max(0, Math.Min(FreeDiskBytes(), long.MaxValue / 2) - Q.MinFreeDiskBytes);
    }

    private long FreeDiskBytes() => disk.FreeBytes(Q.DiskPath is { Length: > 0 } path ? path : AppContext.BaseDirectory);

    internal MercatorRefusal DiskRefusal
        => new(507, "storage.disk", "The server is short of disk space, so it takes nothing new for now. Try again later.");

    internal MercatorRefusal StorageRefusal
        => new(413, "quota.storage", $"Your drawings may use at most {Q.MaxStorageBytes / (1024 * 1024)} MB together. Delete something first.", Q.MaxStorageBytes / (1024 * 1024));

    internal IResult StorageQuota() => StorageRefusal.ToResult();
}
