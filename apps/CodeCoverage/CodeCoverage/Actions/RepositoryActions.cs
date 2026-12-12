using System.Linq.Expressions;
using CodeCoverage.Dependencies.Lifecycle;
using CodeCoverage.Entities;
using CodeCoverage.LookupReferences;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace CodeCoverage.Actions;

/// <summary>
/// Row security for the generic /spark surface — same read semantics as
/// BrowseController.ResolveVisibleRepository: anonymous viewers see public
/// repositories; authenticated viewers additionally the repos of owners GitHub
/// grants them.
/// <para>
/// ⚠️ The write path is now reachable. <c>Edit/Repository</c> is granted so an owner can set
/// <c>DeleteBranchOnPrClose</c>, which means <c>GetRowFilterAsync</c> is what stands between a
/// signed-in user and somebody else's repository settings — it is not a refinement of a read rule,
/// it is the access control. Only <c>DeleteBranchOnPrClose</c> is writable at all: every other
/// attribute is <c>isReadOnly</c> in the model, which <c>EntityMapper.IsWritableBySchema</c>
/// enforces server-side regardless of what a client posts.
/// </para>
/// </summary>
public partial class RepositoryActions : DefaultPersistentObjectActions<Repository>, IBeforeSave<Repository>, IAfterSaveCommitted<Repository>
{
    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MintPlayer.Spark.Abstractions.Authorization.IPermissionService permissions;
    [Inject] private readonly MintPlayer.Spark.Messaging.Abstractions.IMessageBus messageBus;
    [Inject] private readonly IManager manager;
    [Inject] private readonly IEnumerable<CodeCoverage.Forge.IForgeLabels> labels;
    [Inject] private readonly IEnumerable<CodeCoverage.Forge.IForgeVersioning> versioning;

    /// <summary>
    /// Opens the embedded gate in the shape its mode calls for (#264, G-Q3): a <c>fixed</c> gate
    /// shows its project target from the first render, not only after the mode is touched.
    /// </summary>
    /// <remarks>
    /// Here rather than on <see cref="GateSettingsActions"/>, because a gate is never loaded on its
    /// own — it arrives inside its repository, and only the root's load hook runs. Overriding this
    /// gives up batched loads for Repository (a bulk action on selected rows loads them one by one).
    /// </remarks>
    public override async Task<PersistentObject?> OnLoadAsync(string id, PersistentObject? parent)
    {
        var po = await base.OnLoadAsync(id, parent);
        if (po?.Attributes.FirstOrDefault(a => a.Name == nameof(Repository.Gate)) is PersistentObjectAttributeAsDetail { Object: { } gate })
            GateSettingsActions.ShapeForMode(gate);

        // R26: the file's truth beside the onboarding setting, as the bot last read coverage.yml. D-O16: always a sentence,
        // the onboarding page's own ("enabled in coverage.yml", "not in coverage.yml", "not read yet"), never a bare enum
        // value or an empty field that reads as "absent".
        //
        // ⚠️ Filled here, after base.OnLoadAsync blanked the protected attributes, so it asks the same deny-by-default
        // question itself: an outsider or a read-only member gets nothing (OwnerPrivacyEndToEndTests). Before D-O16 this
        // filled the state for anyone whenever a run had recorded one.
        if (po?.Attributes.FirstOrDefault(a => a.Name == nameof(Repository.MergeQueueInCoverageYml)) is { } mergeQueue
            && await session.LoadAsync<Repository>(id) is { } entity
            && (await GetProtectedAttributesAsync("Read", entity))?.Contains(nameof(Repository.MergeQueueInCoverageYml)) != true)
        {
            var state = (await session.LoadAsync<DependencyUpdateRun>(DependencyUpdateRun.ForRepository(id)))?.FileMergeQueue;
            var key = DependencyFileMergeQueue.TranslationKey(state);
            var text = manager.GetTranslatedMessage(key);
            mergeQueue.Value = string.IsNullOrEmpty(text) || text == key ? state ?? "not read yet" : text;
        }

        // #527 FR2/D8: what is in effect and from where, under the same deny-by-default question as above.
        if (po is not null
            && await session.LoadAsync<Repository>(id) is { } repository
            && (await GetProtectedAttributesAsync("Read", repository))?.Contains(nameof(Repository.PrSizeLabelsEffective)) != true)
        {
            var account = repository.Account is { } accountId ? await session.LoadAsync<Account>(accountId) : null;
            PrSize.PrSizeLabelForm.ShapeRepository(po, repository, account, labels.Any(l => l.Provider == repository.Provider),
                key => manager.GetTranslatedMessage(key));
        }

        // #153 D16: a forge without versioning draws none of its policies.
        if (po is not null && await session.LoadAsync<Repository>(id) is { } versioned)
            PackageVersioning.VersioningForm.Shape(po, versioning.Any(v => v.Provider == versioned.Provider));
        return po;
    }

    /// <summary>
    /// Withholds <c>DeleteData</c> on a repository that is still connected.
    /// <para>
    /// The right is granted to every signed-in user in security.json, and it has to be: rights
    /// here are group-level and there is no group per GitHub owner, so the right can express
    /// "may delete coverage data at all" and nothing narrower. Whether THIS repository may be
    /// deleted is a property of the row — it must be disconnected — and the actions catalogue at
    /// <c>POST /spark/actions/list</c> is per type, so it cannot answer that.
    /// </para>
    /// <para>
    /// This is the place that can: the stored entity is in hand, so the answer travels back on the
    /// object itself and the browser simply never renders the button. Since #460 (D13) the framework
    /// asks this same hook again when <c>DeleteData</c> is submitted and refuses it with 403 while the
    /// repository is connected. <c>DeleteDataAction</c> still refuses independently (the repository
    /// can reconnect between the check and the queued sweep), but a user is no longer offered an
    /// irreversible red button on a healthy repository that only admits it will refuse after the
    /// confirmation prompt.
    /// </para>
    /// <para>
    /// Only object targets: a repository query never withheld <c>DeleteData</c>, and the action is
    /// <c>showedOn: detail</c>. A missing entity withholds, as the load override this replaced did.
    /// </para>
    /// </summary>
    public override Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        if (context.TargetKind == DisableActionsTargetKind.PersistentObject
            && context.Entity is not Repository { Connection: RepositoryConnection.Disconnected })
        {
            target.DisableActions("DeleteData");
        }

        // #554 f3: "Set up rulesets" belongs on the repository lists, not on the API token form's repository picker.
        if (context.TargetKind == DisableActionsTargetKind.Query
            && context.Query?.Name is not ("Account_Repositories" or "GetRepositories"))
        {
            target.DisableActions("SetUpRulesets");
            // multi-target-dependency-split-PRD P7: the central package management conversion, likewise.
            target.DisableActions("ConvertCentralPackages");
        }

        return Task.CompletedTask;
    }

    /// <summary>
    /// The gate's business rules, enforced on the object that actually saves.
    /// <para>
    /// These moved here verbatim from <c>RepoSettingsController.PutGate</c>, which this work
    /// deleted along with the hand-written panel that called it. They must live on Repository and
    /// not on <c>GateSettingsActions</c>: a gate is embedded in its Repository's document, so it has
    /// no save of its own and an interceptor there would never run.
    /// </para>
    /// <para>
    /// ⚠️ <c>GateSettingsActions.OnRefreshAsync</c> makes <c>ProjectTarget</c> required in fixed
    /// mode, and that is a <b>presentation</b> rule only — Spark re-derives refresh rules on save for
    /// a root type, never for an AsDetail row. This method is what actually holds a client to it, so
    /// the two must be changed together.
    /// </para>
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Repository entity, SaveContext context)
    {
        ValidateGate(entity);
        PrSize.PrSizeValidation.ValidateRepository(entity);

        // R23: the switch's transition, for the after-commit hook (which gets facts, never the entity).
        var account = entity.Account is { Length: > 0 } accountId ? await session.LoadAsync<Account>(accountId) : null;
        if (DependencyUpdateSwitch.Transition(context.Before as Repository, entity, account) is { } transition)
            context.Facts[DependencyUpdateSwitch.Fact] = transition;

        // #527 D4.3: switching the labeller off for this repository asks whether to remove its labels.
        if (PrSize.PrSizeLabelSwitch.Decide(manager, context.Before as Repository, entity, account) is { } decision)
            context.Facts[PrSize.PrSizeLabelSwitch.Fact] = decision;
    }

    /// <summary>
    /// R23/R24: a switch of this repository's dependency updates, committed: onboard (off → on) or offboard (on → off),
    /// expedited, since a person is waiting on the page they switched it from. And #527 D4.3: "Remove labels" removes this
    /// repository's size labels on the labeller's lane.
    /// </summary>
    public async Task OnAfterSaveCommittedAsync(SparkCommittedChange change, CancellationToken cancellationToken)
    {
        if (change.Facts.TryGetValue(DependencyUpdateSwitch.Fact, out var transition))
            await DependencyUpdateSwitch.SignalAsync(messageBus, change.Id, transition, change.OccurredAt, expedite: true, cancellationToken);
        if (change.Facts.TryGetValue(PrSize.PrSizeLabelSwitch.Fact, out var decision) && decision == PrSize.PrSizeLabelSwitch.Remove)
            await messageBus.BroadcastAsync(new PrSize.RemovePrSizeLabelsMessage { RepositoryId = change.Id }, cancellationToken);
    }

    private static void ValidateGate(Repository entity)
    {
        var gate = entity.Gate;
        if (gate is null)
            return;

        // A form posts every attribute, including the ones nobody touched, so an unset dropdown
        // arrives as null rather than as the property initializer's value — that initializer only
        // ever runs for `new GateSettings()`. The deleted REST endpoint never met this because its
        // GET handed the panel a fully populated body to send back.
        //
        // "Empty means every default" is the documented meaning of an unset gate, so fill the
        // blanks rather than refuse them. Writing them explicitly is deliberate: the stored document
        // then says what it does, and a later default change cannot silently re-judge old builds.
        if (string.IsNullOrEmpty(gate.ProjectMode))
            gate.ProjectMode = ProjectComparison.Auto;
        if (string.IsNullOrEmpty(gate.ProjectBasis))
            gate.ProjectBasis = LookupReferences.ProjectBasis.Scoped;

        if (gate.ProjectMode is not (ProjectComparison.Auto or ProjectComparison.Fixed))
            throw new SparkValidationException(
                "Project comparison must be auto or fixed.", nameof(GateSettings.ProjectMode));

        if (gate.ProjectBasis is not (LookupReferences.ProjectBasis.Scoped or LookupReferences.ProjectBasis.Projection))
            throw new SparkValidationException(
                "Partial builds judge must be scoped or projection.", nameof(GateSettings.ProjectBasis));

        if (gate.ProjectTarget is < 0 or > 100)
            throw new SparkValidationException(
                "Project target is a percentage (0-100).", nameof(GateSettings.ProjectTarget));

        if (gate.PatchTarget is < 0 or > 100)
            throw new SparkValidationException(
                "Patch target is a percentage (0-100).", nameof(GateSettings.PatchTarget));

        if (gate.ProjectThreshold is < 0 or > 100)
            throw new SparkValidationException(
                "Allowed drop is in percentage points (0-100).", nameof(GateSettings.ProjectThreshold));

        if (gate.PatchThreshold is < 0 or > 100)
            throw new SparkValidationException(
                "Patch tolerance is in percentage points (0-100).", nameof(GateSettings.PatchThreshold));

        // The one genuinely conditional rule, and the reason a declarative model rule could not
        // replace this method: it is a statement about two attributes at once.
        if (gate.ProjectMode == ProjectComparison.Fixed && gate.ProjectTarget is null)
            throw new SparkValidationException(
                "A fixed comparison needs a project target.", nameof(GateSettings.ProjectTarget));
    }

    public override async Task<Expression<Func<Repository, bool>>?> GetRowFilterAsync(string action)
    {
        // Empty for anonymous viewers → the read filters reduce to "public only".
        var owners = await visibility.GetAllowedOwnersAsync();

        // ⚠️ Writes get a different filter, and the difference IS the access control.
        //
        // This method used to answer every non-Query action with Filter(owners), on the stated
        // grounds that "writes are denied at the type level (no Edit/New/Delete right in
        // security.json)". Granting Edit/Repository — so an owner can set DeleteBranchOnPrClose —
        // made that false, and the WITH CHECK path (DatabaseAccess + EnsureRowSaveAllowedAsync)
        // compiles this same predicate: the read filter admits any PUBLIC repository, so leaving it
        // in place would have let any signed-in user edit any public repository's settings.
        //
        // Owners only, no public tier. An empty owner set matches nothing, which is the correct
        // reading of "signed in, manages nothing". The predicate is pushed into the query: see ApiTokenActions for what a
        // non-translatable one costs, and why Contains is translatable through the Spark session.
        //
        // R39 (D-O12): the owners the viewer MANAGES, plus the repositories they administer on the forge — not the owner set,
        // which a read-only member of an organization reaches as well.
        if (action is not ("Query" or "Read"))
        {
            var managed = await visibility.GetManagedOwnersAsync();
            var administered = await visibility.GetAdministeredRepositoryIdsAsync();
            // Typed, so the store matches the document key ignoring case; the RavenDB query rewriter turns Contains into an In.
            var administeredIds = administered.Select(Id<Repository>.FromTrusted).ToArray();
            return repository => managed.Contains(repository.OwnerKey) || administeredIds.Contains(repository.Id);
        }

        // The one place the two READ rules diverge. "Query" is the grid — a listing, which must stop
        // advertising a repository we have lost access to. "Read" is the detail page, which is
        // where /{provider}/r/{owner}/{name} lands, so it has to keep resolving for a disconnected repository
        // or every shared report link and every README badge dies with the transfer.
        return action == "Query"
            ? RepositoryVisibility.ListingFilter(owners)
            : RepositoryVisibility.Filter(owners);
    }

    /// <summary>
    /// The repositories a caller may scope an upload token to — the option list behind
    /// <c>ApiToken.RepositoryIds</c>.
    /// </summary>
    /// <remarks>
    /// <b>A lookup query, not a card query</b> — the Vidyano split (<c>VCarDealersFromParent</c> versus
    /// <c>Car_Changes</c>): a card's query gets its owner as parent and enforces it, a reference
    /// picker gets whatever the form is editing and adapts to it. So this branches on the parent
    /// instead of calling <c>EnsureParent</c>, which would surface as a 500 from the picker:
    /// <list type="bullet">
    /// <item><description><b>Account</b> — the New form, which forwards the Upload tokens card's parent:
    /// that account's repositories.</description></item>
    /// <item><description><b>ApiToken</b> — the edit form, whose parent is the token itself: the
    /// repositories of the token's <see cref="ApiToken.Account"/>. The stored value is the current
    /// one, since the attribute is read-only.</description></item>
    /// <item><description>Anything else, or an account the caller does not manage: nothing.</description></item>
    /// </list>
    /// <para>
    /// The account's own repositories, not "every owner the caller manages": a token may only cover
    /// its own account's repositories (<c>ApiTokenActions.ValidateRepositoryScopeAsync</c>), and offering
    /// others would only produce a validation error after one was picked. The save still checks.
    /// </para>
    /// </remarks>
    public async Task<IQueryable<Repository>> ApiToken_SelectableRepositories(CustomQueryArgs args)
    {
        var accountId = args.Parent?.Name switch
        {
            nameof(Account) => args.Parent.Id,
            nameof(ApiToken) => args.Parent[nameof(ApiToken.Account)].Value?.ToString(),
            _ => null,
        };

        var account = accountId is { Length: > 0 } ? await session.LoadAsync<Account>(accountId) : null;
        if (account is null || !await visibility.CanManageOwnerAsync(account.OwnerKey))
            return Enumerable.Empty<Repository>().AsQueryable();

        // The view's entities, not its rows: the grid reads every attribute of the document, and a row carries only the
        // indexed ones. On RavenDB the index answers, so the query makes no auto-index (D-O18, #756 M8i).
        return session.Query<Repository, Indexes.Repositories_Overview_View>()
            .Where(r => r.Account == account.Id.Value);
    }

    /// <summary>
    /// The settings are the owner's (D-A5): everything but the public face is blanked for anyone who neither manages the
    /// repository nor is an administrator. BadgeToken is a credential (badge access on private repos), so it stays the
    /// managers' alone — an administrator reads the settings, not the secret.
    /// </summary>
    /// <remarks>
    /// Deny by default, like <c>AccountActions</c>: <see cref="OwnerSettings.ProtectedRepositoryAttributes"/> is every
    /// property not on the public list. The repository grids show only public attributes, so no sort or filter oracle
    /// reaches a protected one.
    /// </remarks>
    public override async Task<IReadOnlyCollection<string>?> GetProtectedAttributesAsync(string action, Repository entity)
    {
        // A manager of the account, or an administrator of this repository (R39, D-O12): both may edit its settings, so both
        // read them, the badge token included (a repository admin already reads the private repository it unlocks).
        if (await visibility.CanManageRepositoryAsync(entity))
            return null;

        return await permissions.IsAllowedAsync(OwnerSettingsRights.ReadSettings, nameof(Repository))
            ? [nameof(Repository.BadgeToken)]
            : OwnerSettings.ProtectedRepositoryAttributes;
    }

    public override IReadOnlyCollection<string>? GetDefaultIncludes() => [nameof(Repository.Account)];

    /// <summary>
    /// Custom query: repositories of an account, parent-scoped. Source:
    /// "Custom.Account_Repositories". A Custom.* source because Database.*
    /// queries drop parentId upstream (Spark#242); the framework still applies
    /// the row filter and sorting on top.
    /// </summary>
    public IQueryable<Repository> Account_Repositories(CustomQueryArgs args)
    {
        args.EnsureParent("Account");
        // The view's entities, not its rows: the grid reads every attribute of the document, and a row carries only the
        // indexed ones. On RavenDB the index answers, so the query makes no auto-index (D-O18, #756 M8i).
        return session.Query<Repository, Indexes.Repositories_Overview_View>()
            .Where(r => r.Account == args.Parent!.Id);
    }
}
