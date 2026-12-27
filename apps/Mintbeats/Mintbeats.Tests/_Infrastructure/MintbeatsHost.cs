using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.MailManager;

namespace Mintbeats.Tests._Infrastructure;

/// <summary>
/// Boots Mintbeats's real <c>Program</c> in-process on the test's database, with the app's own App_Data as content root,
/// small quotas, a mailer that keeps what it is given, and a principal taken from a test header.
/// </summary>
/// <remarks>
/// Not Development, where Program spawns <c>npm start</c>. One host per test collection: Spark's registries are
/// process-wide. Each test makes its own users, so the tests share the host without sharing songs.
/// </remarks>
public sealed class MintbeatsWebAppFactory(ISparkTestDatabase database, CapturingMailer mailer, string bankRoot, string audioRoot) : WebApplicationFactory<global::Mintbeats.MintbeatsContext>
{
    public const int MaxSongs = 3;
    public const int MaxSongBytes = 4096;
    public const int MaxStorageBytes = 6000;
    public const int MaxTracks = 3;
    public const int MaxRecordsPerTrack = 10;
    public const int MaxBars = 100;
    public const int MaxMembers = 2;
    public const int MaxVersions = 2;
    public const int MaxAudioBytes = 40_000;

    public void Boot()
    {
        using (SparkStoreOverride.Use(database.UseProvider))
        {
            var stores = Services.GetServices<ISparkStore>().Count();
            if (stores != 1)
                throw new InvalidOperationException($"Mintbeats booted with {stores} stores, not the test database's alone.");
        }
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("IntegrationTest");
        builder.UseContentRoot(AppDirectory);

        builder.UseSetting("Spark:DataProtection:Storage", "Store");
        builder.UseSetting("Spark:HttpsRedirection", "false");
        builder.UseSetting("Spark:Auth:PublicBaseUrl", "http://localhost");
        builder.UseSetting("Spark:Mail:PickupFolder", Path.Combine(Path.GetTempPath(), $"mintbeats-tests-mail-{Environment.ProcessId}"));
        builder.UseSetting("Spark:RateLimiter:PermitLimit", "100000");
        builder.UseSetting("Mintbeats:RateLimits:SavesPerMinute", "100000");
        builder.UseSetting("Mintbeats:RateLimits:PlaysPerMinute", "100000");
        builder.UseSetting("Mintbeats:Bank:Root", bankRoot);
        builder.UseSetting("Mintbeats:Quotas:MaxSongs", $"{MaxSongs}");
        builder.UseSetting("Mintbeats:Quotas:MaxSongBytes", $"{MaxSongBytes}");
        builder.UseSetting("Mintbeats:Quotas:MaxStorageBytes", $"{MaxStorageBytes}");
        builder.UseSetting("Mintbeats:Quotas:MaxTracks", $"{MaxTracks}");
        builder.UseSetting("Mintbeats:Quotas:MaxRecordsPerTrack", $"{MaxRecordsPerTrack}");
        builder.UseSetting("Mintbeats:Quotas:MaxBars", $"{MaxBars}");
        builder.UseSetting("Mintbeats:Quotas:MaxMembers", $"{MaxMembers}");
        builder.UseSetting("Mintbeats:Quotas:MaxVersions", $"{MaxVersions}");
        builder.UseSetting("Mintbeats:Quotas:MaxAudioBytes", $"{MaxAudioBytes}");
        builder.UseSetting("Mintbeats:RateLimits:AudioPerMinute", "100000");
        builder.UseSetting("Mintbeats:Audio:Root", audioRoot);
        builder.UseSetting("Mintbeats:Gallery:Enabled", "true");

        builder.ConfigureTestServices(services =>
        {
            database.ConfigureServices(services);
            services.AddSingleton<IStartupFilter, PrincipalStartupFilter>();
            services.AddSingleton<ISparkMailer>(mailer);
        });
    }

    private static string AppDirectory
    {
        get
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "nx.json")))
                dir = dir.Parent;
            return Path.Combine(dir?.FullName ?? throw new InvalidOperationException("No repository root (nx.json) above the tests."), "apps", "Mintbeats", "Mintbeats");
        }
    }
}

/// <summary>Keeps every mail instead of sending it.</summary>
public sealed class CapturingMailer : ISparkMailer
{
    public ConcurrentQueue<SparkMailRequest> Sent { get; } = new();

    public Task<SparkMailReceipt> SendAsync(SparkMailRequest request, CancellationToken cancellationToken = default)
    {
        Sent.Enqueue(request);
        return Task.FromResult<SparkMailReceipt>(null!);
    }

    public Task SendCampaignAsync(SparkMailCampaign campaign, CancellationToken cancellationToken = default) => Task.CompletedTask;
}

/// <summary>A signed-in principal from <c>X-Test-User</c> (the user id, the name and a group, with bars between them).</summary>
internal sealed class PrincipalStartupFilter : IStartupFilter
{
    public const string Header = "X-Test-User";

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(async (context, nextMiddleware) =>
        {
            if (context.Request.Headers[Header].ToString().Split('|') is [{ Length: > 0 } id, var name, var group])
                context.User = new ClaimsPrincipal(new ClaimsIdentity(
                    [new(ClaimTypes.NameIdentifier, id), new(ClaimTypes.Name, name), .. group.Length > 0 ? [new Claim("group", group)] : Array.Empty<Claim>()],
                    "MintbeatsTest"));
            await nextMiddleware();
        });
        next(app);
    };
}

public sealed record TestUser(string Id, string Name)
{
    public string Email => Name + "@example.test";

    /// <summary>A group of security.json, as a claim.</summary>
    public string? Group { get; init; }

    public string HeaderValue => Id + "|" + Name + "|" + Group;
}

public sealed record TestSong(string Id, string Key)
{
    public string Content => $"/api/songs/{Key}/content";
}

public sealed record Answer(HttpStatusCode Status, JsonElement Body, string Raw)
{
    public string? Error => Body.ValueKind == JsonValueKind.Object && Body.TryGetProperty("code", out var code) ? code.GetString() : null;
}

/// <summary>The one Mintbeats host the tests share.</summary>
public sealed class MintbeatsHostFixture : SparkSharedDatabase
{
    private readonly string bankRoot = Path.Combine(Path.GetTempPath(), $"mintbeats-tests-bank-{Environment.ProcessId}");

    private readonly string audioRoot = Path.Combine(Path.GetTempPath(), $"mintbeats-tests-audio-{Environment.ProcessId}");

    public CapturingMailer Mailer { get; } = new();

    public MintbeatsWebAppFactory Factory { get; private set; } = null!;

    /// <summary>The app's store: it hides the shared database's, because the app's container declares the stored types.</summary>
    public new ISparkStore Store => Factory.Services.GetRequiredService<ISparkStore>();

    public Task WaitForIndexesAsync() => Database.WaitForConsistencyAsync(Factory.Services, TimeSpan.FromSeconds(30));

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        Directory.CreateDirectory(bankRoot);
        await File.WriteAllTextAsync(Path.Combine(bankRoot, "piano.sf3"), "not a real instrument");
        await File.WriteAllTextAsync(Path.Combine(bankRoot, "index.json"), "{}");
        Factory = new(Database, Mailer, bankRoot, audioRoot);
        Factory.Boot();
    }

    public override async Task DisposeAsync()
    {
        if (Factory is not null)
            await Factory.DisposeAsync();
        await base.DisposeAsync();
        if (Directory.Exists(bankRoot))
            Directory.Delete(bankRoot, recursive: true);
        if (Directory.Exists(audioRoot))
            Directory.Delete(audioRoot, recursive: true);
    }

    /// <summary>A user of its own for this test, stored (an invitation needs the account's confirmed address).</summary>
    public async Task<TestUser> UserAsync(string name, bool confirmed = true)
    {
        var unique = $"{name}-{Guid.NewGuid():N}"[..(name.Length + 9)];
        var user = new TestUser($"sparkusers/{Guid.NewGuid():D}", unique);
        using var session = Store.OpenSession();
        await session.StoreAsync(new SparkUser { Id = user.Id, UserName = user.Name, Email = user.Email, EmailConfirmed = confirmed }, user.Id);
        await session.SaveChangesAsync();
        return user;
    }

    /// <summary>Sends as <paramref name="user"/> (null: a visitor), with the antiforgery pair minted for that identity.</summary>
    public async Task<Answer> SendAsync(HttpMethod method, string url, TestUser? user, object? payload = null)
    {
        using var client = Factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, AllowAutoRedirect = false });
        using var request = new HttpRequestMessage(method, url);
        if (payload is not null)
            request.Content = payload as HttpContent ?? JsonContent.Create(payload);
        if (user is not null)
            request.Headers.Add(PrincipalStartupFilter.Header, user.HeaderValue);
        if (method != HttpMethod.Get)
        {
            var (cookie, xsrf) = await MintAsync(client, user);
            request.Headers.Add("Cookie", cookie);
            request.Headers.Add("X-XSRF-TOKEN", xsrf);
        }

        using var response = await client.SendAsync(request);
        var raw = await response.Content.ReadAsStringAsync();
        var json = response.Content.Headers.ContentType?.MediaType?.Contains("json") == true && raw.Length > 0
            ? JsonDocument.Parse(raw).RootElement.Clone()
            : default;
        return new(response.StatusCode, json, raw);
    }

    /// <summary>An antiforgery pair minted for this identity: the token is bound to the user name.</summary>
    private static async Task<(string Cookie, string Xsrf)> MintAsync(HttpClient client, TestUser? user)
    {
        using var warmup = new HttpRequestMessage(HttpMethod.Get, "/spark");
        if (user is not null)
            warmup.Headers.Add(PrincipalStartupFilter.Header, user.HeaderValue);
        using var response = await client.SendAsync(warmup);
        string? antiforgery = null, xsrf = null;
        foreach (var raw in response.Headers.TryGetValues("Set-Cookie", out var values) ? values : [])
        {
            var nameValue = raw.Split(';', 2)[0];
            var eq = nameValue.IndexOf('=');
            if (eq < 0) continue;
            if (nameValue.StartsWith(".AspNetCore.Antiforgery", StringComparison.Ordinal))
                antiforgery = nameValue;
            else if (nameValue[..eq] == "XSRF-TOKEN")
                xsrf = Uri.UnescapeDataString(nameValue[(eq + 1)..]);
        }
        if (antiforgery is null || xsrf is null)
            throw new InvalidOperationException($"GET /spark minted no antiforgery pair ({(int)response.StatusCode}).");
        return (antiforgery + "; XSRF-TOKEN=" + Uri.EscapeDataString(xsrf), xsrf);
    }

    public Task<Answer> GetAsync(string url, TestUser? user) => SendAsync(HttpMethod.Get, url, user);

    public Task<Answer> PostAsync(string url, TestUser? user, object? payload = null) => SendAsync(HttpMethod.Post, url, user, payload ?? new { });

    public Task<Answer> SaveAsync(TestSong song, TestUser? user, object payload) => SendAsync(HttpMethod.Patch, song.Content, user, payload);

    public Task<Answer> CreateSongAnswerAsync(TestUser user, string title)
        => PostAsync("/spark/po/create", user, new
        {
            objectTypeId = "Song",
            persistentObject = new
            {
                name = "Song",
                objectTypeId = "a497f1c2-7219-4ced-908f-f3d82068e490",
                attributes = new[] { new { name = "Title", value = title, isValueChanged = true } },
            },
        });

    public async Task<TestSong> CreateSongAsync(TestUser user, string title = "A song")
    {
        var created = await CreateSongAnswerAsync(user, title);
        created.Status.Should().Be(HttpStatusCode.Created, created.Raw);
        var id = created.Body.GetProperty("result").GetProperty("id").GetString()!;
        // The quota counts through a query.
        await WaitForIndexesAsync();
        return new(id, id[(id.IndexOf('/') + 1)..]);
    }

    /// <summary>A membership as accepting an invitation writes it.</summary>
    public async Task JoinAsync(TestSong song, TestUser owner, TestUser member, global::Mintbeats.LookupReferences.ESongRole role)
    {
        using var session = Store.OpenSession();
        var id = global::Mintbeats.Entities.SongMember.IdOf(member.Id, song.Id);
        await session.StoreAsync(new global::Mintbeats.Entities.SongMember
        {
            Id = id,
            SongId = song.Id,
            OwnerId = owner.Id,
            UserId = member.Id,
            UserName = member.Name,
            Role = role,
        }, id);
        await session.SaveChangesAsync();
    }
}

[CollectionDefinition(Name, DisableParallelization = true)]
public sealed class MintbeatsHostCollection : ICollectionFixture<MintbeatsHostFixture>
{
    public const string Name = "Mintbeats host";
}
