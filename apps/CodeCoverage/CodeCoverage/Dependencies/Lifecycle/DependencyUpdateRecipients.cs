using MintPlayer.Spark;
using CodeCoverage.Commands;
using CodeCoverage.Dependencies.Policy;
using CodeCoverage.Entities;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;

namespace CodeCoverage.Dependencies.Lifecycle;

/// <summary>The saga's own lane: every step, every signal and the propagation messages.</summary>
public partial class DependencyUpdateRecipient :
    IRecipient<DependencyUpdateStepMessage>,
    IRecipient<DependencyUpdateSignalMessage>,
    IRecipient<DependencyProducerEventMessage>,
    IRecipient<DependencyPropagationMessage>
{
    [Inject] private readonly IDependencyUpdateEngine engine;
    [Inject] private readonly IDependencyPropagation propagation;
    [Inject] private readonly IDependencyRateLimitNotes rateLimits;

    public Task HandleAsync(DependencyUpdateStepMessage message, CancellationToken cancellationToken = default)
        => rateLimits.WatchAsync(message.RepositoryId, () => engine.HandleStepAsync(message, cancellationToken), cancellationToken);

    public Task HandleAsync(DependencyUpdateSignalMessage message, CancellationToken cancellationToken = default)
        => rateLimits.WatchAsync(message.RepositoryId, () => engine.HandleSignalAsync(message, cancellationToken), cancellationToken);

    public Task HandleAsync(DependencyProducerEventMessage message, CancellationToken cancellationToken = default)
        => propagation.RecordAsync(message, cancellationToken);

    public Task HandleAsync(DependencyPropagationMessage message, CancellationToken cancellationToken = default)
        => propagation.PropagateAsync(message, cancellationToken);
}

/// <summary>A producer's release or default-branch push, forwarded onto the saga's lane so the fleet state is written in one place.</summary>
[MessageQueue(CoverageQueues.DependencyUpdates)]
public sealed record DependencyProducerEventMessage
{
    public required string AccountId { get; init; }
    public required string ProducerRepositoryId { get; init; }
    public required string Kind { get; init; }
    public string? Reference { get; init; }
    public required DateTime AtUtc { get; init; }
}

/// <summary>
/// Turns the neutral forge events the updater cares about into signals on its lane. A filter, then a forward: point loads by
/// id decide whether a run could care (the repository's run document names the pull request or the workflow run).
/// </summary>
public partial class DependencyUpdateEventsRecipient :
    IRecipient<ForgeWebhookMessage<DependencyCommandIssued>>,
    IRecipient<ForgeWebhookMessage<CiRunCompleted>>,
    IRecipient<ForgeWebhookMessage<CommitChecksChanged>>,
    IRecipient<ForgeWebhookMessage<PullRequestMerged>>,
    IRecipient<ForgeWebhookMessage<PullRequestClosed>>,
    IRecipient<ForgeWebhookMessage<PullRequestReopened>>,
    IRecipient<ForgeWebhookMessage<DependencyAlertRaised>>,
    IRecipient<ForgeWebhookMessage<ReleasePublished>>,
    IRecipient<ForgeWebhookMessage<BranchCommitPushed>>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ICommandLifecycle commands;

    /// <remarks>
    /// #660: the run's engine handles a command on its own pull request. A command on another pull request of a repository
    /// that uses the updater is answered here with 👎; in a repository that does not, it is somebody else's (other bots read
    /// <c>/approve</c> and <c>/hold</c> too), and is left alone.
    /// </remarks>
    public async Task HandleAsync(ForgeWebhookMessage<DependencyCommandIssued> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        var runs = await RunsAsync(evt.RepositoryId, cancellationToken);
        var handled = false;
        foreach (var run in runs)
            if (run.PullRequestNumber == evt.Number)
            {
                handled = true;
                await SignalAsync(new DependencyUpdateSignalMessage
                {
                    RepositoryId = evt.RepositoryId, Line = run.Line, Kind = EDependencySignal.Command, Number = evt.Number, CommentId = evt.CommentId,
                    Command = evt.Command, Argument = evt.Argument, Actor = evt.ActorLogin, Malformed = evt.Malformed,
                }, cancellationToken);
            }
        if (handled || runs.Count == 0 || await session.LoadAsync<Repository>(evt.RepositoryId, cancellationToken) is not { } repository) return;
        var invocation = await commands.BeginAsync(repository, evt.Number, evt.CommentId, DependencyUpdateEngine.CommandText(evt.Command, evt.Argument), evt.ActorLogin,
            cancellationToken);
        await commands.FinishAsync(invocation, ECommandOutcome.Refused,
            $"#{evt.Number} is not a dependency update pull request; `/{evt.Command.ToString().ToLowerInvariant()}` works on the one the bot opened.", cancellationToken);
    }

    public async Task HandleAsync(ForgeWebhookMessage<CiRunCompleted> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        foreach (var run in await RunsAsync(evt.RepositoryId, cancellationToken))
            if (run.Pending()?.RunId == evt.RunId)
                await SignalAsync(new DependencyUpdateSignalMessage { RepositoryId = evt.RepositoryId, Line = run.Line, Kind = EDependencySignal.RunCompleted, RunId = evt.RunId }, cancellationToken);
    }

    public async Task HandleAsync(ForgeWebhookMessage<CommitChecksChanged> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        foreach (var run in await RunsAsync(evt.RepositoryId, cancellationToken))
            if (run.State is EDependencyRunState.AwaitingChecks or EDependencyRunState.Bisecting && string.Equals(run.RollingSha, evt.Sha, StringComparison.OrdinalIgnoreCase))
                await SignalAsync(new DependencyUpdateSignalMessage { RepositoryId = evt.RepositoryId, Line = run.Line, Kind = EDependencySignal.ChecksChanged, Sha = evt.Sha }, cancellationToken);
    }

    public async Task HandleAsync(ForgeWebhookMessage<PullRequestMerged> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        foreach (var run in await RunsAsync(evt.RepositoryId, cancellationToken))
            if (run.PullRequestNumber == evt.Number || run.OnboardingPullRequestNumber == evt.Number)
                await SignalAsync(new DependencyUpdateSignalMessage { RepositoryId = evt.RepositoryId, Line = run.Line, Kind = EDependencySignal.Merged, Number = evt.Number }, cancellationToken);
    }

    public async Task HandleAsync(ForgeWebhookMessage<PullRequestClosed> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        foreach (var run in await RunsAsync(evt.RepositoryId, cancellationToken))
            if (run.PullRequestNumber == evt.Number || run.OnboardingPullRequestNumber == evt.Number)
                await SignalAsync(new DependencyUpdateSignalMessage { RepositoryId = evt.RepositoryId, Line = run.Line, Kind = EDependencySignal.Closed, Number = evt.Number }, cancellationToken);
    }

    /// <summary>#683 H5: a reopened pull request from a run's rolling branch that the run no longer tracks.</summary>
    public async Task HandleAsync(ForgeWebhookMessage<PullRequestReopened> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        foreach (var run in await RunsAsync(evt.RepositoryId, cancellationToken))
            if (run.RollingBranchName == evt.HeadRef && run.PullRequestNumber != evt.Number)
                await SignalAsync(new DependencyUpdateSignalMessage { RepositoryId = evt.RepositoryId, Line = run.Line, Kind = EDependencySignal.Reopened, Number = evt.Number }, cancellationToken);
    }

    /// <summary>
    /// R10: a vulnerable dependency starts an out-of-slot security run (or waits for the current one); #568 D13: each release
    /// line with a run of its own gets one too, since the line ships the same dependency.
    /// </summary>
    public async Task HandleAsync(ForgeWebhookMessage<DependencyAlertRaised> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        if (await session.LoadAsync<Repository>(evt.RepositoryId, cancellationToken) is not { } repository) return;
        var account = repository.Account is null ? null : await session.LoadAsync<Account>(repository.Account, cancellationToken);
        if (!Repository.ResolveDependencyUpdates(repository, account)) return;
        var lines = (await RunsAsync(evt.RepositoryId, cancellationToken)).Where(r => r.Line is not null).Select(r => r.Line);
        foreach (var line in lines.Prepend(null))
            await SignalAsync(new DependencyUpdateSignalMessage
            {
                RepositoryId = evt.RepositoryId, Line = line, Kind = EDependencySignal.Trigger, Trigger = EDependencyRunTrigger.Security,
                SecurityFixes = [new DependencySecurityFixRecord { Ecosystem = evt.Ecosystem, DepName = evt.DepName, Advisory = evt.Advisory }],
            }, cancellationToken);
    }

    public Task HandleAsync(ForgeWebhookMessage<ReleasePublished> message, CancellationToken cancellationToken = default)
        => ProducerAsync(message.Event.RepositoryId, "release", message.Event.Tag, message.Event.PublishedAt.UtcDateTime, null, cancellationToken);

    public Task HandleAsync(ForgeWebhookMessage<BranchCommitPushed> message, CancellationToken cancellationToken = default)
        => message.Event.Branch.StartsWith("mintplayer/", StringComparison.Ordinal) || message.Event.Branch.StartsWith("mq/", StringComparison.Ordinal)
            ? Task.CompletedTask
            : ProducerAsync(message.Event.RepositoryId, "push", message.Event.Sha, DateTime.UtcNow, message.Event.Branch, cancellationToken);

    /// <summary>§7.6: only a repository on an account that declares a package is a producer; only its default branch publishes.</summary>
    private async Task ProducerAsync(string repositoryId, string kind, string? reference, DateTime atUtc, string? branch, CancellationToken ct)
    {
        if (await session.LoadAsync<Repository>(repositoryId, ct) is not { Account: { } accountId } repository) return;
        if (branch is not null && branch != repository.DefaultBranch) return;
        if (await session.LoadAsync<RepositoryManifest>(RepositoryManifest.ForRepository(repositoryId), ct) is not { Produces.Count: > 0 }) return;
        await messageBus.BroadcastAsync(new DependencyProducerEventMessage
        {
            AccountId = accountId, ProducerRepositoryId = repositoryId, Kind = kind, Reference = reference, AtUtc = atUtc,
        }, ct);
    }

    /// <summary>The repository's run on its default branch, then its release lines' runs (#568 D13); each event goes to the run it is about.</summary>
    private async Task<IReadOnlyList<DependencyUpdateRun>> RunsAsync(string repositoryId, CancellationToken ct)
    {
        if (!repositoryId.StartsWith("Repositories/", StringComparison.OrdinalIgnoreCase)) return [];
        var runs = new List<DependencyUpdateRun>();
        if (await session.LoadAsync<DependencyUpdateRun>(DependencyUpdateRun.ForRepository(repositoryId), ct) is { } main) runs.Add(main);
        runs.AddRange(await session.LoadStartingWithAsync<DependencyUpdateRun>(DependencyUpdateRun.LinesPrefix(repositoryId), pageSize: 64, cancellationToken: ct));
        return runs;
    }

    private Task SignalAsync(DependencyUpdateSignalMessage signal, CancellationToken ct) => messageBus.BroadcastAsync(signal, ct);
}

public interface IDependencyPropagation
{
    /// <summary>Records a producer event in the account's fleet state, and queues the debounced propagation 30 minutes later.</summary>
    Task RecordAsync(DependencyProducerEventMessage message, CancellationToken cancellationToken = default);

    /// <summary>The debounce fired: when nothing newer came from the producer, each consumer on the account gets an own-release run.</summary>
    Task PropagateAsync(DependencyPropagationMessage message, CancellationToken cancellationToken = default);
}

/// <summary>
/// §7.6's release propagation: a producer's release or default-branch push starts its consumers' runs, debounced so a burst
/// of releases makes one update, 30 minutes after the last. The own-package check itself (gap E) is the saga's, at plan time
/// (<see cref="OwnReleaseCheck"/>): the event is one of its three legs, recorded here.
/// </summary>
[Register(typeof(IDependencyPropagation), ServiceLifetime.Scoped)]
public partial class DependencyPropagation : IDependencyPropagation
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IDependencyStateStore stateStore;
    [Inject] private readonly IMessageOutbox outbox;
    [Inject] private readonly IMessageBus messageBus;

    public static readonly TimeSpan Debounce = TimeSpan.FromMinutes(30);

    /// <summary>Producer events kept per producer: enough for the own-package window, bounded.</summary>
    public const int EventsPerProducer = 20;

    public async Task RecordAsync(DependencyProducerEventMessage message, CancellationToken cancellationToken = default)
    {
        var fleet = await stateStore.LoadFleetAsync(message.AccountId, cancellationToken);
        fleet.ProducerEvents.Add(new DependencyProducerEvent { ProducerRepository = message.ProducerRepositoryId, Kind = message.Kind, Reference = message.Reference, AtUtc = message.AtUtc });
        var mine = fleet.ProducerEvents.Where(e => e.ProducerRepository == message.ProducerRepositoryId).OrderByDescending(e => e.AtUtc).Skip(EventsPerProducer).ToHashSet();
        fleet.ProducerEvents.RemoveAll(mine.Contains);
        if (fleet.ProducerEvents.Count > DependencyFleetState.MaxEntries)
            fleet.ProducerEvents = [.. fleet.ProducerEvents.OrderByDescending(e => e.AtUtc).Take(DependencyFleetState.MaxEntries)];
        await outbox.EnqueueAsync(new DependencyPropagationMessage
        {
            AccountId = message.AccountId, ProducerRepositoryId = message.ProducerRepositoryId, EventAtUtc = message.AtUtc,
        }, new BroadcastOptions { Delay = Debounce }, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
    }

    public async Task PropagateAsync(DependencyPropagationMessage message, CancellationToken cancellationToken = default)
    {
        var fleet = await session.LoadAsync<DependencyFleetState>(DependencyFleetState.ForAccount(message.AccountId), cancellationToken);
        var latest = fleet?.ProducerEvents.Where(e => e.ProducerRepository == message.ProducerRepositoryId).Select(e => e.AtUtc).DefaultIfEmpty().Max();
        // Debounced: a newer event queued its own propagation.
        if (latest is null || latest > message.EventAtUtc) return;

        var producer = await session.LoadAsync<RepositoryManifest>(RepositoryManifest.ForRepository(message.ProducerRepositoryId), cancellationToken);
        if (producer is null || producer.Produces.Count == 0) return;
        var produced = producer.Produces.Select(p => (Eco: p.Ecosystem.ToLowerInvariant(), p.Name)).ToHashSet();

        var repositoriesRows = await session.ToListAsync(session.Query<Indexes.VRepository, Indexes.Repositories_Overview_View>()
            .Where(r => r.OwnerKey == producer.OwnerKey)
            .Take(1024), cancellationToken);
        var repositories = await session.LoadDocumentsAsync<Repository>(repositoriesRows.Select(r => r.Id), cancellationToken);
        var candidates = repositories.Where(r => !r.Id.IsEmpty && !string.Equals(r.Id.Value, message.ProducerRepositoryId, StringComparison.OrdinalIgnoreCase) && r.Connection != RepositoryConnection.Disconnected && !r.Archived).ToList();
        if (candidates.Count == 0) return;
        var manifests = await session.LoadAsync<RepositoryManifest>(candidates.Select(r => RepositoryManifest.ForRepository(r.Id.Value)), cancellationToken);
        foreach (var consumer in candidates)
        {
            if (manifests.GetValueOrDefault(RepositoryManifest.ForRepository(consumer.Id.Value)) is not { } manifest
                || !manifest.Consumes.Any(d => produced.Contains((d.Ecosystem.ToLowerInvariant(), d.Name))))
                continue;
            await messageBus.BroadcastOnceAsync(new DependencyUpdateSignalMessage
            {
                RepositoryId = consumer.Id.Value, Kind = EDependencySignal.Trigger, Trigger = EDependencyRunTrigger.OwnRelease,
            }, $"dependency-own:{consumer.Id}:{message.ProducerRepositoryId}:{message.EventAtUtc.Ticks}", cancellationToken);
        }
    }
}
