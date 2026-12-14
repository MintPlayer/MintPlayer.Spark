using System.Linq.Expressions;
using Mercator.Entities;
using Microsoft.AspNetCore.Http.HttpResults;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// The one place that decides who may read and who may edit a drawing, and what hangs on it: its content, its files, their
/// tiles, its snapshots and its live channel (Stage 4 PRD D18). Every endpoint and service asks here and never looks at
/// <c>CreatedBy</c> itself; <c>MercatorAccessTests</c> fails the build of any that does. Sharing (D20, #849) then changes this
/// class and nothing else.
/// </summary>
/// <remarks>
/// Today's answer is the creator's: the creator reads and edits, an administrator reads and edits nothing through the
/// editor's API (the Spark page's filter is the administrator's own, <see cref="ReadFilter"/>), and the starter style drawing
/// (D46) is read by everyone and edited by nobody. A refusal is a 404, never a 403, so another user's ids do not leak (D26).
/// </remarks>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MercatorAccess
{
    /// <summary>The group that sees every drawing in the query page (security.json).</summary>
    public const string AdministratorGroup = "Administrator";

    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly IGroupMembershipProvider groups;
    [Inject] private readonly ISparkSession session;

    private bool? isAdministrator;

    public string? UserId => currentUser.IsAuthenticated ? currentUser.Id : null;

    public async Task<bool> IsAdministratorAsync()
        => isAdministrator ??= UserId is not null
            && (await groups.GetCurrentUserGroupsAsync()).Contains(AdministratorGroup, StringComparer.OrdinalIgnoreCase);

    // ---------------------------------------------------------------- one drawing

    /// <summary>Whether <paramref name="userId"/> may read <paramref name="drawing"/>: its creator, or anyone for the starter.</summary>
    public static bool CanRead(Drawing drawing, string? userId)
        => IsStarter(drawing) || (userId is not null && drawing.CreatedBy == userId);

    /// <summary>Whether <paramref name="userId"/> may change <paramref name="drawing"/>, its content and its files: its creator.</summary>
    public static bool CanEdit(Drawing drawing, string? userId)
        => userId is not null && drawing.CreatedBy == userId && !IsStarter(drawing);

    /// <summary>
    /// The account whose storage allowance <paramref name="drawing"/> and everything on it counts against, and whose removal
    /// takes it away. The creator today; the organisation's account when drawings are shared.
    /// </summary>
    public static string? StorageOwnerOf(Drawing drawing) => drawing.CreatedBy;

    /// <summary>The account that owns <paramref name="drawing"/> as far as filing it in a folder is concerned.</summary>
    public string? FolderOwnerOf(Drawing drawing) => drawing.CreatedBy ?? UserId;

    private static bool IsStarter(Drawing drawing) => string.Equals(drawing.Id, MercatorStarter.DrawingId, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// The drawing the caller may READ, or why not: 401 when nobody is signed in (the starter excepted), 404 when it is
    /// not there or not theirs. The starter (styles PRD D46) is read by everyone, anonymous visitors included.
    /// </summary>
    public async Task<(Drawing? Drawing, IResult? Error)> LoadReadableAsync(string key, CancellationToken ct)
    {
        if (MercatorStarter.IsStarter(key))
        {
            var starter = await session.LoadAsync<Drawing>(MercatorStarter.DrawingId, ct);
            return starter is null ? (null, TypedResults.NotFound()) : (starter, null);
        }
        return await LoadAsync(key, UserId, CanRead, ct);
    }

    /// <summary>The drawing the caller may EDIT, or why not. The starter is never editable.</summary>
    public Task<(Drawing? Drawing, IResult? Error)> LoadEditableAsync(string key, CancellationToken ct)
        => LoadAsync(key, UserId, CanEdit, ct);

    /// <summary>The drawing <paramref name="userId"/> may edit, for a caller that has the user's id and no request (an upload session's handler).</summary>
    public async Task<Drawing?> LoadEditableAsync(string key, string userId, CancellationToken ct)
        => (await LoadAsync(key, userId, CanEdit, ct)).Drawing;

    private async Task<(Drawing? Drawing, IResult? Error)> LoadAsync(string key, string? userId, Func<Drawing, string?, bool> allowed, CancellationToken ct)
    {
        if (userId is null) return (null, TypedResults.Unauthorized());
        if (!DrawingService.DrawingKey().IsMatch(key)) return (null, TypedResults.NotFound());
        var drawing = await session.LoadAsync<Drawing>(DrawingService.DrawingId(key), ct);
        // Someone else's drawing answers 404, not 403, so ids of other users' drawings don't leak (D26).
        return drawing is null || !allowed(drawing, userId) ? (null, TypedResults.NotFound()) : (drawing, null);
    }

    // ---------------------------------------------------------------- many drawings, as a query

    /// <summary>The drawings <paramref name="userId"/> may read, as a row filter or a where.</summary>
    public static Expression<Func<Drawing, bool>> ReadableBy(string userId)
    {
        var starter = MercatorStarter.DrawingId;
        return d => d.CreatedBy == userId || d.Id == starter;
    }

    /// <summary>The drawings <paramref name="userId"/> may edit.</summary>
    public static Expression<Func<Drawing, bool>> EditableBy(string userId) => d => d.CreatedBy == userId;

    /// <summary>The drawings that count against, and go with, the account <paramref name="ownerId"/> (its list, its storage, its removal).</summary>
    public static Expression<Func<Drawing, bool>> StoredFor(string ownerId) => d => d.CreatedBy == ownerId;

    /// <summary>
    /// Spark's row filter for a drawing (<c>DrawingActions</c>): an administrator reads every drawing and edits all but the
    /// starter; anyone else reads their own and the starter, and edits their own.
    /// </summary>
    public async Task<Expression<Func<Drawing, bool>>?> RowFilterAsync(bool reads)
    {
        var starter = MercatorStarter.DrawingId;
        if (await IsAdministratorAsync()) return reads ? null : d => d.Id != starter;
        var userId = UserId;
        if (userId is null) return reads ? d => d.Id == starter : d => false;
        return reads ? ReadableBy(userId) : EditableBy(userId);
    }
}
