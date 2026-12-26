using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.EditorHosting;

namespace Mercator.Services;

/// <summary>A drawing as the store has it: its content's version, and its coordinate system.</summary>
public readonly record struct StoredDrawing(long Version, string? Crs);

/// <summary>
/// The news of each drawing (docs/mercator_PRD.md D4, S3; docs/spark_live_channels_PRD.md §6.4): whoever follows it hears at once of every save and
/// of the leases of its parts. Until sharing (Stage 4) only the owner does (<see cref="DrawingChannel"/>). In memory: Mercator runs as one instance.
/// <para>
/// News says that there is a save, and a tab fetches the save itself (<see cref="SavesAfter"/>), as a large one would hold up everything else
/// on the tab's socket. The last saves are kept for <see cref="Kept"/>, also for a tab whose connection dropped: it hears how the drawing stands when it
/// is back, and fetches what it missed. Without them it could not go on from another tab's save.
/// </para>
/// <para>
/// The followers and the kept saves are the shared <see cref="EditorNews{TState}"/>, whose state is the coordinate system here.
/// </para>
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class DrawingChannels
{
    [Inject] private readonly TimeProvider time;

    /// <summary>How long a save is kept.</summary>
    public static readonly TimeSpan Kept = TimeSpan.FromMinutes(2);

    /// <summary>
    /// The most bytes of saves kept per drawing, beside the last one: whoever follows the drawing still has to fetch that. A large paste goes in several
    /// saves of 3 to 8 MB, a second or more apart, and a tab on a slow line is some of them behind.
    /// </summary>
    public const int MaxKeptBytes = 16 << 20;

    /// <summary>How long a command waits for a part that it asked another tab for (the editor's <c>BORROW_MS</c>, and the way there).</summary>
    private static readonly TimeSpan CommandWaits = TimeSpan.FromSeconds(10);

    private EditorNews<string>? news;

    // Made on first use: a field initializer runs before the injected clock is set.
    private EditorNews<string> News => LazyInitializer.EnsureInitialized(
        ref news,
        () => new EditorNews<string>(time)
        {
            Options = new() { Kept = Kept, MaxKeptBytes = MaxKeptBytes, CommandWaits = CommandWaits },
            WriteState = (writer, crs) => writer.WriteString("crs", crs),
        });

    /// <summary>
    /// Tells <paramref name="follower"/> how the drawing stands, and then what comes, until the answer is disposed. <paramref name="stored"/> is what
    /// the store had a moment ago. What another tab asked for and still waits for is told again.
    /// </summary>
    public IDisposable Follow(string key, StoredDrawing stored, ISparkLiveChannelWriter follower)
        => News.Follow(key, stored.Version, stored.Crs, follower);

    /// <summary>How many follow a drawing.</summary>
    public int Count(string key) => News.Count(key);

    /// <summary>
    /// The saves after <paramref name="version"/>, in their order, each as JSON. Null when they are not all here: one is not kept any more, or the
    /// drawing got other content; or the last one, which the store has at <paramref name="stored"/>, is about to be told.
    /// </summary>
    public IReadOnlyList<byte[]>? SavesAfter(string key, long version, long stored) => News.SavesAfter(key, version, stored);

    /// <summary>
    /// Keeps a saved batch and tells of it. <paramref name="opsJson"/> is the validated operations array, <paramref name="cellsJson"/> the touched
    /// cells' states as the save stated them, so another tab's next save counts from them (§5.36). <paramref name="entities"/> says whether it changed
    /// anything drawn: a drawing that shows this one reads it again only then.
    /// </summary>
    public void Publish(string key, long version, string? origin, string opsJson, string cellsJson = "[]", long? entityCount = null, bool entities = true)
        => News.PublishSave(
            key,
            version,
            origin,
            save: writer =>
            {
                writer.WritePropertyName("ops");
                writer.WriteRawValue(opsJson, skipInputValidation: true);
                writer.WritePropertyName("cells");
                writer.WriteRawValue(cellsJson, skipInputValidation: true);
                if (entityCount is { } count) writer.WriteNumber("entityCount", count);
                else writer.WriteNull("entityCount");
            },
            news: writer => writer.WriteBoolean("entities", entities));

    /// <summary>
    /// Tells of the leases of the drawing's parts (D4, §5.36, docs/mercator_multi_board_PRD.md §8.2): <c>request</c>, a tab named
    /// <paramref name="origin"/> asks the holders for <paramref name="parts"/>, with its <paramref name="purpose"/>; <c>released</c>, it
    /// let them go, for <paramref name="recipient"/> when there is one; <c>taken</c>, it holds them now.
    /// </summary>
    public void PublishLease(string key, string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose = null, string? recipient = null)
        => News.PublishLease(key, lease, origin, parts, purpose, recipient);

    /// <summary>
    /// Tells that the drawing is another one from here on, so every tab opens it again, the one that did it too: a snapshot was restored (D35, §5.44) or a
    /// file imported into it, and the content is another generation at <paramref name="version"/>; or it got another coordinate system, which is
    /// <paramref name="crs"/> now in any case.
    /// </summary>
    public void PublishRestored(string key, long version, string? crs) => News.PublishRestored(key, version, crs);

    /// <summary>
    /// Tells that a raster was stored (§5.45): <paramref name="raster"/> is now at
    /// <paramref name="version"/>, its images of <paramref name="imageType"/>, so a tab that shows it drops its copy and
    /// fetches it again, and a tab that had none takes it up. The tab that put it knows already and ignores the news.
    /// </summary>
    public void PublishRaster(string key, string raster, long version, string imageType)
        => News.Tell(key, writer =>
        {
            writer.WriteString("type", "raster");
            writer.WriteString("name", raster);
            writer.WriteNumber("version", version);
            writer.WriteString("imageType", imageType);
        });

    /// <summary>The drawing is deleted: there is nothing left to follow.</summary>
    public void End(string key) => News.End(key);
}

/// <summary>
/// A drawing's news for a tab that follows it (docs/spark_live_channels_PRD.md D10): the open drawing, one that it is linked to, or an enclosure.
/// Until sharing (Stage 4) only its owner's tabs may.
/// </summary>
public sealed partial class DrawingChannel : ISparkLiveChannel
{
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly DrawingChannels channels;

    private StoredDrawing stored;

    public static string Kind => "drawing";

    public async Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken)
    {
        if (await drawings.StoredAsync(key, cancellationToken) is not { } found) return false;
        stored = found;
        return true;
    }

    public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => channels.Follow(key, stored, writer);
}
