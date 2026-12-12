using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.EditorHosting;

/// <summary>
/// The shared snapshot service (docs/mercator_PRD.md D35, §5.44), against a real RavenDB and a fake document: take,
/// list, rename, delete, the cap, restore with its automatic snapshot, the owner's quota, and the access rules. The
/// expectations carry over from Iconic's <c>ProjectServiceTests</c> (snapshots, D22).
/// </summary>
public sealed class EditorSnapshotServiceTests : SparkTestDriver
{
    /// <summary>The snapshots' documents, so a relational store has their table.</summary>
    protected override void ConfigureServices(IServiceCollection services) => services.AddEditorSnapshots();

    private const string Key = "doc-1";

    /// <summary>A document whose content is a string; captures are kept by reference, as an application's frozen content is.</summary>
    private sealed class FakeContent : IEditorSnapshotContent
    {
        public string Current { get; set; } = "v1";
        public Dictionary<string, string> Captured { get; } = [];
        public List<string> Deleted { get; } = [];
        private int next;

        public Task<EditorSnapshotCapture> CaptureAsync(string documentKey, CancellationToken cancellationToken)
        {
            var reference = $"ref-{++next}";
            Captured[reference] = Current;
            return Task.FromResult(new EditorSnapshotCapture(reference, Current.Length));
        }

        public Task RestoreAsync(string documentKey, string reference, CancellationToken cancellationToken)
        {
            Current = Captured[reference];
            return Task.CompletedTask;
        }

        public Task DeleteAsync(string documentKey, string reference, CancellationToken cancellationToken)
        {
            Captured.Remove(reference);
            Deleted.Add(reference);
            return Task.CompletedTask;
        }
    }

    private sealed class FakeAccess : IEditorSnapshotAccess
    {
        public string? User { get; set; } = "users/1";
        public string Owner { get; set; } = "users/1";
        public string? LockedFor { get; set; }
        public List<EditorSnapshotOperation> Seen { get; } = [];

        public Task<EditorSnapshotDecision> AuthorizeAsync(string documentKey, EditorSnapshotOperation operation, string? origin, CancellationToken cancellationToken)
        {
            Seen.Add(operation);
            if (User is null) return Task.FromResult(EditorSnapshotDecision.Unauthenticated);
            if (User != Owner || documentKey == "someone-elses") return Task.FromResult(EditorSnapshotDecision.NotFound);
            if (operation is EditorSnapshotOperation.Take or EditorSnapshotOperation.Restore && LockedFor is not null && origin != LockedFor)
                return Task.FromResult(EditorSnapshotDecision.Locked);
            return Task.FromResult(EditorSnapshotDecision.Allow(Owner, User));
        }
    }

    private sealed class FakeQuota : IEditorSnapshotQuota
    {
        public long Room { get; set; } = long.MaxValue;
        public Task<bool> HasRoomAsync(string ownerId, long additionalBytes, CancellationToken cancellationToken) => Task.FromResult(additionalBytes <= Room);
    }

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 3, 10, 30, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly FakeContent content = new();
    private readonly FakeAccess access = new();
    private readonly FakeQuota quota = new();
    private readonly Clock clock = new();

    private ServiceProvider Container(Action<EditorSnapshotOptions>? options = null, bool withQuota = false)
    {
        var services = new ServiceCollection();
        // A session on the driver's store, whichever store the assembly names: the library knows only ISparkSession.
        services.AddScoped(_ => OpenSession());
        services.AddSingleton<IEditorSnapshotContent>(content);
        services.AddSingleton<IEditorSnapshotAccess>(access);
        if (withQuota) services.AddSingleton<IEditorSnapshotQuota>(quota);
        services.AddSingleton<TimeProvider>(clock);
        services.AddEditorSnapshots(options);
        return services.BuildServiceProvider();
    }

    private static async Task<T> Call<T>(ServiceProvider sp, Func<EditorSnapshotService, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<EditorSnapshotService>());
    }

    private static int Status(IResult result) => result switch
    {
        IStatusCodeHttpResult { StatusCode: { } code } => code,
        _ => 200,
    };

    private static JsonElement Body(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    private static List<JsonElement> Snapshots(IResult result)
        => Body(result).GetProperty("snapshots").EnumerateArray().ToList();

    private static string IdOf(JsonElement snapshot) => snapshot.GetProperty("id").GetString()!;

    [Fact]
    public async Task A_snapshot_is_taken_named_and_listed_newest_first()
    {
        var sp = Container();

        var first = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("  first  ", null), default));
        Status(first).Should().Be(200);
        clock.Now += TimeSpan.FromMinutes(5);
        content.Current = "v2";
        var second = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest(null, null), default));

        var list = Snapshots(await Call(sp, s => s.ListAsync(Key, default)));
        list.Select(s => s.GetProperty("name").GetString()).Should().Equal(["Version 2", "first"]);
        list[0].GetProperty("automatic").GetBoolean().Should().BeFalse();
        list[1].GetProperty("bytes").GetInt64().Should().Be(2, "the capture's size is what is recorded");
        Snapshots(second).Count.Should().Be(2, "a take answers with the list");
    }

    [Fact]
    public async Task A_name_is_cut_to_its_limit()
    {
        var sp = Container(o => o.MaxNameLength = 10);
        var result = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest(new string('x', 50), null), default));
        Snapshots(result).Single().GetProperty("name").GetString().Should().Be(new string('x', 10));
    }

    [Fact]
    public async Task The_snapshot_limit_refuses_one_more_and_captures_nothing()
    {
        var sp = Container(o => o.MaxSnapshotsPerDocument = 1);
        Status(await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("only", null), default))).Should().Be(200);

        var refused = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("one more", null), default));

        Status(refused).Should().Be(409);
        content.Captured.Count.Should().Be(1, "a refused take leaves no frozen content behind");
    }

    [Fact]
    public async Task Restoring_a_snapshot_keeps_the_current_content_as_an_automatic_snapshot()
    {
        var sp = Container();
        Status(await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("first", null), default))).Should().Be(200);
        content.Current = "v2";
        var id = IdOf(Snapshots(await Call(sp, s => s.ListAsync(Key, default))).Single());

        var restored = await Call(sp, s => s.RestoreAsync(Key, id, new RestoreSnapshotRequest(null), default));

        Status(restored).Should().Be(200);
        content.Current.Should().Be("v1");
        var list = Snapshots(restored);
        list.Count.Should().Be(2);
        var before = list.Single(s => IdOf(s) != id);
        before.GetProperty("automatic").GetBoolean().Should().BeTrue();
        before.GetProperty("name").GetString().Should().Be("Before restore 2026-12-03 10:30");

        // The way back: restoring the automatic snapshot brings v2 again.
        await Call(sp, s => s.RestoreAsync(Key, IdOf(before), null, default));
        content.Current.Should().Be("v2");
    }

    [Fact]
    public async Task A_restore_at_the_limit_is_refused_and_changes_nothing()
    {
        var sp = Container(o => o.MaxSnapshotsPerDocument = 1);
        await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("only", null), default));
        content.Current = "v2";
        var id = IdOf(Snapshots(await Call(sp, s => s.ListAsync(Key, default))).Single());

        var restored = await Call(sp, s => s.RestoreAsync(Key, id, null, default));

        Status(restored).Should().Be(409);
        content.Current.Should().Be("v2");
    }

    [Fact]
    public async Task Restoring_an_unknown_snapshot_is_404_and_takes_no_snapshot()
    {
        var sp = Container();
        var result = await Call(sp, s => s.RestoreAsync(Key, new string('a', 32), null, default));
        Status(result).Should().Be(404);
        content.Captured.Should().BeEmpty();
        Status(await Call(sp, s => s.RestoreAsync(Key, "not-an-id", null, default))).Should().Be(404);
    }

    [Fact]
    public async Task A_snapshot_is_renamed_and_deleted_with_its_content()
    {
        var sp = Container();
        var taken = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("first", null), default));
        var id = IdOf(Snapshots(taken).Single());

        var renamed = await Call(sp, s => s.RenameAsync(Key, id, new RenameSnapshotRequest(" better "), default));
        Snapshots(renamed).Single().GetProperty("name").GetString().Should().Be("better");
        Status(await Call(sp, s => s.RenameAsync(Key, id, new RenameSnapshotRequest("  "), default))).Should().Be(400);

        Status(await Call(sp, s => s.DeleteAsync(Key, id, default))).Should().Be(204);
        content.Deleted.Should().Equal(["ref-1"]);
        Snapshots(await Call(sp, s => s.ListAsync(Key, default))).Should().BeEmpty();
        Status(await Call(sp, s => s.DeleteAsync(Key, id, default))).Should().Be(204, "deleting what is gone is not an error");
    }

    [Fact]
    public async Task A_take_over_the_owners_storage_is_refused_and_its_capture_deleted()
    {
        var sp = Container(withQuota: true);
        quota.Room = 1;
        content.Current = "four";

        var refused = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("big", null), default));

        Status(refused).Should().Be(413);
        content.Captured.Should().BeEmpty();
        Snapshots(await Call(sp, s => s.ListAsync(Key, default))).Should().BeEmpty();
    }

    [Fact]
    public async Task Access_decides_who_sees_and_changes_snapshots()
    {
        var sp = Container();

        access.User = null;
        Status(await Call(sp, s => s.ListAsync(Key, default))).Should().Be(401);

        access.User = "users/2";
        Status(await Call(sp, s => s.ListAsync(Key, default))).Should().Be(404, "someone else's document is not revealed");
        Status(await Call(sp, s => s.TakeAsync(Key, null, default))).Should().Be(404);
        content.Captured.Should().BeEmpty();

        access.User = "users/1";
        Status(await Call(sp, s => s.ListAsync("a/b", default))).Should().Be(404, "a key with a slash is no key");
        Status(await Call(sp, s => s.ListAsync("someone-elses", default))).Should().Be(404);
    }

    [Fact]
    public async Task Take_and_restore_need_the_editing_session_the_access_names()
    {
        var sp = Container();
        access.LockedFor = "tab-a";

        var refused = await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("x", "tab-b"), default));
        Status(refused).Should().Be(409);
        Body(refused).GetProperty("code").GetString().Should().Be("lease");

        Status(await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("x", "tab-a"), default))).Should().Be(200);
        // Listing and renaming do not need the lease.
        Status(await Call(sp, s => s.ListAsync(Key, default))).Should().Be(200);
        Status(await Call(sp, s => s.RestoreAsync(Key, new string('b', 32), new RestoreSnapshotRequest("tab-b"), default))).Should().Be(409);
    }

    [Fact]
    public async Task Another_documents_snapshots_are_not_listed()
    {
        var sp = Container();
        await Call(sp, s => s.TakeAsync("doc-1", new TakeSnapshotRequest("mine", null), default));
        await Call(sp, s => s.TakeAsync("doc-10", new TakeSnapshotRequest("other", null), default));

        var list = Snapshots(await Call(sp, s => s.ListAsync("doc-1", default)));

        list.Select(s => s.GetProperty("name").GetString()).Should().Equal(["mine"]);
    }

    [Fact]
    public async Task Deleting_a_document_removes_all_its_snapshots_and_their_content()
    {
        var sp = Container();
        await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("a", null), default));
        await Call(sp, s => s.TakeAsync(Key, new TakeSnapshotRequest("b", null), default));

        await Call(sp, async s => { await s.DeleteAllAsync(Key, default); return 0; });

        content.Captured.Should().BeEmpty();
        Snapshots(await Call(sp, s => s.ListAsync(Key, default))).Should().BeEmpty();
    }
}
