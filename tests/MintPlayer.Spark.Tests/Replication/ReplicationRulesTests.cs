using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Replication;
using NSubstitute;
using MintPlayer.Spark.Replication.Endpoints;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Registry;

namespace MintPlayer.Spark.Tests.Replication;

/// <summary>
/// #766's rules that need no host: how coalesced changes merge (D7), the canonical digests reconciliation compares
/// (D8), the ETL script (D2) and the registry's pinned thumbprint (D11).
/// </summary>
public class ReplicationRulesTests
{
    private static ReplicaChange Change(ReplicaChangeKind kind, Dictionary<string, string>? values = null, Dictionary<string, string>? baseValues = null, bool reverts = false) => new()
    {
        Kind = kind,
        Collection = "Contacts",
        Id = "contacts/1",
        Values = values ?? [],
        Base = baseValues,
        Reverts = reverts,
    };

    private static string Flat(Dictionary<string, string>? values)
        => string.Join(' ', (values ?? []).OrderBy(v => v.Key, StringComparer.Ordinal).Select(v => $"{v.Key}={v.Value}"));

    [Fact]
    public void Two_updates_merge_into_the_union_with_the_newer_values_and_the_older_bases()
    {
        var merged = ReplicaChange.Merge(
            Change(ReplicaChangeKind.Update, new() { ["Email"] = "\"b\"", ["Phone"] = "\"1\"" }, new() { ["Email"] = "\"a\"", ["Phone"] = "\"0\"" }),
            Change(ReplicaChangeKind.Update, new() { ["Email"] = "\"c\"" }, new() { ["Email"] = "\"b\"" }));

        merged.Kind.Should().Be(ReplicaChangeKind.Update);
        Flat(merged.Values).Should().Be("Email=\"c\" Phone=\"1\"");
        Flat(merged.Base).Should().Be("Email=\"a\" Phone=\"0\"",
            "the base is what the row held before either edit, so the owner's filter still sees the consumer's change");
    }

    [Fact]
    public void A_create_then_an_update_stays_a_create()
        => ReplicaChange.Merge(Change(ReplicaChangeKind.Upsert, new() { ["Email"] = "\"a\"" }), Change(ReplicaChangeKind.Update, new() { ["Phone"] = "\"1\"" }))
            .Kind.Should().Be(ReplicaChangeKind.Upsert);

    [Fact]
    public void A_delete_then_a_create_is_a_full_upsert_of_the_newer_values()
    {
        var merged = ReplicaChange.Merge(Change(ReplicaChangeKind.Delete), Change(ReplicaChangeKind.Upsert, new() { ["Email"] = "\"a\"" }));

        merged.Kind.Should().Be(ReplicaChangeKind.Upsert);
        Flat(merged.Values).Should().Be("Email=\"a\"");
    }

    [Fact]
    public void A_change_then_a_delete_is_a_delete()
        => ReplicaChange.Merge(Change(ReplicaChangeKind.Update, new() { ["Email"] = "\"a\"" }), Change(ReplicaChangeKind.Delete))
            .Kind.Should().Be(ReplicaChangeKind.Delete);

    [Fact]
    public void A_merge_that_holds_a_revert_still_reverts()
    {
        // The owner's row after a refusal, then a later edit of the owner coalesced into it before delivery: the
        // consumer must still apply it over the refused write-back it answers.
        var merged = ReplicaChange.Merge(
            Change(ReplicaChangeKind.Upsert, new() { ["Email"] = "\"a\"", ["Phone"] = "\"0\"" }, reverts: true),
            Change(ReplicaChangeKind.Update, new() { ["Phone"] = "\"1\"" }));

        merged.Reverts.Should().BeTrue();
        Flat(merged.Values).Should().Be("Email=\"a\" Phone=\"1\"");
    }

    /// <summary>
    /// D20: a push of the whole row names the row, and its values are read when it is sent. Merged with a captured change,
    /// before or after it, it stays one: kept values would be those of one moment, and the newer message may hold the older.
    /// </summary>
    [Theory]
    [InlineData(nameof(ReplicaChangeKind.Update), true)]
    [InlineData(nameof(ReplicaChangeKind.Update), false)]
    [InlineData(nameof(ReplicaChangeKind.Upsert), true)]
    [InlineData(nameof(ReplicaChangeKind.Delete), true)]
    [InlineData(nameof(ReplicaChangeKind.Delete), false)]
    public void A_whole_row_push_merged_with_a_captured_change_stays_a_whole_row_push(string kind, bool wholeRowIsNewer)
    {
        var captured = Enum.Parse<ReplicaChangeKind>(kind);
        var edit = new ReplicaPush
        {
            Consumer = "Consumer",
            Change = Change(captured, captured == ReplicaChangeKind.Delete ? null : new() { ["Email"] = "\"a\"" }),
        };
        var row = ReplicaPush.Row("Consumer", "Contacts", "contacts/1", reverts: true);

        var merged = wholeRowIsNewer ? new ReplicaPushCoalescer().Merge(edit, row) : new ReplicaPushCoalescer().Merge(row, edit);

        merged.WholeRow.Should().BeTrue();
        merged.Consumer.Should().Be("Consumer");
        merged.Change.Collection.Should().Be("Contacts");
        merged.Change.Id.Should().Be("contacts/1");
        merged.Change.Values.Should().BeEmpty();
        merged.Change.Reverts.Should().BeTrue("one of the two answers a refused write-back");
    }

    [Fact]
    public void Two_captured_pushes_merge_by_their_values()
    {
        var merged = new ReplicaPushCoalescer().Merge(
            new ReplicaPush { Consumer = "Consumer", Change = Change(ReplicaChangeKind.Update, new() { ["Email"] = "\"a\"" }) },
            new ReplicaPush { Consumer = "Consumer", Change = Change(ReplicaChangeKind.Update, new() { ["Phone"] = "\"1\"" }) });

        merged.WholeRow.Should().BeFalse();
        Flat(merged.Change.Values).Should().Be("Email=\"a\" Phone=\"1\"");
    }

    [Fact]
    public void A_row_digest_ignores_the_order_of_its_attributes_and_sees_every_value()
    {
        var digest = ReplicaDigest.Row([new("Email", "a"), new("Phone", 1)]);

        ReplicaDigest.Row([new("Phone", 1), new("Email", "a")]).Should().Be(digest);
        ReplicaDigest.Row([new("Email", "a"), new("Phone", 2)]).Should().NotBe(digest);
        ReplicaDigest.Row([new("Email", "a"), new("Phone", null)]).Should().NotBe(digest);
    }

    [Fact]
    public void Bucket_digests_do_not_depend_on_the_order_rows_were_read_in()
    {
        var rows = Enumerable.Range(0, 50).ToDictionary(i => $"contacts/{i}", i => $"digest-{i}");
        var reversed = rows.Reverse().ToDictionary(r => r.Key, r => r.Value);

        var buckets = ReplicationDigest.BucketDigests(rows);

        buckets.Should().HaveCount(256);
        ReplicationDigest.BucketDigests(reversed).SequenceEqual(buckets).Should().BeTrue();
        buckets.Count(b => b.Length > 0).Should().BeGreaterThan(1, "the ids spread over several buckets");

        rows["contacts/7"] = "changed";
        ReplicationDigest.BucketDigests(rows).Count(b => !buckets.Contains(b)).Should().Be(1, "one row changed, so one bucket did");
    }

    [Fact]
    public void The_etl_script_maps_each_member_from_its_source_and_quotes_what_is_not_an_identifier()
    {
        var script = EtlScript.For(new RegisteredFeed
        {
            SourceModule = "Owner",
            Collection = "Contacts",
            Members = [new("Mail", "Email"), new("Odd", "it's")],
        });

        script.Should().StartWith("loadToContacts({");
        script.Should().Contain("Mail: this['Email'],");
        script.Should().Contain("Odd: this['it\\'s'],", "a quote in a source name cannot end the string it sits in");
        script.Should().Contain("'@collection': 'Contacts'");
    }

    [Fact]
    public void The_etl_script_loads_a_collection_that_is_not_an_identifier_by_name()
        => EtlScript.For(new RegisteredFeed { SourceModule = "Owner", Collection = "Odd-Things", Members = [new("Name", "Name")] })
            .Should().StartWith("loadTo('Odd-Things', {");

    [Fact]
    public async Task A_module_registered_with_one_thumbprint_cannot_be_registered_with_another()
    {
        var name = "rules-" + Guid.NewGuid().ToString("N");
        var environment = Substitute.For<IHostEnvironment>();
        environment.EnvironmentName.Returns(Environments.Development);
        await using var services = new ServiceCollection()
            .AddLogging()
            .AddSingleton(environment)
            .Configure<SparkReplicationOptions>(o =>
            {
                o.ModuleName = "Owner";
                o.ModuleUrl = "http://owner.test";
                o.UseInMemoryRegistry(name);
            })
            .AddSingleton<RegistryStore>()
            .AddSingleton<ReplicationRegistry>()
            .BuildServiceProvider();
        try
        {
            var registry = services.GetRequiredService<ReplicationRegistry>();
            RegisteredModule Module(string? thumbprint) => new() { Name = "Owner", Url = "http://owner.test", StoreProvider = "InMemory", CertificateThumbprint = thumbprint };

            await registry.RegisterAsync(Module("AA"));
            await registry.RegisterAsync(Module(null));
            (await registry.FindAsync("owner"))!.CertificateThumbprint.Should().Be("AA", "a registration without a thumbprint keeps the pinned one");

            var act = () => registry.RegisterAsync(Module("BB"));
            await act.Should().ThrowAsync<InvalidOperationException>();
            (await registry.FindAsync("Owner"))!.CertificateThumbprint.Should().Be("AA");
        }
        finally
        {
            RegistryStore.ResetInMemory(name);
        }
    }
}
