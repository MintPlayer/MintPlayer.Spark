using System.Text.Json;
using Mercator.Entities;
using Mercator.LookupReferences;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>One document of a project, as the page names it: its type (<c>drawing</c>, <c>component</c>, <c>codeLibrary</c> or <c>pointCloud</c>) and its id.</summary>
public sealed record ProjectDocument(string? Type, string? Id);

/// <summary>A change to a project's members (docs/mercator_pcb_PRD.md D21): the documents to add, and the ones to take out. Nothing is deleted.</summary>
public sealed record ProjectMembersRequest(List<ProjectDocument>? Add, List<ProjectDocument>? Remove);

/// <summary>
/// A link of a drawing as the page shows it: what it copies from, and how it stands. <see cref="State"/> is <c>upToDate</c>, <c>updatesWaiting</c> (the source was
/// modified after the copy), <c>frozen</c> or <c>unavailable</c> (the source is gone).
/// </summary>
public sealed record ProjectLink(
    string HolderId,
    string HolderKey,
    string HolderName,
    string? SourceId,
    string? SourceKey,
    string? SourceName,
    bool SourceInProject,
    string Kind,
    int? Board,
    DateTimeOffset SourceModified,
    DateTimeOffset? CurrentModified,
    bool Frozen,
    bool UpdatesWaiting,
    int Conflicts,
    string State);

/// <summary>Where one thing stands in the project's 3D view, in millimetres and degrees (docs/mercator_multi_board_PRD.md D36).</summary>
public sealed record ProjectPlaceState(string? Unit, double X, double Y, double Z = 0, double Turn = 0);

/// <summary>Things that the user moved in the project's 3D view.</summary>
public sealed record ProjectPlacesRequest(List<ProjectPlaceState>? Places);

/// <summary>The point that lies at 0 in the project's 3D view, in metres (docs/mercator_3d_views_PRD.md D27).</summary>
public sealed record ProjectOriginState(string? Crs, double X, double Y, double Z);

/// <summary>That point for a project that has none, or for one whose point is in the system <paramref name="Replaces"/>.</summary>
public sealed record ProjectOriginRequest(ProjectOriginState? Origin, string? Replaces = null);

/// <summary>A drawing to put in the projects of another (docs/mercator_command_ui_PRD.md D56): both by id.</summary>
public sealed record ProjectBesideRequest(string? Drawing, string? Beside);

/// <summary>
/// A user's projects (docs/mercator_pcb_PRD.md D21, D24, §5.8 J1, J3): the quota, the rules of the members, and what the project
/// page reads. The server reads a drawing's metadata only (D32): its name, kind, modified time and <see cref="Drawing.Links"/>.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class ProjectService
{
    /// <summary>The most documents one project lists.</summary>
    public const int MaxMembers = 500;

    public const string DrawingType = "drawing";
    public const string ComponentType = "component";
    public const string CodeLibraryType = "codeLibrary";
    public const string PointCloudType = "pointCloud";

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IPermissionService permissions;

    /// <summary>Why <paramref name="userId"/> may not make another project, or null while one more fits (D24).</summary>
    public async Task<MercatorRefusal?> NewProjectRefusalAsync(string userId, CancellationToken ct)
    {
        // Not stale: a project made a moment ago must count, as for the drawing quota.
        var count = await session.CountAsync(session.Query<Project>(DrawingService.IndexWait).Where(p => p.CreatedBy == userId), ct);
        var max = quotas.Value.MaxProjects;
        return count >= max
            ? new MercatorRefusal(409, "quota.projects", $"You have {count} projects, the most allowed is {max}. Delete one first.", count, max)
            : null;
    }

    /// <summary>A user's projects, for the account's deletion and its personal data export.</summary>
    internal static Task<List<Project>> OfAsync(ISparkSession session, string ownerId, CancellationToken ct)
        => session.ToListAsync(session.Query<Project>(DrawingService.IndexWait).Where(p => p.CreatedBy == ownerId).OrderBy(p => p.Id).Take(1000), ct);

    // ---------------------------------------------------------------- the members' rules

    /// <summary>The id a member row names, or null for a row that names none or more than one.</summary>
    internal static (string Type, string Id)? Named(ProjectMember member)
    {
        var named = new List<(string, string)>();
        if (!string.IsNullOrWhiteSpace(member.Drawing)) named.Add((DrawingType, member.Drawing));
        if (!string.IsNullOrWhiteSpace(member.Component)) named.Add((ComponentType, member.Component));
        if (!string.IsNullOrWhiteSpace(member.CodeLibrary)) named.Add((CodeLibraryType, member.CodeLibrary));
        if (!string.IsNullOrWhiteSpace(member.PointCloud)) named.Add((PointCloudType, member.PointCloud));
        return named.Count == 1 ? named[0] : null;
    }

    private static ProjectMember RowOf(string type, string id) => type switch
    {
        DrawingType => new ProjectMember { Drawing = id },
        ComponentType => new ProjectMember { Component = id },
        PointCloudType => new ProjectMember { PointCloud = id },
        _ => new ProjectMember { CodeLibrary = id },
    };

    /// <summary>
    /// The rules of a project's members (D21, §5.8 J1): a row names one document, a document is listed once, there are at most
    /// <see cref="MaxMembers"/>, and every document is the caller's own. A row that was already in the project
    /// (<paramref name="previous"/>) may name a document that has been deleted since, which the page shows as no longer
    /// available; a new row must name one that exists.
    /// </summary>
    public async Task<MercatorRefusal?> CheckMembersAsync(IReadOnlyList<ProjectMember> members, IReadOnlyList<ProjectMember>? previous, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return new MercatorRefusal(401, "project.signIn", "Sign in to change a project.");
        if (members.Count > MaxMembers)
            return new MercatorRefusal(400, "project.members", $"A project lists at most {MaxMembers} documents.", MaxMembers);

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var named = new List<(string Type, string Id)>();
        foreach (var member in members)
        {
            if (Named(member) is not { } one)
                return new MercatorRefusal(400, "project.memberShape", "Each row names exactly one document.");
            if (!seen.Add(one.Id))
                return new MercatorRefusal(400, "project.memberTwice", "A document is listed once in a project.");
            named.Add(one);
        }

        var before = new HashSet<string>(
            (previous ?? []).Select(Named).OfType<(string Type, string Id)>().Select(n => n.Id),
            StringComparer.OrdinalIgnoreCase);
        var loaded = await LoadAsync(named, ct);
        foreach (var (type, id) in named)
        {
            if (!loaded.TryGetValue(id, out var owner))
            {
                if (before.Contains(id)) continue;
                return new MercatorRefusal(400, "project.memberMissing", "That document does not exist.");
            }
            if (!string.Equals(owner.Owner, userId, StringComparison.Ordinal) || owner.Starter)
                return new MercatorRefusal(400, "project.memberNotYours", "A project lists your own documents only.");
        }
        return null;
    }

    private sealed record Loaded(string? Owner, bool Starter);

    /// <summary>The owner of each named document that exists, by id (ignoring case). The starter drawing is nobody's.</summary>
    private async Task<Dictionary<string, Loaded>> LoadAsync(IEnumerable<(string Type, string Id)> named, CancellationToken ct)
    {
        var found = new Dictionary<string, Loaded>(StringComparer.OrdinalIgnoreCase);
        var list = named.ToList();
        async Task Each<T>(string type, Func<T, (string? Id, Loaded Owner)> read) where T : class
        {
            var ids = list.Where(n => n.Type == type).Select(n => n.Id).ToList();
            if (ids.Count == 0) return;
            var documents = await session.LoadAsync<T>(ids, ct);
            foreach (var document in documents.Values)
            {
                if (document is null) continue;
                var (id, owner) = read(document);
                if (id is not null) found[id] = owner;
            }
        }
        await Each<Drawing>(DrawingType, d => (d.Id, new Loaded(d.CreatedBy, !MercatorAccess.CanEdit(d, d.CreatedBy))));
        await Each<PcbComponent>(ComponentType, c => (c.Id, new Loaded(c.CreatedBy, false)));
        await Each<CodeLibrary>(CodeLibraryType, l => (l.Id, new Loaded(l.CreatedBy, false)));
        await Each<PointCloud>(PointCloudType, c => (c.Id, new Loaded(c.CreatedBy, false)));
        return found;
    }

    // ---------------------------------------------------------------- the page's endpoints

    internal async Task<Project?> LoadOwnProjectAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId || !Guid.TryParse(key, out _)) return null;
        var project = await session.LoadAsync<Project>($"Projects/{key.ToLowerInvariant()}", ct);
        return project is not null && project.CreatedBy == userId ? project : null;
    }

    internal static string KeyOfId(string id) => id[(id.IndexOf('/') + 1)..];

    private static string KindName(EMercatorDrawingKind kind) => JsonNamingPolicy.CamelCase.ConvertName(kind.ToString());

    /// <summary>
    /// <c>GET /api/mercator/projects/{key}</c>: what the project page shows (D21, §5.8 J3). The members by their kind, each with
    /// its name and modified time or marked unavailable, and the links the member drawings hold with their state: up to date,
    /// updates waiting (the source was modified after the copy), frozen, or unavailable (the source is gone).
    /// </summary>
    public async Task<IResult> OverviewAsync(string key, CancellationToken ct)
    {
        if (access.UserId is null) return TypedResults.Unauthorized();
        if (await LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();
        var userId = access.UserId;

        var named = project.Members.Select(Named).OfType<(string Type, string Id)>().ToList();
        async Task<Dictionary<string, T>> Many<T>(string type, Func<T, string> idOf) where T : class
        {
            var ids = named.Where(n => n.Type == type).Select(n => n.Id).ToList();
            var result = new Dictionary<string, T>(StringComparer.OrdinalIgnoreCase);
            if (ids.Count == 0) return result;
            foreach (var document in (await session.LoadAsync<T>(ids, ct)).Values)
                if (document is not null) result[idOf(document)] = document;
            return result;
        }
        var drawings = await Many<Drawing>(DrawingType, d => d.Id!);
        var components = await Many<PcbComponent>(ComponentType, c => c.Id!);
        var libraries = await Many<CodeLibrary>(CodeLibraryType, l => l.Id!);
        var clouds = await Many<PointCloud>(PointCloudType, c => c.Id!);

        var members = new List<object>();
        foreach (var (type, id) in named)
        {
            switch (type)
            {
                case DrawingType when drawings.TryGetValue(id, out var d) && d.CreatedBy == userId:
                    members.Add(new { type, kind = KindName(d.Kind), id = d.Id, key = KeyOfId(d.Id!), name = d.Name, modified = d.ModifiedAt, available = true, design = DesignOf(d) });
                    break;
                case ComponentType when components.TryGetValue(id, out var c) && c.CreatedBy == userId:
                    members.Add(new { type, kind = "component", id = c.Id, key = KeyOfId(c.Id!), name = c.Name, modified = c.ModifiedAt, available = true });
                    break;
                case CodeLibraryType when libraries.TryGetValue(id, out var l) && l.CreatedBy == userId:
                    members.Add(new { type, kind = "codeLibrary", id = l.Id, key = KeyOfId(l.Id!), name = l.Name, modified = l.ModifiedAt, available = true });
                    break;
                case PointCloudType when clouds.TryGetValue(id, out var c) && c.CreatedBy == userId:
                    members.Add(new { type, kind = "pointCloud", id = c.Id, key = KeyOfId(c.Id!), name = c.Name, modified = c.ModifiedAt, available = true, cloud = PointCloudService.StateOf(c) });
                    break;
                default:
                    members.Add(new { type, kind = type, id, key = KeyOfId(id), name = (string?)null, modified = (DateTimeOffset?)null, available = false });
                    break;
            }
        }

        var links = await LinksAsync([.. drawings.Values.Where(d => d.CreatedBy == userId)], userId, drawings.ContainsKey, ct);
        var places = project.Places.Select(p => new ProjectPlaceState(p.Unit, p.X, p.Y, p.Z, p.Turn)).ToList();
        return TypedResults.Ok(new { id = project.Id, key, name = project.Name, description = project.Description, members, links, places, origin = StateOf(project.Origin) });
    }

    private static ProjectOriginState? StateOf(ProjectOrigin? origin) => origin is null ? null : new(origin.Crs, origin.X, origin.Y, origin.Z);

    /// <summary>The links these drawings hold, with their state: the sources are read for their name and modified time only.</summary>
    private async Task<List<ProjectLink>> LinksAsync(IReadOnlyCollection<Drawing> holders, string userId, Func<string, bool> inProject, CancellationToken ct)
    {
        var held = holders.SelectMany(d => d.Links.Select(link => (Holder: d, Link: link))).ToList();
        var sources = holders.ToDictionary(d => d.Id!, StringComparer.OrdinalIgnoreCase);
        var unread = held.Select(h => h.Link.SourceId).OfType<string>().Where(id => !sources.ContainsKey(id)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (unread.Count > 0)
            foreach (var source in (await session.LoadAsync<Drawing>(unread, ct)).Values)
                if (source is not null && MercatorAccess.CanEdit(source, userId)) sources[source.Id!] = source;

        return [.. held.Select(h =>
        {
            var found = h.Link.SourceId is { } sid && sources.TryGetValue(sid, out var s) ? s : null;
            // The source's entities, not its last save (PCB PRD §5.8, the settle rule): a link's own bookkeeping changes nothing a copy shows.
            var current = found?.EntitiesModifiedAt ?? found?.ModifiedAt;
            var waiting = current is not null && current > h.Link.SourceModified;
            return new ProjectLink(
                h.Holder.Id!,
                KeyOfId(h.Holder.Id!),
                h.Holder.Name,
                h.Link.SourceId,
                h.Link.SourceId is { } id ? KeyOfId(id) : null,
                found?.Name,
                h.Link.SourceId is { } mine && inProject(mine),
                h.Link.Kind,
                h.Link.Board,
                h.Link.SourceModified,
                current,
                h.Link.Frozen,
                waiting,
                h.Link.Conflicts,
                found is null ? "unavailable" : h.Link.Frozen ? "frozen" : waiting ? "updatesWaiting" : "upToDate");
        })];
    }

    /// <summary>What a PCB design holds, as its editor stated it (docs/mercator_multi_board_PRD.md D27); null for any other drawing.</summary>
    internal static DrawingDesignState? DesignOf(Drawing drawing) => drawing.Kind != EMercatorDrawingKind.PcbDesign ? null : new DrawingDesignState(
        [.. drawing.Boards.Select(b => new DrawingBoardState(b.Board, b.Name, b.Implementation, b.ImplementationName, b.Width, b.Height, b.Parts, b.Unplaced, b.Frozen, b.Waiting))],
        [.. drawing.Connections.Select(c => new DrawingConnectionState(c.Connection, c.Name, c.Cable, c.Pins, c.Signals, [.. c.Boards]))]);

    /// <summary>
    /// The documents whose change the project's page shows (D31): the project, its members, and the drawings these copy from. Null for a project
    /// that isn't the caller's.
    /// </summary>
    internal async Task<IReadOnlySet<string>?> DocumentsAsync(string key, CancellationToken ct)
    {
        if (await LoadOwnProjectAsync(key, ct) is not { } project) return null;
        var members = project.Members.Select(Named).OfType<(string Type, string Id)>().ToList();
        var drawings = members.Where(m => m.Type == DrawingType).Select(m => m.Id).ToList();
        var links = drawings.Count == 0 ? [] : (await session.LoadAsync<Drawing>(drawings, ct)).Values.OfType<Drawing>().Where(d => d.CreatedBy == access.UserId).SelectMany(d => d.Links);
        return new HashSet<string>([project.Id!, .. members.Select(m => m.Id), .. links.Select(l => l.SourceId).OfType<string>()], StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>The most drawings that are asked about at once (<see cref="AroundAsync"/>): a page of a list.</summary>
    public const int MaxAround = 100;

    /// <summary>The most drawings read to see which of them have a link with those.</summary>
    private const int MaxBeside = 1000;

    /// <summary>
    /// <c>GET /api/mercator/projects/around?drawings=key,key</c>, or <c>?kind=PcbDesign</c> for a whole list: where each of these drawings belongs
    /// (docs/mercator_multi_board_PRD.md D30), for the lists and the editor. That is the projects that list it, and the links between it and another drawing:
    /// its own, and those that the other drawings of these projects have with it. A drawing that isn't the caller's is left out, and of a list one that
    /// belongs nowhere.
    /// </summary>
    public async Task<IResult> AroundAsync(string? keys, string? kind, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var ids = (keys ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(k => Guid.TryParse(k, out var id) ? $"drawings/{id:D}" : null).OfType<string>().Distinct().ToList();
        if (ids.Count > MaxAround) return new MercatorRefusal(400, "project.around", $"At most {MaxAround} drawings are asked about at once.", MaxAround).ToResult();
        EMercatorDrawingKind? listed = null;
        if (!string.IsNullOrEmpty(kind))
        {
            if (!Enum.TryParse<EMercatorDrawingKind>(kind, ignoreCase: true, out var one) || !Enum.IsDefined(one))
                return new MercatorRefusal(400, "project.kind", "Unknown kind of drawing.").ToResult();
            if (!await PcbKinds.MayAsync(permissions, one, ct)) return TypedResults.Ok(new { drawings = Array.Empty<object>() });
            listed = one;
        }

        async Task<List<Drawing>> Own(IEnumerable<string> wanted)
        {
            var list = wanted.ToList();
            return list.Count == 0 ? [] : [.. (await session.LoadAsync<Drawing>(list, ct)).Values.OfType<Drawing>().Where(d => d.CreatedBy == userId)];
        }
        var asked = listed is { } of
            ? await Pages(session.Query<Drawing>(DrawingService.IndexWait).Where(MercatorAccess.StoredFor(userId)).Where(PcbKinds.CountedWith(of)), d => d.Id!, ct)
            : await Own(ids);
        if (asked.Count == 0) return TypedResults.Ok(new { drawings = Array.Empty<object>() });
        var here = new HashSet<string>(asked.Select(d => d.Id!), StringComparer.OrdinalIgnoreCase);
        var projects = (await Pages(session.Query<Project>(DrawingService.IndexWait).Where(p => p.CreatedBy == userId), p => p.Id!, ct))
            .Select(p => (Project: p, Drawings: p.Members.Select(m => m.Drawing).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase)))
            .Where(p => p.Drawings.Overlaps(here)).OrderBy(p => p.Project.Name, StringComparer.CurrentCultureIgnoreCase).ToList();
        var beside = await Own(projects.SelectMany(p => p.Drawings).Where(id => !here.Contains(id)).Distinct(StringComparer.OrdinalIgnoreCase).Take(MaxBeside));
        // Of the drawings beside these, only the links with one of these count, and only their sources are read.
        List<Drawing> holders = [.. asked, .. beside.Where(d => d.Links.Any(l => l.SourceId is { } source && here.Contains(source)))];
        var links = await LinksAsync(holders, userId, _ => true, ct);

        static bool Same(string? a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
        var rows = asked.Select(d => new
        {
            key = KeyOfId(d.Id!),
            projects = projects.Where(p => p.Drawings.Contains(d.Id!)).Select(p => new { key = KeyOfId(p.Project.Id!), name = p.Project.Name }).ToList(),
            links = links.Where(l => Same(l.HolderId, d.Id) || Same(l.SourceId, d.Id)).ToList(),
        });
        return TypedResults.Ok(new { drawings = rows.Where(row => listed is null || row.projects.Count + row.links.Count > 0) });
    }

    /// <summary>
    /// <c>GET /api/mercator/projects/{key}/candidates?type=…&amp;kind=…</c>: the caller's documents of one type (and one drawing
    /// kind) that the project does not list yet, by name, for the "Add" picker (D21). A PCB kind the caller has no right to is
    /// empty, as its list is (D25).
    /// </summary>
    public async Task<IResult> CandidatesAsync(string key, string? type, string? kind, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (await LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();
        var listed = new HashSet<string>(project.Members.Select(Named).OfType<(string Type, string Id)>().Select(n => n.Id), StringComparer.OrdinalIgnoreCase);
        var rows = new List<(string Id, string Name, string Kind)>();
        switch (type)
        {
            case DrawingType:
                if (!Enum.TryParse<EMercatorDrawingKind>(kind, ignoreCase: true, out var drawingKind) || !Enum.IsDefined(drawingKind))
                    return new MercatorRefusal(400, "project.kind", "Unknown kind of drawing.").ToResult();
                if (!await PcbKinds.MayAsync(permissions, drawingKind, ct)) break;
                foreach (var d in await Pages(session.Query<Drawing>(DrawingService.IndexWait).Where(MercatorAccess.StoredFor(userId)).Where(PcbKinds.CountedWith(drawingKind)), d => d.Id!, ct))
                    if (d.Kind == drawingKind) rows.Add((d.Id!, d.Name, KindName(d.Kind)));
                break;
            case ComponentType:
                foreach (var c in await Pages(session.Query<PcbComponent>(DrawingService.IndexWait).Where(c => c.CreatedBy == userId), c => c.Id!, ct))
                    rows.Add((c.Id!, c.Name, "component"));
                break;
            case CodeLibraryType:
                foreach (var l in await Pages(session.Query<CodeLibrary>(DrawingService.IndexWait).Where(l => l.CreatedBy == userId), l => l.Id!, ct))
                    rows.Add((l.Id!, l.Name, "codeLibrary"));
                break;
            case PointCloudType:
                foreach (var c in await PointCloudService.OfAsync(session, userId, ct)) rows.Add((c.Id!, c.Name, "pointCloud"));
                break;
            default:
                return new MercatorRefusal(400, "project.kind", "Unknown kind of document.").ToResult();
        }
        return TypedResults.Ok(new
        {
            documents = rows.Where(r => !listed.Contains(r.Id)).OrderBy(r => r.Name, StringComparer.CurrentCultureIgnoreCase)
                .Select(r => new { type, kind = r.Kind, id = r.Id, key = KeyOfId(r.Id), name = r.Name }),
        });
    }

    /// <summary>Every document of a query, a page of 1,000 at a time (a user may have thousands of parts, D24), by id.</summary>
    private async Task<List<T>> Pages<T>(IQueryable<T> query, System.Linq.Expressions.Expression<Func<T, string>> order, CancellationToken ct)
    {
        var all = new List<T>();
        while (true)
        {
            var page = await session.ToListAsync(query.OrderBy(order).Skip(all.Count).Take(1000), ct);
            all.AddRange(page);
            if (page.Count < 1000) return all;
        }
    }

    /// <summary>
    /// <c>POST /api/mercator/projects/{key}/members</c>: adds documents to the project and takes others out (D21). Removing deletes
    /// nothing. The same rules as a save of the project (<see cref="CheckMembersAsync"/>).
    /// </summary>
    public async Task<IResult> ChangeMembersAsync(string key, ProjectMembersRequest request, CancellationToken ct)
    {
        if (access.UserId is null) return TypedResults.Unauthorized();
        if (await LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();

        static bool Valid(ProjectDocument d) => d.Type is DrawingType or ComponentType or CodeLibraryType or PointCloudType && !string.IsNullOrWhiteSpace(d.Id);
        var remove = request.Remove ?? [];
        var add = request.Add ?? [];
        if (remove.Concat(add).Any(d => !Valid(d)))
            return new MercatorRefusal(400, "project.memberShape", "Each row names exactly one document.").ToResult();

        var previous = project.Members;
        var members = previous
            .Where(m => Named(m) is not { } n || !remove.Any(r => r.Type == n.Type && string.Equals(r.Id, n.Id, StringComparison.OrdinalIgnoreCase)))
            .ToList();
        foreach (var d in add)
        {
            // A document already listed stays listed once: adding it again is no change.
            if (members.Any(m => Named(m) is { } n && string.Equals(n.Id, d.Id, StringComparison.OrdinalIgnoreCase))) continue;
            // Lower case, as every store keeps an id (a relational one keeps a reference so), so a member reads the same on each.
            members.Add(RowOf(d.Type!, d.Id!.ToLowerInvariant()));
        }
        if (await CheckMembersAsync(members, previous, ct) is { } refusal) return refusal.ToResult();

        project.Members = members;
        project.ModifiedAt = DateTimeOffset.UtcNow;
        project.ModifiedBy = access.UserId;
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { members = members.Count });
    }

    /// <summary>The most things a project's 3D view remembers the place of: what was moved longest ago goes first.</summary>
    public const int MaxPlaces = 200;

    /// <summary>The longest name of a thing in the 3D view: a drawing's key and a board's number.</summary>
    private const int MaxUnit = 60;

    /// <summary>How far from the middle a thing may stand, in millimetres: 100 km, since a survey can be all round it.</summary>
    private const double Farthest = 100_000_000;

    /// <summary>
    /// <c>POST /api/mercator/projects/{key}/places</c>: where things stand in the project's 3D view (docs/mercator_multi_board_PRD.md D36), as the user
    /// left them. What isn't named stays where it is. It changes no document, so the project's own time stays too.
    /// </summary>
    public async Task<IResult> SetPlacesAsync(string key, ProjectPlacesRequest request, CancellationToken ct)
    {
        if (access.UserId is null) return TypedResults.Unauthorized();
        if (await LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();
        var places = request.Places ?? [];
        static bool Valid(ProjectPlaceState p) =>
            p.Unit is { Length: > 0 and <= MaxUnit } && Math.Abs(p.X) <= Farthest && Math.Abs(p.Y) <= Farthest && Math.Abs(p.Z) <= Farthest && Math.Abs(p.Turn) <= 360;
        if (places.Count is 0 or > MaxPlaces || !places.All(Valid))
            return new MercatorRefusal(400, "project.places", $"Between 1 and {MaxPlaces} places, each of a named thing.", MaxPlaces).ToResult();

        var moved = places.Select(p => p.Unit!).ToHashSet(StringComparer.Ordinal);
        project.Places =
        [
            .. project.Places.Where(p => !moved.Contains(p.Unit)),
            .. places.DistinctBy(p => p.Unit).Select(p => new ProjectPlace { Unit = p.Unit!, X = p.X, Y = p.Y, Z = p.Z, Turn = p.Turn }),
        ];
        if (project.Places.Count > MaxPlaces) project.Places = project.Places[^MaxPlaces..];
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    /// <summary>How far from the origin of its coordinate system a project may lie, in metres.</summary>
    private const double FarthestOrigin = 100_000_000;

    /// <summary>
    /// <c>POST /api/mercator/projects/{key}/origin</c>: the point that lies at 0 in the project's 3D view (docs/mercator_3d_views_PRD.md D27). A project keeps the
    /// first one it is given, so two tabs that show their first drawing at once end up with the same: the answer is the one it has. A page that shows the
    /// project in another coordinate system says which one it <c>replaces</c>. It changes no document, so the project's own time stays.
    /// </summary>
    public async Task<IResult> SetOriginAsync(string key, ProjectOriginRequest request, CancellationToken ct)
    {
        if (access.UserId is null) return TypedResults.Unauthorized();
        if (await LoadOwnProjectAsync(key, ct) is not { } project) return TypedResults.NotFound();
        if (request.Origin is not { Crs: { } crs } origin || !DrawingService.EpsgCode().IsMatch(crs)
            || !(Math.Abs(origin.X) <= FarthestOrigin && Math.Abs(origin.Y) <= FarthestOrigin && Math.Abs(origin.Z) <= FarthestOrigin))
            return new MercatorRefusal(400, "project.origin", "A point has a coordinate system, as an EPSG code, and three coordinates in metres.").ToResult();

        if (project.Origin is null || project.Origin.Crs == request.Replaces)
        {
            project.Origin = new ProjectOrigin { Crs = crs, X = origin.X, Y = origin.Y, Z = origin.Z };
            await session.SaveChangesAsync(ct);
        }
        return TypedResults.Ok(new { origin = StateOf(project.Origin) });
    }

    /// <summary>
    /// <c>POST /api/mercator/projects/beside</c>: puts a drawing in every project that lists another one (docs/mercator_command_ui_PRD.md
    /// D56: a design's new enclosure). When none does, the two get a project of their own, named after the other one. The same rules
    /// as a save of the project, and nothing is saved when one refuses.
    /// </summary>
    public async Task<IResult> PutBesideAsync(ProjectBesideRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (string.IsNullOrWhiteSpace(request.Drawing) || string.IsNullOrWhiteSpace(request.Beside))
            return new MercatorRefusal(400, "project.memberShape", "Each row names exactly one document.").ToResult();
        var (added, besideId) = (request.Drawing.ToLowerInvariant(), request.Beside.ToLowerInvariant());
        var beside = await session.LoadAsync<Drawing>(besideId, ct);
        if (beside is null || beside.CreatedBy != userId) return TypedResults.NotFound();

        var now = DateTimeOffset.UtcNow;
        bool Lists(Project project, string id) => project.Members.Any(m => string.Equals(m.Drawing, id, StringComparison.OrdinalIgnoreCase));
        var own = await Pages(session.Query<Project>(DrawingService.IndexWait).Where(p => p.CreatedBy == userId), p => p.Id!, ct);
        var holders = own.Where(p => Lists(p, besideId)).ToList();
        if (holders.Count == 0)
        {
            if (await NewProjectRefusalAsync(userId, ct) is { } full) return full.ToResult();
            // This store is not Spark's save, so the owner History stamps is set here, as for a drawing.
            var made = new Project { Name = beside.Name, Members = [RowOf(DrawingType, besideId)], CreatedBy = userId, CreatedAt = now };
            await session.StoreAsync(made, ct);
            holders.Add(made);
        }
        foreach (var project in holders.Where(p => !Lists(p, added)))
        {
            List<ProjectMember> members = [.. project.Members, RowOf(DrawingType, added)];
            if (await CheckMembersAsync(members, project.Members, ct) is { } refusal) return refusal.ToResult();
            project.Members = members;
            project.ModifiedAt = now;
            project.ModifiedBy = userId;
        }
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { projects = holders.Select(p => p.Id) });
    }
}
