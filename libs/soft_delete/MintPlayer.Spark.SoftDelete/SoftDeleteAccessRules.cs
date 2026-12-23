using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.SoftDelete;

/// <summary>
/// Hides soft-deleted rows from every path that asks row security — list, detail, custom queries, sub-queries, distinct values,
/// streams, breadcrumbs, reference pickers, the edit/delete gates, custom-action selections and the after-save WITH CHECK.
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item><c>Restore</c>, <c>Purge</c> — only deleted rows: you cannot restore or purge a live row.</item>
/// <item><c>Query</c>, <c>Read</c> — live rows, unless the request asked for <c>deleted: include</c> (everything) or
/// <c>only</c> (deleted rows) <b>and</b> the caller holds <c>ViewDeleted</c> on this type; otherwise the flag is ignored,
/// silently, like any filter the caller may not widen.</item>
/// <item>everything else (<c>Edit</c>, <c>Delete</c>, <c>New</c>, custom actions) — live rows.</item>
/// </list>
/// <para>
/// ⚠️ Always <c>IsDeleted != true</c> for "live", never <c>!IsDeleted</c>: documents stored before the type became
/// soft-deletable have no field, and an absent field matches neither <c>== false</c> nor <c>!x</c> (measured, #460 spike S3).
/// </para>
/// <para>
/// It hides rows from everyone, so it does not count as a decision about who sees them.
/// </para>
/// </remarks>
internal sealed partial class SoftDeleteAccessRules : SparkAccessRules
{
    [Inject] private readonly IPermissionService permissionService;
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly IOptions<SparkSoftDeleteOptions> options;

    /// <summary>Which rows the request is about.</summary>
    internal sealed record Rows(bool Live, bool Deleted)
    {
        public bool All => Live && Deleted;
    }

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<SoftDeleteAccessRules, Rows>(async (self, context, _) => await self.RowsForAsync(context));

        rules.For<ISoftDeletable>().Using<Rows>("Not deleted")
            .Read((row, rows) => rows.All || (rows.Live && row.IsDeleted != true) || (rows.Deleted && row.IsDeleted == true))
            .WriteAsRead()
            .AlsoForTheSystem()
            .DoesNotDecideWho();
    }

    private async Task<Rows> RowsForAsync(AccessScopeContext context)
    {
        if (context.IsSystemContext && !options.Value.ApplyInSystemContext)
            return new(Live: true, Deleted: true);

        switch (context.Action)
        {
            case SoftDeleteRights.Restore:
            case SoftDeleteRights.Purge:
                return new(Live: false, Deleted: true);

            case "Query" or "Read" when context.Deleted != SparkDeletedFilter.Exclude && await MayViewDeletedAsync(context):
                return new(Live: context.Deleted == SparkDeletedFilter.Include, Deleted: true);

            default:
                return new(Live: true, Deleted: false);
        }
    }

    private async Task<bool> MayViewDeletedAsync(AccessScopeContext context)
        => context.IsSystemContext
           || await permissionService.IsAllowedAsync(SoftDeleteRights.ViewDeleted, SoftDeleteTypeNames.Of(modelLoader, context.EntityType));
}

/// <summary>The <c>security.json</c> target name of an entity type.</summary>
internal static class SoftDeleteTypeNames
{
    public static string Of(IModelLoader modelLoader, Type entityType)
        => modelLoader.GetEntityTypeByClrType(entityType.FullName ?? entityType.Name)?.Name ?? entityType.Name;
}
