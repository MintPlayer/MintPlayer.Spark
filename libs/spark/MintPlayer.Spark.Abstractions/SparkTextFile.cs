namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// Writes a file that a synchronize regenerates in the line endings the file already has, so a regeneration never
/// differs from the checkout by its line endings alone. A repository that checks these files out as LF keeps LF on
/// Windows too (Spark's own does, through <c>.gitattributes</c>), and one with a CRLF checkout keeps CRLF. A new file
/// takes the platform's.
/// </summary>
/// <remarks>
/// Before, System.Text.Json's <see cref="Environment.NewLine"/> decided, so every synchronize on Windows rewrote an LF
/// checkout as CRLF and <c>git status</c> listed files whose content had not changed
/// (<c>docs/mercator_point_on_shape_PRD.md</c> D26).
/// </remarks>
internal static class SparkTextFile
{
    /// <summary>
    /// The line ending of <paramref name="existing"/>, a file's text: CRLF when it has one, LF when it has lines without
    /// one. The platform's when there is no file (null) or it has a single line.
    /// </summary>
    internal static string LineEndingOf(string? existing)
        => existing is null || !existing.Contains('\n') ? Environment.NewLine
        : existing.Contains("\r\n") ? "\r\n"
        : "\n";

    /// <summary><paramref name="text"/> with every line ending, LF or CRLF, written as <paramref name="lineEnding"/>.</summary>
    internal static string WithLineEnding(string text, string lineEnding)
    {
        var lf = text.Replace("\r\n", "\n");
        return lineEnding == "\n" ? lf : lf.Replace("\n", lineEnding);
    }

    /// <summary>Writes <paramref name="text"/> to <paramref name="path"/> in the line ending the file has now.</summary>
    internal static void Write(string path, string text)
    {
        var existing = File.Exists(path) ? File.ReadAllText(path) : null;
        File.WriteAllText(path, WithLineEnding(text, LineEndingOf(existing)));
    }
}
