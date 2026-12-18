using System.Text.Json;
using Mercator.Entities;
using Mercator.LookupReferences;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>One document of a project, as the page names it: its type (<c>drawing</c>, <c>component</c> or <c>codeLibrary</c>) and its id.</summary>
public sealed record ProjectDocument(string? Type, string? Id);

/// <summary>A change to a project's members (docs/mercator_pcb_PRD.md D21): the documents to add, and the ones to take out. Nothing is deleted.</summary>
public sealed record ProjectMembersRequest(List<ProjectDocument>? Add, List<ProjectDocument>? Remove);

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
        return named.Count == 1 ? named[0] : null;
    }

    private static ProjectMember RowOf(string type, string id) => type switch
    {
        DrawingType => new ProjectMember { Drawing = id },
        ComponentType => new ProjectMember { Component = id },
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
        return found;
    }

    // ---------------------------------------------------------------- the page's endpoints

    private async Task<Project?> LoadOwnProjectAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId || !Guid.TryParse(key, out _)) return null;
        var project = await session.LoadAsync<Project>($"Projects/{key.ToLowerInvariant()}", ct);
        return project is not null && project.CreatedBy == userId ? project : null;
    }

    private static string KeyOfId(string id) => id[(id.IndexOf('/') + 1)..];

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

        var members = new List<object>();
        foreach (var (type, id) in named)
        {
            switch (type)
            {
                case DrawingType when drawings.TryGetValue(id, out var d) && d.CreatedBy == userId:
                    members.Add(new { type, kind = KindName(d.Kind), id = d.Id, key = KeyOfId(d.Id!), name = d.Name, modified = d.ModifiedAt, available = true });
                    break;
                case ComponentType when components.TryGetValue(id, out var c) && c.CreatedBy == userId:
                    members.Add(new { type, kind = "component", id = c.Id, key = KeyOfId(c.Id!), name = c.Name, modified = c.ModifiedAt, available = true });
                    break;
                case CodeLibraryType when libraries.TryGetValue(id, out var l) && l.CreatedBy == userId:
                    members.Add(new { type, kind = "codeLibrary", id = l.Id, key = KeyOfId(l.Id!), name = l.Name, modified = l.ModifiedAt, available = true });
                    break;
                default:
                    members.Add(new { type, kind = type, id, key = KeyOfId(id), name = (string?)null, modified = (DateTimeOffset?)null, available = false });
                    break;
            }
        }

        // The links the member drawings hold: the sources are read for their name and modified time only.
        var held = drawings.Values.Where(d => d.CreatedBy == userId).SelectMany(d => d.Links.Select(link => (Holder: d, Link: link))).ToList();
        var sourceIds = held.Select(h => h.Link.SourceId).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var sources = new Dictionary<string, Drawing>(StringComparer.OrdinalIgnoreCase);
        if (sourceIds.Count > 0)
            foreach (var source in (await session.LoadAsync<Drawing>(sourceIds, ct)).Values)
                if (source is not null && MercatorAccess.CanEdit(source, userId)) sources[source.Id!] = source;

        var links = held.Select(h =>
        {
            var found = h.Link.SourceId is { } sid && sources.TryGetValue(sid, out var s) ? s : null;
            // The source's entities, not its last save (PCB PRD §5.8, the settle rule): a link's own bookkeeping changes nothing a copy shows.
            var current = found?.EntitiesModifiedAt ?? found?.ModifiedAt;
            var waiting = current is not null && current > h.Link.SourceModified;
            var state = found is null ? "unavailable" : h.Link.Frozen ? "frozen" : waiting ? "updatesWaiting" : "upToDate";
            return new
            {
                holderId = h.Holder.Id,
                holderKey = KeyOfId(h.Holder.Id!),
                holderName = h.Holder.Name,
                sourceId = h.Link.SourceId,
                sourceKey = h.Link.SourceId is { } id ? KeyOfId(id) : null,
                sourceName = found?.Name,
                sourceInProject = h.Link.SourceId is { } mine && drawings.ContainsKey(mine),
                kind = h.Link.Kind,
                sourceModified = h.Link.SourceModified,
                currentModified = current,
                frozen = h.Link.Frozen,
                updatesWaiting = waiting,
                conflicts = h.Link.Conflicts,
                state,
            };
        }).ToList();

        return TypedResults.Ok(new { id = project.Id, key, name = project.Name, description = project.Description, members, links });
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

        static bool Valid(ProjectDocument d) => d.Type is DrawingType or ComponentType or CodeLibraryType && !string.IsNullOrWhiteSpace(d.Id);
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
