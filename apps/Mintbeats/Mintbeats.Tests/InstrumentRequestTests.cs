using System.Net;
using System.Text.Json;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using Mintbeats.Tests._Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;

namespace Mintbeats.Tests;

/// <summary>Asking for an instrument (docs/mintbeats_PRD.md D62) through Spark's own endpoints: ask, vote, decide.</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class InstrumentRequestTests(MintbeatsHostFixture host)
{
    private const string Type = "InstrumentRequest";

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    private static object[] Values(params (string Name, object? Value)[] values)
        => [.. values.Select(v => new { name = v.Name, value = v.Value, isValueChanged = true })];

    private Task<Answer> AskAsync(TestUser? user, params (string Name, object? Value)[] values)
        => host.PostAsync("/spark/po/create", user, new
        {
            objectTypeId = Type,
            persistentObject = new { name = Type, objectTypeId = Type, attributes = Values(values) },
        });

    private async Task<string> AskedAsync(TestUser user, string name)
    {
        var asked = await AskAsync(user, ("Name", name));
        asked.Status.Should().Be(HttpStatusCode.Created, asked.Raw);
        return asked.Body.GetProperty("result").GetProperty("id").GetString()!;
    }

    private Task<Answer> OpenAsync(string id, TestUser? user) => host.PostAsync("/spark/po/load", user, new { objectTypeId = Type, id });

    private async Task<Answer> ChangeAsync(string id, TestUser user, params (string Name, object? Value)[] values)
    {
        var page = await OpenAsync(id, user);
        page.Status.Should().Be(HttpStatusCode.OK, page.Raw);
        return await host.PostAsync("/spark/po/update", user, new
        {
            objectTypeId = Type,
            id,
            persistentObject = new { id, name = Type, objectTypeId = Type, etag = page.Body.GetProperty("etag").GetString(), attributes = Values(values) },
        });
    }

    private Task<Answer> VoteAsync(string id, TestUser user) => host.PostAsync("/spark/moderation/vote", user, new { objectTypeId = Type, id, direction = 1 });

    private async Task<InstrumentRequest?> StoredAsync(string id)
    {
        using var session = host.Store.OpenSession();
        return await session.LoadAsync<InstrumentRequest>(id);
    }

    private async Task<TestUser> ModeratorAsync() => (await host.UserAsync("mo")) with { Group = "Moderators" };

    [Fact]
    public async Task A_request_starts_undecided_whatever_was_posted()
    {
        var ann = await host.UserAsync("ann");

        var asked = await AskAsync(ann, ("Name", "  Hurdy-gurdy "), ("Link", "https://example.test/font"), ("Status", "Added"), ("Answer", "Yes!"), ("Votes", 99));

        asked.Status.Should().Be(HttpStatusCode.Created, asked.Raw);
        var stored = (await StoredAsync(asked.Body.GetProperty("result").GetProperty("id").GetString()!))!;
        stored.Name.Should().Be("Hurdy-gurdy");
        stored.Status.Should().Be(EInstrumentRequestStatus.Requested);
        stored.Answer.Should().BeNull();
        stored.Votes.Should().Be(0);
        stored.AuthorId.Should().Be(ann.Id);
    }

    [Theory]
    [InlineData("", null)]
    [InlineData("Harp", "javascript:alert(1)")]
    [InlineData("Harp", "not an address")]
    public async Task A_request_needs_a_name_and_a_link_is_a_web_address(string name, string? link)
    {
        var asked = await AskAsync(await host.UserAsync("ann"), ("Name", name), ("Link", link));

        asked.Status.Should().Be(HttpStatusCode.BadRequest, asked.Raw);
    }

    [Fact]
    public async Task Visitors_neither_see_nor_make_requests()
    {
        var id = await AskedAsync(await host.UserAsync("ann"), "Theorbo");

        (await OpenAsync(id, null)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await AskAsync(null, ("Name", "Lute"))).Status.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task The_list_starts_with_the_most_votes_and_names_nobody()
    {
        var ann = await host.UserAsync("ann");
        var wanted = await AskedAsync(ann, "Bagpipes");
        var other = await AskedAsync(ann, "Kazoo");
        foreach (var fan in new[] { await host.UserAsync("fred"), await host.UserAsync("fay") })
        {
            var voted = await VoteAsync(wanted, fan);
            voted.Status.Should().Be(HttpStatusCode.OK, voted.Raw);
        }
        (await VoteAsync(wanted, ann)).Status.Should().Be(HttpStatusCode.BadRequest);
        await host.WaitForIndexesAsync();

        var list = await host.PostAsync("/spark/queries/execute", await host.UserAsync("eve"), new { queryId = "instrument-requests", take = 1000 });

        list.Status.Should().Be(HttpStatusCode.OK, list.Raw);
        list.Raw.IndexOf(wanted, StringComparison.Ordinal).Should().BeGreaterThan(-1);
        list.Raw.IndexOf(wanted, StringComparison.Ordinal).Should().BeLessThan(list.Raw.IndexOf(other, StringComparison.Ordinal));
        list.Raw.Should().NotContain(ann.Id);
        (await OpenAsync(wanted, await host.UserAsync("eve"))).Raw.Should().NotContain(ann.Id);
        (await OpenAsync(wanted, await ModeratorAsync())).Raw.Should().Contain(ann.Id);
    }

    [Fact]
    public async Task Only_a_moderator_decides()
    {
        var ann = await host.UserAsync("ann");
        var id = await AskedAsync(ann, "Celesta");

        await ChangeAsync(id, ann, ("Name", "Celesta (soft)"), ("Status", "Added"), ("Answer", "Mine"));
        var asked = (await StoredAsync(id))!;
        asked.Status.Should().Be(EInstrumentRequestStatus.Requested);
        asked.Answer.Should().BeNull();

        // The form sends the required name along.
        var decided = await ChangeAsync(id, await ModeratorAsync(), ("Name", "Celesta (soft)"), ("Status", "Refused"), ("Answer", "No free recording found."));
        decided.Status.Should().Be(HttpStatusCode.OK, decided.Raw);
        var stored = (await StoredAsync(id))!;
        stored.Status.Should().Be(EInstrumentRequestStatus.Refused);
        stored.Answer.Should().Be("No free recording found.");
        stored.AuthorId.Should().Be(ann.Id);

        // Decided: its author no longer changes it.
        (await ChangeAsync(id, ann, ("Name", "Something else"))).Status.Should().NotBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Somebody_elses_request_is_not_changed_or_deleted()
    {
        var id = await AskedAsync(await host.UserAsync("ann"), "Sitar");
        var eve = await host.UserAsync("eve");
        var etag = (await OpenAsync(id, eve)).Body.GetProperty("etag").GetString();

        (await ChangeAsync(id, eve, ("Name", "Spoons"))).Status.Should().NotBe(HttpStatusCode.OK);
        (await host.PostAsync("/spark/po/delete", eve, new { objectTypeId = Type, id, etag })).Status.Should().NotBe(HttpStatusCode.NoContent);

        (await StoredAsync(id))!.Name.Should().Be("Sitar");
    }

    [Fact]
    public async Task An_accounts_requests_are_in_its_data_and_go_with_it()
    {
        var ann = await host.UserAsync("ann");
        var id = await AskedAsync(ann, "Ocarina");
        await host.WaitForIndexesAsync();
        using var scope = host.Factory.Services.CreateScope();
        var account = new Account(ann.Id);

        var data = await scope.ServiceProvider.GetServices<ISparkPersonalDataContributor>().Single(c => c.Name == "instrumentRequests")
            .GetPersonalDataAsync(account, CancellationToken.None);
        foreach (var handler in scope.ServiceProvider.GetServices<ISparkAccountDeletionHandler>())
            await handler.OnDeletingAccountAsync(account, CancellationToken.None);

        JsonSerializer.Serialize(data).Should().Contain("Ocarina");
        (await StoredAsync(id)).Should().BeNull();
    }
}
