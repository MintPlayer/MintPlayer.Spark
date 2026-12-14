using System.Linq.Expressions;
using Mercator.CustomActions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;

namespace Mercator.Actions;

/// <summary>
/// A user's code libraries (docs/mercator_surveying_PRD.md D13). Like a drawing, one is its creator's. The starters (D32)
/// are the system's: every signed-in user reads them, and nobody changes or deletes them, an administrator included.
/// </summary>
public partial class CodeLibraryActions : DefaultPersistentObjectActions<CodeLibrary>, IBeforeSave<CodeLibrary>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly CodeLibraryService libraries;
    [Inject] private readonly ITranslationsLoader? translations;

    public override async Task<Expression<Func<CodeLibrary, bool>>?> GetRowFilterAsync(string action)
    {
        var reads = action is "Read" or "Query";
        // Spark asks this for a custom action too, by its name. A copy only reads, and takes the caller's own or a starter.
        var copies = action == CopyCodeLibraryAction.Name;
        var system = MercatorStarter.SystemOwner;
        if (!copies && await access.IsAdministratorAsync()) return reads ? null : l => l.CreatedBy != system;
        var userId = access.UserId;
        if (userId is null) return l => false;
        return reads || copies ? l => l.CreatedBy == userId || l.CreatedBy == system : l => l.CreatedBy == userId;
    }

    /// <summary>
    /// The caller's own libraries and the starters. An administrator's row filter lets every user's through, and those
    /// belong in no one's list. Source: "Custom.My_CodeLibraries".
    /// </summary>
    public Task<IQueryable<CodeLibrary>> My_CodeLibraries(CustomQueryArgs args)
    {
        var userId = access.UserId;
        var system = MercatorStarter.SystemOwner;
        IQueryable<CodeLibrary> query = userId is null
            ? Enumerable.Empty<CodeLibrary>().AsQueryable()
            : session.Query<CodeLibrary>().Where(l => l.CreatedBy == userId || l.CreatedBy == system);
        return Task.FromResult(query);
    }

    /// <summary>The rows' rules (D13), on every Spark save.</summary>
    public ValueTask OnBeforeSaveAsync(CodeLibrary entity, SaveContext context)
    {
        try
        {
            CodeLibraryService.Check(entity);
        }
        catch (MercatorRefusalException refused)
        {
            throw refused.ToValidation(translations);
        }
        return ValueTask.CompletedTask;
    }

    /// <summary>
    /// Past the quota the list no longer offers New and Import and says why, as a drawing list does past its own (#735);
    /// New is asked again at submit. A copy is refused by its own action.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        // Why a starter's page has no Edit and no Delete (the row filter withholds them).
        if (context.Phase == DisableActionsPhase.Load && CodeLibraryStarters.IsStarter(context.Id))
            target.AddNotification(TranslatedString.Create(
                "This library comes with Mercator and can't be changed. Make your own copy to change it.",
                "Cette bibliothèque est fournie avec Mercator et n'est pas modifiable. Créez votre copie pour la modifier.",
                "Deze bibliotheek hoort bij Mercator en kan niet gewijzigd worden. Maak een eigen kopie om ze aan te passen."));

        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await libraries.NewLibraryRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New", ImportCodeLibraryAction.Name);
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }
}
