using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Logging.Models;

namespace CodeCoverage.Security;

/// <summary>
/// Which rows a caller reaches through Spark, and which attributes of them. Two questions, never one (dependency-updates PRD
/// D-O12, R39): <b>may see</b> is the owner set, which on GitHub includes read access to a single repository, and <b>manages</b> is an
/// organization's active owner, a personal account's own user, or a repository's administrator. <see cref="ISparkVisibility"/>
/// answers both, once per request.
/// </summary>
/// <remarks>
/// ⚠️ The write rules are the access control, not a refinement of it: security.json grants <c>Edit/Repository</c>,
/// <c>Edit/Account</c> and the token rights to every signed-in user, because every signed-in user manages something.
/// </remarks>
public sealed partial class CodeCoverageAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly ISparkSession session;

    /// <summary>The owners a viewer may see, as <c>provider:login</c> keys. Empty for a visitor.</summary>
    public sealed record Viewer(IReadOnlyCollection<string> Owners);

    /// <summary>What a viewer manages: accounts, and single repositories of other accounts.</summary>
    /// <param name="Owners">Owner keys.</param>
    /// <param name="Repositories">Typed, so the store matches the document key ignoring case.</param>
    /// <param name="ReadsAccountSettings">Holds <c>ReadSettings/Account</c>: the administrators.</param>
    /// <param name="ReadsRepositorySettings">Holds <c>ReadSettings/Repository</c>.</param>
    public sealed record Manager(
        IReadOnlyCollection<string> Owners, IReadOnlyCollection<Id<Repository>> Repositories, bool ReadsAccountSettings, bool ReadsRepositorySettings);

    /// <summary>The repositories a viewer may see: the public ones, and those of their owner set.</summary>
    public sealed record Visible(IReadOnlyCollection<string> Repositories);

    /// <summary>The accounts whose upload tokens a viewer manages. The elements have the reference's own type.</summary>
    public sealed record TokenManager(IReadOnlyCollection<Id<Account>?> Accounts);

    /// <summary>The GitHub logins whose boards a viewer may see, or manages when the action writes.</summary>
    public sealed record BoardOwners(IReadOnlyCollection<string> Logins);

    /// <summary>The repositories whose logs a viewer reads in full.</summary>
    public sealed record LogManager(IReadOnlyCollection<string> Repositories)
    {
        /// <summary>Whether a log's record is one of them, or a command on one of them. The id of a command holds its repository's.</summary>
        public bool Manages(string? related)
            => related is { Length: > 0 }
                && Repositories.Contains(related.StartsWith(CommandInvocation.Prefix, StringComparison.OrdinalIgnoreCase)
                    ? "Repositories/" + string.Join('/', related.Split('/').Skip(1).Take(2))
                    : related);
    }

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<CodeCoverageAccessRules, Viewer>(async (self, _) => new(IgnoringCase(await self.visibility.GetAllowedOwnersAsync())));
        rules.Scope<CodeCoverageAccessRules, Manager>(async (self, ct) => new(
            IgnoringCase(await self.visibility.GetManagedOwnersAsync()),
            [.. (await self.visibility.GetAdministeredRepositoryIdsAsync()).Select(Id<Repository>.FromTrusted)],
            await self.permissions.IsAllowedAsync(OwnerSettingsRights.ReadSettings, nameof(Account), ct),
            await self.permissions.IsAllowedAsync(OwnerSettingsRights.ReadSettings, nameof(Repository), ct)));
        rules.Scope<CodeCoverageAccessRules, Visible>(async (self, _) => new(await self.visibility.GetVisibleRepositoryIdsAsync()));
        rules.Scope<CodeCoverageAccessRules, TokenManager>(async (self, ct) => await self.TokenManagerAsync(ct));
        rules.Scope<CodeCoverageAccessRules, BoardOwners>(async (self, context, _) => new(IgnoringCase(GitHubProjectVisibility.GitHubLoginsOf(
            context.Action is "Query" or "Read" ? await self.visibility.GetAllowedOwnersAsync() : await self.visibility.GetManagedOwnersAsync()))));
        rules.Scope<CodeCoverageAccessRules, LogManager>(async (self, ct) => await self.LogManagerAsync(ct));

        // An account's public face is what the forge publishes itself. Its settings are its managers' and the administrators' to
        // read (D-A3), and its managers' alone to change (D-A4). Deny by default: a setting added later is hidden too.
        rules.For<Account>().Using<Manager>("Account settings")
            .Read((row, me) => true)
            .Write((row, me) => me.Owners.Contains(row.OwnerKey))
            .Hide([.. OwnerSettings.ProtectedAccountAttributes], unless: (row, me) => me.ReadsAccountSettings || me.Owners.Contains(row.OwnerKey));

        // The one place where a list shows less than a page: it stops advertising a repository we lost access to, while its
        // page keeps answering, or every shared report link and README badge dies with the transfer. `!= Disconnected`, never
        // `== Connected`: a document from before the field has none, and an absent field equals nothing in RavenDB.
        rules.For<Repository>().Using<Viewer>("Visible repositories")
            .Read((row, me) => !row.IsPrivate || me.Owners.Contains(row.OwnerKey))
            .Query((row, me) => (row.Connection != RepositoryConnection.Disconnected && !row.IsPrivate) || me.Owners.Contains(row.OwnerKey))
            .WriteAsRead();

        // The badge token opens a private repository's badge, so an administrator reads the settings and not that.
        rules.For<Repository>().Using<Manager>("Repository settings")
            .Read((row, me) => true)
            .Write((row, me) => me.Owners.Contains(row.OwnerKey) || me.Repositories.Contains(row.Id))
            .Hide([.. OwnerSettings.ProtectedRepositoryAttributes],
                unless: (row, me) => me.ReadsRepositorySettings || me.Owners.Contains(row.OwnerKey) || me.Repositories.Contains(row.Id))
            .Hide([nameof(Repository.BadgeToken)], unless: (row, me) => me.Owners.Contains(row.OwnerKey) || me.Repositories.Contains(row.Id));

        // What hangs on a repository is visible exactly when the repository is. A stored reference keeps its legacy casing, so the
        // set ignores case.
        rules.For<Commit>().Using<Visible>("Commits of visible repositories")
            .Read((row, me) => me.Repositories.Contains(row.Repository!))
            .WriteAsRead();
        rules.For<BackportAttempt>().Using<Visible>("Backports of visible repositories")
            .Read((row, me) => me.Repositories.Contains(row.Repository))
            .WriteAsRead();
        rules.For<ChangelogRelease>().Using<Visible>("Changelogs of visible repositories")
            .Read((row, me) => me.Repositories.Contains(row.Repository))
            .WriteAsRead();
        rules.For<UpcomingChangelog>().Using<Visible>("Upcoming changelogs of visible repositories")
            .Read((row, me) => me.Repositories.Contains(row.Repository))
            .WriteAsRead();
        rules.For<CommandInvocation>().Using<Visible>("Commands on visible repositories")
            .Read((row, me) => me.Repositories.Contains(row.Repository))
            .WriteAsRead();
        rules.For<VersioningRun>().Using<Visible>("Versioning runs of visible repositories")
            .Read((row, me) => me.Repositories.Contains(row.Repository))
            .WriteAsRead();

        rules.For<Build>().Using("Builds of visible repositories")
            .Check<CodeCoverageAccessRules>(
                "A build names its commit alone, and the repository is inside that id, in one of two shapes.",
                async (self, rows, _, _) =>
                {
                    var visible = await self.visibility.GetVisibleRepositoryIdsAsync();
                    return [.. rows.Where(row => RepositoryOf(row) is { } repository && visible.Contains(repository))];
                });

        // An upload token is one account's credential. Its hash never leaves the server at all ([IgnoreProperty]).
        rules.For<ApiToken>().Using<TokenManager>("Tokens of managed accounts")
            .Read((row, me) => me.Accounts.Contains(row.Account))
            .WriteAsRead();

        // Unlike a repository, a board has no public tier and is gone for its owner too once it is disconnected.
        rules.For<GitHubProject>().Using<BoardOwners>("Boards")
            .Read((row, me) => row.Connection != RepositoryConnection.Disconnected && me.Logins.Contains(row.OwnerLogin))
            .WriteAsRead();

        // #660: a stack trace can name what only the repository's managers may know. Who may open a log is the Logging package's rule.
        rules.For<Log>().Using<LogManager>("Exceptions are for managers")
            .Hide(["Entries.Exception"], unless: (row, me) => me.Manages(row.RelatedPersistentObjectId));

        rules.NoRowRule("Copied from what the platforms publish themselves (release indexes, npm dist-tags), and nobody writes one through Spark.", typeof(PlatformRelease));
        rules.NoRowRule("The state of the commit graphs, which only administrators hold a right on.", typeof(RepositoryGraphState));
        rules.NoRowRule(
            "Options of a picker, never documents: each query answers from the parent the caller was allowed to read, and only to who manages it (ForgeCheckActions, ProjectColumnActions).",
            typeof(ForgeCheck), typeof(ProjectColumn));
    }

    private static HashSet<string> IgnoringCase(IEnumerable<string> values) => new(values, StringComparer.OrdinalIgnoreCase);

    /// <summary>The id format has one reader, <see cref="Commit.TryParseRepository"/>. No repository in the id: nobody sees the build.</summary>
    private static string? RepositoryOf(Build build)
        => Commit.TryParseRepository(build.Commit, out var provider, out var repositoryId) ? Repository.DocumentId(provider, repositoryId) : null;

    /// <summary>The visibility answers in owner keys, and a token names its account by document id.</summary>
    private async Task<TokenManager> TokenManagerAsync(CancellationToken cancellationToken)
    {
        var owners = await visibility.GetManagedOwnersAsync();
        if (owners.Length == 0)
            return new([]);
        var accounts = await session.ToListAsync(session.Query<Indexes.VAccount, Indexes.Accounts_Overview_View>()
            .Where(a => owners.Contains(a.OwnerKey)), cancellationToken);
        return new([.. accounts.Select(a => a.Id).OfType<string>().Select(id => (Id<Account>?)Id<Account>.FromTrusted(id))]);
    }

    private async Task<LogManager> LogManagerAsync(CancellationToken cancellationToken)
    {
        var repositories = IgnoringCase(await visibility.GetAdministeredRepositoryIdsAsync());
        var owners = await visibility.GetManagedOwnersAsync();
        if (owners.Length > 0)
        {
            var managed = await session.ToListAsync(session.Query<Indexes.VRepository, Indexes.Repositories_Overview_View>()
                .Where(r => owners.Contains(r.OwnerKey)), cancellationToken);
            repositories.UnionWith(managed.Select(r => r.Id).OfType<string>());
        }
        return new(repositories);
    }
}
