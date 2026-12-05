using System.Text.RegularExpressions;

/// <summary>
/// The Angular client's part of the host: the dev server's "Local: http://…" line, from which Development opens the
/// browser (Program.cs, UseAngularCliServer). The template leaves this file out with <c>--no-client</c>.
/// </summary>
partial class Program
{
    [GeneratedRegex(@"Local\:\s+(?<openbrowser>https?\:\/\/(.+))")]
    private static partial Regex OpenBrowserRegex();
}
