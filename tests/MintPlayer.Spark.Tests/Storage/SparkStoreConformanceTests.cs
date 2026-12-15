using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Tests.Storage;

/// <summary>
/// The store contract every provider keeps (#551 M7): one suite, run once per provider, so a provider that differs from
/// RavenDB on a point core relies on fails here, not in an application. S12's value cases (DateTime, Guid, enums,
/// decimals) and D16 (an absent field reads as the CLR default) are among them.
/// </summary>
public abstract class SparkStoreConformanceTests : IAsyncLifetime
{
    public enum ConfStatus { Draft, Published, Archived }

    public class ConfAddress
    {
        public string Street { get; set; } = string.Empty;
        public int Number { get; set; }
    }

    public class ConfDoc
    {
        public string? Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public int Count { get; set; }
        public decimal Price { get; set; }
        public bool Flag { get; set; }
        public DateTime Utc { get; set; }
        public DateTime Unspecified { get; set; }
        public DateTime? MaybeAt { get; set; }
        public DateOnly Day { get; set; }
        public Guid Key { get; set; }
        public ConfStatus Status { get; set; }
        public ConfStatus? MaybeStatus { get; set; }
        public string? Nothing { get; set; }
        public ConfAddress? Address { get; set; }
        public List<string> Tags { get; set; } = [];
        public DateTimeOffset At { get; set; }

        /// <summary>
        /// #536 O13: a stored getter. The field is what <c>StoredGetterGenerator</c> emits for a stored type; this
        /// project doesn't run it.
        /// </summary>
        public string Label => $"{Name} {Count}";
#pragma warning disable CS0169
        private string? __stored_Label;
#pragma warning restore CS0169
    }

    /// <summary>The same collection's documents as an older shape wrote them: no Count, Flag or Tags.</summary>
    public class ConfDocV1
    {
        public string? Id { get; set; }
        public string Name { get; set; } = string.Empty;
    }

    public class ConfPerson { public string? Id { get; set; } }
    public class ConfCategory { public string? Id { get; set; } }
    public class ConfBox { public string? Id { get; set; } }

    /// <summary>A type with a member named <c>Version</c> of its own, as Mercator's drawing content has (#756 M7).</summary>
    public class ConfTicket
    {
        public string? Id { get; set; }
        public long Version { get; set; }
        public string? Name { get; set; }
    }

    private ISparkStore? store;

    /// <summary>The provider's store; a provider with no server configured skips the test here.</summary>
    protected ISparkStore Store => store ?? throw new SkipException("No server is configured for this provider.");

    /// <summary>The store under test, or <see langword="null"/> when its server is not configured (the case skips).</summary>
    protected abstract Task<ISparkStore?> CreateStoreAsync();

    /// <summary>
    /// Ids compare case-insensitively on every provider (#536 D7); the relational providers hand them back lowercase,
    /// RavenDB and InMemory as they were written. Assertions compare this form.
    /// </summary>
    protected static string? Canon(string? id) => id?.ToLowerInvariant();

    /// <summary>
    /// The <see cref="DateTime.Kind"/> an <see cref="DateTimeKind.Unspecified"/> value reads back with. RavenDB and
    /// InMemory keep the kind in the document; a SQL column keeps the ticks only, and the relational stores read every
    /// <see cref="DateTime"/> as UTC (#536 O18). A UTC value reads back as UTC on every store.
    /// </summary>
    protected virtual DateTimeKind UnspecifiedReadsAs => DateTimeKind.Unspecified;

    /// <summary>A query whose reads see every committed write: RavenDB's indexes are eventually consistent.</summary>
    protected virtual IQueryable<T> Settled<T>(IQueryable<T> query) => query;

    public virtual async Task InitializeAsync() => store = await CreateStoreAsync();

    public virtual Task DisposeAsync() => Task.CompletedTask;

    private static ConfDoc Sample(string id) => new()
    {
        Id = id,
        Name = "Sample",
        Count = 42,
        Price = 1234.5678m,
        Flag = true,
        Utc = new DateTime(2026, 3, 29, 1, 30, 15, 123, DateTimeKind.Utc),
        Unspecified = new DateTime(2026, 10, 25, 2, 45, 0, DateTimeKind.Unspecified),
        Day = new DateOnly(2024, 2, 29),
        Key = Guid.Parse("8d3c2f6e-4b1a-4c55-9a7e-2f1d0b9c8e7a"),
        Status = ConfStatus.Published,
        MaybeStatus = null,
        Address = new ConfAddress { Street = "Main", Number = 7 },
        Tags = ["a", "b"],
    };

    private async Task StoreAsync(params object[] entities)
    {
        using var session = Store.OpenSession();
        foreach (var entity in entities)
            await session.StoreAsync(entity);
        await session.SaveChangesAsync();
    }

    [SkippableFact]
    public async Task Values_round_trip_through_a_new_session()
    {
        await StoreAsync(Sample("ConfDocs/values"));

        using var session = Store.OpenSession();
        var loaded = await session.LoadAsync<ConfDoc>("ConfDocs/values");

        loaded.Should().NotBeNull();
        var expected = Sample("ConfDocs/values");
        loaded!.Name.Should().Be(expected.Name);
        loaded.Count.Should().Be(expected.Count);
        loaded.Price.Should().Be(expected.Price);
        loaded.Flag.Should().BeTrue();
        loaded.Utc.Should().Be(expected.Utc);
        loaded.Unspecified.Should().Be(expected.Unspecified);
        loaded.Utc.Kind.Should().Be(DateTimeKind.Utc);
        loaded.Unspecified.Kind.Should().Be(UnspecifiedReadsAs);
        loaded.Day.Should().Be(expected.Day);
        loaded.Key.Should().Be(expected.Key);
        loaded.Status.Should().Be(ConfStatus.Published);
        loaded.MaybeStatus.HasValue.Should().BeFalse();
        loaded.Nothing.Should().BeNull();
        loaded.Address!.Street.Should().Be("Main");
        loaded.Address.Number.Should().Be(7);
        loaded.Tags.Should().BeEquivalentTo(["a", "b"]);
    }

    [SkippableFact]
    public virtual async Task An_absent_field_reads_as_the_clr_default()
    {
        // D16: a document written before a property existed loads with that property at its default.
        await StoreAsync(new ConfDocV1 { Id = "ConfDocs/old", Name = "Old" });

        using var session = Store.OpenSession();
        var loaded = await session.LoadAsync<ConfDoc>("ConfDocs/old");

        loaded.Should().NotBeNull();
        loaded!.Name.Should().Be("Old");
        loaded.Count.Should().Be(0);
        loaded.Flag.Should().BeFalse();
        loaded.Key.Should().Be(Guid.Empty);
        loaded.Status.Should().Be(ConfStatus.Draft);
        loaded.Tags.Should().BeEmpty();
    }

    [SkippableFact]
    public async Task Collection_names_follow_the_same_conventions()
    {
        Store.GetCollectionName(typeof(ConfPerson)).Should().Be("ConfPeople");
        Store.GetCollectionName(typeof(ConfCategory)).Should().Be("ConfCategories");
        Store.GetCollectionName(typeof(ConfBox)).Should().Be("ConfBoxes");
        Store.GetCollectionName(typeof(ConfDoc)).Should().Be("ConfDocs");

        using var session = Store.OpenSession();
        var person = new ConfPerson();
        await session.StoreAsync(person);
        // Stored and not committed yet: its collection is the one the commit writes, so a reference check of the same
        // request accepts it as a target (#777, ReferenceTargetCollectionTests).
        session.GetStoredCollectionName(person).Should().Be("ConfPeople");
        await session.SaveChangesAsync();

        person.Id.Should().NotBeNull();
        person.Id!.StartsWith("ConfPeople/", StringComparison.OrdinalIgnoreCase).Should().BeTrue();
        session.GetId(person).Should().Be(person.Id);
        session.GetStoredCollectionName(person).Should().Be("ConfPeople");
    }

    /// <summary>
    /// #756 M7: a generated id is the collection and a Guid in its <c>D</c> form (dashes), the canonical form of a Guid key
    /// (typed ids D23), on every store. An app that reads the key back, such as Mercator's drawing key, sees one form.
    /// </summary>
    [SkippableFact]
    public async Task A_generated_id_is_the_collection_and_a_guid_with_dashes()
    {
        using var session = Store.OpenSession();
        var person = new ConfPerson();
        await session.StoreAsync(person);
        await session.SaveChangesAsync();

        Canon(person.Id).Should().MatchRegex("^confpeople/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
        using var other = Store.OpenSession();
        var loaded = await other.LoadAsync<ConfPerson>(person.Id!);
        Canon(loaded!.Id).Should().Be(Canon(person.Id));
    }

    /// <summary>
    /// #756 M7: a member named <c>Version</c> is the entity's own data. A relational store keeps its concurrency token
    /// apart, so the value is what the app wrote, after a save that changes another member too.
    /// </summary>
    [SkippableFact]
    public async Task A_member_named_Version_is_the_entitys_own_value()
    {
        using (var write = Store.OpenSession())
        {
            await write.StoreAsync(new ConfTicket { Id = "ConfTickets/a", Version = 42, Name = "first" });
            await write.SaveChangesAsync();
        }
        using (var edit = Store.OpenSession())
        {
            var loaded = (await edit.LoadAsync<ConfTicket>("ConfTickets/a"))!;
            loaded.Version.Should().Be(42);
            loaded.Name = "second";
            await edit.SaveChangesAsync();
        }

        using var read = Store.OpenSession();
        var reread = (await read.LoadAsync<ConfTicket>("ConfTickets/a"))!;
        reread.Version.Should().Be(42);
        reread.Name.Should().Be("second");
    }

    [SkippableFact]
    public async Task A_session_returns_one_instance_per_id()
    {
        await StoreAsync(Sample("ConfDocs/identity"));

        using var session = Store.OpenSession();
        var first = await session.LoadAsync<ConfDoc>("ConfDocs/identity");
        var second = await session.LoadAsync<ConfDoc>("conFDocs/IDENTITY");

        ReferenceEquals(first, second).Should().BeTrue("ids are case-insensitive and a session tracks one instance");
        session.IsLoaded("ConfDocs/identity").Should().BeTrue();
    }

    /// <summary>
    /// A document stored but not saved yet is what the session loads for its id, and one deleted in the session loads as
    /// null (#536 D47: the identity provider's seed stores a resource, then loads it again for the next scope).
    /// </summary>
    [SkippableFact]
    public async Task A_session_loads_what_it_stored_or_deleted_before_saving()
    {
        await StoreAsync(Sample("ConfDocs/doomed"));

        using var session = Store.OpenSession();
        var stored = Sample("ConfDocs/pending");
        await session.StoreAsync(stored);
        ReferenceEquals(await session.LoadAsync<ConfDoc>("CONFDOCS/pending"), stored).Should().BeTrue("the session holds the stored instance");
        (await session.LoadAsync<ConfDoc>(["confdocs/pending"]))["confdocs/pending"].Should().BeSameAs(stored);

        session.Delete(typeof(ConfDoc), "ConfDocs/doomed");
        (await session.LoadAsync<ConfDoc>("ConfDocs/doomed")).Should().BeNull("a document deleted in the session is gone for it");

        await session.SaveChangesAsync();
    }

    [SkippableFact]
    public async Task Changes_are_tracked_and_saved()
    {
        await StoreAsync(Sample("ConfDocs/tracked"));

        using (var session = Store.OpenSession())
        {
            var loaded = (await session.LoadAsync<ConfDoc>("ConfDocs/tracked"))!;
            session.HasChanged(loaded).Should().BeFalse();

            loaded.Count = 43;
            session.HasChanged(loaded).Should().BeTrue();
            await session.SaveChangesAsync();
        }

        using var verify = Store.OpenSession();
        (await verify.LoadAsync<ConfDoc>("ConfDocs/tracked"))!.Count.Should().Be(43);
    }

    [SkippableFact]
    public async Task BeforeStore_fires_at_commit_for_new_and_changed_documents_only()
    {
        await StoreAsync(Sample("ConfDocs/hook-a"), Sample("ConfDocs/hook-b"));

        using var session = Store.OpenSession();
        var stored = new List<string?>();
        session.BeforeStore += entity => stored.Add(session.GetId(entity));

        var a = (await session.LoadAsync<ConfDoc>("ConfDocs/hook-a"))!;
        _ = await session.LoadAsync<ConfDoc>("ConfDocs/hook-b");
        a.Name = "Changed";
        await session.StoreAsync(Sample("ConfDocs/hook-c"));

        stored.Should().BeEmpty("the hook runs when the session commits");
        await session.SaveChangesAsync();

        stored.Select(Canon).Should().BeEquivalentTo(["confdocs/hook-a", "confdocs/hook-c"]);
    }

    [SkippableFact]
    public async Task Delete_removes_the_document()
    {
        await StoreAsync(Sample("ConfDocs/delete"));

        using (var session = Store.OpenSession())
        {
            session.Delete(typeof(ConfDoc), "ConfDocs/delete");
            await session.SaveChangesAsync();
        }

        using var verify = Store.OpenSession();
        (await verify.ExistsAsync(typeof(ConfDoc), "ConfDocs/delete")).Should().BeFalse();
        (await verify.LoadAsync<ConfDoc>("ConfDocs/delete")).Should().BeNull();
    }

    [SkippableFact]
    public async Task Delete_removes_a_loaded_entity()
    {
        await StoreAsync(Sample("ConfDocs/delete-loaded"));

        using (var session = Store.OpenSession())
        {
            var loaded = await session.LoadAsync<ConfDoc>("ConfDocs/delete-loaded");
            session.Delete(loaded!);
            await session.SaveChangesAsync();
        }

        using var verify = Store.OpenSession();
        (await verify.LoadAsync<ConfDoc>("ConfDocs/delete-loaded")).Should().BeNull();
    }

    /// <summary>
    /// #858: a delete by id without a version checks none (<see cref="ISparkSession.Delete(Type, string, string?)"/>), so a
    /// write that lands while the delete's save runs cannot make it fail. A relational store read the row's version and sent
    /// <c>DELETE … WHERE Version = @v</c> several steps later in the same save, and that write moved the version in between.
    /// The write starts from a patch of another document, which every store runs inside the save, a relational store after
    /// it has read the versions of what it deletes. A store that locks the row makes the write wait for the commit.
    /// </summary>
    [SkippableFact]
    public async Task A_delete_by_id_wins_over_a_write_that_lands_during_its_save()
    {
        await StoreAsync(Sample("ConfDocs/deleted-while-written"));
        await StoreAsync(Sample("ConfDocs/delete-anchor"));
        Task<bool>? write = null;

        using (var session = Store.OpenSession())
        {
            session.Delete(typeof(ConfDoc), "ConfDocs/deleted-while-written");
            session.Patch<ConfDoc>("ConfDocs/delete-anchor", _ =>
            {
                // Started once: RavenDB may run a patch again. Two seconds is the write's chance to land inside the save;
                // where the row is locked it cannot, and the save goes on without it.
                write ??= Task.Run(WriteTheDeletedDocumentAsync);
                Task.WhenAny(write, Task.Delay(TimeSpan.FromSeconds(2))).GetAwaiter().GetResult();
                return false;
            });
            await session.SaveChangesAsync();
        }

        write.Should().NotBeNull("the save ran the patch");
        await write!.WaitAsync(TimeSpan.FromSeconds(30));
        using var verify = Store.OpenSession();
        (await verify.LoadAsync<ConfDoc>("ConfDocs/deleted-while-written")).Should().BeNull("the delete won");
        (await verify.LoadAsync<ConfDoc>("ConfDocs/delete-anchor"))!.Name.Should().Be("Sample", "the patch changed nothing");

        // Another unit of work's write, as the webhook engine's endpoint write is: true when it saved, false when it lost.
        async Task<bool> WriteTheDeletedDocumentAsync()
        {
            using var other = Store.OpenSession();
            other.OptimisticConcurrency = true;
            if (await other.LoadAsync<ConfDoc>("ConfDocs/deleted-while-written") is not { } doc)
                return false;
            doc.Name = "written meanwhile";
            try
            {
                await other.SaveChangesAsync();
                return true;
            }
            catch (SparkStoreConcurrencyException)
            {
                return false;
            }
        }
    }

    [SkippableFact]
    public async Task A_save_that_expects_absence_fails_when_the_document_exists_and_writes_nothing()
    {
        await StoreAsync(Sample("ConfDocs/taken"));

        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(Sample("ConfDocs/bystander"));
            await session.StoreAsync(Sample("ConfDocs/taken"), expectedVersion: string.Empty, id: "ConfDocs/taken");

            var act = () => session.SaveChangesAsync();
            await act.Should().ThrowAsync<SparkStoreConcurrencyException>();
        }

        using var verify = Store.OpenSession();
        (await verify.ExistsAsync(typeof(ConfDoc), "ConfDocs/bystander")).Should().BeFalse("a commit is all or nothing");
    }

    /// <summary>
    /// #536 D37: with <see cref="ISparkSession.OptimisticConcurrency"/> every write checks, without an expected version
    /// passed: a loaded document must still be at the version it was read at, and a new one must not exist yet.
    /// </summary>
    [SkippableFact]
    public async Task OptimisticConcurrency_checks_every_loaded_and_new_document()
    {
        await StoreAsync(Sample("ConfDocs/occ-loaded"));
        await StoreAsync(Sample("ConfDocs/occ-taken"));

        using var reader = Store.OpenSession();
        reader.OptimisticConcurrency = true;
        var loaded = (await reader.LoadAsync<ConfDoc>("ConfDocs/occ-loaded"))!;

        using (var other = Store.OpenSession())
        {
            (await other.LoadAsync<ConfDoc>("ConfDocs/occ-loaded"))!.Count = 7;
            await other.SaveChangesAsync();
        }

        loaded.Count = 8;
        var stale = () => reader.SaveChangesAsync();
        await stale.Should().ThrowAsync<SparkStoreConcurrencyException>();

        using var writer = Store.OpenSession();
        writer.OptimisticConcurrency = true;
        await writer.StoreAsync(Sample("ConfDocs/occ-taken"));
        var taken = () => writer.SaveChangesAsync();
        await taken.Should().ThrowAsync<SparkStoreConcurrencyException>();

        using var fresh = Store.OpenSession();
        fresh.OptimisticConcurrency = true;
        await fresh.StoreAsync(Sample("ConfDocs/occ-new"));
        await fresh.SaveChangesAsync();
        (await fresh.LoadAsync<ConfDoc>("ConfDocs/occ-new"))!.Count++;
        await fresh.SaveChangesAsync(); // the session's own write moved the version it checks against
    }

    /// <summary>
    /// #756 M7: an action added with <see cref="ISparkSession.AfterSaveChanges"/> runs once, after a commit: not on a save
    /// that fails (which keeps it for the next save), not again on a later save, and never after <see cref="ISparkSession.Clear"/>.
    /// </summary>
    [SkippableFact]
    public async Task An_after_save_action_runs_once_after_the_commit()
    {
        await StoreAsync(Sample("ConfDocs/after-commit"));
        var ran = new List<string>();

        using var session = Store.OpenSession();
        session.OptimisticConcurrency = true;
        var loaded = (await session.LoadAsync<ConfDoc>("ConfDocs/after-commit"))!;
        using (var other = Store.OpenSession())
        {
            (await other.LoadAsync<ConfDoc>("ConfDocs/after-commit"))!.Count = 7;
            await other.SaveChangesAsync();
        }
        loaded.Count = 8;
        session.AfterSaveChanges(_ =>
        {
            ran.Add("first");
            return Task.CompletedTask;
        });
        var lost = () => session.SaveChangesAsync();
        await lost.Should().ThrowAsync<SparkStoreConcurrencyException>();
        ran.Should().BeEmpty();

        session.Clear();
        await session.SaveChangesAsync();
        ran.Should().BeEmpty();

        await session.StoreAsync(Sample("ConfDocs/after-commit-2"));
        session.AfterSaveChanges(async _ =>
        {
            using var reader = Store.OpenSession();
            ran.Add((await reader.LoadAsync<ConfDoc>("ConfDocs/after-commit-2")) is null ? "before" : "after");
        });
        await session.SaveChangesAsync();
        await session.SaveChangesAsync();
        ran.Should().Equal(["after"]);
    }

    /// <summary>
    /// #536 D38: a query that waits for its indexes sees a document committed just before it, even when that query is
    /// the first of its shape (RavenDB creates its auto index on the spot, which a store-level wait cannot cover).
    /// </summary>
    [SkippableFact]
    public async Task A_waited_query_sees_a_document_committed_just_before()
    {
        var name = "waited-" + Guid.NewGuid().ToString("N");
        var doc = Sample("ConfDocs/waited");
        doc.Name = name;
        doc.Count = 41;
        await StoreAsync(doc);

        using var session = Store.OpenSession();
        var found = await session.ToListAsync(session.Query<ConfDoc>(TimeSpan.FromSeconds(15)).Where(d => d.Name == name && d.Count == 41));
        found.Should().ContainSingle().Which.Name.Should().Be(name);
    }

    [SkippableFact]
    public async Task Without_OptimisticConcurrency_a_new_document_replaces_a_stored_one()
    {
        await StoreAsync(Sample("ConfDocs/occ-put"));
        using (var session = Store.OpenSession())
        {
            var replacement = Sample("ConfDocs/occ-put");
            replacement.Count = 42;
            await session.StoreAsync(replacement);
            await session.SaveChangesAsync();
        }
        using var verify = Store.OpenSession();
        (await verify.LoadAsync<ConfDoc>("ConfDocs/occ-put"))!.Count.Should().Be(42);
    }

    /// <summary>
    /// #777: a loaded document stored again with the version it was loaded at, and nothing changed, is not written: its
    /// version stays, so nobody else's edit of it conflicts. Spark's save path stores every edited entity so (contributions
    /// F7), and a save that changes only satellite documents must leave the entity alone (contributions R3).
    /// </summary>
    [SkippableFact]
    public async Task A_loaded_document_stored_with_its_version_and_unchanged_is_not_written()
    {
        await StoreAsync(Sample("ConfDocs/untouched"));

        string before;
        using (var session = Store.OpenSession())
        {
            var loaded = (await session.LoadAsync<ConfDoc>("ConfDocs/untouched"))!;
            before = session.GetVersion(loaded)!;
            await session.StoreAsync(loaded, before, "ConfDocs/untouched");
            await session.SaveChangesAsync();
        }

        using var verify = Store.OpenSession();
        (await verify.GetVersionsAsync(typeof(ConfDoc), ["ConfDocs/untouched"]))["ConfDocs/untouched"].Should().Be(before);
    }

    [SkippableFact]
    public async Task A_save_with_a_stale_version_fails()
    {
        await StoreAsync(Sample("ConfDocs/versioned"));

        string staleVersion;
        using (var session = Store.OpenSession())
        {
            var loaded = (await session.LoadAsync<ConfDoc>("ConfDocs/versioned"))!;
            staleVersion = session.GetVersion(loaded)!;
            loaded.Count++;
            await session.SaveChangesAsync();
            session.GetVersion(loaded).Should().NotBe(staleVersion, "a commit gives the document a new version");
        }

        using (var session = Store.OpenSession())
        {
            (await session.GetVersionsAsync(typeof(ConfDoc), ["ConfDocs/versioned"]))["ConfDocs/versioned"].Should().NotBe(staleVersion);
        }

        using var writer = Store.OpenSession();
        await writer.StoreAsync(Sample("ConfDocs/versioned"), staleVersion, "ConfDocs/versioned");
        var act = () => writer.SaveChangesAsync();
        await act.Should().ThrowAsync<SparkStoreConcurrencyException>();
    }

    [SkippableFact]
    public async Task LoadStartingWith_pages_in_id_order()
    {
        var c = Sample("ConfPrefix/c");
        var a = Sample("ConfPrefix/a");
        var b = Sample("ConfPrefix/b");
        await StoreAsync(c, a, b, Sample("ConfOther/a"));

        using var session = Store.OpenSession();
        var all = await session.LoadStartingWithAsync<ConfDoc>("ConfPrefix/");
        all.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confprefix/a", "confprefix/b", "confprefix/c"],
            o => o.WithStrictOrdering());

        var page = await session.LoadStartingWithAsync<ConfDoc>("ConfPrefix/", start: 1, pageSize: 1);
        page.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confprefix/b"]);

        // Keyset paging: the ids after the last one seen, whatever its case.
        var after = await session.LoadStartingWithAsync<ConfDoc>("ConfPrefix/", startAfter: "CONFPREFIX/A");
        after.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confprefix/b", "confprefix/c"], o => o.WithStrictOrdering());
        (await session.LoadStartingWithAsync<ConfDoc>("ConfPrefix/", startAfter: "ConfPrefix/c")).Should().BeEmpty();
    }

    /// <summary>
    /// A projection to one member reads a null value as null. The relational session sorted each result row's child
    /// lists and threw on a null row (#777: CodeCoverage's branch list, <c>Select(c =&gt; c.Branch)</c>).
    /// </summary>
    [SkippableFact]
    public async Task A_projection_to_a_member_reads_its_nulls()
    {
        var set = Sample("ConfProjected/set");
        set.Nothing = "something";
        var unset = Sample("ConfProjected/unset");
        await StoreAsync(set, unset);

        using var session = Store.OpenSession();
        var values = await session.ToListAsync(Settled(session.Query<ConfDoc>()).Select(d => d.Nothing));

        values.Should().BeEquivalentTo(["something", null]);
    }

    [SkippableFact]
    public async Task Queries_filter_on_strings_enums_dates_and_guids()
    {
        var match = Sample("ConfQueried/match");
        var other = Sample("ConfQueried/other");
        other.Name = "Other";
        other.Status = ConfStatus.Archived;
        other.Utc = match.Utc.AddDays(-10);
        other.Key = Guid.Parse("00000000-0000-0000-0000-000000000001");
        await StoreAsync(match, other);

        using var session = Store.OpenSession();
        var byName = await session.ToListAsync(Settled(session.Query<ConfDoc>()).Where(d => d.Name == "Sample"));
        byName.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confqueried/match"]);

        var byStatus = await session.ToListAsync(Settled(session.Query<ConfDoc>()).Where(d => d.Status == ConfStatus.Archived));
        byStatus.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confqueried/other"]);

        var since = match.Utc.AddDays(-1);
        var byDate = await session.ToListAsync(Settled(session.Query<ConfDoc>()).Where(d => d.Utc >= since));
        byDate.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confqueried/match"]);

        var key = match.Key;
        var byKey = await session.ToListAsync(Settled(session.Query<ConfDoc>()).Where(d => d.Key == key));
        byKey.Select(d => Canon(d.Id)).Should().BeEquivalentTo(["confqueried/match"]);

        (await session.CountAsync(Settled(session.Query<ConfDoc>()))).Should().Be(2);
    }

    /// <summary>
    /// #536 O21: every provider stores an enum by its name, as RavenDB does, so a sort follows the names, not the values:
    /// Archived (2), Draft (0), Published (1).
    /// </summary>
    [SkippableFact]
    public async Task An_enum_sorts_by_its_name()
    {
        var draft = Sample("ConfEnums/draft");
        draft.Status = ConfStatus.Draft;
        var published = Sample("ConfEnums/published");
        published.Status = ConfStatus.Published;
        var archived = Sample("ConfEnums/archived");
        archived.Status = ConfStatus.Archived;
        await StoreAsync(draft, published, archived);

        using var session = Store.OpenSession();
        var ascending = await session.ToListAsync(Settled(session.Query<ConfDoc>()).OrderBy(d => d.Status));
        ascending.Select(d => d.Status).Should().Equal(ConfStatus.Archived, ConfStatus.Draft, ConfStatus.Published);
        var descending = await session.ToListAsync(Settled(session.Query<ConfDoc>()).OrderByDescending(d => d.Status));
        descending.Select(d => d.Status).Should().Equal(ConfStatus.Published, ConfStatus.Draft, ConfStatus.Archived);
    }

    /// <summary>
    /// #536 O13: a get-only member is stored as the document holds it, on every store: a save after a change to what it
    /// reads rewrites it, and a filter and a sort on it read the stored value.
    /// </summary>
    [SkippableFact]
    public async Task A_get_only_member_is_stored_and_filters_and_sorts()
    {
        var first = Sample("ConfLabels/first");
        first.Name = "Beta";
        var second = Sample("ConfLabels/second");
        second.Name = "Alpha";
        await StoreAsync(first, second);
        using (var session = Store.OpenSession())
        {
            var stored = (await session.LoadAsync<ConfDoc>("ConfLabels/first"))!;
            stored.Name = "Gamma";
            await session.SaveChangesAsync();
        }

        using var query = Store.OpenSession();
        (await query.CountAsync(Settled(query.Query<ConfDoc>()).Where(d => d.Label == "Gamma 42"))).Should().Be(1);
        (await query.CountAsync(Settled(query.Query<ConfDoc>()).Where(d => d.Label == "Beta 42"))).Should().Be(0);
        var sorted = await query.ToListAsync(Settled(query.Query<ConfDoc>()).OrderBy(d => d.Label));
        sorted.Select(d => d.Label).Should().Equal("Alpha 42", "Gamma 42");
    }

    [SkippableFact]
    public async Task Queried_documents_are_tracked_by_the_session()
    {
        await StoreAsync(Sample("ConfDocs/queried"));

        using var session = Store.OpenSession();
        var fromQuery = (await session.ToListAsync(Settled(session.Query<ConfDoc>()).Where(d => d.Id == "ConfDocs/queried"))).Single();
        var loaded = await session.LoadAsync<ConfDoc>("ConfDocs/queried");

        ReferenceEquals(fromQuery, loaded).Should().BeTrue();
    }

    /// <summary>
    /// #756 A1: the async operators the apps call (first, any, single), on every store. Each one runs through the
    /// session's own execution, so a provider's rewrites apply: ids, views, joins. An empty result and a projection
    /// are covered, and so is the refusal of a second match by Single.
    /// </summary>
    [SkippableFact]
    public async Task The_async_operators_answer_first_any_and_single()
    {
        var alpha = Sample("ConfOps/alpha");
        alpha.Name = "Alpha";
        alpha.Count = 1;
        var beta = Sample("ConfOps/beta");
        beta.Name = "Beta";
        beta.Count = 2;
        await StoreAsync(alpha, beta);

        using var session = Store.OpenSession();
        IQueryable<ConfDoc> Docs() => Settled(session.Query<ConfDoc>());

        (await session.FirstOrDefaultAsync(Docs().OrderBy(d => d.Name)))!.Name.Should().Be("Alpha");
        (await session.FirstOrDefaultAsync(Docs().Where(d => d.Name == "None"))).Should().BeNull();
        (await session.FirstOrDefaultAsync(Docs().OrderByDescending(d => d.Count).Select(d => d.Name))).Should().Be("Beta");
        (await session.FirstOrDefaultAsync(Docs().Where(d => d.Name == "None").Select(d => d.Count))).Should().Be(0);
        (await session.FirstAsync(Docs().Where(d => d.Name == "Beta"))).Count.Should().Be(2);
        Func<Task> noFirst = () => session.FirstAsync(Docs().Where(d => d.Name == "None"));
        await noFirst.Should().ThrowAsync<InvalidOperationException>();

        (await session.AnyAsync(Docs().Where(d => d.Name == "Alpha"))).Should().BeTrue();
        (await session.AnyAsync(Docs().Where(d => d.Name == "None"))).Should().BeFalse();

        (await session.SingleAsync(Docs().Where(d => d.Count == 2))).Name.Should().Be("Beta");
        (await session.SingleAsync(Docs().Where(d => d.Name == "Alpha").Select(d => d.Count))).Should().Be(1);
        Func<Task> two = () => session.SingleAsync(Docs());
        await two.Should().ThrowAsync<InvalidOperationException>();
        Func<Task> none = () => session.SingleAsync(Docs().Where(d => d.Name == "None"));
        await none.Should().ThrowAsync<InvalidOperationException>();

        (await session.SingleOrDefaultAsync(Docs().Where(d => d.Name == "None"))).Should().BeNull();
        (await session.SingleOrDefaultAsync(Docs().Where(d => d.Name == "Beta")))!.Count.Should().Be(2);
        Func<Task> twoOrNone = () => session.SingleOrDefaultAsync(Docs());
        await twoOrNone.Should().ThrowAsync<InvalidOperationException>();
    }

    /// <summary>
    /// #756 M8i: a view yields rows, so a caller that changes what it found loads the rows' documents by their ids. They
    /// come back in the ids' order, tracked, each once; a null id and a document deleted meanwhile are left out.
    /// </summary>
    [SkippableFact]
    public async Task The_documents_of_ids_load_in_their_order_without_the_missing()
    {
        await StoreAsync(Sample("ConfRows/a"), Sample("ConfRows/b"), Sample("ConfRows/c"));

        using var session = Store.OpenSession();
        var documents = await session.LoadDocumentsAsync<ConfDoc>(["ConfRows/c", null, "ConfRows/gone", "ConfRows/a", "ConfRows/c"]);

        documents.Select(d => Canon(d.Id)).Should().Equal(Canon("ConfRows/c"), Canon("ConfRows/a"));
        ReferenceEquals(documents[0], await session.LoadAsync<ConfDoc>("ConfRows/c")).Should().BeTrue();
        (await session.LoadDocumentsAsync<ConfDoc>([])).Should().BeEmpty();
    }

    /// <summary>
    /// #777: a session remembers the ids it found nothing for, as RavenDB's does, so a caller can load a batch once and
    /// then each id of it, found or not, without a request apiece. CodeCoverage's release does that for every tag it
    /// records, more than the session's 30 requests (`ReleaseFlowTests`, PostgreSQL, run 47726688819). An id stored in the
    /// session afterwards is that instance.
    /// </summary>
    [SkippableFact]
    public async Task An_id_a_load_found_nothing_for_is_not_asked_again_in_the_session()
    {
        await StoreAsync(Sample("confdocs/here"));

        using var session = Store.OpenSession();
        await session.LoadAsync<ConfDoc>(["confdocs/here", "confdocs/absent"]);
        var requests = session.NumberOfRequests;

        (await session.LoadAsync<ConfDoc>("confdocs/absent")).Should().BeNull();
        (await session.LoadAsync<ConfDoc>("confdocs/here")).Should().NotBeNull();
        (await session.LoadAsync<ConfDoc>(["confdocs/absent", "confdocs/here"])).Values.Count(v => v is null).Should().Be(1);
        session.NumberOfRequests.Should().Be(requests, "both ids were answered by the first load");

        var stored = Sample("confdocs/absent");
        await session.StoreAsync(stored, stored.Id!);
        ReferenceEquals(stored, await session.LoadAsync<ConfDoc>("confdocs/absent")).Should().BeTrue("an id stored in the session is that instance");
    }

    [SkippableFact]
    public async Task An_expiry_is_kept_by_later_writes_until_cleared()
    {
        var expires = new DateTimeOffset(2031, 5, 6, 7, 8, 9, TimeSpan.Zero);
        using (var session = Store.OpenSession())
        {
            var doc = Sample("ConfDocs/expiring");
            await session.StoreAsync(doc, doc.Id!);
            session.SetExpiry(doc, expires);
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            var doc = (await session.LoadAsync<ConfDoc>("ConfDocs/expiring"))!;
            session.GetExpiry(doc).Should().Be(expires);
            doc.Name = "Renamed";
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            var doc = (await session.LoadAsync<ConfDoc>("ConfDocs/expiring"))!;
            doc.Name.Should().Be("Renamed");
            session.GetExpiry(doc).Should().Be(expires, "a write that does not touch the expiry keeps it");
            session.SetExpiry(doc, null);
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            var doc = (await session.LoadAsync<ConfDoc>("ConfDocs/expiring"))!;
            session.GetExpiry(doc).HasValue.Should().BeFalse();
        }
    }

    [SkippableFact]
    public async Task Setting_only_the_expiry_is_a_write()
    {
        await StoreAsync(Sample("ConfDocs/expiry-only"));
        var expires = new DateTimeOffset(2032, 1, 2, 3, 4, 5, TimeSpan.Zero);

        using (var session = Store.OpenSession())
        {
            var doc = (await session.LoadAsync<ConfDoc>("ConfDocs/expiry-only"))!;
            session.SetExpiry(doc, expires.ToOffset(TimeSpan.FromHours(2)));
            await session.SaveChangesAsync();
        }

        using var read = Store.OpenSession();
        read.GetExpiry((await read.LoadAsync<ConfDoc>("ConfDocs/expiry-only"))!).Should().Be(expires);
    }

    [SkippableFact]
    public void An_expiry_needs_an_entity_the_session_tracks()
    {
        using var session = Store.OpenSession();
        var act = () => session.SetExpiry(Sample("ConfDocs/untracked"), DateTimeOffset.UtcNow);
        act.Should().Throw<InvalidOperationException>();
    }

    [SkippableFact]
    public async Task A_stream_yields_every_match_with_its_id_and_version_untracked()
    {
        var small = Sample("ConfStreamed/small");
        small.Count = 1;
        await StoreAsync(Sample("ConfStreamed/a"), Sample("ConfStreamed/b"), small);

        // RavenDB refuses to wait for indexing on a stream: the query settles first, in a session of its own.
        using (var settle = Store.OpenSession())
            await settle.ToListAsync(Settled(settle.Query<ConfDoc>()).Where(d => d.Count > 10));

        using var session = Store.OpenSession();
        var streamed = new List<SparkStreamResult<ConfDoc>>();
        await foreach (var row in session.StreamAsync(session.Query<ConfDoc>().Where(d => d.Count > 10)))
            streamed.Add(row);

        streamed.Select(r => Canon(r.Id)).Should().BeEquivalentTo(["confstreamed/a", "confstreamed/b"]);
        streamed.Select(r => r.Document.Name).Distinct().Should().Equal(["Sample"]);
        streamed.Where(r => string.IsNullOrEmpty(r.Version)).Should().BeEmpty();

        foreach (var row in streamed)
        {
            session.IsLoaded(row.Id!).Should().BeFalse("a streamed row is not tracked");
            row.Document.Name = "Changed";
        }
        await session.SaveChangesAsync();

        using var read = Store.OpenSession();
        (await read.LoadAsync<ConfDoc>("ConfStreamed/a"))!.Name.Should().Be("Sample", "changing a streamed row saves nothing");
    }

    [SkippableFact]
    public async Task A_reservation_is_claimed_with_the_save_and_refused_to_a_second_owner()
    {
        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(Sample("ConfDocs/owner-a"), "ConfDocs/owner-a");
            session.Reserve("conf-unique/alpha", "ConfDocs/owner-a");
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            Canon(await session.GetReservationAsync("conf-unique/alpha")).Should().Be("confdocs/owner-a");

            // The owner reserving again changes nothing.
            session.Reserve("conf-unique/alpha", "ConfDocs/owner-a");
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(Sample("ConfDocs/owner-b"), "ConfDocs/owner-b");
            session.Reserve("conf-unique/alpha", "ConfDocs/owner-b");
            var act = () => session.SaveChangesAsync();
            var thrown = await act.Should().ThrowAsync<SparkReservationTakenException>();
            thrown.Which.Key.Should().Be("conf-unique/alpha");
        }

        using var read = Store.OpenSession();
        (await read.LoadAsync<ConfDoc>("ConfDocs/owner-b")).Should().BeNull("a refused reservation writes nothing");
        Canon(await read.GetReservationAsync("conf-unique/alpha")).Should().Be("confdocs/owner-a");
    }

    [SkippableFact]
    public async Task Only_the_owner_releases_a_reservation()
    {
        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(Sample("ConfDocs/holder"), "ConfDocs/holder");
            session.Reserve("conf-unique/beta", "ConfDocs/holder");
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            session.Release("conf-unique/beta", "ConfDocs/someone-else");
            await session.SaveChangesAsync();
            Canon(await session.GetReservationAsync("conf-unique/beta")).Should().Be("confdocs/holder");
        }

        using (var session = Store.OpenSession())
        {
            session.Delete(typeof(ConfDoc), "ConfDocs/holder");
            session.Release("conf-unique/beta", "ConfDocs/holder");
            await session.SaveChangesAsync();
        }

        using var read = Store.OpenSession();
        (await read.GetReservationAsync("conf-unique/beta")).Should().BeNull();
    }

    [SkippableFact]
    public async Task A_reservation_whose_owner_is_gone_is_taken_over()
    {
        // Held for a document that was never stored: what a crash between the claim and the write leaves behind.
        using (var session = Store.OpenSession())
        {
            session.Reserve("conf-unique/gamma", "ConfDocs/never-stored");
            await session.SaveChangesAsync();
        }

        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(Sample("ConfDocs/claimant"), "ConfDocs/claimant");
            session.Reserve("conf-unique/gamma", "ConfDocs/claimant");
            await session.SaveChangesAsync();
        }

        using var read = Store.OpenSession();
        Canon(await read.GetReservationAsync("conf-unique/gamma")).Should().Be("confdocs/claimant");
    }

    [SkippableFact]
    public async Task DeleteWhere_deletes_the_matching_rows_only()
    {
        var keep = Sample("ConfBulkDelete/keep");
        keep.Count = 1;
        await StoreAsync(Sample("ConfBulkDelete/a"), Sample("ConfBulkDelete/b"), keep);

        using (var session = Store.OpenSession())
            (await session.DeleteWhereAsync<ConfDoc>(d => d.Count > 10 && d.Name == "Sample")).Should().Be(2);

        using var read = Store.OpenSession();
        var left = await read.LoadAsync<ConfDoc>(["ConfBulkDelete/a", "ConfBulkDelete/b", "ConfBulkDelete/keep"]);
        left.Where(p => p.Value is not null).Select(p => p.Key).Should().BeEquivalentTo(["ConfBulkDelete/keep"]);
    }

    [SkippableFact]
    public async Task UpdateWhere_sets_members_on_the_matching_rows_and_moves_their_version()
    {
        var other = Sample("ConfBulkUpdate/other");
        other.Count = 1;
        await StoreAsync(Sample("ConfBulkUpdate/a"), other);
        string before;
        using (var session = Store.OpenSession())
            before = session.GetVersion((await session.LoadAsync<ConfDoc>("ConfBulkUpdate/a"))!)!;

        using (var session = Store.OpenSession())
        {
            var updated = await session.UpdateWhereAsync<ConfDoc>(d => d.Count > 10,
                set => set.Set(d => d.Name, "Bulk").Set(d => d.Status, ConfStatus.Archived).Set(d => d.Nothing, null));
            updated.Should().Be(1);
        }

        using var read = Store.OpenSession();
        var a = (await read.LoadAsync<ConfDoc>("ConfBulkUpdate/a"))!;
        a.Name.Should().Be("Bulk");
        a.Status.Should().Be(ConfStatus.Archived);
        a.Count.Should().Be(42, "members not set keep their value");
        read.GetVersion(a).Should().NotBe(before);
        (await read.LoadAsync<ConfDoc>("ConfBulkUpdate/other"))!.Name.Should().Be("Sample");
    }

    [SkippableFact]
    public async Task Concurrent_appends_all_land()
    {
        var doc = Sample("ConfDocs/appended");
        doc.Tags = ["first"];
        await StoreAsync(doc);

        // Two units of work that both read the document before either saves: a load-modify-save would lose one.
        using (var one = Store.OpenSession())
        using (var two = Store.OpenSession())
        {
            await one.LoadAsync<ConfDoc>("ConfDocs/appended");
            await two.LoadAsync<ConfDoc>("ConfDocs/appended");
            one.PatchAppend<ConfDoc, string>("ConfDocs/appended", d => d.Tags, "from-one");
            two.PatchAppend<ConfDoc, string>("ConfDocs/appended", d => d.Tags, "from-two");
            await one.SaveChangesAsync();
            await two.SaveChangesAsync();
        }

        using var read = Store.OpenSession();
        var stored = (await read.LoadAsync<ConfDoc>("ConfDocs/appended"))!;
        stored.Tags.Should().Equal(["first", "from-one", "from-two"]);
        stored.Name.Should().Be("Sample", "an append touches only its list");
    }

    /// <summary>
    /// #756 A3: a prefix read as a stream. Ids nest across collections (CodeCoverage's <c>{commit}/builds/…</c>), so a
    /// typed stream reads its own collection only, and <see cref="object"/> reads every collection, for the sweep that
    /// deletes everything under one id. The prefix matches case-insensitively and literally: <c>ConfTree/1/</c> is not
    /// <c>ConfTree/10/</c>, and <c>_</c> and <c>%</c> are no wildcards.
    /// </summary>
    [SkippableFact]
    public async Task A_prefix_stream_reads_its_collection_and_object_sweeps_them_all()
    {
        using (var write = Store.OpenSession())
        {
            await write.StoreAsync(new ConfDoc { Name = "b" }, "ConfTree/1/b");
            await write.StoreAsync(new ConfDoc { Name = "a" }, "ConfTree/1/a");
            await write.StoreAsync(new ConfPerson(), "ConfTree/1/person");
            await write.StoreAsync(new ConfBox(), "ConfTree/1/nested/box");
            await write.StoreAsync(new ConfDoc { Name = "neighbour" }, "ConfTree/10/a");
            await write.StoreAsync(new ConfDoc { Name = "underscore" }, "ConfTree/a_b/1");
            await write.StoreAsync(new ConfDoc { Name = "any" }, "ConfTree/axb/1");
            await write.StoreAsync(new ConfDoc { Name = "percent" }, "ConfTree/5%/1");
            await write.StoreAsync(new ConfDoc { Name = "fifty" }, "ConfTree/50/1");
            await write.SaveChangesAsync();
        }

        using var session = Store.OpenSession();
        async Task<List<SparkStreamResult<T>>> StreamAsync<T>(string prefix) where T : class
        {
            var rows = new List<SparkStreamResult<T>>();
            await foreach (var row in session.StreamStartingWithAsync<T>(prefix))
                rows.Add(row);
            return rows;
        }

        var docs = await StreamAsync<ConfDoc>("CONFTREE/1/");
        docs.Select(r => Canon(r.Id)).Should().Equal(["conftree/1/a", "conftree/1/b"], "its own collection, in id order, case-insensitively");
        docs.Select(r => r.Document.Name).Should().Equal(["a", "b"]);
        (await StreamAsync<ConfPerson>("ConfTree/1/")).Select(r => Canon(r.Id)).Should().Equal(["conftree/1/person"]);
        (await StreamAsync<ConfDoc>("ConfTree/a_b/")).Select(r => r.Document.Name).Should().Equal(["underscore"], "_ is no wildcard");
        (await StreamAsync<ConfDoc>("ConfTree/5%")).Select(r => r.Document.Name).Should().Equal(["percent"], "% is no wildcard");
        (await StreamAsync<ConfDoc>("ConfTree/none/")).Should().BeEmpty();

        // The sweep: every collection under one id, each deleted by its id and its document's type.
        var swept = await StreamAsync<object>("ConfTree/1/");
        swept.Select(r => Canon(r.Id)).Order().Should().Equal(["conftree/1/a", "conftree/1/b", "conftree/1/nested/box", "conftree/1/person"]);
        foreach (var row in swept)
            session.Delete(row.Document.GetType(), row.Id!);
        await session.SaveChangesAsync();

        using var read = Store.OpenSession();
        (await read.LoadAsync<ConfDoc>("ConfTree/1/a")).Should().BeNull();
        (await read.LoadAsync<ConfPerson>("ConfTree/1/person")).Should().BeNull();
        (await read.LoadAsync<ConfBox>("ConfTree/1/nested/box")).Should().BeNull();
        (await read.LoadAsync<ConfDoc>("ConfTree/10/a")).Should().NotBeNull("a neighbouring prefix is not swept");
    }

    /// <summary>
    /// #756 A2: a field set and an increment, deferred to the save and atomic with its other writes. Two units of work
    /// that both read the document before either saves each write their own field, and neither loses the other's write
    /// or conflicts. A set to the value already stored writes nothing, so the version stays: it is also the
    /// set-if-different. A patch of a missing document is skipped.
    /// </summary>
    [SkippableFact]
    public async Task Field_patches_land_with_the_save_and_a_set_to_the_stored_value_writes_nothing()
    {
        await StoreAsync(Sample("ConfPatched/one"));

        using (var one = Store.OpenSession())
        using (var two = Store.OpenSession())
        {
            await one.LoadAsync<ConfDoc>("ConfPatched/one");
            await two.LoadAsync<ConfDoc>("ConfPatched/one");
            one.PatchSet<ConfDoc, string>("ConfPatched/one", d => d.Name, "Patched");
            await one.StoreAsync(Sample("ConfPatched/two"), "ConfPatched/two");
            two.PatchIncrement<ConfDoc, int>("ConfPatched/one", d => d.Count, 5);
            two.PatchIncrement<ConfDoc, int>("ConfPatched/one", d => d.Count, 3);
            await one.SaveChangesAsync();
            await two.SaveChangesAsync();
        }

        string version;
        using (var read = Store.OpenSession())
        {
            var stored = (await read.LoadAsync<ConfDoc>("ConfPatched/one"))!;
            stored.Name.Should().Be("Patched");
            stored.Count.Should().Be(50, "42 and two increments");
            stored.Tags.Should().Equal(["a", "b"], "a field write touches only its field");
            (await read.LoadAsync<ConfDoc>("ConfPatched/two")).Should().NotBeNull("the save's other write lands with it");
            version = read.GetVersion(stored)!;
        }

        using (var same = Store.OpenSession())
        {
            same.PatchSet<ConfDoc, string>("ConfPatched/one", d => d.Name, "Patched");
            await same.SaveChangesAsync();
        }
        using (var read = Store.OpenSession())
            (await read.GetVersionsAsync(typeof(ConfDoc), ["ConfPatched/one"]))["ConfPatched/one"]
                .Should().Be(version, "a set to the stored value writes nothing");

        using (var missing = Store.OpenSession())
        {
            missing.PatchSet<ConfDoc, string>("ConfPatched/none", d => d.Name, "Ghost");
            missing.PatchIncrement<ConfDoc, int>("ConfPatched/none", d => d.Count, 1);
            missing.PatchAppend<ConfDoc, string>("ConfPatched/none", d => d.Tags, "ghost");
            await missing.SaveChangesAsync();
        }
        using (var read = Store.OpenSession())
            (await read.LoadAsync<ConfDoc>("ConfPatched/none")).Should().BeNull("a patch of a missing document is skipped");
    }

    /// <summary>
    /// #756 A2: a change written in .NET, deferred to the save, for the merges a field write cannot say: an upsert by key,
    /// a push that skips duplicates. Units of work that change one document at the same time all land, whichever read it
    /// first. A change that answers false writes nothing, and a missing document is skipped without calling it.
    /// </summary>
    [SkippableFact]
    public async Task Concurrent_changes_to_one_document_all_land()
    {
        await StoreAsync(Sample("ConfChanged/one"));

        var tags = Enumerable.Range(1, 6).Select(i => $"tag-{i}").ToArray();
        await Task.WhenAll(tags.Select(async tag =>
        {
            using var session = Store.OpenSession();
            await session.LoadAsync<ConfDoc>("ConfChanged/one");
            session.Patch<ConfDoc>("ConfChanged/one", d =>
            {
                if (d.Tags.Contains(tag))
                    return false;
                d.Tags.Add(tag);
                return true;
            });
            await session.SaveChangesAsync();
        }));

        string version;
        using (var read = Store.OpenSession())
        {
            var stored = (await read.LoadAsync<ConfDoc>("ConfChanged/one"))!;
            stored.Tags.Should().BeEquivalentTo(["a", "b", .. tags]);
            stored.Name.Should().Be("Sample");
            version = read.GetVersion(stored)!;
        }

        using (var unchanged = Store.OpenSession())
        {
            unchanged.Patch<ConfDoc>("ConfChanged/one", d => !d.Tags.Contains("tag-1") && d.Tags.Remove("a"));
            await unchanged.SaveChangesAsync();
        }
        using (var read = Store.OpenSession())
            (await read.GetVersionsAsync(typeof(ConfDoc), ["ConfChanged/one"]))["ConfChanged/one"]
                .Should().Be(version, "a change that answers false writes nothing");

        var called = false;
        using (var missing = Store.OpenSession())
        {
            missing.Patch<ConfDoc>("ConfChanged/none", _ => called = true);
            await missing.SaveChangesAsync();
        }
        called.Should().BeFalse("a missing document is skipped");
        using (var read = Store.OpenSession())
            (await read.LoadAsync<ConfDoc>("ConfChanged/none")).Should().BeNull();
    }

    /// <summary>
    /// The save reads the documents its changes are of together, not one request each: a session that changes more
    /// documents than its request budget (RavenDB: 30) still saves, as SeoTester's findings of a sample's pages do. The
    /// missing ones among them (a page that expired) are skipped without a request each either.
    /// </summary>
    [SkippableFact]
    public async Task Changes_to_more_documents_than_the_request_budget_save_in_one_session()
    {
        var ids = Enumerable.Range(1, 40).Select(i => $"ConfChanged/many-{i}").ToArray();
        await StoreAsync([.. ids.Select(Sample)]);
        var missing = Enumerable.Range(1, 10).Select(i => $"ConfChanged/gone-{i}").ToArray();

        using (var session = Store.OpenSession())
        {
            foreach (var id in ids.Concat(missing))
                session.Patch<ConfDoc>(id, d =>
                {
                    d.Tags.Add("many");
                    return true;
                });
            await session.SaveChangesAsync();
        }

        using var read = Store.OpenSession();
        var stored = await read.LoadAsync<ConfDoc>(ids);
        stored.Values.Where(d => d != null && d.Tags.Contains("many")).Should().HaveCount(ids.Length);
        foreach (var id in missing)
            (await read.LoadAsync<ConfDoc>(id)).Should().BeNull("a change of a missing document is skipped");
    }

    [SkippableFact]
    public async Task The_request_budget_is_enforced_and_can_be_lifted()
    {
        // Loads, not ExistsAsync: RavenDB's ExistsAsync does not count against MaxNumberOfRequestsPerSession.
        using var session = Store.OpenSession();
        var act = async () =>
        {
            for (var i = 0; i < 40; i++)
                await session.LoadAsync<ConfDoc>($"ConfDocs/budget-{i}");
        };
        await act.Should().ThrowAsync<InvalidOperationException>();

        using var lifted = Store.OpenSession();
        using (lifted.IgnoreMaxRequests())
        {
            for (var i = 0; i < 40; i++)
                await lifted.LoadAsync<ConfDoc>($"ConfDocs/budget-{i}");
        }
    }

    // #536 M5: the cases the plan lists for every provider (§4 item 5).

    /// <summary>
    /// Removes <paramref name="field"/> from the stored document, as a document written before the member existed lacks
    /// it. On a provider whose rows always carry every member (a column, or JSON read back into the CLR type) an absent
    /// field is <c>null</c> by construction, so this writes the null.
    /// </summary>
    protected virtual async Task RemoveFieldAsync(string id, string field)
    {
        using var session = Store.OpenSession();
        var doc = (await session.LoadAsync<ConfDoc>(id))!;
        typeof(ConfDoc).GetProperty(field)!.SetValue(doc, null);
        await session.SaveChangesAsync();
    }

    /// <summary>O11 (D16 for nullable members): a field the document never wrote is <c>null</c> to every query shape.</summary>
    [SkippableFact]
    public async Task An_absent_nullable_field_is_null_to_queries_and_sorting()
    {
        var absent = Row("ConfAbsent/absent", 1, nothing: "removed", maybe: ConfStatus.Archived);
        await StoreAsync(absent, Row("ConfAbsent/null", 2), Row("ConfAbsent/set", 3, nothing: "set", maybe: ConfStatus.Published));
        await RemoveFieldAsync("ConfAbsent/absent", nameof(ConfDoc.Nothing));
        await RemoveFieldAsync("ConfAbsent/absent", nameof(ConfDoc.MaybeStatus));

        (await IdsAsync(q => q.Where(d => d.Nothing == null))).Should().BeEquivalentTo(["confabsent/absent", "confabsent/null"]);
        (await IdsAsync(q => q.Where(d => d.Nothing != null))).Should().BeEquivalentTo(["confabsent/set"]);
        (await IdsAsync(q => q.Where(d => d.MaybeStatus == null))).Should().BeEquivalentTo(["confabsent/absent", "confabsent/null"]);
        (await IdsAsync(q => q.Where(d => !(d.MaybeStatus == null)))).Should().BeEquivalentTo(["confabsent/set"]);
        (await IdsAsync(q => q.Where(d => d.MaybeStatus != ConfStatus.Published))).Should().BeEquivalentTo(["confabsent/absent", "confabsent/null"]);
        (await IdsAsync(q => q.Where(d => d.Count > 0 && d.Nothing == null))).Should().BeEquivalentTo(["confabsent/absent", "confabsent/null"]);

        var ascending = await IdsAsync(q => q.OrderBy(d => d.Nothing));
        // An absent field sorts with the nulls (D4).
        ascending.Take(2).Should().BeEquivalentTo(["confabsent/absent", "confabsent/null"]);
        ascending.Last().Should().Be("confabsent/set");

        using (var session = Store.OpenSession())
            (await session.DeleteWhereAsync<ConfDoc>(d => d.Nothing == null)).Should().Be(2, "a set-based write reads absent as null too");
        (await IdsAsync(q => q)).Should().BeEquivalentTo(["confabsent/set"]);
    }

    protected async Task<List<string?>> IdsAsync(Func<IQueryable<ConfDoc>, IQueryable<ConfDoc>> shape)
    {
        using var session = Store.OpenSession();
        var rows = await session.ToListAsync(shape(Settled(session.Query<ConfDoc>())));
        return rows.Select(d => Canon(d.Id)).ToList();
    }

    protected static ConfDoc Row(string id, int count, string name = "Sample", ConfStatus? maybe = null, string? nothing = null, params string[] tags)
    {
        var doc = Sample(id);
        doc.Count = count;
        doc.Name = name;
        doc.MaybeStatus = maybe;
        doc.Nothing = nothing;
        doc.Tags = [.. tags];
        return doc;
    }

    [SkippableFact]
    public async Task Ids_load_in_any_casing_from_a_fresh_session()
    {
        await StoreAsync(Sample("ConfDocs/Casing-1"));

        using var session = Store.OpenSession();
        var loaded = await session.LoadAsync<ConfDoc>("CONFDOCS/CASING-1");
        loaded.Should().NotBeNull("ids compare ignoring case on every provider (D7)");
        (await session.ExistsAsync(typeof(ConfDoc), "confdocs/casing-1")).Should().BeTrue();
        Canon(session.GetId(loaded!)).Should().Be("confdocs/casing-1");
    }

    [SkippableFact]
    public async Task LoadStartingWith_matches_wildcard_characters_literally()
    {
        await StoreAsync(Sample("ConfEscape/a_b"), Sample("ConfEscape/axb"), Sample("ConfEscape/a%c"), Sample("ConfEscape/a[d"));

        using var session = Store.OpenSession();
        (await session.LoadStartingWithAsync<ConfDoc>("ConfEscape/a_")).Select(d => Canon(d.Id))
            .Should().Equal(["confescape/a_b"], "an underscore is not a single-character wildcard");
        (await session.LoadStartingWithAsync<ConfDoc>("ConfEscape/a%")).Select(d => Canon(d.Id))
            .Should().Equal(["confescape/a%c"], "a percent sign is not a wildcard");
        (await session.LoadStartingWithAsync<ConfDoc>("ConfEscape/a[")).Select(d => Canon(d.Id))
            .Should().Equal(["confescape/a[d"], "a bracket opens no character class");
    }

    [SkippableFact]
    public async Task Paging_follows_the_order()
    {
        await StoreAsync(Row("ConfPaged/5", 5), Row("ConfPaged/1", 1), Row("ConfPaged/4", 4), Row("ConfPaged/2", 2), Row("ConfPaged/3", 3));

        (await IdsAsync(q => q.OrderBy(d => d.Count).Skip(1).Take(2)))
            .Should().Equal(["confpaged/2", "confpaged/3"]);
        (await IdsAsync(q => q.OrderByDescending(d => d.Count).Skip(3).Take(5)))
            .Should().Equal(["confpaged/2", "confpaged/1"]);
        (await IdsAsync(q => q.OrderBy(d => d.Name).ThenByDescending(d => d.Count).Take(1)))
            .Should().Equal(["confpaged/5"]);
    }

    /// <summary>D4: nulls sort first ascending and last descending, on every provider (PostgreSQL's default is the reverse).</summary>
    [SkippableFact]
    public async Task Nulls_sort_first_ascending_and_last_descending()
    {
        await StoreAsync(
            Row("ConfNulls/b", 1, nothing: "b", maybe: ConfStatus.Published),
            Row("ConfNulls/none", 2),
            Row("ConfNulls/a", 3, nothing: "a", maybe: ConfStatus.Draft));

        (await IdsAsync(q => q.OrderBy(d => d.Nothing))).Should().Equal(["confnulls/none", "confnulls/a", "confnulls/b"]);
        (await IdsAsync(q => q.OrderByDescending(d => d.Nothing))).Should().Equal(["confnulls/b", "confnulls/a", "confnulls/none"]);
        (await IdsAsync(q => q.OrderBy(d => d.MaybeStatus))).Should().Equal(["confnulls/none", "confnulls/a", "confnulls/b"]);
        (await IdsAsync(q => q.OrderByDescending(d => d.MaybeStatus))).Should().Equal(["confnulls/b", "confnulls/a", "confnulls/none"]);
    }

    /// <summary>D5: a <see cref="DateTimeOffset"/> compares and sorts by its instant, whatever its offset.</summary>
    [SkippableFact]
    public async Task DateTimeOffsets_compare_and_sort_by_their_instant()
    {
        var early = Sample("ConfInstant/early");
        early.At = new DateTimeOffset(2026, 6, 1, 10, 0, 0, TimeSpan.FromHours(2));   // 08:00Z
        var late = Sample("ConfInstant/late");
        late.At = new DateTimeOffset(2026, 6, 1, 9, 0, 0, TimeSpan.Zero);              // 09:00Z, an earlier wall clock
        await StoreAsync(late, early);

        using (var session = Store.OpenSession())
            (await session.LoadAsync<ConfDoc>("ConfInstant/early"))!.At.UtcDateTime.Should().Be(new DateTime(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc));

        (await IdsAsync(q => q.OrderBy(d => d.At))).Should().Equal(["confinstant/early", "confinstant/late"]);
        var cut = new DateTimeOffset(2026, 6, 1, 8, 30, 0, TimeSpan.Zero);
        (await IdsAsync(q => q.Where(d => d.At > cut))).Should().Equal(["confinstant/late"]);
    }

    /// <summary>
    /// A wrong-rows guard: every query shape core and the feature libraries write, against rows that differ in exactly
    /// the member each shape reads, so a provider that drops or loosens a predicate returns a row it must not.
    /// </summary>
    [SkippableFact]
    public async Task Every_query_shape_returns_exactly_its_rows()
    {
        await StoreAsync(
            Row("ConfShapes/a", 1, "Alpha", ConfStatus.Published, "x", "red", "blue"),
            Row("ConfShapes/b", 2, "Beta", ConfStatus.Archived, null, "blue"),
            Row("ConfShapes/c", 3, "Gamma", null, "y"),
            Row("ConfShapes/d", 4, "Delta", ConfStatus.Draft, null, "red"));
        var keys = new[] { "Beta", "Gamma" };

        (await IdsAsync(q => q.Where(d => d.Count > 1 && d.Count < 4))).Should().BeEquivalentTo(["confshapes/b", "confshapes/c"]);
        (await IdsAsync(q => q.Where(d => d.Count <= 1 || d.Count >= 4))).Should().BeEquivalentTo(["confshapes/a", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => !(d.Count == 2)))).Should().BeEquivalentTo(["confshapes/a", "confshapes/c", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => d.Name != "Beta"))).Should().BeEquivalentTo(["confshapes/a", "confshapes/c", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => keys.Contains(d.Name)))).Should().BeEquivalentTo(["confshapes/b", "confshapes/c"]);
        (await IdsAsync(q => q.Where(d => d.Name.StartsWith("Al")))).Should().BeEquivalentTo(["confshapes/a"]);
        (await IdsAsync(q => q.Where(d => d.Tags.Contains("red")))).Should().BeEquivalentTo(["confshapes/a", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => d.Tags.Any()))).Should().BeEquivalentTo(["confshapes/a", "confshapes/b", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => d.Nothing == null))).Should().BeEquivalentTo(["confshapes/b", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => d.Nothing != null))).Should().BeEquivalentTo(["confshapes/a", "confshapes/c"]);
        (await IdsAsync(q => q.Where(d => d.MaybeStatus == null))).Should().BeEquivalentTo(["confshapes/c"]);
        (await IdsAsync(q => q.Where(d => d.MaybeStatus == ConfStatus.Archived))).Should().BeEquivalentTo(["confshapes/b"]);
        (await IdsAsync(q => q.Where(d => d.MaybeStatus != ConfStatus.Published || d.Count == 4)))
            .Should().BeEquivalentTo(["confshapes/b", "confshapes/c", "confshapes/d"]);
        (await IdsAsync(q => q.Where(d => d.Count >= 2).Where(d => d.Nothing == null))).Should().BeEquivalentTo(["confshapes/b", "confshapes/d"]);
    }

    /// <summary>
    /// #536 O20: a string comparison ignores case on every provider, as on RavenDB, whose auto-indexes lowercase their
    /// terms: an app moved off RavenDB keeps every row a filter found. Each shape is written both ways a query writes it
    /// (a constant and a captured value), which providers translate differently.
    /// </summary>
    [SkippableFact]
    public async Task String_comparisons_ignore_case()
    {
        await StoreAsync(
            Row("ConfCase/a", 1, "Alpha", null, null, "Red"),
            Row("ConfCase/b", 2, "Beta", null, null, "blue"));
        var upper = "ALPHA";
        var prefix = "aL";
        var suffix = "TA";
        var keys = new[] { "BETA" };
        var tag = "RED";

        (await IdsAsync(q => q.Where(d => d.Name == "ALPHA"))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Name == upper))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Name != "alpha"))).Should().BeEquivalentTo(["confcase/b"]);
        (await IdsAsync(q => q.Where(d => keys.Contains(d.Name)))).Should().BeEquivalentTo(["confcase/b"]);
        (await IdsAsync(q => q.Where(d => d.Name.StartsWith("aL")))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Name.StartsWith(prefix)))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Name.EndsWith("TA")))).Should().BeEquivalentTo(["confcase/b"]);
        (await IdsAsync(q => q.Where(d => d.Name.EndsWith(suffix)))).Should().BeEquivalentTo(["confcase/b"]);
        (await IdsAsync(q => q.Where(d => d.Tags.Contains("RED")))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Tags.Contains(tag)))).Should().BeEquivalentTo(["confcase/a"]);
    }

    /// <summary>Whether the provider's LINQ translates <see cref="string.Contains(string)"/> (RavenDB's does not: it has Search).</summary>
    protected virtual bool QueriesSubstrings => true;

    /// <summary>
    /// O20, the shapes beyond RavenDB's LINQ: a substring, and a pattern read from another column. PostgreSQL renders them
    /// as <c>LIKE</c>, <c>strpos</c>, <c>left()</c> and <c>right()</c>, and refuses <c>LIKE</c> and <c>strpos</c> on a
    /// case-insensitive column before version 18.
    /// </summary>
    [SkippableFact]
    public async Task Substrings_and_column_patterns_ignore_case()
    {
        Skip.IfNot(QueriesSubstrings, "The provider's LINQ has no substring query.");
        await StoreAsync(
            Row("ConfCase/a", 1, "Alpha", null, "AL"),
            Row("ConfCase/b", 2, "Beta", null, "zz"));
        var middle = "LP";

        (await IdsAsync(q => q.Where(d => d.Name.Contains("LP")))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Name.Contains(middle)))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => !d.Name.StartsWith("al")))).Should().BeEquivalentTo(["confcase/b"]);
        (await IdsAsync(q => q.Where(d => d.Nothing != null && d.Name.Contains(d.Nothing)))).Should().BeEquivalentTo(["confcase/a"]);
        (await IdsAsync(q => q.Where(d => d.Nothing != null && d.Name.StartsWith(d.Nothing)))).Should().BeEquivalentTo(["confcase/a"]);
    }
}
