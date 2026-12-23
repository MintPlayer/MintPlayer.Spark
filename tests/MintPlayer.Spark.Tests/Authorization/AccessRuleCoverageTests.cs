using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Commands;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Commands;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Authorization;

/// <summary>
/// #912, D5, D6, D19: startup refuses a type that no access rule or exemption names, and a granted write that no rule covers.
/// <c>--spark-verify-rules</c> says the same from the same check.
/// </summary>
/// <remarks>Fixture names start with <c>Cv</c>: <c>ActionsResolver</c> matches actions classes by simple name.</remarks>
public class AccessRuleCoverageTests : SparkTestDriver
{
    private static readonly Guid OrderTypeId = Guid.Parse("912c0000-0000-4000-8000-0000000000a1");
    private static readonly Guid LineTypeId = Guid.Parse("912c0000-0000-4000-8000-0000000000a2");

    public class CvOrder
    {
        public string? Id { get; set; }
        public string? Owner { get; set; }
        public List<CvLine> Lines { get; set; } = [];
    }

    public class CvLine
    {
        public string? Id { get; set; }
        public string Text { get; set; } = string.Empty;
    }

    public class CvContext : SparkContext
    {
        public IQueryable<CvOrder> Orders => Session.Query<CvOrder>();
    }

    public sealed class NothingDeclared : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
        {
        }
    }

    public sealed class ReadOnly : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
            => rules.For<CvOrder>().Using("Owned").Read((row, _) => row.Owner != null);
    }

    public sealed class Exempt : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules) => rules.NoRowRule("Every order is public", typeof(CvOrder));
    }

    private readonly List<IAsyncDisposable> hosts = [];

    public override async Task DisposeAsync()
    {
        foreach (var host in hosts)
            await host.DisposeAsync();
        await base.DisposeAsync();
    }

    private SparkEndpointFactory<CvContext> Host<TRules>(params string[] rights) where TRules : SparkAccessRules
    {
        var host = new SparkEndpointFactory<CvContext>(
            Database, [Model(OrderTypeId, typeof(CvOrder), "Owner", detail: typeof(CvLine)), Model(LineTypeId, typeof(CvLine), "Text")],
            configureSpark: spark => spark.UseAccessRules<TRules>(),
            security: SparkTestSecurity.Empty.Granting(rights),
            requireAccessRules: true);
        hosts.Add(host);
        return host;
    }

    [Fact]
    public void A_type_that_nothing_declares_refuses_startup_and_a_row_type_inside_it_needs_no_declaration()
    {
        var act = () => Host<NothingDeclared>("Read/CvOrder");

        var message = act.Should().Throw<InvalidOperationException>().Which.Message;
        message.Should().Contain("Spark check 'access rules'");
        message.Should().Contain("CvOrder");
        message.Should().NotContain("CvLine", "its rows exist only inside an order, and follow it");
    }

    [Fact]
    public void A_granted_write_that_the_rule_says_nothing_about_refuses_startup()
    {
        var act = () => Host<ReadOnly>("Read/CvOrder", "Edit/CvOrder");

        act.Should().Throw<InvalidOperationException>().Which.Message.Should().Contain("Edit/CvOrder");
        Host<ReadOnly>("Read/CvOrder").Should().NotBeNull("without the write right there is nothing to cover");
    }

    [Fact]
    public async Task An_embedded_row_type_has_no_documents_of_its_own_whatever_right_is_held()
    {
        var host = Host<Exempt>("Read/CvOrder", "Read/CvLine");
        using var scope = host.CreateScope();
        var rowSecurity = scope.ServiceProvider.GetRequiredService<IRowSecurity>();

        (await rowSecurity.IsAllowedAsync(typeof(CvLine), "Read", new CvLine())).Should().BeFalse();
        (await rowSecurity.IsAllowedAsync(typeof(CvOrder), "Read", new CvOrder())).Should().BeTrue();
    }

    [Fact]
    public async Task The_verify_command_runs_the_check_that_startup_runs()
    {
        using var scope = Host<Exempt>("Read/CvOrder").CreateScope();
        var command = scope.ServiceProvider.GetRequiredKeyedService<ISparkCommand>("--spark-verify-rules");

        (await command.RunAsync(["--spark-verify-rules"], default)).Should().Be(0);
    }

    [Fact]
    public async Task A_problem_exits_3_and_a_file_that_cannot_be_read_exits_2()
    {
        using var scope = Host<Exempt>("Read/CvOrder").CreateScope();
        var registrations = scope.ServiceProvider.GetRequiredService<SparkServiceRegistrations>();
        var environment = scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Hosting.IHostEnvironment>();

        (await VerifyRulesAsync(_ => [])).Should().Be(0);
        (await VerifyRulesAsync(_ => ["one", "two"])).Should().Be(3);
        (await VerifyRulesAsync(_ => throw new InvalidOperationException("not JSON"))).Should().Be(2);

        SparkVerifyCommand.Worse(3, 2).Should().Be(2);
        SparkVerifyCommand.Worse(2, 3).Should().Be(2);
        SparkVerifyCommand.Worse(3, 0).Should().Be(3);

        async Task<int> VerifyRulesAsync(Func<IServiceProvider, IReadOnlyList<string>> problems)
        {
            var services = new ServiceCollection();
            services.AddSparkCheck("access rules", problems);
            using var provider = services.BuildServiceProvider();
            return await new SparkVerifyCommand(registrations, environment, provider).RunAsync([SparkVerifyCommand.RulesFlag], default);
        }
    }

    [Fact]
    public void Startup_names_the_problems_of_every_check_and_leaves_those_that_need_the_database_for_later()
    {
        var services = new ServiceCollection();
        services.AddSparkCheck("first", _ => ["replaced"]);
        services.AddSparkCheck("first", _ => ["one"]);
        services.AddSparkCheck("second", _ => ["two"]);
        services.AddSparkCheck("stored", _ => ["three"], needsDatabase: true);
        using var provider = services.BuildServiceProvider();

        var early = () => SparkChecks.RefuseProblems(provider, needsDatabase: false);
        var message = early.Should().Throw<InvalidOperationException>().Which.Message;
        message.Should().Contain("one");
        message.Should().Contain("two");
        message.Should().NotContain("replaced");
        message.Should().NotContain("three");

        var late = () => SparkChecks.RefuseProblems(provider, needsDatabase: true);
        late.Should().Throw<InvalidOperationException>().Which.Message.Should().Contain("three");
    }

    private static EntityTypeFile Model(Guid id, Type type, string attribute, Type? detail = null) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = type.Name,
            ClrType = type.FullName!,
            Breadcrumb = $"{{{attribute}}}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = attribute, DataType = "string" },
                .. detail is null ? (EntityAttributeDefinition[])[] :
                [
                    new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Lines", DataType = "AsDetail", IsArray = true, AsDetailType = detail.FullName! },
                ],
            ],
        },
    };
}
