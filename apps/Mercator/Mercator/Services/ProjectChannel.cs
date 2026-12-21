using System.Text.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// A project's page is live (docs/mercator_multi_board_PRD.md D31): it hears which document of the project changed, and reads the overview again. Its
/// owner follows it.
/// </summary>
public sealed partial class ProjectChannel : ISparkLiveChannel
{
    [Inject] private readonly ProjectService projects;
    [Inject] private readonly ProjectNews news;

    private IReadOnlySet<string> documents = new HashSet<string>();

    public static string Kind => "project";

    public async Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken)
    {
        if (await projects.DocumentsAsync(key, cancellationToken) is not { } found) return false;
        documents = found;
        return true;
    }

    public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => news.Follow(documents, writer);
}

/// <summary>
/// Tells who follows a set of documents which of them changed, by the store's own report of what was committed: every way a document is
/// stored counts, so no caller has to say it. In memory: Mercator runs as one instance.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class ProjectNews
{
    /// <summary>What a follower begins with: from here on it hears of every change, so what it read before may be old.</summary>
    private static readonly byte[] State = JsonSerializer.SerializeToUtf8Bytes(new { type = "state" });

    [Inject] private readonly ISparkChangeFeed feed;

    // What it guards only puts messages in queues, so a save never waits here.
    private readonly Lock gate = new();
    private readonly HashSet<Following> followers = [];
    private IDisposable? listening;

    /// <summary>
    /// Tells <paramref name="follower"/> of each of these <paramref name="documents"/> that is stored or deleted, by its id, until the result is disposed.
    /// </summary>
    public IDisposable Follow(IReadOnlySet<string> documents, ISparkLiveChannelWriter follower)
    {
        var following = new Following(this, documents, follower);
        lock (gate)
        {
            listening ??= feed.OnCommitted(Tell);
            followers.Add(following);
            follower.Write(State);
        }
        return following;
    }

    private void Tell(SparkStoreChange change)
    {
        if (change.DocumentId is not { } id) return;
        lock (gate)
        {
            byte[]? message = null;
            foreach (var follower in followers)
                if (follower.Documents.Contains(id)) follower.Writer.Write(message ??= JsonSerializer.SerializeToUtf8Bytes(new { type = "changed", id = id.ToLowerInvariant() }));
        }
    }

    private void Leave(Following following)
    {
        IDisposable? last = null;
        lock (gate)
        {
            followers.Remove(following);
            if (followers.Count == 0) (last, listening) = (listening, null);
        }
        last?.Dispose();
    }

    private sealed class Following(ProjectNews news, IReadOnlySet<string> documents, ISparkLiveChannelWriter writer) : IDisposable
    {
        public IReadOnlySet<string> Documents => documents;
        public ISparkLiveChannelWriter Writer => writer;

        public void Dispose() => news.Leave(this);
    }
}
