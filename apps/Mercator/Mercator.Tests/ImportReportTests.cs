using System.Reflection;
using System.Text;
using System.Text.Json;
using Mercator.Entities;
using Mercator.Indexes;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;

namespace Mercator.Tests;

/// <summary>
/// "This file didn't open right" (docs/mercator_PRD.md §5.28): the report's upload session, its count per user, the
/// administrator's download, and the account's hooks, against a real RavenDB.
/// </summary>
public sealed class ImportReportTests : RavenSparkTestDriver
{
    /// <summary>The storage total the upload's quota check reads (<see cref="Storage_ByOwner"/>).</summary>
    protected override IEnumerable<Assembly> IndexAssemblies => [typeof(Storage_ByOwner).Assembly];

    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    private ServiceProvider Services(User user, Action<MercatorQuotas>? quotas = null)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(Store);
        services.AddScoped(_ => Store.OpenAsyncSession());
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => quotas?.Invoke(q));
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        services.AddScoped<ImportReportService>();
        services.AddScoped<ImportReportUploadHandler>();
        return services.BuildServiceProvider();
    }

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static async Task<T> Handler<T>(ServiceProvider sp, Func<ImportReportUploadHandler, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<ImportReportUploadHandler>());
    }

    private static SparkUploadSessionInfo Session(string user, string? reportId = null)
        => new("t", ImportReportUploadHandler.ReportKind, "report", user, reportId, DateTime.UtcNow);

    /// <summary>Opens a report as the provider's user.</summary>
    private static async Task<SparkUploadSessionInfo> OpenAsync(ServiceProvider sp, string fileName = "Plan.dwg")
    {
        var user = sp.GetRequiredService<ISparkCurrentPrincipal>().Id!;
        var opened = await Handler(sp, h => h.OpenAsync(Session(user),
            Json($$"""{"fileName":"{{fileName}}","note":"The hatches are missing.","error":null}"""), default));
        opened.Succeeded.Should().BeTrue(opened.Error);
        return Session(user, opened.State);
    }

    private static SparkUploadPart Part(string name, string text)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        return new SparkUploadPart(name, bytes.Length, null, new MemoryStream(bytes));
    }

    /// <summary>Each part as the library hands it over, then the flush; the first refusal, or the flush's answer.</summary>
    private static Task<SparkUploadResult?> SendAsync(ServiceProvider sp, SparkUploadSessionInfo report, params SparkUploadPart[] parts)
        => Handler(sp, async h =>
        {
            foreach (var part in parts)
            {
                if (await h.ReceivePartAsync(report, part, default) is { Succeeded: false } refused) return refused;
            }
            return await h.FlushAsync(report, default);
        });

    private static Task<SparkUploadResult> CommitAsync(ServiceProvider sp, SparkUploadSessionInfo report, int parts, long bytes)
        => Handler(sp, h => h.CommitAsync(report, Json($$"""{"parts":{{parts}},"bytes":{{bytes}}}"""), default));

    /// <summary>Runs the download as the endpoint would, into a buffer.</summary>
    private static async Task<(int Status, byte[] Body, string? Disposition)> DownloadAsync(ServiceProvider sp, string key)
    {
        using var scope = sp.CreateScope();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        var body = new MemoryStream();
        context.Response.Body = body;
        var result = await scope.ServiceProvider.GetRequiredService<ImportReportService>().DownloadAsync(key, context);
        await result.ExecuteAsync(context);
        return (context.Response.StatusCode, body.ToArray(), context.Response.Headers.ContentDisposition.ToString());
    }

    private async Task<ImportReport?> LoadAsync(string id)
    {
        using var session = Store.OpenAsyncSession();
        return await session.LoadAsync<ImportReport>(id);
    }

    [Fact]
    public async Task A_report_arrives_in_parts_and_only_the_administrator_downloads_it_in_order()
    {
        var user = Services(new User("users/1"));
        var report = await OpenAsync(user, "Plan (1).dwg");

        // The second batch comes first, and the first is sent again: a part is stored under its number.
        (await SendAsync(user, report, Part("2", "BBB"), Part("3", "C"))).Should().BeNull();
        (await SendAsync(user, report, Part("1", "AA"))).Should().BeNull();
        (await SendAsync(user, report, Part("1", "AA"))).Should().BeNull();
        var committed = await CommitAsync(user, report, 3, 6);
        committed.Succeeded.Should().BeTrue(committed.Error);
        var key = JsonSerializer.SerializeToElement(committed.Body, JsonSerializerOptions.Web).GetProperty("key").GetString()!;

        var stored = (await LoadAsync(report.State!))!;
        stored.Complete.Should().BeTrue();
        stored.FileBytes.Should().Be(6);
        stored.FileName.Should().Be("Plan (1).dwg");
        stored.Note.Should().Be("The hatches are missing.");
        stored.ReportedBy.Should().Be("users/1");
        stored.Download.Should().Be($"/api/mercator/reports/{key}/file");
        (stored.ExpiresAtUtc!.Value - stored.ReportedAtUtc).Should().Be(TimeSpan.FromDays(30));

        // A retried commit gets the same answer.
        (await CommitAsync(user, report, 3, 6)).Succeeded.Should().BeTrue();

        (await DownloadAsync(user, key)).Status.Should().Be(404);
        (await DownloadAsync(Services(new User(null)), key)).Status.Should().Be(404);

        var admin = Services(new User("users/9", MercatorAccess.AdministratorGroup));
        var (status, body, disposition) = await DownloadAsync(admin, key);
        status.Should().Be(200);
        Encoding.UTF8.GetString(body).Should().Be("AABBBC");
        disposition.Should().Contain("attachment").And.Contain("Plan (1).dwg");
        (await DownloadAsync(admin, "unknown")).Status.Should().Be(404);
    }

    [Fact]
    public async Task A_commit_checks_the_parts_and_an_abort_deletes_the_report()
    {
        var user = Services(new User("users/1"));
        var report = await OpenAsync(user);

        foreach (var name in new[] { "0", "01", "x", "1000000" })
            (await SendAsync(user, report, Part(name, "A")))!.Code.Should().Be("report.invalid");

        (await SendAsync(user, report, Part("1", "AA"), Part("3", "C"))).Should().BeNull();
        (await CommitAsync(user, report, 3, 3)).Code.Should().Be("report.parts");
        (await SendAsync(user, report, Part("2", "B"))).Should().BeNull();
        (await CommitAsync(user, report, 2, 3)).Code.Should().Be("report.parts");
        (await CommitAsync(user, report, 3, 5)).Code.Should().Be("report.bytes");

        // Not complete: the administrator cannot download it either.
        var key = report.State!["ImportReports/".Length..];
        (await DownloadAsync(Services(new User("users/9", MercatorAccess.AdministratorGroup)), key)).Status.Should().Be(404);

        await Handler(user, async h => { await h.AbortAsync(report, default); return 0; });
        (await LoadAsync(report.State!)).Should().BeNull();
        (await SendAsync(user, report, Part("1", "A")))!.Code.Should().Be("report.gone");
    }

    [Fact]
    public async Task A_user_has_at_most_MaxReports_at_a_time_and_another_users_do_not_count()
    {
        var user = Services(new User("users/1"), q => q.MaxReports = 2);
        await OpenAsync(user);
        await OpenAsync(user);
        var third = await Handler(user, h => h.OpenAsync(Session("users/1"), Json("""{"fileName":"c.dxf"}"""), default));
        third.Succeeded.Should().BeFalse();
        third.Status.Should().Be(409);
        third.Code.Should().Be("quota.reports");

        await OpenAsync(Services(new User("users/2"), q => q.MaxReports = 2), "other.dxf");

        // An open without the file's name is refused.
        (await Handler(user, h => h.OpenAsync(Session("users/3"), Json("{}"), default))).Code.Should().Be("report.invalid");
    }

    [Fact]
    public async Task Deleting_an_account_deletes_its_reports_and_the_export_lists_them_without_the_file()
    {
        var user = Services(new User("users/1"));
        var mine = await OpenAsync(user);
        (await SendAsync(user, mine, Part("1", "AA"))).Should().BeNull();
        (await CommitAsync(user, mine, 1, 2)).Succeeded.Should().BeTrue();
        var theirs = await OpenAsync(Services(new User("users/2")), "other.dxf");

        using (var scope = user.CreateScope())
        {
            var contributor = ActivatorUtilities.CreateInstance<MercatorReportsPersonalData>(scope.ServiceProvider);
            contributor.Name.Should().Be("reports");
            var export = JsonSerializer.SerializeToElement(
                await contributor.GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web);
            var items = export.EnumerateArray().ToList();
            items.Count.Should().Be(1);
            var item = items[0];
            item.GetProperty("fileName").GetString().Should().Be("Plan.dwg");
            item.GetProperty("fileBytes").GetInt64().Should().Be(2);
            item.TryGetProperty("download", out _).Should().BeFalse();

            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider)
                .OnDeletingAccountAsync(new Account("users/1"), default);
        }

        (await LoadAsync(mine.State!)).Should().BeNull();
        (await LoadAsync(theirs.State!)).Should().NotBeNull();
    }
}
