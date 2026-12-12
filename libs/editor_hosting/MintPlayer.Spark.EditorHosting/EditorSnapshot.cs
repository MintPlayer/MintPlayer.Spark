namespace MintPlayer.Spark.EditorHosting;

/// <summary>
/// A named snapshot of an edited document. <c>EditorSnapshots/{documentKey}/{id}</c>: the document's key is in the id,
/// so a document's snapshots are found by id prefix, with no index. The content is the application's: it is only named
/// here by an opaque <see cref="Reference"/>.
/// </summary>
public class EditorSnapshot
{
    public string? Id { get; set; }

    /// <summary>The edited document's key, as the application's routes carry it.</summary>
    public string DocumentKey { get; set; } = string.Empty;

    /// <summary>The document's owner; the snapshot's bytes count to their storage.</summary>
    public string OwnerId { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Who took it, or whom the restore that took it automatically was for.</summary>
    public string? CreatedBy { get; set; }

    /// <summary>Taken by a restore, not by the user.</summary>
    public bool Automatic { get; set; }

    /// <summary>What the content takes in storage, as the application's capture counted it.</summary>
    public long Bytes { get; set; }

    /// <summary>The application's name for the captured content; opaque to this library.</summary>
    public string Reference { get; set; } = string.Empty;
}
