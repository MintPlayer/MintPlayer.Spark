using Mercator.CustomActions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;

namespace Mercator.Security;

/// <summary>
/// Which rows a caller reaches through Spark: their own (<c>CreatedBy</c>, which History stamps), and what Mercator itself
/// provides. The editor's <c>/api/mercator</c> asks <see cref="MercatorAccess"/>, which gives an administrator nothing extra.
/// </summary>
/// <remarks>A list that must show less than its rule allows does so in its own query, as <c>My_Projects</c> does for an administrator.</remarks>
public sealed partial class MercatorAccessRules : SparkAccessRules
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IPermissionService permissions;

    /// <param name="UserId">The signed-in user, or null for a visitor.</param>
    /// <param name="ReadsAll">Holds <c>ReadAll/Drawing</c> (security.json): the administrators.</param>
    public sealed record Viewer(string? UserId, bool ReadsAll);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<MercatorAccessRules, Viewer>(async (self, ct) => new(
            self.access.UserId,
            self.access.UserId is not null && await self.permissions.IsAllowedAsync("ReadAll", nameof(Drawing), ct)));

        // The starter style drawing (styles PRD D46) is everyone's to read, and nobody's to change, an administrator included.
        rules.For<Drawing>().Using<Viewer>("Own drawings and the starter")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId || row.Id == MercatorStarter.DrawingId)
            .Write((row, me) => row.Id != MercatorStarter.DrawingId && (me.ReadsAll || row.CreatedBy == me.UserId));

        rules.For<Folder>().Using<Viewer>("Own folders")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .WriteAsRead();

        // The starter libraries (surveying PRD D32) are every signed-in user's to read and copy, and nobody's to change.
        rules.For<CodeLibrary>().Using<Viewer>("Own code libraries and the starters")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId || (me.UserId != null && row.CreatedBy == MercatorStarter.SystemOwner))
            .Write((row, me) => row.CreatedBy == me.UserId || (me.ReadsAll && row.CreatedBy != MercatorStarter.SystemOwner))
            .Action(CopyCodeLibraryAction.Name, (row, me) => row.CreatedBy == me.UserId || (me.UserId != null && row.CreatedBy == MercatorStarter.SystemOwner));

        rules.For<Project>().Using<Viewer>("Own projects")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .Write((row, me) => row.CreatedBy == me.UserId);

        rules.For<PcbComponent>().Using<Viewer>("Own PCB components")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .Write((row, me) => row.CreatedBy == me.UserId);

        rules.For<PointCloud>().Using<Viewer>("Own point clouds")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .Write((row, me) => row.CreatedBy == me.UserId);

        // PCB quality PRD Q-D21h: a shared maker is everyone's to read and an administrator's to change; a user's own is theirs. The
        // seeder would bring a deleted one of Mercator's own back, so an administrator stops sharing it instead.
        rules.For<PcbMaker>().Using<Viewer>("Shared and own PCB makers")
            .Read((row, me) => me.ReadsAll || row.Shared || row.CreatedBy == me.UserId)
            .Write((row, me) => (!row.Shared && row.CreatedBy == me.UserId)
                || (me.ReadsAll && (row.Shared || row.CreatedBy == MercatorStarter.SystemOwner)))
            .Delete((row, me) => (!row.Shared && row.CreatedBy == me.UserId)
                || (me.ReadsAll && row.Shared && row.CreatedBy != MercatorStarter.SystemOwner))
            .Action(CopyPcbMakerAction.Name, (row, me) => me.UserId != null && (row.Shared || row.CreatedBy == me.UserId))
            .Action(SharePcbMakerAction.Name, (row, me) => me.ReadsAll && !row.Shared)
            .Action(StopSharingPcbMakerAction.Name, (row, me) => me.ReadsAll && row.Shared);

        rules.For<PcbMakerReport>().Using<Viewer>("Own PCB maker reports")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .WriteAsRead()
            .New((row, me) => row.CreatedBy == me.UserId);

        rules.NoRowRule("Reports of files that would not import, which only administrators hold a right on.", typeof(ImportReport));
    }
}
