namespace CodeCoverage.Ingestion;

/// <summary>The names of an upload's objects on its build in Files' store: one place owns the scheme.</summary>
/// <remarks>
/// <para>
/// A name is a Files file id (#756 A4, PRD D13): ASCII letters, digits, <c>_</c>, <c>.</c> and <c>-</c>, at most 128,
/// starting with a letter or digit. A report is <c>s-{session}-{index}-{file name}</c>, a file list
/// <c>s-{session}-filelist</c>. A session id is 12 hex digits, so neither part is ambiguous.
/// </para>
/// <para>
/// Before #756 the objects were RavenDB attachments named <c>sessions/{session}/{index}-{file name}</c> and
/// <c>sessions/{session}/filelist</c>, which a <c>/</c> and non-ASCII letters keep out of Files.
/// <c>M_202612061200_BuildAttachmentsIntoFiles</c> moves them to <see cref="FromLegacy"/>'s names.
/// </para>
/// </remarks>
public static class UploadAttachments
{
    private const int MaxLength = 128;
    private const string LegacyPrefix = "sessions/";

    public static string ReportName(string sessionId, int index, string originalFileName)
        => Legal($"s-{sessionId}-{index}-{originalFileName}");

    public static string FileListName(string sessionId) => Legal($"s-{sessionId}-filelist");

    /// <summary>Whether <paramref name="name"/> is a session's file list rather than a report.</summary>
    /// <remarks>
    /// The whole name is compared, not its tail: a report the uploader called "filelist" is <c>s-{id}-0-filelist</c> and
    /// stays a report.
    /// </remarks>
    public static bool IsFileList(string name)
    {
        if (name.StartsWith(LegacyPrefix, StringComparison.Ordinal))
            return name.EndsWith("/filelist", StringComparison.Ordinal);
        var parts = name.Split('-');
        return parts is ["s", _, "filelist"];
    }

    /// <summary>The name a pre-#756 attachment moves to, or <see langword="null"/> when it is not one.</summary>
    /// <remarks><c>sessions/{id}/{index}-{file}</c> becomes <c>s-{id}-{index}-{file}</c>, by the same rule as a new upload's.</remarks>
    public static string? FromLegacy(string name)
        => name.StartsWith(LegacyPrefix, StringComparison.Ordinal) && name.Length > LegacyPrefix.Length
            ? Legal("s-" + name[LegacyPrefix.Length..].Replace('/', '-'))
            : null;

    /// <summary>
    /// The uploaded file's name as the consumer would recognise it, recovered from an object name for reporting a
    /// rejection (#417). Strips the <c>s-{id}-{index}-</c> prefix that <see cref="ReportName"/> adds (or the legacy
    /// <c>sessions/{id}/{index}-</c>); the sanitisation it applies is not reversible, so this is a best-effort label for a
    /// human, never a key.
    /// </summary>
    public static string DisplayName(string attachmentName)
    {
        string tail;
        if (attachmentName.StartsWith(LegacyPrefix, StringComparison.Ordinal))
        {
            var lastSlash = attachmentName.LastIndexOf('/');
            tail = attachmentName[(lastSlash + 1)..];
            var dash = tail.IndexOf('-');
            if (dash > 0 && tail[..dash].All(char.IsAsciiDigit))
                tail = tail[(dash + 1)..];
        }
        else
        {
            var parts = attachmentName.Split('-', 4);
            tail = parts is ["s", _, var index, var file] && index.Length > 0 && index.All(char.IsAsciiDigit) ? file : attachmentName;
        }

        return tail.Length == 0 ? attachmentName : tail;
    }

    /// <summary>Every character outside <c>[A-Za-z0-9_.-]</c> becomes <c>-</c>, and the name is cut at 128.</summary>
    private static string Legal(string name)
    {
        var legal = new string([.. name.Select(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_' ? c : '-')]);
        return legal.Length > MaxLength ? legal[..MaxLength] : legal;
    }
}
