using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// #912: the declared access rules through a complete host. The number of database requests must be the same for 1 row and
/// for 100 (D18), a save may not add a reference to a hidden row (D13), and startup refuses a rule that cannot work.
/// </summary>
/// <remarks>Fixture names start with <c>Ax</c>: <c>ActionsResolver</c> matches actions classes by simple name.</remarks>
public class AccessRulesTests : SparkTestDriver
{
    private static readonly Guid TopicTypeId = Guid.Parse("912a0000-0000-4000-8000-0000000000a1");
    private static readonly Guid RemarkTypeId = Guid.Parse("912a0000-0000-4000-8000-0000000000a2");

    /// <summary>Who is asking, set by the test.</summary>
    public sealed class AxCaller
    {
        public string? UserId { get; set; }

        public int Resolved { get; set; }
    }

    public sealed record AxMe(string? UserId);

    public sealed class AxRules(AxCaller caller) : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
        {
            rules.Scope<AxRules, AxMe>((self, _) =>
            {
                self.caller.Resolved++;
                return ValueTask.FromResult<AxMe?>(new(self.caller.UserId));
            });

            rules.For<AxTopic>().Using<AxMe>("Own or public")
                .Read((row, me) => row.Public || row.Owner == me.UserId)
                .Write((row, me) => row.Owner == me.UserId)
                .Hide(["Secret"], unless: (row, me) => row.Owner == me.UserId);

            rules.For<AxRemark>().Using<AxMe>("With its topic")
                .Read((row, me) => true)
                .WriteAsRead()
                .VisibleWith(row => row.Topic)
                .Check<AxRules>("Counts as one question for all rows", (self, rows, _, _) =>
                    ValueTask.FromResult<IReadOnlyCollection<AxRemark>>([.. rows.Where(r => r.Text != "blocked")]));
        }

        private readonly AxCaller caller = caller;
    }

    private readonly AxCaller caller = new();
    private SparkEndpointFactory? factory;

    public override async Task DisposeAsync()
    {
        if (factory is not null)
            await factory.DisposeAsync();
        await base.DisposeAsync();
    }

    private SparkEndpointFactory Factory => factory ??= Host<AxRules>();

    private SparkEndpointFactory Host<TRules>() where TRules : SparkAccessRules => new(
        Database, [TopicModel(), RemarkModel()],
        configureSpark: spark =>
        {
            spark.Services.AddSingleton(caller);
            spark.Services.AddSparkStoredType<AxNote>();
            spark.UseAccessRules<TRules>();
        },
        security: SparkTestSecurity.Permissive);

    private Task SeedAsync(int count) => Factory.SeedAsync(async session =>
    {
        for (var i = 0; i < count; i++)
        {
            var owner = i % 2 == 0 ? "ann" : "bob";
            await session.StoreAsync(new AxTopic { Id = $"axtopics/{i}", Owner = owner, Secret = "s" });
            await session.StoreAsync(new AxRemark { Id = $"axremarks/{i}", Topic = $"axtopics/{i}", Text = "fine" });
        }
        // A foreign key refuses a dangling reference on a relational store.
        if (Database.ProviderName == SparkStoreProviders.RavenDb)
            await session.StoreAsync(new AxRemark { Id = "axremarks/dangling", Topic = "axtopics/none", Text = "fine" });
        await session.StoreAsync(new AxRemark { Id = "axremarks/blocked", Topic = "axtopics/0", Text = "blocked" });
        await session.StoreAsync(new AxRemark { Id = "axremarks/empty", Text = "fine" });
    });

    private async Task<(int Visible, int Requests)> ListRemarksAsync(string? id = null)
    {
        using var scope = Factory.CreateScope();
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var rows = await scope.ServiceProvider.GetRequiredService<ISparkRowRule<AxRemark>>()
            .ApplyAsync(id is null ? session.Query<AxRemark>() : session.Query<AxRemark>().Where(r => r.Id == id), "Query");
        return (rows.Count, session.NumberOfRequests);
    }

    [Fact]
    public async Task A_rule_over_another_row_costs_the_same_requests_for_one_row_and_for_a_hundred()
    {
        await SeedAsync(100);
        caller.UserId = "ann";

        var one = await ListRemarksAsync("axremarks/0");
        caller.Resolved = 0;
        var all = await ListRemarksAsync();

        one.Visible.Should().Be(1);
        all.Visible.Should().Be(50, "ann owns every other topic, and the dangling, empty and blocked remarks are nobody's");
        all.Requests.Should().Be(one.Requests);
        all.Requests.Should().BeLessThanOrEqualTo(2, "one for the remarks and one for their topics");
        caller.Resolved.Should().Be(1, "a scope is resolved once per request");
    }

    [Fact]
    public async Task A_visitor_sees_no_row_without_an_owner_either()
    {
        await Factory.SeedAsync(session => session.StoreAsync(new AxTopic { Id = "axtopics/ownerless", Owner = null }));
        caller.UserId = null;

        using var scope = Factory.CreateScope();
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var rows = await scope.ServiceProvider.GetRequiredService<ISparkRowRule<AxTopic>>().ApplyAsync(session.Query<AxTopic>(), "Query");

        rows.Should().BeEmpty();
    }

    [Fact]
    public async Task A_hidden_row_and_a_missing_one_get_the_same_answer_when_a_save_refers_to_them()
    {
        await SeedAsync(2);
        caller.UserId = "ann";

        var hidden = await RefusalAsync("axtopics/1");
        var missing = await RefusalAsync("axtopics/none");
        hidden.Should().Be(missing);

        (await SaveRemarkAsync(null, "axtopics/0")).Id.Should().NotBeNull("ann's own topic may be referred to");
    }

    [Fact]
    public async Task A_reference_the_row_already_held_is_kept_when_its_target_became_hidden()
    {
        await SeedAsync(1);
        await Factory.SeedAsync(async session =>
        {
            await session.StoreAsync(new AxTopic { Id = "axtopics/public", Owner = "bob", Public = true });
            await session.StoreAsync(new AxNote { Id = "axnotes/1", Topic = "axtopics/public", Text = "before" });
        });
        await Factory.SeedAsync(async session => (await session.LoadAsync<AxTopic>("axtopics/public"))!.Public = false);
        caller.UserId = "ann";

        using var scope = Factory.CreateScope();
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var stored = await session.LoadAsync<AxNote>("axnotes/1");
        var definition = RemarkModel().PersistentObject;

        var act = () => scope.ServiceProvider.GetRequiredService<IReferenceTargetValidation>()
            .EnsureValidAsync(Remark("axnotes/1", "axtopics/public"), definition, stored, new HashSet<string>());

        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task An_attribute_is_hidden_from_whoever_the_rule_does_not_name()
    {
        await Factory.SeedAsync(session => session.StoreAsync(new AxTopic { Id = "axtopics/open", Owner = "bob", Public = true, Secret = "s" }));

        caller.UserId = "ann";
        (await SecretAsync()).Should().BeNull();
        caller.UserId = "bob";
        (await SecretAsync()).Should().Be("s");

        async Task<object?> SecretAsync()
        {
            using var scope = Factory.CreateScope();
            var topic = await scope.ServiceProvider.GetRequiredService<IDatabaseAccess>().GetPersistentObjectAsync(TopicTypeId, "axtopics/open");
            return topic!.Attributes.Single(a => a.Name == "Secret").Value;
        }
    }

    [Fact]
    public void The_security_baseline_has_one_line_for_each_statement_in_its_own_words()
    {
        Factory.GetService<ISecurityPostureReporter>().Describe().RowRules!.Where(l => l.StartsWith("Ax", StringComparison.Ordinal)).Should().Equal(
        [
            "AxRemark | Check in code | Counts as one question for all rows | With its topic | AxRules",
            "AxRemark | Read | (row, me) => true | With its topic | AxRules",
            "AxRemark | Visible with | row => row.Topic | With its topic | AxRules",
            "AxRemark | Write | as Read | With its topic | AxRules",
            "AxTopic | Hide Secret | unless (row, me) => row.Owner == me.UserId | Own or public | AxRules",
            "AxTopic | Read | (row, me) => row.Public || row.Owner == me.UserId | Own or public | AxRules",
            "AxTopic | Write | (row, me) => row.Owner == me.UserId | Own or public | AxRules",
        ]);
    }

    public sealed class AxWrongRules : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
        {
            var outside = "ann";
            rules.For<AxTopic>().Using<AxMe>("Captures").Read((row, me) => row.Owner == outside);
            rules.For<AxRemark>().Using<AxMe>("No reference").Read((row, me) => true).VisibleWith(row => row.Text);
            rules.NoRowRule("Public", typeof(AxTopic));
        }
    }

    [Fact]
    public void Startup_reports_every_wrong_declaration_at_once()
    {
        var act = () => Host<AxWrongRules>();

        var message = act.Should().Throw<SparkSecurityConfigurationException>().Which.Message;
        message.Should().Contain("'outside'");
        message.Should().Contain("does not declare with rules.Scope");
        message.Should().Contain("no property with [Reference]");
        message.Should().Contain("AxTopic is in NoRowRule and also has the access rule 'Captures'");
    }

    private async Task<string> RefusalAsync(string topic)
    {
        var act = () => SaveRemarkAsync(null, topic);
        var thrown = await act.Should().ThrowAsync<SparkSaveValidationException>();
        var error = thrown.Which.Result.Errors.Should().ContainSingle().Which;
        return $"{error.AttributeName}/{error.RuleType}/{error.ErrorMessage}";
    }

    private async Task<PersistentObject> SaveRemarkAsync(string? id, string topic)
    {
        using var scope = Factory.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<IDatabaseAccess>().SavePersistentObjectAsync(Remark(id, topic));
    }

    private static PersistentObject Remark(string? id, string topic) => new()
    {
        Id = id,
        Name = "AxRemark",
        ObjectTypeId = RemarkTypeId,
        Attributes =
        [
            new PersistentObjectAttribute { Name = "Text", DataType = "string", Value = "fine", IsValueChanged = true },
            new PersistentObjectAttribute { Name = "Topic", DataType = "Reference", Value = topic, IsValueChanged = true },
        ],
    };

    private static EntityTypeFile TopicModel() => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = TopicTypeId, Name = "AxTopic", ClrType = typeof(AxTopic).FullName!, Breadcrumb = "{Owner}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Owner", DataType = "string" },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Public", DataType = "boolean" },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Secret", DataType = "string" },
            ],
        },
    };

    private static EntityTypeFile RemarkModel() => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = RemarkTypeId, Name = "AxRemark", ClrType = typeof(AxRemark).FullName!, Breadcrumb = "{Text}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Text", DataType = "string" },
                new EntityAttributeDefinition
                {
                    Id = Guid.NewGuid(), Name = "Topic", DataType = "Reference", ReferenceType = typeof(AxTopic).FullName!,
                },
            ],
        },
    };
}

public class AxTopic
{
    public string? Id { get; set; }
    public string? Owner { get; set; }
    public bool Public { get; set; }
    public string? Secret { get; set; }
}

public class AxRemark
{
    public string? Id { get; set; }

    [Reference(typeof(AxTopic))]
    public string? Topic { get; set; }

    public string Text { get; set; } = string.Empty;
}

/// <summary>Has the shape of a remark and no rule, for the reference check on its own.</summary>
public class AxNote
{
    public string? Id { get; set; }

    [Reference(typeof(AxTopic))]
    public string? Topic { get; set; }

    public string Text { get; set; } = string.Empty;
}
