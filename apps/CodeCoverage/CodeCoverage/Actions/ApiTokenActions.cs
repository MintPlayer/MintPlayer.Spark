using CodeCoverage.Forge;
using Microsoft.AspNetCore.Identity;
using CodeCoverage.Entities;
using CodeCoverage.Indexes;
using CodeCoverage.LookupReferences;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Interceptors;
using CodeCoverage.ApiTokens;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Exceptions;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace CodeCoverage.Actions;

/// <summary>
/// Upload tokens are visible only to the people who manage the account they upload for.
/// </summary>
/// <remarks>
/// ⚠️ <b>This row filter is not a refinement, it is the access control.</b> Registering
/// <c>ApiToken</c> in the context created a query endpoint and a per-object endpoint over a
/// collection of credentials; the type-level grant in <c>security.json</c> is
/// <c>Authenticated</c>, because every signed-in user manages <em>some</em> account. Without a row
/// filter that means every signed-in user can list everyone else's tokens.
/// <para>
/// The rule is the one <c>TokensController</c> already enforced per call — "you manage this
/// account" — moved to where the framework applies it to every read path at once, rather than
/// re-implemented per endpoint.
/// </para>
/// <para>
/// What it does <b>not</b> protect is the token hash: that is kept off the wire by
/// <c>[IgnoreProperty]</c> on <c>ApiToken.Hash</c>, so it is never projected regardless of who can
/// see the row. Two independent things, deliberately — a filter can be got wrong, and the hash
/// should not depend on it.
/// </para>
/// </remarks>
public partial class ApiTokenActions : DefaultPersistentObjectActions<ApiToken>, IBeforeSave<ApiToken>, IAfterSave<ApiToken>
{
    public override async Task OnNewAsync(SparkNewArgs args)
    {
        await base.OnNewAsync(args);
    }

    public override async Task<PersistentObject?> OnLoadAsync(string id, PersistentObject? parent)
    {
        var po = await base.OnLoadAsync(id, parent);
        return po;
    }

    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IManager manager;
    // Stamps CreatedByUserId. Same pair DeleteDataAction uses to answer "who is asking".
    [Inject] private readonly UserManager<MintPlayer.Spark.Authorization.Identity.SparkUser> userManager;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;

    /// <summary>
    /// Mints the credential on create, and stamps everything the caller must not choose.
    /// </summary>
    /// <remarks>
    /// ⚠️ <b>The plaintext exists only in this request.</b> Only its SHA-256 is stored, so a
    /// database dump is not a set of working upload credentials — which is why creation cannot be a
    /// plain save of client-supplied fields.
    /// <para>
    /// Ownership is stamped here rather than trusted from the payload. WITH CHECK
    /// runs immediately after this interceptor and re-applies the row filter to the result, so a create
    /// must produce a row its own caller could see — stamping a login the caller does not manage is
    /// refused rather than saved.
    /// </para>
    /// </remarks>
    public async ValueTask OnBeforeSaveAsync(ApiToken entity, SaveContext context)
    {
        // ⚠️ Runs on EVERY save, create and edit alike — as do the owner authorization and the
        // identity derivation below it. The early return further down is ONLY for the credential,
        // which cannot be re-derived. Everything a later request authorizes on has to be re-derived
        // here, because an edit can change which repositories a token covers AND which account it
        // claims to be.
        // ⚠️ The one field that decides the owner is `Account`, and it is never a posted value. On
        // create it is the account the New was started from: the object's Parent, which Spark resolved from
        // the sub-query and authorized itself. The attribute is read-only, so nothing posted is
        // written to it, and an edit keeps the stored account.
        if (string.IsNullOrEmpty(entity.Hash))
            entity.Account = context.PersistentObject.Parent is { Name: nameof(Account), Id: { Length: > 0 } parentId } ? Id<Account>.FromTrusted(parentId) : null;

        // Re-authorized on every save, edit included: the caller's membership of the account can
        // have been revoked since the token was minted.
        var account = entity.Account is { IsEmpty: false } accountId ? await session.LoadAsync<Account>(accountId.Value) : null;
        if (account is null || !await visibility.CanManageOwnerAsync(account.OwnerKey))
            throw new SparkValidationException(nameof(ApiToken.Account), "You do not manage that account.");

        await ValidateRepositoryScopeAsync(entity, account);
        entity.Scope = entity.RepositoryIds.Count > 0 ? ApiTokenScope.Repository : ApiTokenScope.Account;

        if (!string.IsNullOrEmpty(entity.Hash))
            return; // An edit; the credential is already minted and cannot be re-derived.

        plaintext = ApiTokenService.GenerateTokenValue();
        entity.Hash = ApiTokenService.Hash(plaintext);

        // Stamped, never trusted from the payload: the attribute is read-only in the model, so a
        // posted value is refused by IsWritableBySchema anyway, but the field was previously
        // writable AND stamped by nothing — every token made through the UI carried an empty string.
        var principal = httpContextAccessor.HttpContext?.User;
        var creator = principal is null ? null : await userManager.GetUserAsync(principal);
        entity.CreatedByUserId = creator?.Id;
        entity.CreatedAtUtc = DateTime.UtcNow;
        entity.RevokedAtUtc = null;
    }

    /// <summary>
    /// Refuses a token scoped to a repository that is not the token's own account's.
    /// </summary>
    /// <remarks>
    /// ⚠️ <b>Nothing else checks this.</b> A reference ARRAY is written straight through
    /// (<c>EntityMapper</c> hands the posted value to the property and returns), bypassing the
    /// collection guard that binds a scalar reference's id to its type — so whatever ids the client
    /// posts are what get stored. And WITH CHECK re-applies only the
    /// <c>Account</c> row filter, which says nothing about repository ownership.
    /// <para>
    /// Without this, any signed-in user could mint a token for any repository by posting its
    /// document id. Each repository must belong to <paramref name="account"/> — the account the caller
    /// was just authorized for — which is narrower than "some account the caller manages": a token
    /// for one account cannot reach into another, even one the same caller also manages.
    /// </para>
    /// </remarks>
    private async Task ValidateRepositoryScopeAsync(ApiToken entity, Account account)
    {
        if (entity.RepositoryIds.Count == 0)
            return;

        // Distinct, because a duplicated id would otherwise mean a repeated claim on the wire.
        entity.RepositoryIds = [.. entity.RepositoryIds.Distinct(StringComparer.OrdinalIgnoreCase)];

        var repositories = await session.LoadAsync<Repository>(entity.RepositoryIds);

        foreach (var id in entity.RepositoryIds)
        {
            repositories.TryGetValue(id, out var repository);

            // Unknown and foreign are refused identically — a caller must not be able to discover
            // which repository ids exist by comparing error messages.
            if (repository is null || !string.Equals(repository.Account, account.Id.Value, StringComparison.OrdinalIgnoreCase))
            {
                throw new SparkValidationException(
                    nameof(ApiToken.RepositoryIds),
                    "One of the selected repositories is not one of this account's.");
            }
        }
    }

    /// <summary>
    /// Hands the caller the one and only copy of the plaintext.
    /// </summary>
    /// <remarks>
    /// ⚠️ After the save, not before: a token the user has written down but which failed to store
    /// is worse than no token. It goes out as a notification because it is deliberately not a field
    /// — <c>ApiToken</c> has nowhere to put it, and adding one would store it.
    /// </remarks>
    public ValueTask OnAfterSaveAsync(ApiToken entity, SaveContext context)
    {
        if (plaintext is not null)
        {
            manager.Client.Notify(
                $"Copy this now, it is shown once: {plaintext}",
                NotificationKind.Success,
                TimeSpan.FromMinutes(10));
            plaintext = null;
        }

        return ValueTask.CompletedTask;
    }

    /// <summary>Set by the create path, consumed once by <see cref="OnAfterSaveAsync"/>.</summary>
    private string? plaintext;

    /// <summary>
    /// Custom query: the upload tokens of one account, parent-scoped. Source
    /// <c>Custom.Account_UploadTokens</c>, rendered as a tab on the account page.
    /// </summary>
    /// <remarks>
    /// A <c>Custom.*</c> source rather than <c>Database.*</c> because a Database query drops
    /// parentId, so it would list every token instead of the account's. The framework still applies
    /// the row rule (<c>CodeCoverageAccessRules</c>) and the sort on top of what this returns — the parent scope
    /// here is about <em>which</em> account is being shown, not about who may see it.
    /// </remarks>
    [NoInterfaceMember]
    public IQueryable<VApiToken> Account_UploadTokens(CustomQueryArgs args)
    {
        args.EnsureParent("Account");

        // By document id, the field the token stores: the view's rows, so each also carries the account's current login
        // and key (VApiToken). A view yields rows, never documents (#756 M8i).
        var account = Id<Account>.FromTrusted(args.Parent!.Id);
        return session.Query<VApiToken, ApiTokens_Overview>()
            .Where(t => t.Account == account);
    }
}
