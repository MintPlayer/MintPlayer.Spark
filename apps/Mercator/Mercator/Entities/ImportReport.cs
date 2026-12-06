using MintPlayer.Spark.Abstractions;

namespace Mercator.Entities;

/// <summary>
/// "This file didn't open right" (docs/mercator_PRD.md Q13, §5.28): a file a user sent, with their consent, so the
/// administrator can see why it did not open as it should. The file is this document's attachments, one per part
/// (<see cref="PartName"/>), in order; nothing else holds it.
/// </summary>
/// <remarks>
/// Only the administrator reads a report (security.json), and only its upload session makes one. It expires 30 days
/// after it was opened (<see cref="ExpiresAtUtc"/>), and the store deletes it. Its parts are objects of Files' store
/// (#756 M7): RavenDB's attachments go with the document, and elsewhere Files' reconcile removes them. In the app, not
/// Mercator.Library: <see cref="IExpiring"/> is in Spark's abstractions, which the library does not reference.
/// The summaries below are the attributes' descriptions in the UI.
/// </remarks>
public class ImportReport : IExpiring
{
    public string? Id { get; set; }

    /// <summary>The file's name as the user's browser gave it.</summary>
    public string FileName { get; set; } = string.Empty;

    /// <summary>The file's size in bytes.</summary>
    public long FileBytes { get; set; }

    /// <summary>What the user wrote about the problem.</summary>
    public string? Note { get; set; }

    /// <summary>The import's error, when the file failed to import.</summary>
    public string? Error { get; set; }

    /// <summary>The user who sent it.</summary>
    public string ReportedBy { get; set; } = string.Empty;

    /// <summary>When it was sent.</summary>
    public DateTime ReportedAtUtc { get; set; }

    /// <summary>Whether the whole file arrived; until then it is partial.</summary>
    public bool Complete { get; set; }

    /// <summary>Downloads the file.</summary>
    public string? Download { get; set; }

    /// <summary>When the report and its file are deleted: 30 days after it was sent.</summary>
    public DateTime? ExpiresAtUtc { get; set; }

    /// <summary>The attachment that holds part <paramref name="index"/> (from 1).</summary>
    public static string PartName(int index) => $"part-{index:D6}";
}
