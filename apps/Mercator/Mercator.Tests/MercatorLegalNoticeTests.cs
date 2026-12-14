using System.Reflection;
using Mercator.Entities;
using Mercator.Legal;
using Mercator.Services;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Notifications;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A new version of the terms and the privacy policy reaches the bell once per account (docs/mercator_leftovers_PRD.md D31, owner
/// G8): whoever signs in when, one notification per account and version, and none for an account made under that version.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class MercatorLegalNoticeTests : MercatorTest
{
    private const string Effective = "2026-12-14";

    private sealed class User(string? id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    /// <summary>Records what the bell was asked to show; stores nothing, as the real notifier's documents are not what is tested.</summary>
    private sealed class Bell : ISparkNotifier
    {
        public List<SparkNotification> Sent { get; } = [];

        public Task<SparkNotifyReceipt> NotifyAsync(SparkNotification notification, CancellationToken cancellationToken = default)
        {
            lock (Sent) Sent.Add(notification);
            return Task.FromResult(new SparkNotifyReceipt([], 0, 0));
        }
    }

    /// <summary>The accounts by id, with the day each was made.</summary>
    private sealed class Accounts(Dictionary<string, DateTime?> made) : ISparkAccountDirectory
    {
        public Task<IReadOnlyDictionary<string, ISparkAccount>> FindAsync(IReadOnlyCollection<string> ids, CancellationToken cancellationToken = default)
            => Task.FromResult<IReadOnlyDictionary<string, ISparkAccount>>(ids
                .Where(made.ContainsKey)
                .ToDictionary(id => id, id => (ISparkAccount)new SparkUserAccount(new SparkUser { Id = id, CreatedAtUtc = made[id] })));
    }

    /// <summary>Answers a translated message as its key and arguments: what the bell is given is then plain to read.</summary>
    public class FakeManager : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
            => targetMethod?.Name == nameof(IManager.GetTranslatedMessage)
                ? $"{args![0]}|{string.Join(",", (object[])args[1]!)}"
                : throw new NotSupportedException(targetMethod?.Name);
    }

    private readonly Bell bell = new();

    private ServiceProvider Container(string? userId, Dictionary<string, DateTime?> made)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(new User(userId));
        services.AddSingleton<IGroupMembershipProvider>(new User(userId));
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<ISparkNotifier>(bell);
        services.AddSingleton<ISparkAccountDirectory>(new Accounts(made));
        services.AddSingleton(DispatchProxy.Create<IManager, FakeManager>());
        services.AddScoped<MercatorAccess>();
        services.AddScoped<MercatorLegalNoticeService>();
        return services.BuildServiceProvider();
    }

    private static async Task<int> DeliverAsync(ServiceProvider sp, string version = "2")
    {
        using var scope = sp.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<MercatorLegalNoticeService>().DeliverAsync(version, Effective, default);
    }

    private static readonly DateTime Before = new(2026, 12, 3, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime After = new(2026, 12, 15, 10, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task An_older_account_is_told_once_per_version_whoever_signs_in_when()
    {
        var sp = Container("users/1", new() { ["users/1"] = Before });

        (await DeliverAsync(sp)).Should().Be(1);
        // The next sign-in, another tab, another day: nothing more for this version.
        (await DeliverAsync(sp)).Should().Be(0);
        (await DeliverAsync(sp)).Should().Be(0);
        bell.Sent.Should().ContainSingle();
        var sent = bell.Sent[0];
        sent.UserIds.Should().Equal("users/1");
        sent.Url.Should().Be("/terms");
        sent.Category.Should().Be(MercatorLegalNoticeService.Category);
        sent.Title.Should().Be("app.legalNoticeTitle|");
        sent.Body.Should().Be("app.legalNoticeBody|2,2026-12-14");

        // The version after it is news again.
        (await DeliverAsync(sp, "3")).Should().Be(1);
        bell.Sent.Should().HaveCount(2);
    }

    [Fact]
    public async Task An_account_made_under_the_version_accepted_it_at_sign_up_and_hears_nothing()
    {
        var sp = Container("users/2", new() { ["users/2"] = After });

        (await DeliverAsync(sp)).Should().Be(0);
        (await DeliverAsync(sp)).Should().Be(0);
        bell.Sent.Should().BeEmpty();

        // The marker is there, so the account is not looked up again, and it says nothing was announced.
        using var session = Store.OpenSession();
        var marker = await session.LoadAsync<MercatorLegalNotice>(MercatorLegalNotice.IdOf("users/2", "2"));
        marker.Should().NotBeNull();
        marker!.Announced.Should().BeFalse();
    }

    [Fact]
    public async Task Each_account_is_told_on_its_own()
    {
        var made = new Dictionary<string, DateTime?> { ["users/1"] = Before, ["users/3"] = null };
        var first = Container("users/1", made);
        var other = Container("users/3", made);

        (await DeliverAsync(first)).Should().Be(1);
        // An account without a date is an old one.
        (await DeliverAsync(other)).Should().Be(1);
        (await DeliverAsync(first)).Should().Be(0);
        bell.Sent.SelectMany(s => s.UserIds).ToArray().Should().BeEquivalentTo(new[] { "users/1", "users/3" });
    }

    [Fact]
    public async Task Nobody_signed_in_is_told_nothing()
    {
        var sp = Container(null, []);

        (await DeliverAsync(sp)).Should().Be(0);
        bell.Sent.Should().BeEmpty();
    }

    [Fact]
    public async Task Two_requests_at_the_same_moment_tell_the_account_once()
    {
        var sp = Container("users/1", new() { ["users/1"] = Before });

        var answers = await Task.WhenAll(DeliverAsync(sp), DeliverAsync(sp), DeliverAsync(sp));

        answers.Sum().Should().Be(1);
    }

    [Fact]
    public void The_version_and_its_day_are_the_ones_the_pages_show()
    {
        MercatorLegalPages.Version.Should().Be("2");
        DateOnly.TryParseExact(MercatorLegalPages.EffectiveDate, "yyyy-MM-dd", out _).Should().BeTrue();
    }
}
