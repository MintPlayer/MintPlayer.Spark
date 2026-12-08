using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions.Model;
using MintPlayer.Spark.Services;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Model;

/// <summary>
/// A synchronize writes each file it regenerates in the line endings the file already has, so a regeneration never
/// differs from the checkout by its line endings alone. Spark's own repository checks <c>App_Data</c> out as LF
/// (<c>.gitattributes</c>, <c>eol=lf</c>); a repository with a CRLF checkout keeps CRLF.
/// </summary>
/// <remarks>
/// Red before the change: the model files and <c>modelHashes.json</c> took System.Text.Json's
/// <see cref="Environment.NewLine"/>, and the translations seeder fell back to it for an LF file. On Windows every
/// synchronize therefore turned an LF checkout into CRLF, and <c>git status</c> listed files whose content had not
/// changed (<c>docs/mercator_point_on_shape_PRD.md</c> D26). The LF cases are red on Windows, the CRLF case of the
/// model files on Linux.
/// </remarks>
public sealed class SynchronizeLineEndingsTests : IDisposable
{
    private readonly string _contentRoot = Path.Combine(
        Path.GetTempPath(), "spark-line-endings-" + Guid.NewGuid().ToString("N"));

    private readonly IHostEnvironment _hostEnv = Substitute.For<IHostEnvironment>();
    private readonly IIndexCatalog _indexCatalog = Substitute.For<IIndexCatalog>();

    public SynchronizeLineEndingsTests()
    {
        Directory.CreateDirectory(Path.Combine(_contentRoot, "App_Data"));
        _hostEnv.ContentRootPath.Returns(_contentRoot);
    }

    public void Dispose()
    {
        try { Directory.Delete(_contentRoot, recursive: true); } catch (IOException) { }
    }

    private void Synchronize() => new ModelSynchronizer(_hostEnv, _indexCatalog)
        .SynchronizeModels(typeof(HashProbeContext));

    [Theory]
    [InlineData("\n")]
    [InlineData("\r\n")]
    public void A_synchronize_keeps_the_line_endings_of_the_model_files_and_the_hash_file(string lineEnding)
    {
        Synchronize();
        var files = Directory.GetFiles(Path.Combine(_contentRoot, "App_Data", "Model"), "*.json")
            .Append(ModelHashFile.PathFor(_contentRoot))
            .ToArray();
        files.Should().HaveCountGreaterThan(1, "the probe context writes at least one model file beside the hash file");
        foreach (var file in files)
            File.WriteAllText(file, InLineEnding(File.ReadAllText(file), lineEnding));

        Synchronize();

        foreach (var file in files)
            LineEndingOf(File.ReadAllText(file)).Should().Be(Name(lineEnding), $"{Path.GetFileName(file)} keeps the checkout's line endings");
    }

    [Theory]
    [InlineData("\n")]
    [InlineData("\r\n")]
    public void A_seed_keeps_the_line_endings_of_translations_json(string lineEnding)
    {
        var path = Path.Combine(_contentRoot, "App_Data", "translations.json");
        File.WriteAllText(path, InLineEnding("{\n  \"model\": {\n    \"Alpha\": {\n      \"en\": \"Alpha\"\n    }\n  }\n}\n", lineEnding));

        TranslationsSeeder.Apply(_contentRoot, [("model.Mike", "Mike")]).Should().Be(1);

        LineEndingOf(File.ReadAllText(path)).Should().Be(Name(lineEnding));
    }

    private static string InLineEnding(string text, string lineEnding)
        => text.Replace("\r\n", "\n").Replace("\n", lineEnding);

    private static string Name(string lineEnding) => lineEnding == "\r\n" ? "CRLF" : "LF";

    /// <summary>CRLF or LF when every line ends so, "mixed" or "none" otherwise.</summary>
    private static string LineEndingOf(string text)
    {
        var lf = text.Count(c => c == '\n');
        var crlf = text.Split("\r\n").Length - 1;
        return lf == 0 ? "none" : crlf == lf ? "CRLF" : crlf == 0 ? "LF" : "mixed";
    }
}
