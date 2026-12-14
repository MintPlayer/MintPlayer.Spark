using System.Diagnostics;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication;
using MintPlayer.Spark.Replication.Feeds;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Services;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;
using Raven.Client.Documents.Operations.OngoingTasks;

namespace MintPlayer.Spark.Tests.Replication.Acceptance;

/// <summary>
/// #766's acceptance tests (plan §4, A1–A5), run on each pair of stores of D15 by the classes below. Each test checks
/// continuously, not only at the end, and asserts the positive outcome too: a "never" check passes when nothing works.
/// </summary>
public abstract class ReplicationAcceptanceTests : IAsyncLifetime
{
    private protected const string OldEmail = "ada@old.test";
    private protected const string NewEmail = "ada@new.test";

    private ISparkTestDatabase? ownerDatabase;
    private ISparkTestDatabase? consumerDatabase;

    /// <summary>Whether the owner feeds the consumer through RavenDB ETL (D19 relaxes A1 and A4 there).</summary>
    protected abstract bool Etl { get; }

    protected abstract Task<ISparkTestDatabase> CreateOwnerDatabaseAsync();

    protected abstract Task<ISparkTestDatabase> CreateConsumerDatabaseAsync();

    public async Task InitializeAsync()
    {
        ownerDatabase = await CreateOwnerDatabaseAsync();
        consumerDatabase = await CreateConsumerDatabaseAsync();
    }

    public async Task DisposeAsync()
    {
        if (consumerDatabase is not null)
            await consumerDatabase.DisposeAsync();
        if (ownerDatabase is not null)
            await ownerDatabase.DisposeAsync();
    }

    private protected Task<ReplicationPair> StartAsync(
        Action<IServiceCollection>? configureOwner = null, Action<SparkReplicationOptions>? configureOwnerReplication = null,
        Action<IServiceCollection>? configureConsumer = null)
        => ReplicationPair.StartAsync(ownerDatabase!, consumerDatabase!, Etl, configureOwner, configureOwnerReplication, configureConsumer);

    /// <summary>A row on the owner, and its copy on the consumer.</summary>
    private protected static async Task<string> SeedAsync(ReplicationPair pair)
    {
        var id = await pair.OwnerCreateAsync("Ada", OldEmail, "100");
        await EventuallyAsync(pair, "the copy to arrive", () => Email(pair.CopyAsync(id)), OldEmail);
        return id;
    }

    [Fact]
    public async Task A1_a_delayed_write_back_never_brings_the_old_value_back()
    {
        await using var pair = await StartAsync();
        var id = await SeedAsync(pair);

        pair.WriteBackDelay = TimeSpan.FromSeconds(5);
        await pair.ConsumerEditAsync(id, "Email", NewEmail);

        // For 15 s the copy holds the user's edit. Over HTTP the owner meanwhile reconciles and pushes a change of
        // another attribute of the row, which must leave the pending one alone (D17). ETL replaces whole documents, so
        // there the owner leaves the row alone (D19).
        var watch = HoldsAsync("the copy after the consumer's edit", TimeSpan.FromSeconds(15), () => Email(pair.CopyAsync(id)), v => v == NewEmail);
        if (!Etl)
        {
            await Task.Delay(TimeSpan.FromSeconds(1));
            await pair.ReconcileNowAsync();
            await pair.OwnerEditAsync(id, "FirstName", "Adele");
        }
        await watch;

        (await OwnerAsync(pair, id)).Email.Should().Be(NewEmail, "the write-back reached the owner");
        if (!Etl)
            (await CopyAsync(pair, id)).FirstName.Should().Be("Adele", "the owner's own change still reached the copy");
    }

    [Fact]
    public async Task A2_an_owner_edit_during_a_delayed_write_back_of_another_attribute_stays()
    {
        await using var pair = await StartAsync();
        var id = await SeedAsync(pair);

        pair.WriteBackDelay = TimeSpan.FromSeconds(5);
        await pair.ConsumerEditAsync(id, "Phone", "200");
        await pair.OwnerEditAsync(id, "Email", NewEmail);

        await EventuallyAsync(pair, "the owner's new Email on the copy", () => Email(pair.CopyAsync(id)), NewEmail, TimeSpan.FromSeconds(4));
        await Task.WhenAll(
            HoldsAsync("the copy's Email", TimeSpan.FromSeconds(8), () => Email(pair.CopyAsync(id)), v => v == NewEmail),
            HoldsAsync("the owner's Email", TimeSpan.FromSeconds(8), () => Email(pair.OwnerRowAsync(id)), v => v == NewEmail));

        await EventuallyAsync(pair, "the delayed Phone on the owner", async () => (await pair.OwnerRowAsync(id))?.Phone, "200");
        await EventuallyAsync(pair, "the Phone on the copy", async () => (await pair.CopyAsync(id))?.Phone, "200");
        (await OwnerAsync(pair, id)).Email.Should().Be(NewEmail, "the write-back changed only Phone (D18)");

        // R5: the owner's echo of the write-back is applied as a replica write, which writes nothing back (D9).
        await AsyncWait.ForAsync(async () => (await pair.OpenWriteBacksAsync(id)).Count == 0 ? "none" : null, _ => true, "the write-back to be answered");
        await Task.Delay(TimeSpan.FromSeconds(1));
        (await pair.OpenWriteBacksAsync(id)).Should().BeEmpty("applying the owner's push must not start another write-back");
    }

    [Fact]
    public async Task A3_a_full_projection_write_back_does_not_put_a_stale_value_on_the_owner()
    {
        await using var pair = await StartAsync();
        var id = await SeedAsync(pair);

        await pair.OwnerEditAsync(id, "Email", NewEmail);

        // What a raw write of the whole copy sends when it was made before the owner's change arrived: every attribute,
        // each with the base it replaced. Only Phone differs from its base.
        using var response = await pair.ConsumerToOwner().PostAsJsonAsync("/spark/sync/apply", new WriteBackRequest
        {
            RequestingModule = ReplicationPair.ConsumerModule,
            Changes =
            [
                new ReplicaChange
                {
                    Kind = ReplicaChangeKind.Update,
                    Collection = "Contacts",
                    Id = id,
                    Values = new() { ["FirstName"] = "\"Ada\"", ["Email"] = $"\"{OldEmail}\"", ["Phone"] = "\"300\"" },
                    Base = new() { ["FirstName"] = "\"Ada\"", ["Email"] = $"\"{OldEmail}\"", ["Phone"] = "\"100\"" },
                },
            ],
        });
        response.IsSuccessStatusCode.Should().BeTrue(await response.Content.ReadAsStringAsync());
        var results = await response.Content.ReadFromJsonAsync<ReplicaResults>();
        results!.Results.Single().Outcome.Should().Be(ReplicaOutcome.Applied);

        var owner = await OwnerAsync(pair, id);
        owner.Email.Should().Be(NewEmail, "the stale Email equalled its base, so the owner dropped it (D18)");
        owner.Phone.Should().Be("300");

        await EventuallyAsync(pair, "the copy's Email to converge", () => Email(pair.CopyAsync(id)), NewEmail);
        await EventuallyAsync(pair, "the copy's Phone to converge", async () => (await pair.CopyAsync(id))?.Phone, "300");

        // R4: equal rows digest alike on both stores, so a reconciliation of the converged pair repairs nothing.
        await pair.ReconcileNowAsync();
        var state = await pair.PairStateAsync();
        state!.LastReconciledUtc.HasValue.Should().BeTrue("the reconciliation ran");
        state.LastRepairs.Should().Be(0, $"the copy equals the owner's row; repaired: {string.Join(", ", state.RepairedIds)}");
        state.FidelityErrors.Should().BeEmpty();
    }

    [Fact]
    public async Task A4_a_concurrent_edit_of_one_attribute_converges_on_the_last_write_to_reach_the_owner()
    {
        await using var pair = await StartAsync();
        var id = await SeedAsync(pair);

        pair.WriteBackDelay = TimeSpan.FromSeconds(2);
        await pair.ConsumerEditAsync(id, "Email", "consumer@new.test");
        await pair.OwnerEditAsync(id, "Email", "owner@new.test");

        // The consumer's write-back reaches the owner last, so its value wins on both sides (D12). Over HTTP the copy
        // never shows the owner's value meanwhile (D17); on ETL it may, briefly (D19).
        var settled = Etl
            ? Task.CompletedTask
            : HoldsAsync("the copy while its write-back is pending", TimeSpan.FromSeconds(1.5), () => Email(pair.CopyAsync(id)), v => v == "consumer@new.test");
        await settled;
        await EventuallyAsync(pair, "the owner to take the later write", () => Email(pair.OwnerRowAsync(id)), "consumer@new.test");
        await EventuallyAsync(pair, "the copy to converge", () => Email(pair.CopyAsync(id)), "consumer@new.test");

        await Task.WhenAll(
            HoldsAsync("the copy afterwards", TimeSpan.FromSeconds(3), () => Email(pair.CopyAsync(id)), v => v == "consumer@new.test"),
            HoldsAsync("the owner afterwards", TimeSpan.FromSeconds(3), () => Email(pair.OwnerRowAsync(id)), v => v == "consumer@new.test"));
    }

    [Fact]
    public async Task A5_a_refused_write_back_reverts_the_copy_within_seconds_and_is_recorded()
    {
        await using var pair = await StartAsync(services => services.AddSparkInterceptor<RefuseFlaggedEmails>());
        var id = await SeedAsync(pair);

        await pair.ConsumerEditAsync(id, "Email", "ada@refused.test");

        // Through the consumer's apply endpoint, not at the next reconciliation (an hour away), on ETL pairs too (D12).
        await EventuallyAsync(pair, "the copy to revert to the owner's row", () => Email(pair.CopyAsync(id)), OldEmail, TimeSpan.FromSeconds(15));
        (await OwnerAsync(pair, id)).Email.Should().Be(OldEmail, "the owner refused the change");

        var refusal = await AsyncWait.ForAsync(
            () => pair.Consumer.GetService<WriteBackRefusals>().GetAsync("Contacts", id),
            _ => true,
            "the refusal to be recorded on the consumer");
        refusal.Owner.Should().Be(ReplicationPair.OwnerModule);
        refusal.Reason.Should().Contain("refused");

        await HoldsAsync("the reverted copy", TimeSpan.FromSeconds(2), () => Email(pair.CopyAsync(id)), v => v == OldEmail);
    }

    /// <remarks>
    /// #756 M2b (A10): a delete the owner refuses comes back through the owner's push of the whole row, which A5's
    /// refused edit does not reach. The Readings demo relies on it: SqlDemo grants Readings no <c>Delete</c>.
    /// </remarks>
    [Fact]
    public async Task A6_a_refused_delete_brings_the_copy_back_and_is_recorded()
    {
        await using var pair = await StartAsync(services => services.AddSparkInterceptor<RefuseDeletes>());
        var id = await SeedAsync(pair);

        // Held back long enough to see the delete land on the consumer before the owner answers it.
        pair.WriteBackDelay = TimeSpan.FromSeconds(2);
        await pair.ConsumerDeleteAsync(id);
        (await pair.CopyAsync(id)).Should().BeNull("the consumer deleted its copy");

        await EventuallyAsync(pair, "the copy to come back with the owner's row", () => Email(pair.CopyAsync(id)), OldEmail, TimeSpan.FromSeconds(20));
        (await OwnerAsync(pair, id)).Email.Should().Be(OldEmail, "the owner refused the delete");

        var refusal = await AsyncWait.ForAsync(
            () => pair.Consumer.GetService<WriteBackRefusals>().GetAsync("Contacts", id),
            _ => true,
            "the refusal to be recorded on the consumer");
        refusal.Owner.Should().Be(ReplicationPair.OwnerModule);
        refusal.Reason.Should().Contain("not deleted");

        await HoldsAsync("the restored copy", TimeSpan.FromSeconds(2), () => Email(pair.CopyAsync(id)), v => v == OldEmail);
    }

    /// <summary>
    /// D17 under a race: a consumer's edit that commits while an owner's change of the same attribute is being applied.
    /// The apply read the pending write-backs before the row, so an edit committed in between was neither pending nor
    /// kept, and the owner's value overwrote it (A4 on CI's PostgreSQL leg, run 47720698315, a late owner change). The hook
    /// commits the edit at the worst moment: just after the apply's read of the write-backs.
    /// </summary>
    [SkippableFact]
    public async Task A7_an_edit_committed_while_an_owner_change_is_applied_is_kept()
    {
        Skip.If(Etl, "ETL replaces the copy's whole document, without the apply endpoint (D19).");
        var race = new EditDuringApply();
        await using var pair = await StartAsync(configureConsumer: services => services.AddSingleton<IOpenMessages>(
            provider => race.Wrap(ActivatorUtilities.CreateInstance<MintPlayer.Spark.Messaging.Services.OpenMessages>(provider))));
        var id = await SeedAsync(pair);

        // The consumer's write-back stays pending while the copy is watched.
        pair.WriteBackDelay = TimeSpan.FromSeconds(5);
        race.Arm(() => pair.ConsumerEditAsync(id, "Email", "consumer@new.test"));
        await pair.OwnerEditAsync(id, "Email", NewEmail);
        await race.Done.WaitAsync(TimeSpan.FromSeconds(20));

        await HoldsAsync("the copy while its write-back is pending", TimeSpan.FromSeconds(2), () => Email(pair.CopyAsync(id)), v => v == "consumer@new.test");
        // The consumer's write-back reaches the owner last, so its value wins on both sides (D12).
        await EventuallyAsync(pair, "the owner to take the later write", () => Email(pair.OwnerRowAsync(id)), "consumer@new.test");
        await EventuallyAsync(pair, "the copy to converge", () => Email(pair.CopyAsync(id)), "consumer@new.test");
    }

    /// <summary>
    /// D20 under a race (#808): the owner edits one row and creates another after a reconciliation read the owner's rows,
    /// and the copy has both before it compares them. It then finds an old row that differs and a row the owner "lacks",
    /// and used to send the old values and a delete, which the copy kept until the next edit or reconciliation. At the
    /// start of a pair that reconciliation runs beside the first edits, which is how A1, A2 and A6 failed now and then.
    /// </summary>
    [SkippableFact]
    public async Task A8_a_reconciliation_sends_a_row_as_it_is_when_sent_not_as_it_was_when_read()
    {
        Skip.If(Etl, "ETL sends the documents from the owner's server, without the push queue (D19).");
        await using var pair = await StartAsync();
        var edited = await SeedAsync(pair);
        // The pair's first reconciliation is over after this, so the next one is the one this test starts.
        await pair.ReconcileNowAsync();

        string? created = null;
        var raced = pair.WhenOwnerComparesAsync(async () =>
        {
            await pair.OwnerEditAsync(edited, "Email", NewEmail);
            await EventuallyAsync(pair, "the edit to reach the copy", () => Email(pair.CopyAsync(edited)), NewEmail);
            created = await pair.OwnerCreateAsync("Grace", "grace@new.test", "300");
            await EventuallyAsync(pair, "the new row to reach the copy", () => Email(pair.CopyAsync(created)), "grace@new.test");
        });
        await pair.ReconcileNowAsync();
        await raced.WaitAsync(TimeSpan.FromSeconds(30));

        // Without this the test would also pass when the reconciliation had seen the new rows.
        var state = await pair.PairStateAsync();
        state!.LastRepairs.Should().Be(2, "the reconciliation compared the rows as they were, and sent both again");
        await Task.WhenAll(
            HoldsAsync("the edited copy", TimeSpan.FromSeconds(2), () => Email(pair.CopyAsync(edited)), v => v == NewEmail),
            HoldsAsync("the new copy", TimeSpan.FromSeconds(2), () => Email(pair.CopyAsync(created!)), v => v == "grace@new.test"));

        // A row the owner really lacks is still deleted on the copy.
        await pair.AddStrayCopyAsync("contacts/stray");
        (await pair.CopyAsync("contacts/stray")).Should().NotBeNull("the copy holds it until the next reconciliation");
        await pair.ReconcileNowAsync();
        await AsyncWait.ForAsync(async () => await pair.CopyAsync("contacts/stray") is null ? "gone" : null, _ => true, "the row the owner lacks to be deleted");
    }

    // ---- Helpers ----

    /// <summary>
    /// The consumer's open messages, with a hook: armed, the next read of a row's pending write-backs commits an edit right
    /// after it has read them, and answers what it read before.
    /// </summary>
    private sealed class EditDuringApply
    {
        private Func<Task>? edit;
        private readonly TaskCompletionSource done = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task Done => done.Task;

        public void Arm(Func<Task> action) => Volatile.Write(ref edit, action);

        public IOpenMessages Wrap(IOpenMessages inner) => new Hooked(inner, this);

        private sealed class Hooked : IOpenMessages
        {
            private readonly IOpenMessages inner;
            private readonly EditDuringApply race;

            public Hooked(IOpenMessages inner, EditDuringApply race)
            {
                this.inner = inner;
                this.race = race;
            }

            public async Task<IReadOnlyList<SparkOpenMessage<TMessage>>> GetAsync<TMessage>(string coalesceKey, CancellationToken cancellationToken = default)
            {
                var open = await inner.GetAsync<TMessage>(coalesceKey, cancellationToken);
                if (typeof(TMessage) == typeof(ReplicaWriteBack) && Interlocked.Exchange(ref race.edit, null) is { } edit)
                {
                    try
                    {
                        await edit();
                        race.done.TrySetResult();
                    }
                    catch (Exception ex)
                    {
                        race.done.TrySetException(ex);
                    }
                }
                return open;
            }
        }
    }

    private protected static async Task<string?> Email<T>(Task<T?> row) where T : class
        => (await row) switch
        {
            Owner.Contact owner => owner.Email,
            Consumer.Contact copy => copy.Email,
            _ => null,
        };

    private static async Task<Owner.Contact> OwnerAsync(ReplicationPair pair, string id)
        => await pair.OwnerRowAsync(id) ?? throw new InvalidOperationException($"The owner has no row {id}.");

    private static async Task<Consumer.Contact> CopyAsync(ReplicationPair pair, string id)
        => await pair.CopyAsync(id) ?? throw new InvalidOperationException($"The consumer has no copy of {id}.");

    /// <summary>
    /// Waits for <paramref name="probe"/> to give <paramref name="expected"/>. The wait is no longer than it was; when it
    /// runs out, the failure also lists both modules' messages with their stored errors and times (#808).
    /// </summary>
    private protected static async Task<string> EventuallyAsync(ReplicationPair pair, string description, Func<Task<string?>> probe, string expected, TimeSpan? timeout = null)
    {
        try
        {
            return await AsyncWait.ForAsync(probe, v => v == expected, $"{description} ('{expected}')", v => $"'{v}'", timeout ?? TimeSpan.FromSeconds(20));
        }
        catch (TimeoutException ex)
        {
            throw new TimeoutException(ex.Message + Environment.NewLine + await pair.DescribeMessagesAsync(), ex);
        }
    }

    /// <summary>Samples <paramref name="probe"/> every 100 ms for <paramref name="duration"/>; every sample must hold.</summary>
    private static async Task HoldsAsync(string description, TimeSpan duration, Func<Task<string?>> probe, Func<string?, bool> holds)
    {
        var clock = Stopwatch.StartNew();
        var samples = 0;
        while (clock.Elapsed < duration)
        {
            var value = await probe();
            if (!holds(value))
                throw new Xunit.Sdk.XunitException($"{description}: held '{value}' {clock.Elapsed.TotalSeconds:0.0} s in, after {samples} good samples.");
            samples++;
            await Task.Delay(100);
        }
        samples.Should().BeGreaterThan(0, $"{description} was sampled");
    }

    /// <summary>The owner's rule: an address marked "refused" is not accepted, from its own users or a write-back.</summary>
    private sealed class RefuseFlaggedEmails : IBeforeSave<Owner.Contact>
    {
        public bool HandlesSync => true;

        public ValueTask OnBeforeSaveAsync(Owner.Contact entity, SaveContext context)
            => entity.Email?.Contains("refused", StringComparison.Ordinal) == true
                ? throw new SparkValidationException("Addresses marked refused are not accepted.", nameof(entity.Email))
                : ValueTask.CompletedTask;
    }

    /// <summary>The owner's rule: a contact is never deleted, by its own users or a write-back.</summary>
    private sealed class RefuseDeletes : IBeforeDelete<Owner.Contact>
    {
        public bool HandlesSync => true;

        public ValueTask OnBeforeDeleteAsync(Owner.Contact entity, DeleteContext context)
            => throw new SparkValidationException("Contacts are not deleted.");
    }
}

/// <summary>
/// The owner on the run's database type, the consumer on RavenDB without ETL. On the RavenDB leg that is RavenDB ↔ RavenDB
/// over HTTP; on the SQL Server and PostgreSQL legs, a relational owner feeding a RavenDB consumer (D16).
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class ReplicationAcceptance_OwnerOnRunStore_ConsumerOnRavenDb : ReplicationAcceptanceTests
{
    protected override bool Etl => false;

    protected override Task<ISparkTestDatabase> CreateOwnerDatabaseAsync() => SparkTestDatabases.For(GetType().Assembly).CreateDatabaseAsync();

    protected override Task<ISparkTestDatabase> CreateConsumerDatabaseAsync() => new RavenSparkTestDatabaseProvider().CreateDatabaseAsync();
}

/// <summary>The reverse: a RavenDB owner without ETL, the consumer on the run's database type.</summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class ReplicationAcceptance_OwnerOnRavenDb_ConsumerOnRunStore : ReplicationAcceptanceTests
{
    protected override bool Etl => false;

    protected override Task<ISparkTestDatabase> CreateOwnerDatabaseAsync() => new RavenSparkTestDatabaseProvider().CreateDatabaseAsync();

    protected override Task<ISparkTestDatabase> CreateConsumerDatabaseAsync() => SparkTestDatabases.For(GetType().Assembly).CreateDatabaseAsync();
}

/// <summary>Two RavenDB modules fed through ETL (D2, D19). RavenDB only: no provider-neutral trait.</summary>
public sealed class ReplicationAcceptance_RavenDbEtl : ReplicationAcceptanceTests
{
    protected override bool Etl => true;

    protected override Task<ISparkTestDatabase> CreateOwnerDatabaseAsync() => new RavenSparkTestDatabaseProvider().CreateDatabaseAsync();

    protected override Task<ISparkTestDatabase> CreateConsumerDatabaseAsync() => new RavenSparkTestDatabaseProvider().CreateDatabaseAsync();

    [Fact]
    public async Task A_failing_etl_task_falls_back_to_http_without_losing_the_writes_it_missed()
    {
        // R7: the owner tolerates a failing task for EtlUnhealthyBeforeSwitch (one second here), then feeds the consumer
        // over HTTP, removes the task, and reconciles, which brings the writes ETL missed.
        await using var pair = await StartAsync(configureOwnerReplication: o => o.EtlUnhealthyBeforeSwitch = TimeSpan.FromSeconds(1));
        var id = await SeedAsync(pair);

        var owner = pair.Owner.GetService<IDocumentStore>();
        var task = await owner.Maintenance.SendAsync(new GetOngoingTaskInfoOperation(EtlFeeds.TaskName(ReplicationPair.ConsumerModule), OngoingTaskType.RavenEtl));
        task.Should().NotBeNull("the owner deployed its ETL task");
        await owner.Maintenance.SendAsync(new ToggleOngoingTaskStateOperation(task!.TaskId, OngoingTaskType.RavenEtl, disable: true));

        // Missed by the disabled task.
        await pair.OwnerEditAsync(id, "Email", NewEmail);

        await pair.WaitForFeedAsync(etl: false);
        await EventuallyAsync(pair, "the write ETL missed, reconciled over HTTP", () => Email(pair.CopyAsync(id)), NewEmail);
        await AsyncWait.ForAsync(
            async () => await owner.Maintenance.SendAsync(new GetOngoingTaskInfoOperation(EtlFeeds.TaskName(ReplicationPair.ConsumerModule), OngoingTaskType.RavenEtl)) is null ? "gone" : null,
            _ => true,
            "the ETL task to be removed");

        await pair.OwnerEditAsync(id, "Phone", "200");
        await EventuallyAsync(pair, "a later write, over HTTP", async () => (await pair.CopyAsync(id))?.Phone, "200");
    }
}
