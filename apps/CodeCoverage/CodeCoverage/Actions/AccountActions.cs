using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using CodeCoverage.Dependencies.Lifecycle;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;

namespace CodeCoverage.Actions;

/// <summary>
/// An account's public face (login, avatar, connection) is public to READ; its settings are its managers' and the
/// Administrators' alone; WRITES are its managers' alone. The installation id never leaves the server
/// (<c>[IgnoreProperty]</c>, #264).
/// </summary>
/// <remarks>
/// The layering (dependency-updates PRD §13.12, D-A1–D-A8): <c>security.json</c> grants <c>QueryRead/Account</c> to
/// everyone, <c>Edit/Account</c> to signed-in users and <c>ReadSettings/Account</c> to the Administrators, and this class
/// narrows per request — the settings are protected attributes for anyone who neither manages the account nor holds
/// ReadSettings, Edit is withheld (and filtered) on an account the caller does not manage, and Query (the account grid)
/// is withheld from anyone without ReadSettings. Narrowing never widens: nothing here grants what <c>security.json</c>
/// does not.
/// </remarks>
public partial class AccountActions : DefaultPersistentObjectActions<Account>, MintPlayer.Spark.Abstractions.Interceptors.IBeforeSave<Account>, MintPlayer.Spark.Abstractions.Interceptors.IAfterSaveCommitted<Account>
{
    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly MintPlayer.Spark.Abstractions.Authorization.ISparkRowRule<Account> rowRule;
    [Inject] private readonly MintPlayer.Spark.Messaging.Abstractions.IMessageBus messageBus;
    [Inject] private readonly ISparkStore documentStore;
    [Inject] private readonly ILogger<AccountActions> logger;
    [Inject] private readonly IManager manager;
    [Inject] private readonly IEnumerable<CodeCoverage.Forge.IForgeLabels> labels;
    [Inject] private readonly IEnumerable<CodeCoverage.Forge.IForgeVersioning> versioning;

    /// <summary>
    /// #527 D8: a forge without pull request labels shows the labeller's settings read-only, with the reason. Asked after
    /// <c>base.OnLoadAsync</c> blanked the protected attributes, under the same deny-by-default question.
    /// </summary>
    public override async Task<PersistentObject?> OnLoadAsync(string id, PersistentObject? parent)
    {
        var po = await base.OnLoadAsync(id, parent);
        if (po is null) return po;
        using var session = documentStore.OpenSession();
        if (await session.LoadAsync<Account>(id) is { } account
            && await rowRule.GetProtectedAttributesAsync("Read", account) is not { Count: > 0 })
        {
            PrSize.PrSizeLabelForm.ShapeAccount(po, labels.Any(l => l.Provider == account.Provider), key => manager.GetTranslatedMessage(key));
            // #153 D16: a forge without versioning draws none of its policies.
            PackageVersioning.VersioningForm.Shape(po, versioning.Any(v => v.Provider == account.Provider));
        }
        return po;
    }

    /// <summary>
    /// R23: the account default's transition, for the after-commit hook (which gets facts, never the entity). The PR size
    /// labeller's decision rides along the same way (#527 D4.3); switching it off may ask first, so a retry reruns this
    /// from the top, and nothing before the question has a side effect.
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Account entity, MintPlayer.Spark.Abstractions.Interceptors.SaveContext context)
    {
        PrSize.PrSizeValidation.ValidateAccount(entity);

        if (DependencyUpdateSwitch.Transition(context.Before as Account, entity) is { } transition)
            context.Facts[DependencyUpdateSwitch.Fact] = transition;

        using var session = documentStore.OpenSession();
        if (await PrSize.PrSizeLabelSwitch.DecideAsync(manager, session, context.Before as Account, entity) is { } decision)
            context.Facts[PrSize.PrSizeLabelSwitch.Fact] = decision;
    }

    /// <summary>
    /// R23/R24: the account's default switched, committed: every connected repository that inherits it is onboarded
    /// (off → on) or offboarded (on → off), not expedited. Progress shows on the Dependency updates page.
    /// </summary>
    public async Task OnAfterSaveCommittedAsync(MintPlayer.Spark.Abstractions.Interceptors.SparkCommittedChange change, CancellationToken cancellationToken)
    {
        using var session = documentStore.OpenSession();
        if (change.Facts.TryGetValue(DependencyUpdateSwitch.Fact, out var transition))
        {
            var count = await DependencyUpdateSwitch.FanOutAsync(session, messageBus, change.Id, transition, change.OccurredAt, cancellationToken);
            logger.LogInformation("Dependency updates: {Transition} for account {Account}, fanned out over {Count} repositories", transition, change.Id, count);
        }
        // #527 D4.2/D4.3: a changed scale reconciles, a disable with "Remove labels" removes; both on the labeller's lane.
        if (change.Facts.TryGetValue(PrSize.PrSizeLabelSwitch.Fact, out var decision))
        {
            var count = await PrSize.PrSizeLabelSwitch.FanOutAsync(session, messageBus, change.Id, decision, cancellationToken);
            logger.LogInformation("PR size labels: {Decision} for account {Account}, fanned out over {Count} repositories", decision, change.Id, count);
        }
    }

    /// <summary>
    /// Withholds Edit (and Save) on an account the caller does not manage (D-A4): the per-request narrowing of the
    /// <c>Edit/Account</c> grant. An administrator reads every account's settings but manages none, so is withheld it too.
    /// </summary>
    /// <remarks>
    /// The write row filter above stays: it is what turns an edit of somebody else's account into the same 404 as a
    /// missing one, and this hook is asked only after that gate. What this adds is the page's answer — the Edit button is
    /// not offered — from the same rule, so the page and the submit cannot disagree.
    /// </remarks>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        if (context is { TargetKind: DisableActionsTargetKind.PersistentObject, Entity: Account account }
            && !await visibility.CanManageOwnerAsync(account.OwnerKey))
        {
            target.DisableActions(SparkCoreActions.Edit, "Save");
        }
    }
}
