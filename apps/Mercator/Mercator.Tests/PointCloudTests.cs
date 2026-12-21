using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// What the server keeps of a point cloud (docs/mercator_point_clouds_PRD.md D1, D2): a document of its creator's, with its size and its place
/// but no point, that a project can list.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class PointCloudTests : MercatorTest
{
    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    private static readonly User Alice = new("users/alice");
    private static readonly User Bob = new("users/bob");
    private static readonly User Visitor = new(null);
    private static readonly User Administrator = new("users/admin", MercatorAccess.AdministratorGroup);

    private ServiceProvider Container(User user, int? quota = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddLogging();
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IPermissionService>(new HeldRights());
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => q.MaxPointClouds = quota ?? q.MaxPointClouds);
        services.AddScoped<MercatorAccess>();
        services.AddScoped<ProjectService>();
        services.AddScoped<PointCloudService>();
        // What goes with an account takes its drawings too.
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<DrawingService>();
        services.AddScoped<FolderService>();
        AddTiles(services);
        // The actions' base takes a mapper; the filter under test never uses it.
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        return services.BuildServiceProvider();
    }

    private async Task<IResult> CloudsAsync(User user, Func<PointCloudService, Task<IResult>> call, int? quota = null)
    {
        await using var services = Container(user, quota);
        using var scope = services.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<PointCloudService>());
    }

    private async Task<IResult> ProjectsAsync(User user, Func<ProjectService, Task<IResult>> call)
    {
        await using var services = Container(user);
        using var scope = services.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<ProjectService>());
    }

    private static int Status(IResult result) => ((IStatusCodeHttpResult)result).StatusCode ?? 200;

    private static JsonElement Body(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    private static PointCloudRequest Street(string name = "Street") => new(
        name, 1_234_567_890_123 / 1000, "epsg:31370", 1, new(129_960.5, 197_000, -2.25, 130_200, 197_340.75, 31), [new("Scan 1.las", 1_000_000), new("Scan 2.las", 234_567)], "3-f00d");

    private async Task<(string Id, string Key)> OpenAsync(User user, string name = "Street")
    {
        var answer = Body(await CloudsAsync(user, c => c.CreateAsync(Street(name), default)));
        return (answer.GetProperty("id").GetString()!, answer.GetProperty("key").GetString()!);
    }

    private async Task<string> ProjectOfAsync(User user)
    {
        using var session = Store.OpenSession();
        var project = new Project { Name = "Job", CreatedBy = user.Id };
        await session.StoreAsync(project);
        await session.SaveChangesAsync();
        return ProjectService.KeyOfId(project.Id!);
    }

    [Fact]
    public async Task A_cloud_that_was_opened_is_the_callers_and_a_second_one_gets_a_name_of_its_own()
    {
        var (id, _) = await OpenAsync(Alice);
        var second = Body(await CloudsAsync(Alice, c => c.CreateAsync(Street(), default)));

        second.GetProperty("name").GetString().Should().NotBe("Street");
        using var session = Store.OpenSession();
        var cloud = await session.LoadAsync<PointCloud>(id);
        cloud!.CreatedBy.Should().Be("users/alice");
        cloud.Crs.Should().Be("EPSG:31370");
        cloud.Points.Should().Be(1_234_567_890);
        cloud.Box!.MaxY.Should().Be(197_340.75);
        cloud.Files.Select(f => (f.Name, f.Points)).Should().Equal(("Scan 1.las", 1_000_000), ("Scan 2.las", 234_567));

        // The same files opened twice have the same points.
        Body(await CloudsAsync(Alice, c => c.ListAsync(default))).GetProperty("fingerprints").EnumerateArray().Select(f => f.GetString()).Should().Equal("3-f00d");
        Body(await CloudsAsync(Bob, c => c.ListAsync(default))).GetProperty("fingerprints").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task A_visitor_has_none_and_the_quota_is_said()
    {
        Status(await CloudsAsync(Visitor, c => c.CreateAsync(Street(), default))).Should().Be(401);
        Status(await CloudsAsync(Visitor, c => c.ListAsync(default))).Should().Be(401);

        await OpenAsync(Alice);
        var refused = await CloudsAsync(Alice, c => c.CreateAsync(Street(), default), quota: 1);
        Status(refused).Should().Be(409);
        Body(refused).GetProperty("code").GetString().Should().Be("quota.pointClouds");
    }

    [Theory]
    [InlineData("name", "pointCloud.name")]
    [InlineData("crs", "pointCloud.crs")]
    [InlineData("points", "pointCloud.shape")]
    [InlineData("unit", "pointCloud.shape")]
    [InlineData("box", "pointCloud.shape")]
    [InlineData("turned", "pointCloud.shape")]
    [InlineData("number", "pointCloud.shape")]
    [InlineData("files", "pointCloud.shape")]
    [InlineData("fingerprint", "pointCloud.shape")]
    public async Task What_is_no_cloud_is_refused(string what, string code)
    {
        var good = Street();
        var request = what switch
        {
            "name" => good with { Name = "  " },
            "crs" => good with { Crs = "Lambert" },
            "points" => good with { Points = 0 },
            "unit" => good with { Unit = 0 },
            "box" => good with { Box = null },
            "turned" => good with { Box = good.Box! with { MinZ = 40 } },
            "number" => good with { Box = good.Box! with { MinX = double.NaN } },
            "files" => good with { Files = [] },
            _ => good with { Fingerprint = null },
        };
        var refused = await CloudsAsync(Alice, c => c.CreateAsync(request, default));
        Status(refused).Should().Be(400);
        Body(refused).GetProperty("code").GetString().Should().Be(code);
    }

    [Fact]
    public async Task A_project_lists_the_callers_clouds_and_says_what_is_needed_to_show_them()
    {
        var project = await ProjectOfAsync(Alice);
        var (id, key) = await OpenAsync(Alice);
        var (bobs, _) = await OpenAsync(Bob);

        var candidates = Body(await ProjectsAsync(Alice, p => p.CandidatesAsync(project, "pointCloud", null, default)));
        candidates.GetProperty("documents").EnumerateArray().Select(d => d.GetProperty("id").GetString()).Should().Equal(id);

        Status(await ProjectsAsync(Alice, p => p.ChangeMembersAsync(project, new([new("pointCloud", bobs)], null), default))).Should().Be(400);
        Status(await ProjectsAsync(Alice, p => p.ChangeMembersAsync(project, new([new("pointCloud", id)], null), default))).Should().Be(200);

        var member = Body(await ProjectsAsync(Alice, p => p.OverviewAsync(project, default))).GetProperty("members").EnumerateArray().Single();
        (member.GetProperty("type").GetString(), member.GetProperty("kind").GetString(), member.GetProperty("key").GetString()).Should().Be(("pointCloud", "pointCloud", key));
        var cloud = member.GetProperty("cloud");
        cloud.GetProperty("points").GetInt64().Should().Be(1_234_567_890);
        cloud.GetProperty("box").GetProperty("minX").GetDouble().Should().Be(129_960.5);
        cloud.GetProperty("files").GetArrayLength().Should().Be(2);
        cloud.GetProperty("fingerprint").GetString().Should().Be("3-f00d");
        Body(await ProjectsAsync(Alice, p => p.CandidatesAsync(project, "pointCloud", null, default))).GetProperty("documents").GetArrayLength().Should().Be(0);

        // Taken out, it still exists; deleted, its row says that it is gone.
        using (var session = Store.OpenSession())
        {
            session.Delete((await session.LoadAsync<PointCloud>(id))!);
            await session.SaveChangesAsync();
        }
        var gone = Body(await ProjectsAsync(Alice, p => p.OverviewAsync(project, default))).GetProperty("members").EnumerateArray().Single();
        gone.GetProperty("available").GetBoolean().Should().BeFalse();
        Status(await ProjectsAsync(Alice, p => p.ChangeMembersAsync(project, new(null, [new("pointCloud", id)]), default))).Should().Be(200);
    }

    [Fact]
    public async Task Only_its_creator_changes_a_cloud_and_an_administrator_reads_it()
    {
        var mine = new PointCloud { CreatedBy = "users/alice" };
        async Task<bool> May(User user, string action)
        {
            await using var services = Container(user);
            using var scope = services.CreateScope();
            var filter = await ActivatorUtilities.CreateInstance<PointCloudActions>(scope.ServiceProvider).GetRowFilterAsync(action);
            return filter is null || filter.Compile()(mine);
        }

        (await May(Alice, "Edit")).Should().BeTrue();
        (await May(Alice, "Delete")).Should().BeTrue();
        (await May(Bob, "Read")).Should().BeFalse();
        (await May(Visitor, "Query")).Should().BeFalse();
        (await May(Administrator, "Read")).Should().BeTrue();
        (await May(Administrator, "Edit")).Should().BeFalse();
    }

    [Fact]
    public async Task The_list_has_the_callers_own_clouds_for_an_administrator_too()
    {
        await OpenAsync(Alice);
        await OpenAsync(Bob, "Theirs");
        async Task<IEnumerable<string>> ListOf(User user)
        {
            await using var services = Container(user);
            using var scope = services.CreateScope();
            var query = await ActivatorUtilities.CreateInstance<PointCloudActions>(scope.ServiceProvider).My_PointClouds(null!);
            return user.IsAuthenticated ? (await scope.ServiceProvider.GetRequiredService<ISparkSession>().ToListAsync(query)).Select(c => c.Name) : query.Select(c => c.Name);
        }

        (await ListOf(Alice)).Should().BeEquivalentTo(["Street"]);
        (await ListOf(Administrator)).Should().BeEmpty();
        (await ListOf(Visitor)).Should().BeEmpty();
    }

    [Fact]
    public async Task A_cloud_is_saved_with_a_name_and_not_without()
    {
        var (id, _) = await OpenAsync(Alice);
        using var session = Store.OpenSession();
        var cloud = (await session.LoadAsync<PointCloud>(id))!;
        await using var services = Container(Alice);
        using var scope = services.CreateScope();
        var actions = ActivatorUtilities.CreateInstance<PointCloudActions>(scope.ServiceProvider);

        cloud.Name = "  Street, north side ";
        await actions.OnBeforeSaveAsync(cloud, null!);
        cloud.Name.Should().Be("Street, north side");

        cloud.Name = " ";
        var save = async () => await actions.OnBeforeSaveAsync(cloud, null!);
        await save.Should().ThrowAsync<SparkValidationException>();
    }

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    [Fact]
    public async Task An_accounts_clouds_are_in_its_data_and_go_with_it()
    {
        var mine = await OpenAsync(Alice);
        var theirs = await OpenAsync(Bob, "Theirs");

        await using (var services = Container(Alice))
        {
            using var scope = services.CreateScope();
            var export = JsonSerializer.SerializeToElement(
                await ActivatorUtilities.CreateInstance<MercatorPointCloudsPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(new Account(Alice.Id!), default),
                JsonSerializerOptions.Web);
            var cloud = export.EnumerateArray().Should().ContainSingle().Which;
            cloud.GetProperty("name").GetString().Should().Be("Street");
            cloud.GetProperty("cloud").GetProperty("crs").GetString().Should().Be("EPSG:31370");
            cloud.GetProperty("cloud").GetProperty("files").GetArrayLength().Should().Be(2);

            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account(Alice.Id!), default);
        }

        using var session = Store.OpenSession();
        (await session.LoadAsync<PointCloud>(mine.Id)).Should().BeNull();
        (await session.LoadAsync<PointCloud>(theirs.Id)).Should().NotBeNull();
    }
}
