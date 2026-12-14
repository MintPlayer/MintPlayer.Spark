using CodeCoverage.Services;
using CodeCoverage.Dependencies;
using CodeCoverage.Forge;
using System.Text.Json;
using CodeCoverage.Entities;
using CodeCoverage.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Webhooks.GitHub.Messages;
using MintPlayer.Spark.Webhooks.GitHub.Services;
using Octokit.Webhooks.Events;

namespace CodeCoverage.Recipients;

/// <summary>
/// Keeps Accounts/Repositories/Commits in sync with GitHub via App webhooks.
///
/// Subscribes to the catch-all <see cref="GitHubWebhookMessage"/> (queue
/// "spark-github-all") and dispatches on EventType, deserializing EventJson
/// per event — deliberately NOT the typed GitHubWebhookMessage&lt;TEvent&gt;
/// envelopes: the webhook processor broadcasts BOTH the catch-all and the
/// typed envelope for every event regardless of subscribers, so switching
/// would only swap which family of unconsumed messages accumulates while
/// splitting one cohesive handler into five classes (docs/PLAN.md M8 2.3).
/// </summary>
public partial class GitHubEventsRecipient : IRecipient<GitHubWebhookMessage>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IGitHubIndexQueries indexes;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ILogger<GitHubEventsRecipient> logger;
    [Inject] private readonly Microsoft.Extensions.Options.IOptions<MintPlayer.Spark.Webhooks.GitHub.Configuration.GitHubWebhooksOptions> webhookOptions;

    /// <summary>Bound on a per-account repository sweep; the session's request budget is 30.</summary>
    private const int MaxRepositoriesPerAccount = 1024;

    public async Task HandleAsync(GitHubWebhookMessage message, CancellationToken cancellationToken = default)
    {
        switch (message.EventType)
        {
            case "installation":
                await OnInstallation(Deserialize<InstallationEvent>(message), cancellationToken);
                break;
            case "installation_repositories":
                await OnInstallationRepositories(Deserialize<InstallationRepositoriesEvent>(message), cancellationToken);
                break;
            case "repository":
                await OnRepository(Deserialize<RepositoryEvent>(message), cancellationToken);
                break;
            // Two events report the same fact, and which one arrives depends on the App's event
            // subscriptions. `installation_target` is the documented one, but it is NOT among the
            // events either Coverage app subscribes to (measured 2026-09-05: member, membership,
            // organization, pull_request, push, repository, team, team_add) — and an App only
            // receives what it subscribes to, so relying on it alone would have been a handler that
            // never ran. `organization` IS subscribed and carries action `renamed`.
            case "installation_target":
            case "organization":
                await OnAccountRenamed(message, cancellationToken);
                break;
            case "push":
                await OnTagPushAsync(message, cancellationToken);
                await OnPush(Deserialize<PushEvent>(message), cancellationToken);
                break;
            case "pull_request":
                // Labels and unmerged closes concern only the merge queue, and Octokit's base PullRequestEvent drops
                // the label, so they are read from the raw payload first.
                if (await OnMergeQueuePullRequestAsync(message, cancellationToken)) break;
                await OnPullRequest(Deserialize<PullRequestEvent>(message), message, cancellationToken);
                break;
            // The merge queue's events (PRD M5). Each is raised only while the repository has something queued, so the
            // frequent check deliveries cost one point load and no message otherwise. The exception is a click on the queue
            // check's button (check_run requested_action, §0 O30): a command, raised whatever the queue holds.
            case "issue_comment":
                await OnIssueCommentAsync(message, cancellationToken);
                break;
            // The dependency updater (dependency-updates PRD §7.6, R10): a producer's release, and an advisory alert.
            case "release":
                await OnReleaseAsync(message, cancellationToken);
                break;
            case "dependabot_alert":
                await OnDependabotAlertAsync(message, cancellationToken);
                break;
            case "workflow_run":
            case "check_run":
            case "check_suite":
            case "status":
            case "pull_request_review":
                await OnMergeQueueSignalAsync(message, cancellationToken);
                break;
            default:
                return;
        }

        await session.SaveChangesAsync(cancellationToken);
    }

    private static TEvent Deserialize<TEvent>(GitHubWebhookMessage message)
        => JsonSerializer.Deserialize<TEvent>(message.EventJson)!;

    private async Task OnInstallation(InstallationEvent evt, CancellationToken ct)
    {
        var ghAccount = evt.Installation.Account;
        var account = await GetOrCreateAccount(ghAccount.Id, ct);
        account.Login = ghAccount.Login;
        account.Type = evt.Installation.TargetType.StringValue == "Organization" ? "Organization" : "User";
        account.AvatarUrl = ghAccount.AvatarUrl;

        switch (evt.Action)
        {
            case "created":
            case "unsuspend":
            case "new_permissions_accepted":
                account.InstallationId = evt.Installation.Id;

                // `repositories` is only populated on `created` (and `deleted`). An `unsuspend`
                // carries no list, so this upsert reconnects nothing — and the repositories that
                // `suspend` disconnected would stay hidden until the nightly sweep, which is a day
                // of an account's repositories silently missing after the App is re-enabled.
                // The reconcile below is what actually restores them.
                await UpsertRepositories(
                    (evt.Repositories ?? []).Select(r => (r.Id, r.Name, r.FullName, r.Private)), account, ct);
                await messageBus.BroadcastAsync(new Ingestion.ReconcileAccountMessage
                {
                    Provider = EForgeProvider.GitHub,
                    AccountId = ghAccount.Id,
                }, ct);
                break;
            case "deleted":
            case "suspend":
                account.InstallationId = null;
                // The App can no longer see anything this account owns, so nothing it owns should
                // still be advertised. The documents stay; only the advertising stops.
                //
                // ⚠️ Enumerated here and raised one event per repository, rather than sent as a single
                // account-level event. The neutral vocabulary is deliberately about REPOSITORIES
                // becoming reachable or not — an installation is GitHub's mechanism, not the domain
                // fact — so the fan-out belongs on the side that knows the mechanism. Bounded by the
                // same per-account cap as every other sweep, and an uninstall is rare.
                await RaiseConnectionLostForRepositoriesOfAsync(
                    account,
                    evt.Action == "suspend" ? DisconnectedReasons.IntegrationSuspended : DisconnectedReasons.IntegrationRemoved,
                    ct);
                break;
        }

        logger.LogInformation("Installation {Action} for {Login} ({InstallationId})",
            evt.Action, ghAccount.Login, evt.Installation.Id);
    }

    private async Task OnInstallationRepositories(InstallationRepositoriesEvent evt, CancellationToken ct)
    {
        var ghAccount = evt.Installation.Account;
        var account = await GetOrCreateAccount(ghAccount.Id, ct);
        account.Login = ghAccount.Login;
        account.AvatarUrl = ghAccount.AvatarUrl;
        account.InstallationId = evt.Installation.Id;

        await UpsertRepositories(
            (evt.RepositoriesAdded ?? []).Select(r => (r.Id, r.Name, r.FullName, r.Private)), account, ct);

        // A repository (re)joining the installation refreshes its graph mirror if it has one; it
        // never clones one (D10).
        var now = DateTimeOffset.UtcNow;
        await RequestGraphFetchAsync(
            [.. (evt.RepositoriesAdded ?? []).Select(r => Repository.DocumentId(EForgeProvider.GitHub, r.Id))],
            id => CommitGraph.CommitGraphTriggers.AddedKey(id, now), ct);

        var removedIds = (evt.RepositoriesRemoved ?? [])
            .Select(r => Repository.DocumentId(EForgeProvider.GitHub, r.Id))
            .ToArray();
        if (removedIds.Length > 0)
        {
            // Removed from the installation's selection, not removed from existence: this fires
            // when someone deselects a repository, and it is also how a transfer out of the
            // organization reaches us. Deleting here — which is what this did before, in code that
            // had never once run — would destroy every commit, build and report for a repository
            // whose owner may re-add it a minute later.
            // One neutral event per repository, carrying the account that reported the loss. The
            // stale-removal guard moved to the consumer with it: deciding whether a loss is current
            // needs only the reporting owner and the stored one, so it is neutral logic and a second
            // forge should not have to rediscover it.
            foreach (var removedId in removedIds)
            {
                await RaiseAsync(new RepositoryConnectionChanged(
                    removedId,
                    Connected: false,
                    Reason: DisconnectedReasons.RemovedFromInstallation,
                    ReportedByAccountId: account.Id.Value), ct);
            }
        }

        // The payload announces that the set changed; it cannot be trusted to say how. Narrowing an
        // installation from "all repositories" to a selected few arrives as action `added` with an
        // EMPTY repositories_removed — every repository that silently left is reported nowhere.
        // So apply the payload for the timely case, and ask GitHub for the truth.
        await messageBus.BroadcastAsync(new Ingestion.ReconcileAccountMessage
        {
            Provider = EForgeProvider.GitHub,
            AccountId = ghAccount.Id,
        }, ct);
    }

    private async Task OnRepository(RepositoryEvent evt, CancellationToken ct)
    {
        var ghRepo = evt.Repository;
        if (ghRepo is null) return;

        if (evt.Action == "deleted")
        {
            // Deleted on GitHub, so the numeric id can never come back — but the coverage history
            // is still ours and someone may still be reading a report through a link. It stops
            // being advertised; the owner decides whether the data goes, through the explicit
            // delete action.
            // Raised rather than written: "we can no longer act on this repository" is a neutral
            // fact, and the app owns what follows from it. No ReportedByAccountId — a deletion is
            // about the repository itself, not about one owner's access to it, so there is no stale
            // ownership case to settle.
            await RaiseAsync(new RepositoryConnectionChanged(
                Repository.DocumentId(EForgeProvider.GitHub, ghRepo.Id),
                Connected: false,
                Reason: DisconnectedReasons.DeletedOnForge), ct);
            return;
        }

        // Unconditional, unlike before: an account we already knew never learned that its login
        // had changed, so an organization rename left a stale login on the account and on every
        // repository under it until something happened to recreate the document.
        var account = await GetOrCreateAccount(ghRepo.Owner.Id, ct);
        account.Login = ghRepo.Owner.Login;
        account.AvatarUrl = ghRepo.Owner.AvatarUrl;
        account.Type = ghRepo.Owner.Type.StringValue == "Organization" ? "Organization" : "User";

        // Read BEFORE the upsert overwrites it. The name we knew this repository by is baked into
        // published badge URLs, and only the producer still knows it once the upsert has run — which
        // is why it travels on the event rather than being looked up by the consumer.
        var previous = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, ghRepo.Id), ct);
        var previousFullName = previous?.FullName;

        var repository = await UpsertRepository(ghRepo.Id, ghRepo.Name, ghRepo.FullName, ghRepo.Private, account, ct);
        repository.DefaultBranch = ghRepo.DefaultBranch;
        repository.Archived = ghRepo.Archived;

        // The alias history is neutral work — every forge renames repositories and every one of them
        // breaks published URLs by doing so — so it is raised rather than done here. The upsert above
        // owns the CURRENT values because they come from this payload; the event owns what the
        // repository used to be called, which is the part a second forge must not have to reinvent.
        if (evt.Action is "renamed" or "transferred")
        {
            await RaiseAsync(new RepositoryRenamed(
                repository.Id.Value,
                NewName: ghRepo.Name,
                NewFullName: ghRepo.FullName,
                NewOwnerLogin: ghRepo.FullName.Split('/')[0],
                PreviousFullName: previousFullName), ct);
        }

        // Deliberately does NOT disconnect on `transferred`, which is the opposite of what the
        // event's name suggests. Measured against the real API on 2026-09-05 by transferring
        // MintPlayer/CodeCoverage out and back:
        //
        //   into an org where the App is installed   → repository.transferred
        //                                            + installation_repositories.added
        //   out of that org                          → installation_repositories.removed ONLY
        //
        // GitHub tells the installation that GAINS a repository; the one losing it hears only
        // that its repository set shrank. So `transferred` arriving means we just acquired this
        // repository, and disconnecting here would mark a repository we can see as unreachable,
        // then rely on the `added` that follows to undo it — a correctness bug resting on the
        // delivery order of two independently queued messages. Losing a repository is
        // OnInstallationRepositories' job, and it is the only path that can observe it.
    }

    /// <summary>
    /// An account renamed itself. It keeps its numeric id, so the document is the same one — but its
    /// login, and the owner half of every full name beneath it, are now wrong.
    /// <para>
    /// Handles both <c>installation_target</c> and <c>organization</c>, because which one an App
    /// receives depends on its event subscriptions and the Coverage apps subscribe only to the
    /// latter.
    /// </para>
    /// <para>
    /// Read out of the raw payload rather than through a typed event: Octokit.Webhooks models
    /// <c>InstallationTargetEvent</c> with only the fields common to every webhook, and the ones
    /// this event exists to carry — the account and <c>changes.login.from</c> — are not among them.
    /// </para>
    /// </summary>
    private async Task OnAccountRenamed(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;

        // Only the rename matters. `organization` also fires for member_added, member_removed and
        // friends, none of which change an account's identity.
        if (root.TryGetProperty("action", out var action)
            && action.ValueKind == JsonValueKind.String
            && action.GetString() != "renamed")
        {
            return;
        }

        // `installation_target` puts the account under "account"; `organization` puts it under
        // "organization". Same shape, different key.
        if (!root.TryGetProperty("account", out var ghAccount) || ghAccount.ValueKind != JsonValueKind.Object)
        {
            if (!root.TryGetProperty("organization", out ghAccount) || ghAccount.ValueKind != JsonValueKind.Object)
                return;
        }

        // TryGetInt64 throws on a non-number rather than answering false.
        if (!ghAccount.TryGetProperty("id", out var idElement) || idElement.ValueKind != JsonValueKind.Number || !idElement.TryGetInt64(out var accountId))
            return;

        var login = ghAccount.TryGetProperty("login", out var loginElement) ? loginElement.GetString() : null;
        if (string.IsNullOrEmpty(login)) return;

        // Created if absent, because a rename for an owner we have never seen still establishes
        // who they are — unlike a merged pull request, where minting a document would invent
        // tracking nobody asked for.
        var account = await GetOrCreateAccount(accountId, ct);

        await messageBus.BroadcastAsync(new ForgeWebhookMessage<OwnerRenamed>(
            EForgeProvider.GitHub,
            new OwnerRenamed(
                AccountId: account.Id.IsEmpty ? Account.DocumentId(EForgeProvider.GitHub, accountId) : account.Id.Value,
                NewLogin: login,
                NewAvatarUrl: ghAccount.TryGetProperty("avatar_url", out var avatarElement)
                    ? avatarElement.GetString()
                    : null)), ct);
    }

    /// <summary>
    /// Segment P (P5): a person's new tag, for the version-tag check. Only creations: a deletion or a moved tag needs no
    /// check, and the App's own deletions would otherwise come back here. Bots are left out, because the App places the
    /// recorded tags itself and the versioning action writes the engine's.
    /// </summary>
    private async Task OnTagPushAsync(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        if (Text(root, "ref") is not { } reference || !reference.StartsWith("refs/tags/", StringComparison.Ordinal)) return;
        if (!Flag(root, "created") || Flag(root, "deleted")) return;
        if (Text(root, "after") is not { Length: 40 } after || HumanSender(root) is not { } pusher) return;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;
        await RaiseAsync(new TagPushed(repositoryId, reference["refs/tags/".Length..], after, pusher), ct);
    }

    private async Task OnPush(PushEvent evt, CancellationToken ct)
    {
        // Before the early returns below: a deleted branch or a pushed tag changes the graph too,
        // even though it carries no commit for the coverage side to record.
        if (evt.Repository is not null)
            await RequestGraphFetchAsync(
                [Repository.DocumentId(EForgeProvider.GitHub, evt.Repository.Id)],
                id => CommitGraph.CommitGraphTriggers.PushKey(id, evt.Ref, evt.After), ct);

        if (evt.Repository is null || evt.Deleted || evt.HeadCommit is null) return;
        if (!evt.Ref.StartsWith("refs/heads/")) return;

        var branch = evt.Ref["refs/heads/".Length..];
        var account = await GetOrCreateAccount(evt.Repository.Owner.Id, ct);
        var repository = await UpsertRepository(evt.Repository.Id, evt.Repository.Name, evt.Repository.FullName, evt.Repository.Private, account, ct);
        repository.DefaultBranch = evt.Repository.DefaultBranch;

        // The commit work itself is neutral and lives in ForgeEventsRecipient. What stays here is
        // the part only GitHub can do: reading its payload and resolving the account and repository
        // it names. Note the neutral event carries no parent — see BranchCommitPushed for why a
        // push cannot honestly supply one.
        DateTimeOffset? authoredAt = DateTimeOffset.TryParse(evt.HeadCommit.Timestamp, out var timestamp)
            ? timestamp
            : null;

        await messageBus.BroadcastAsync(new ForgeWebhookMessage<BranchCommitPushed>(
            EForgeProvider.GitHub,
            new BranchCommitPushed(
                RepositoryId: repository.Id.Value,
                Branch: branch,
                Sha: evt.After,
                Message: evt.HeadCommit.Message,
                AuthoredAt: authoredAt,
                Created: evt.Created,
                PushedByBot: evt.Sender?.Type == Octokit.Webhooks.Models.UserType.Bot,
                PusherLogin: evt.Sender?.Login)), ct);

        await RequestManifestScanAsync(evt, branch, repository, ct);
    }

    /// <summary>
    /// Rescans the repository's manifests when a push to its default branch may have changed one
    /// (dependency-updates PRD §6.3). Other branches never feed the dependency graph.
    /// </summary>
    /// <remarks>
    /// The payload's file lists decide, so an ordinary code push costs nothing. A push of
    /// <see cref="ManifestScanTriggers.PushCommitListCap"/> or more commits always scans, because
    /// GitHub truncates the list there and the missing commits could be the ones that touched a
    /// manifest. Keyed on the pushed head, so a redelivered webhook queues nothing new.
    /// </remarks>
    private async Task RequestManifestScanAsync(PushEvent evt, string branch, Repository repository, CancellationToken ct)
    {
        if (!string.Equals(branch, evt.Repository!.DefaultBranch, StringComparison.Ordinal)) return;

        var commits = evt.Commits ?? [];
        var changedPaths = commits.SelectMany(c => (c.Added ?? []).Concat(c.Modified ?? []).Concat(c.Removed ?? []));
        if (!ManifestScanTriggers.PushTouchesManifests(commits.Count, changedPaths)) return;

        await messageBus.BroadcastOnceAsync(
            new ScanRepositoryManifestsMessage { RepositoryId = repository.Id.Value },
            ManifestScanTriggers.PushKey(repository.Id.Value, evt.After),
            ct);
    }

    /// <summary>
    /// Refreshes the commit-graph mirrors of <paramref name="repositoryIds"/> that already have one
    /// (#504, D10). A repository nobody has opened the graph of has no mirror, and a push or an
    /// installation change never creates one: only a graph read does.
    /// </summary>
    /// <remarks>
    /// One load for all of them, by id, so the common case — no mirror anywhere — costs a single
    /// request and queues nothing.
    /// </remarks>
    private async Task RequestGraphFetchAsync(IReadOnlyCollection<string> repositoryIds, Func<string, string> key, CancellationToken ct)
    {
        if (repositoryIds.Count == 0) return;

        var states = await session.LoadAsync<RepositoryGraphState>(
            repositoryIds.Select(RepositoryGraphState.ForRepository), ct);
        foreach (var repositoryId in repositoryIds)
        {
            if (states.GetValueOrDefault(RepositoryGraphState.ForRepository(repositoryId)) is not { HasMirror: true }) continue;
            await messageBus.BroadcastOnceAsync(
                new CommitGraph.FetchCommitGraphMessage { RepositoryId = repositoryId, AllowClone = false },
                key(repositoryId), ct);
        }
    }

    private async Task OnPullRequest(PullRequestEvent evt, GitHubWebhookMessage message, CancellationToken ct)
    {
        if (evt.Repository is null) return;

        // Retention D4: merged PRs surrender their build data. Closed-unmerged
        // PRs keep theirs — they may reopen, and nothing about them is final.
        if (evt.Action == "closed" && evt.PullRequest.Merged == true)
        {
            // ⚠️ Loaded, never upserted. A close is not a reason to mint documents, and upserting
            // here would rewrite Repository.Account from the payload — which silently re-points a
            // repository at a different account and loses the delete-branch policy it was
            // inheriting. An unknown repository has nothing to retain and nothing to delete.
            var mergedRepository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, evt.Repository.Id), ct);
            if (mergedRepository is null) return;

            var head = evt.PullRequest.Head.Repo;
            var @base = evt.PullRequest.Base.Repo;

            await messageBus.BroadcastAsync(new ForgeWebhookMessage<PullRequestMerged>(
                EForgeProvider.GitHub,
                new PullRequestMerged(
                    RepositoryId: mergedRepository.Id.Value,
                    Number: (int)evt.Number,
                    HeadRef: evt.PullRequest.Head.Ref,
                    // Unknown counts as "from a fork". Declining to delete is recoverable;
                    // deleting someone else's branch is not.
                    HeadIsFromSameRepository: head is not null && @base is not null && head.Id == @base.Id,
                    // The merge queue's record of what it merged, when this event beats its own poll (§0 D94).
                    MergeCommitSha: evt.PullRequest.MergeCommitSha,
                    BaseRef: evt.PullRequest.Base.Ref)), ct);
            return;
        }

        // ready_for_review and a retarget may have just made the pull request one the merge queue can take, so the queue
        // offers its button again (merge-queue PRD §0 O30); a retarget also moves the base recorded below. Octokit's
        // edited event types no base change, so that one is read from the raw payload. A title or body edit raises only
        // PullRequestDescribed, for title correction.
        if (evt.Action == "edited" && TextEditedByHuman(message) && evt.PullRequest.State?.StringValue == "open"
            && await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, evt.Repository.Id), ct) is { } edited)
            await messageBus.BroadcastAsync(new ForgeWebhookMessage<PullRequestDescribed>(
                EForgeProvider.GitHub, new PullRequestDescribed(edited.Id.Value, (int)evt.Number)), ct);

        if (evt.Action is not ("opened" or "synchronize" or "reopened" or "ready_for_review")
            && !(evt.Action == "edited" && BaseChanged(message))) return;

        var pr = evt.PullRequest;
        var account = await GetOrCreateAccount(evt.Repository.Owner.Id, ct);
        var repository = await UpsertRepository(evt.Repository.Id, evt.Repository.Name, evt.Repository.FullName, evt.Repository.Private, account, ct);

        // The actions collapse to one neutral event because the app does the same thing for all of
        // them; only "was this the first open?" survives the collapse, because exactly one
        // consumer — the pending coverage comment — needs it.
        await messageBus.BroadcastAsync(new ForgeWebhookMessage<PullRequestUpdated>(
            EForgeProvider.GitHub,
            new PullRequestUpdated(
                RepositoryId: repository.Id.Value,
                Number: (int)evt.Number,
                HeadSha: pr.Head.Sha,
                HeadRef: pr.Head.Ref,
                BaseRef: pr.Base.Ref,
                BaseSha: pr.Base.Sha,
                Title: pr.Title,
                IsFirstOpen: evt.Action is "opened" or "reopened",
                AuthorIsBot: pr.User?.Type is not null && pr.User.Type == Octokit.Webhooks.Models.UserType.Bot,
                Additions: (int)pr.Additions,
                Deletions: (int)pr.Deletions,
                ChangedFiles: (int)pr.ChangedFiles)), ct);

        if (evt.Action is "opened" or "reopened")
            await messageBus.BroadcastAsync(new ForgeWebhookMessage<PullRequestDescribed>(
                EForgeProvider.GitHub, new PullRequestDescribed(repository.Id.Value, (int)evt.Number)), ct);

        if (evt.Action == "reopened")
            await messageBus.BroadcastAsync(new ForgeWebhookMessage<PullRequestReopened>(
                EForgeProvider.GitHub, new PullRequestReopened(repository.Id.Value, (int)evt.Number, pr.Head.Ref)), ct);
    }

    // ── The merge queue (PRD M5) ─────────────────────────────────────────────────────────────────────
    //
    // Read from the raw payload: the queue needs a few fields of five event types, and Octokit's typed events either
    // drop them (the label on PullRequestEvent) or declare fields required that a real delivery may omit.

    /// <summary>
    /// <c>labeled</c>/<c>unlabeled</c> become queue commands and an unmerged <c>closed</c> becomes
    /// <see cref="PullRequestClosed"/>. True when the delivery was one of those, so the coverage path skips it.
    /// </summary>
    private async Task<bool> OnMergeQueuePullRequestAsync(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        var action = Text(root, "action");
        if (action is not ("labeled" or "unlabeled" or "closed")) return false;
        if (action == "closed" && Child(root, "pull_request") is { } closed && Flag(closed, "merged"))
        {
            await OnMergedWithBackportLabelsAsync(root, closed, ct);
            return false; // the merged close is PullRequestMerged, raised by OnPullRequest
        }

        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return true;
        if (Child(root, "pull_request") is not { } pull || Number(pull, "number") is not { } number) return true;

        // #153 D10: a backport label added to a pull request that already merged asks for the backport now; one on an open
        // pull request waits for the merge, which reads the labels it carries.
        if (action == "labeled" && Flag(pull, "merged") && Child(root, "label") is { } added && BackportCommand.FromLabel(Text(added, "name")) is { } labelled)
        {
            if (HumanSender(root) is { } requester)
                await RaiseAsync(new BackportRequested(repositoryId, (int)number, [labelled], requester, EBackportSource.Label), ct);
            return true;
        }

        if (action == "closed")
        {
            await RaiseAsync(new PullRequestClosed(repositoryId, (int)number), ct);
            return true;
        }

        // T1: the actor is the signed delivery's sender, nothing else. D46: a bot never commands the queue, which is
        // also what drops this App's own label removals when it evicts.
        if (HumanSender(root) is not { } actor) return true;
        if (Child(root, "label") is not { } label || Text(label, "name") is not { Length: > 0 } labelName) return true;

        await RaiseAsync(new MergeQueueCommandIssued(
            repositoryId, (int)number,
            action == "labeled" ? EMergeQueueCommand.Enqueue : EMergeQueueCommand.Dequeue,
            actor, EMergeQueueCommandSource.Label, labelName), ct);
        return true;
    }

    /// <summary>
    /// #153 D10: the backport labels a pull request carried as it merged. The actor is the sender, who merged it, and may be
    /// a bot (this App's merge queue): the request was made by whoever applied the label, and the merge itself needed write
    /// access, so the recipient does not check the role of a merge-time request.
    /// </summary>
    private async Task OnMergedWithBackportLabelsAsync(JsonElement root, JsonElement pull, CancellationToken ct)
    {
        if (!pull.TryGetProperty("labels", out var labels) || labels.ValueKind != JsonValueKind.Array) return;
        var lines = BackportCommand.FromLabels(labels.EnumerateArray().Select(l => l.ValueKind == JsonValueKind.Object ? Text(l, "name") : null));
        if (lines.Count == 0 || Number(pull, "number") is not { } number) return;
        if (Child(root, "sender") is not { } sender || Text(sender, "login") is not { Length: > 0 } merger) return;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;
        await RaiseAsync(new BackportRequested(repositoryId, (int)number, lines, merger, EBackportSource.Merge), ct);
    }

    /// <summary>
    /// <c>/queue</c> and <c>/dequeue</c> as the first word of a new comment on a pull request (O8). The actor is the
    /// commenter (T1): "/queue as @maintainer" is still the commenter's command.
    /// </summary>
    private async Task OnIssueCommentAsync(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        if (Text(root, "action") != "created") return;
        if (Child(root, "issue") is not { } issue) return;
        if (Number(issue, "number") is not { } number) return;
        if (Child(root, "comment") is not { } comment || Text(comment, "body") is not { } body) return;

        // Segment P: /release works on an issue as well as on a pull request; the recipient checks the role (P3).
        if (ReleaseCommand.Parse(body) is { } release)
        {
            if (IsOurApp(comment) || HumanSender(root) is not { } releaser || IsBotAuthor(comment)) return;
            if (await LoadKnownRepositoryIdAsync(root, ct) is not { } releaseRepositoryId) return;
            await RaiseAsync(new ReleaseRequested(releaseRepositoryId, (int)number, release, releaser, Number(comment, "id")), ct);
            return;
        }
        if (Child(issue, "pull_request") is null) return;

        var command = body.TrimStart().Split((char[])['\r', '\n', ' ', '\t'], 2)[0].ToLowerInvariant() switch
        {
            "/queue" => EMergeQueueCommand.Enqueue,
            "/dequeue" => EMergeQueueCommand.Dequeue,
            _ => (EMergeQueueCommand?)null,
        };
        // The dependency updater's commands (§7.5): the first word of a new comment, by a person (gap E), never the App.
        var dependencyCommand = command is null ? DependencyCommandParser.Parse(body) : null;
        // #153 D10: /backport 8.x 9.x, by a person; the recipient checks the role and that the pull request merged.
        var backport = command is null && dependencyCommand is null ? BackportCommand.Parse(body) : null;
        if (command is null && dependencyCommand is null && backport is null) return;
        if (IsOurApp(comment) || HumanSender(root) is not { } actor) return;
        if (IsBotAuthor(comment)) return;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;

        if (backport is not null)
        {
            await RaiseAsync(new BackportRequested(repositoryId, (int)number, backport.Lines, actor, EBackportSource.Comment, backport.Draft,
                Number(comment, "id")), ct);
            return;
        }
        if (dependencyCommand is { } dependency)
        {
            if (Number(comment, "id") is not { } commentId) return;
            await RaiseAsync(new DependencyCommandIssued(repositoryId, (int)number, commentId, dependency.Command, dependency.Argument, actor, dependency.Malformed), ct);
            return;
        }
        await RaiseAsync(new MergeQueueCommandIssued(repositoryId, (int)number, command!.Value, actor, EMergeQueueCommandSource.Comment,
            CommentId: Number(comment, "id")), ct);
    }

    private static bool IsBotAuthor(JsonElement comment)
        => Child(comment, "user") is { } author && (Text(author, "type") == "Bot" || Text(author, "login")?.EndsWith("[bot]", StringComparison.Ordinal) == true);

    /// <summary>A published release of a known repository (§7.6, gap E's event leg); drafts and pre-releases included as
    /// GitHub publishes them, since a registry publish may follow either.</summary>
    private async Task OnReleaseAsync(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        var action = Text(root, "action");
        if (action is not ("published" or "edited")) return;
        if (Child(root, "release") is not { } release || Text(release, "tag_name") is not { Length: > 0 } tag) return;
        // #693 M11: the notes, for the changelog page; an edit of a draft is not a published Release's correction.
        var notes = new ForgeReleaseNotes(Text(release, "name") ?? "", Text(release, "body") ?? "",
            release.TryGetProperty("prerelease", out var pre) && pre.ValueKind == JsonValueKind.True, Text(release, "target_commitish"));
        if (action == "edited" && release.TryGetProperty("draft", out var draft) && draft.ValueKind == JsonValueKind.True) return;
        var published = DateTimeOffset.TryParse(Text(release, "published_at"), System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AssumeUniversal, out var at) ? at : DateTimeOffset.UtcNow;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;
        if (action == "edited") await RaiseAsync(new ReleaseEdited(repositoryId, tag, notes), ct);
        else await RaiseAsync(new ReleasePublished(repositoryId, tag, published, notes), ct);
    }

    /// <summary>
    /// A new or reopened Dependabot alert (R10): the vulnerable package, its ecosystem mapped onto the lookup records' words.
    /// Needs the App's <c>Dependabot alerts: read</c> permission and the event subscription.
    /// </summary>
    private async Task OnDependabotAlertAsync(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        if (Text(root, "action") is not ("created" or "reopened" or "reintroduced")) return;
        if (Child(root, "alert") is not { } alert || Child(alert, "dependency") is not { } dependency || Child(dependency, "package") is not { } package) return;
        if (Text(package, "name") is not { Length: > 0 } name || DependabotEcosystem(Text(package, "ecosystem")) is not { } ecosystem) return;
        var advisory = Child(alert, "security_advisory") is { } sa ? Text(sa, "ghsa_id") : null;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;
        await RaiseAsync(new DependencyAlertRaised(repositoryId, ecosystem, name, advisory), ct);
    }

    /// <summary>GitHub's advisory ecosystem words onto the lookup records' (<c>LookupRecord.Ecosystem</c>); null for one the
    /// updater does not plan.</summary>
    internal static string? DependabotEcosystem(string? word) => word?.ToLowerInvariant() switch
    {
        "npm" => "npm",
        "nuget" => "nuget",
        "pip" => "pypi",
        "maven" => "maven",
        "composer" => "composer",
        "rubygems" => "rubygems",
        "rust" => "cargo",
        "go" => "go",
        "actions" => "github-actions",
        _ => null,
    };

    /// <summary>
    /// <c>workflow_run</c>, <c>check_run</c>, <c>check_suite</c>, <c>status</c> and <c>pull_request_review</c>, raised
    /// only while the repository's queue is busy. The App's own check runs and suites are dropped (its "Merge queue"
    /// check would otherwise wake the queue about itself); its own dispatched workflow runs are not, they are the point.
    /// A click on a check run's button is neither: see <see cref="OnQueueCheckButtonAsync"/>. The one exception to "only while
    /// busy" is <see cref="CheckReported"/> (§11 D108), raised before that filter.
    /// </summary>
    private async Task OnMergeQueueSignalAsync(GitHubWebhookMessage message, CancellationToken ct)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        var action = Text(root, "action");

        if (message.EventType == "check_run" && action == "requested_action")
        {
            await OnQueueCheckButtonAsync(message, root, ct);
            return;
        }

        IForgeEvent? Build(string repositoryId) => message.EventType switch
        {
            "workflow_run" when action == "completed" && Child(root, "workflow_run") is { } run
                && Number(run, "id") is { } runId && Text(run, "head_sha") is { } runSha
                => new CiRunCompleted(repositoryId, runId, runSha, Text(run, "conclusion")),
            "check_run" when Child(root, "check_run") is { } check && !IsOurApp(check) && Text(check, "head_sha") is { } checkSha
                => new CommitChecksChanged(repositoryId, checkSha),
            "check_suite" when action == "completed" && Child(root, "check_suite") is { } suite && !IsOurApp(suite)
                && Text(suite, "head_sha") is { } suiteSha
                => new CommitChecksChanged(repositoryId, suiteSha),
            "status" when Text(root, "sha") is { } statusSha => new CommitChecksChanged(repositoryId, statusSha),
            "pull_request_review" when action is "submitted" or "dismissed" && Child(root, "pull_request") is { } reviewed
                && Number(reviewed, "number") is { } reviewedNumber
                => new PullRequestReviewed(repositoryId, (int)reviewedNumber),
            _ => null,
        };

        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;

        // Before the busy filter (§11 D108): a check that reports is a name the exclusion lists may pick, whether or not
        // anything is queued.
        await RaiseReportedCheckAsync(message.EventType, root, repositoryId, ct);
        await RaiseVersioningRunCompletedAsync(message.EventType, action, root, repositoryId, ct);
        await RaiseReleaseWorkflowRunCompletedAsync(message.EventType, action, root, repositoryId, ct);

        if (Build(repositoryId) is not { } evt) return;
        var queue = await session.LoadAsync<MergeQueue>(MergeQueue.DocumentId(repositoryId), ct);
        // The dependency updater waits for its own workflow runs and its rolling head's checks the same way, and a backport
        // for its line's regenerate run (#570 M6).
        if ((queue is null || !queue.IsBusy())
            && !await DependencyRunBusyAsync(repositoryId, ct)
            && (evt is not CiRunCompleted
                || await session.LoadAsync<BackportRegenerations>(BackportRegenerations.ForRepository(repositoryId), ct) is not { Pending.Count: > 0 }))
            return;

        switch (evt)
        {
            case CiRunCompleted e: await RaiseAsync(e, ct); break;
            case CommitChecksChanged e: await RaiseAsync(e, ct); break;
            case PullRequestReviewed e: await RaiseAsync(e, ct); break;
        }
    }

    /// <summary>
    /// <see cref="VersioningRunCompleted"/> for a finished workflow run that asked the server for version tags, before the
    /// busy filter: the comment naming what it published does not wait on a queue. Which runs did is a point load of the
    /// run's record (<see cref="VersioningRun.DocumentId"/>), so every other run raises nothing.
    /// </summary>
    private async Task RaiseVersioningRunCompletedAsync(string eventType, string? action, JsonElement root, string repositoryId, CancellationToken ct)
    {
        if (eventType != "workflow_run" || action != "completed" || Child(root, "workflow_run") is not { } run
            || Number(run, "id") is not { } runId || Number(run, "run_attempt") is not { } attempt
            || Child(root, "repository") is not { } repo || Number(repo, "id") is not { } gitHubId)
            return;
        if (!await session.ExistsAsync(typeof(VersioningRun), VersioningRun.DocumentId(EForgeProvider.GitHub, gitHubId, runId, (int)attempt), ct)) return;
        await RaiseAsync(new VersioningRunCompleted(repositoryId, runId, (int)attempt, Text(run, "conclusion"), Text(run, "html_url")), ct);
    }

    /// <summary>
    /// <see cref="ReleaseWorkflowRunCompleted"/> for a finished run an automatic release waits for, before the busy filter.
    /// Which workflow and which branches is a point load of the repository's <see cref="AutomaticRelease"/>, which only a
    /// repository with <c>versioning.lines.trigger: each-commit</c> has, so every other run raises nothing.
    /// </summary>
    private async Task RaiseReleaseWorkflowRunCompletedAsync(string eventType, string? action, JsonElement root, string repositoryId, CancellationToken ct)
    {
        if (eventType != "workflow_run" || action != "completed" || Child(root, "workflow_run") is not { } run
            || Number(run, "id") is not { } runId || Number(run, "run_attempt") is not { } attempt
            || Text(run, "path") is not { } path || Text(run, "head_branch") is not { } branch
            || Child(root, "repository") is not { } repo || Number(repo, "id") is not { } gitHubId
            || Services.GitHubForgeMergeQueue.IsForeign(run, gitHubId))
            return;
        if (await session.LoadAsync<AutomaticRelease>(AutomaticRelease.DocumentId(repositoryId), ct) is not { } state
            || !state.Follows(path, branch, Text(repo, "default_branch")))
            return;
        await RaiseAsync(new ReleaseWorkflowRunCompleted(repositoryId, runId, (int)attempt), ct);
    }

    /// <summary>
    /// <see cref="CheckReported"/> for a <c>check_run</c> another App made, or a <c>status</c>, when the name is new to the
    /// repository or a day stale (merge-queue PRD §11, D108). A <c>check_suite</c> names no check, so it raises none.
    /// </summary>
    /// <summary>A dependency run of the repository is busy: the default branch's, or a release line's (#568 D13).</summary>
    private async Task<bool> DependencyRunBusyAsync(string repositoryId, CancellationToken ct)
    {
        if (await session.LoadAsync<DependencyUpdateRun>(DependencyUpdateRun.ForRepository(repositoryId), ct) is { State: not EDependencyRunState.Idle })
            return true;
        var lines = await session.LoadStartingWithAsync<DependencyUpdateRun>(DependencyUpdateRun.LinesPrefix(repositoryId), pageSize: 64, cancellationToken: ct);
        return lines.Any(r => r.State != EDependencyRunState.Idle);
    }

    private async Task RaiseReportedCheckAsync(string eventType, JsonElement root, string repositoryId, CancellationToken ct)
    {
        var reported = eventType switch
        {
            "check_run" when Child(root, "check_run") is { } check && !IsOurApp(check) && Text(check, "name") is { Length: > 0 } name
                => new ForgeCheck
                {
                    Name = name, Kind = EForgeCheckKind.CheckRun, AppSlug = Child(check, "app") is { } app ? Text(app, "slug") : null,
                    // The App's id is what a ruleset pins the check to (#714 Dec4).
                    AppId = Child(check, "app") is { } pinned && pinned.TryGetProperty("id", out var id)
                        && id.ValueKind == JsonValueKind.Number && id.TryGetInt64(out var appId) ? appId : null,
                    // GitHub lists the pull requests whose head the run is on; a fork's are not listed, and a status
                    // names none, so those count only once the queue or the backfill sees them on a pull request (#554).
                    OnPullRequest = check.TryGetProperty("pull_requests", out var pulls)
                        && pulls.ValueKind == JsonValueKind.Array && pulls.GetArrayLength() > 0,
                },
            "status" when Text(root, "context") is { Length: > 0 } context
                => new ForgeCheck { Name = context, Kind = EForgeCheckKind.Status },
            _ => null,
        };
        if (reported is null) return;

        // A point load the session already holds: LoadKnownRepositoryIdAsync read the same document.
        var repository = await session.LoadAsync<Repository>(repositoryId, ct);
        foreach (var due in ForgeCheck.Due(repository?.KnownChecks, [reported], DateTimeOffset.UtcNow.UtcDateTime))
            await RaiseAsync(new CheckReported(repositoryId, due.Name, due.Kind, due.AppSlug, due.OnPullRequest, due.AppId), ct);
    }

    /// <summary>
    /// A click on a button of the queue's own check: "Add to merge queue" (merge-queue PRD §0 O30) or, while the pull
    /// request waits in line, "Remove from queue" (§0 O32). GitHub's <c>check_run</c> <c>requested_action</c>, which GitHub
    /// delivers only to the App that made the check run. It is the clicker's enqueue or dequeue command, and from here on
    /// a label, a <c>/queue</c> or a <c>/dequeue</c> in all but its source.
    /// </summary>
    /// <remarks>
    /// ⚠️ Both filters every other check delivery passes through would drop it, and must not. The self-echo filter: the
    /// check run is the App's own, which is exactly how a click on the queue's button is told from anything else, while
    /// the actor is the delivery's sender (T1), a person (D46). The busy filter: a click on an idle repository is the very
    /// one that fills its queue.
    /// </remarks>
    private async Task OnQueueCheckButtonAsync(GitHubWebhookMessage message, JsonElement root, CancellationToken ct)
    {
        if (Child(root, "check_run") is { } title && IsOurApp(title) && Text(title, "name") == PrTitleCheck.Name)
        {
            await OnTitleCheckButtonAsync(root, title, ct);
            return;
        }
        if (Child(root, "check_run") is not { } check || !IsOurApp(check) || Text(check, "name") != CheckGate.QueueCheckName) return;
        if (Child(root, "requested_action") is not { } requested || ButtonCommand(Text(requested, "identifier")) is not { } command) return;
        if (HumanSender(root) is not { } actor) return;
        if (CheckRunPullRequest(check) is not { } number) return;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;

        await RaiseAsync(new MergeQueueCommandIssued(repositoryId, number, command, actor, EMergeQueueCommandSource.Check), ct);
        logger.LogInformation("Merge queue: {Command} of #{Number} in {Repository} by @{Actor} (check button)",
            command == EMergeQueueCommand.Enqueue ? "enqueue" : "dequeue", number, message.RepositoryFullName, actor);
    }

    /// <summary>#693 D12: a click on a button of the "PR title" check, the clicker's choice of the pull request's type.</summary>
    private async Task OnTitleCheckButtonAsync(JsonElement root, JsonElement check, CancellationToken ct)
    {
        if (Child(root, "requested_action") is not { } requested || Text(requested, "identifier") is not { } identifier || !PrTitleCheck.IsButton(identifier)) return;
        if (HumanSender(root) is not { } actor) return;
        if (CheckRunPullRequest(check) is not { } number) return;
        if (await LoadKnownRepositoryIdAsync(root, ct) is not { } repositoryId) return;

        await RaiseAsync(new PullRequestTypeChosen(repositoryId, number, identifier, actor), ct);
    }

    /// <summary>The command a button of the queue's check stands for; null for any other identifier.</summary>
    private static EMergeQueueCommand? ButtonCommand(string? identifier)
        => identifier == ForgeQueueCheckAction.Enqueue.Identifier ? EMergeQueueCommand.Enqueue
         : identifier == ForgeQueueCheckAction.Dequeue.Identifier ? EMergeQueueCommand.Dequeue
         : null;

    /// <summary>
    /// The pull request a check run of the queue speaks for: its <c>external_id</c>, which the queue writes because GitHub
    /// lists no pull request on the check run of a fork's commit; else the one pull request GitHub lists.
    /// </summary>
    private static int? CheckRunPullRequest(JsonElement check)
    {
        if (Text(check, "external_id") is { } externalId
            && int.TryParse(externalId, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var number) && number > 0)
            return number;
        return check.TryGetProperty("pull_requests", out var pulls) && pulls.ValueKind == JsonValueKind.Array && pulls.GetArrayLength() == 1
               && Number(pulls[0], "number") is { } listed and > 0 and <= int.MaxValue
            ? (int)listed
            : null;
    }

    /// <summary>Whether a <c>pull_request</c> <c>edited</c> delivery changed the base branch (<c>changes.base</c>).</summary>
    private static bool BaseChanged(GitHubWebhookMessage message)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        return Child(payload.RootElement, "changes") is { } changes && Child(changes, "base") is not null;
    }

    /// <summary>
    /// The edit changed the title or the body, and a person made it (versioning PRD D14). A bot's edit, the app's own title
    /// correction among them, is skipped: the builder is a fixed point anyway, this only saves the round trip.
    /// </summary>
    internal static bool TextEditedByHuman(GitHubWebhookMessage message)
    {
        using var payload = JsonDocument.Parse(message.EventJson);
        var root = payload.RootElement;
        if (Child(root, "changes") is not { } changes || (Child(changes, "title") is null && Child(changes, "body") is null)) return false;
        return Child(root, "sender") is not { } sender
               || (Text(sender, "type") != "Bot" && Text(sender, "login")?.EndsWith("[bot]", StringComparison.Ordinal) != true);
    }

    /// <summary>The stored repository the payload's <c>repository.id</c> names, or null for one we do not know.</summary>
    /// <remarks>Loaded, never upserted: a label or a check is not a reason to mint documents.</remarks>
    private async Task<string?> LoadKnownRepositoryIdAsync(JsonElement root, CancellationToken ct)
    {
        if (Child(root, "repository") is not { } repo || Number(repo, "id") is not { } gitHubId) return null;
        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, gitHubId), ct);
        return repository?.Id.Value;
    }

    /// <summary>The sender's login, or null when the sender is a bot (D46) or absent.</summary>
    private static string? HumanSender(JsonElement root)
        => Child(root, "sender") is { } sender && Text(sender, "type") != "Bot" && Text(sender, "login") is { Length: > 0 } login
           && !login.EndsWith("[bot]", StringComparison.Ordinal)
            ? login
            : null;

    /// <summary>Whether <paramref name="resource"/> was made by this App (<c>app.id</c> or <c>performed_via_github_app.id</c>).</summary>
    /// <remarks>Unconfigured App id: nothing is ours, the same fail-open choice as <c>ProjectAutomationRouter</c>.</remarks>
    private bool IsOurApp(JsonElement resource)
    {
        if (webhookOptions.Value.ProductionAppId is not { } appId) return false;
        foreach (var name in new[] { "app", "performed_via_github_app" })
            if (Child(resource, name) is { } app && Number(app, "id") == appId)
                return true;
        return false;
    }

    private static JsonElement? Child(JsonElement element, string name)
        => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Object
            ? value
            : null;

    private static string? Text(JsonElement element, string name)
        => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static long? Number(JsonElement element, string name)
        => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number
           && value.TryGetInt64(out var number)
            ? number
            : null;

    private static bool Flag(JsonElement element, string name)
        => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;

    private async Task<Account> GetOrCreateAccount(long gitHubId, CancellationToken ct)
    {
        var id = Account.DocumentId(EForgeProvider.GitHub, gitHubId);
        var account = await session.LoadAsync<Account>(id, ct);
        if (account is null)
        {
            account = new Account { GitHubId = gitHubId }.ApplyPrSizeDefaults();
            await session.StoreAsync(account, id, ct);
        }
        return account;
    }

    private async Task<Repository> UpsertRepository(long gitHubId, string name, string fullName, bool isPrivate, Account account, CancellationToken ct)
    {
        var id = Repository.DocumentId(EForgeProvider.GitHub, gitHubId);
        var repository = await session.LoadAsync<Repository>(id, ct);
        if (repository is null)
        {
            repository = new Repository { GitHubId = gitHubId };
            await session.StoreAsync(repository, id, ct);
        }
        ApplyRepositoryFields(repository, name, fullName, isPrivate, account);
        return repository;
    }

    /// <summary>
    /// One round-trip for the whole batch: an installation event carries every
    /// repository the App was granted, and a per-repo LoadAsync loop blows
    /// RavenDB's 30-requests-per-session cap on any real account.
    /// </summary>
    private async Task UpsertRepositories(
        IEnumerable<(long GitHubId, string Name, string FullName, bool IsPrivate)> repos, Account account, CancellationToken ct)
    {
        var items = repos.ToList();
        if (items.Count == 0) return;

        var loaded = await session.LoadAsync<Repository>(
            items.Select(r => Repository.DocumentId(EForgeProvider.GitHub, r.GitHubId)), ct);

        foreach (var item in items)
        {
            var id = Repository.DocumentId(EForgeProvider.GitHub, item.GitHubId);
            var repository = loaded.GetValueOrDefault(id);
            if (repository is null)
            {
                repository = new Repository { GitHubId = item.GitHubId };
                await session.StoreAsync(repository, id, ct);
            }
            ApplyRepositoryFields(repository, item.Name, item.FullName, item.IsPrivate, account);
        }
    }

    private static void ApplyRepositoryFields(Repository repository, string name, string fullName, bool isPrivate, Account account)
    {
        repository.Account = account.Id.Value;
        repository.Name = name;
        repository.FullName = fullName;
        repository.OwnerLogin = fullName.Split('/')[0];
        repository.IsPrivate = isPrivate;

        // Every caller of this reached us through an installation the App still holds, which is
        // itself the proof that the repository is reachable. The one exception — a transfer, where
        // the payload proves the opposite — disconnects again after upserting, deliberately.
        repository.MarkConnected();
    }

    /// <summary>
    /// Publishes one neutral event, wrapped in the envelope that names this forge.
    /// </summary>
    /// <remarks>
    /// A named helper rather than an inline <c>BroadcastAsync</c> at each site, so that every event
    /// this normaliser raises is greppable in one place — which is what a reader checking "does
    /// GitHub raise all of them" actually needs.
    /// </remarks>
    private Task RaiseAsync<TEvent>(TEvent evt, CancellationToken ct) where TEvent : class, IForgeEvent
        => messageBus.BroadcastAsync(new ForgeWebhookMessage<TEvent>(EForgeProvider.GitHub, evt), ct);

    /// <summary>
    /// Raises one <see cref="RepositoryConnectionChanged"/> per repository this account owns.
    /// </summary>
    /// <remarks>
    /// The account is passed as the reporter, so the consumer's stale-loss guard can tell this from
    /// a removal reported by an owner the repository has already left.
    /// </remarks>
    private async Task RaiseConnectionLostForRepositoriesOfAsync(Account account, string reason, CancellationToken ct)
    {
        foreach (var repository in await LoadRepositoriesOfAsync(account, ct))
        {
            if (repository.Id.IsEmpty) continue;
            await RaiseAsync(new RepositoryConnectionChanged(
                repository.Id.Value, Connected: false, Reason: reason, ReportedByAccountId: account.Id.Value), ct);
        }
    }

    /// <summary>
    /// The repositories owned by an account, by the <see cref="Repository.Account"/> reference
    /// rather than by <c>OwnerLogin</c>: a rename changes the login, and the callers here are
    /// precisely the ones that run while it is changing.
    /// </summary>
    private async Task<IReadOnlyList<Repository>> LoadRepositoriesOfAsync(Account account, CancellationToken ct)
    {
        if (account.Id.IsEmpty) return [];

        // One query, not a load per repository — this runs inside a session whose request budget
        // is 30, and a real organization has more repositories than that.
        return await indexes.RepositoriesOfAccountAsync(session, account.Id.Value, MaxRepositoriesPerAccount, ct);
    }

}
