using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using MintPlayer.Spark.Templates.Build;

namespace MintPlayer.Spark.Templates.Tests;

/// <summary>
/// The hand-written template content against the manifest (plan S6: "generate data, guard code"). Program.cs,
/// appsettings.json and the ClientApp are not generated, so these tests are what keeps them in step with features.json.
/// </summary>
public partial class TemplateContentTests
{
    private static readonly FeatureManifest Manifest = TemplateRepository.Manifest();
    private static readonly TemplateFiles Generated = SparkTemplateGenerator.Generate(Manifest, TemplateRepository.HandWritten());

    /// <summary>
    /// Every project the template ships is in the .slnx the CLI gets and in primaryOutputs in both layouts: Visual Studio
    /// adds only the primary outputs to the solution it writes itself (plan S1, test 3).
    /// </summary>
    [Fact]
    public void Every_template_project_is_in_the_solution_and_the_primary_outputs()
    {
        var projects = Directory.EnumerateFiles(TemplateRepository.Template, "*.csproj", SearchOption.AllDirectories)
            .Select(path => Path.GetRelativePath(TemplateRepository.Template, path).Replace('\\', '/'))
            .Where(path => !path.Split('/').Any(part => part is "bin" or "obj" or "node_modules"))
            .ToList();
        var solution = XDocument.Parse(TemplateRepository.Read("SparkApp.slnx")).Descendants("Project")
            .Select(p => p.Attribute("Path")!.Value)
            .ToList();
        var outputs = JsonNode.Parse(TemplateRepository.Read(".template.config/template.json"))!["primaryOutputs"]!.AsArray()
            .Select(o => o!["path"]!.GetValue<string>())
            .ToList();

        projects.Should().Contain("SparkApp.Tests/SparkApp.Tests.csproj");
        projects.Where(p => !solution.Contains(p)).Should().BeEmpty("the .slnx lists every project");
        projects.Where(p => !outputs.Contains(p) || !outputs.Contains("../" + p)).Should().BeEmpty("primaryOutputs lists every project in both layouts");
    }

    /// <summary>
    /// No file ends with a conditional block. When the condition is false, the template engine leaves the block's
    /// closing <c>#endif</c> behind if it is the file's last line: <c>--no-client</c> generated a Program.cs ending in a
    /// stray <c>#endif</c>, which fails to build with CS1028 (#756 M4, 2026-12-05). Content that only some choices
    /// get belongs in a file of its own, excluded by a source modifier.
    /// </summary>
    [Fact]
    public void No_template_file_ends_with_a_conditional_directive()
    {
        var content = Path.Combine(TemplateRepository.TemplateProject, "content");
        string[] text = [".cs", ".csproj", ".props", ".targets", ".json", ".slnx", ".ts", ".html", ".scss", ".xml"];
        var files = Directory.EnumerateFiles(content, "*", SearchOption.AllDirectories)
            .Where(path => text.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase))
            .Where(path => !Path.GetRelativePath(content, path).Replace('\\', '/').Split('/')
                .Any(part => part is "bin" or "obj" or "node_modules" or "dist" or ".angular"))
            .ToList();

        files.Should().NotBeEmpty();
        files.Where(path => File.ReadAllLines(path).LastOrDefault(line => line.Trim().Length > 0) is { } last && Directive().IsMatch(last))
            .Select(path => Path.GetRelativePath(content, path))
            .Should().BeEmpty("a false block at the end of a file leaves its #endif in the generated file");
    }

    /// <summary>
    /// The test project is neutral on every store (#756 D8): <c>SparkTestDriver</c> runs it on the store whose testing
    /// package it references, under that store's condition, and the template pins each of them (core). The package adds
    /// the database line on build (#777 D6), so the project writes none. InMemory has no package of its own, so its
    /// project gets <c>SparkTestDatabase.cs</c> with the line, and every other store's project goes without the file.
    /// </summary>
    [Fact]
    public void The_tests_project_references_the_chosen_stores_testing_package_and_the_host()
    {
        var text = TemplateRepository.Read("SparkApp.Tests/SparkApp.Tests.csproj");
        var csproj = XDocument.Parse(text);
        (string Condition, string Package)[] stores =
        [
            ("IsRaven", "MintPlayer.Spark.Testing.RavenDB"),
            ("IsSqlServer", "MintPlayer.Spark.Testing.SqlServer"),
            ("IsPostgreSql", "MintPlayer.Spark.Testing.PostgreSql"),
        ];

        foreach (var (condition, package) in stores)
        {
            Blocks(text, condition).Should().Contain(block => block.Contains($"<PackageReference Include=\"{package}\" />"), condition);
            Manifest.Core.Select(p => Path.GetFileNameWithoutExtension(p.Project)).Should().Contain(package);
        }
        TemplateRepository.Read("SparkApp.Tests/SparkTestDatabase.cs")
            .Should().Contain("[assembly: SparkTestDatabase<InMemorySparkTestDatabaseProvider>]").And.NotContain("#if");
        var sources = JsonNode.Parse(TemplateRepository.Read(".template.config/template.json"))!["sources"]!.AsArray();
        foreach (var source in sources)
            source!["modifiers"]!.AsArray()
                .Any(modifier => (string?)modifier!["condition"] == "(!IsInMemory)"
                    && modifier["exclude"]!.AsArray().Any(path => (string?)path == "SparkApp.Tests/SparkTestDatabase.cs"))
                .Should().BeTrue("only the InMemory project writes its line; a store's package adds it");
        csproj.Descendants("ProjectReference").Select(r => r.Attribute("Include")?.Value).Should().Contain(@"..\SparkApp\SparkApp.csproj");
        TemplateRepository.Read("SparkApp.Tests/PersonTests.cs").Should().Contain(": SparkTestDriver");
    }

    /// <summary>Each store's package is referenced by the host under its condition, and the template pins it (#756 D8).</summary>
    [Fact]
    public void The_host_references_the_chosen_stores_package()
    {
        var csproj = TemplateRepository.Read("SparkApp/SparkApp.csproj");
        var program = TemplateRepository.Read("SparkApp/Program.cs");
        (string Condition, string Package, string Registration)[] stores =
        [
            ("IsRaven", "MintPlayer.Spark.RavenDB", "spark.UseRavenDb();"),
            ("IsSqlServer", "MintPlayer.Spark.SqlServer", "spark.UseSqlServer();"),
            ("IsPostgreSql", "MintPlayer.Spark.PostgreSql", "spark.UsePostgreSql();"),
        ];

        foreach (var (condition, package, registration) in stores)
        {
            Blocks(csproj, condition).Should().Contain(block => block.Contains($"<PackageReference Include=\"{package}\" />"), condition);
            Blocks(program, condition).Should().Contain(block => block.Contains(registration), condition);
            Manifest.Core.Select(p => Path.GetFileNameWithoutExtension(p.Project)).Should().Contain(package);
        }
        Blocks(csproj, "IsRelational").Should().Contain(block => block.Contains("<PackageReference Include=\"MintPlayer.Spark.Relational.Design\""),
            "synchronize loads the migration writer from the host's bin");
    }

    [Fact]
    public void Program_registers_each_feature_under_its_condition()
    {
        var program = TemplateRepository.Read("SparkApp/Program.cs");
        var missing = Manifest.Features.Where(f => f.Registration is not null)
            .Where(f => !Blocks(program, f.Condition).Any(block => Regex.IsMatch(block, $@"spark\.{f.Registration}[(<]")))
            .Select(f => $"{f.Id}: spark.{f.Registration}(...) inside #if ({f.Condition})")
            .ToList();

        missing.Should().BeEmpty();
    }

    [Fact]
    public void The_client_provides_each_features_ng_spark_providers_under_its_condition()
    {
        var config = TemplateRepository.Read("SparkApp/ClientApp/src/app/app.config.ts");
        var missing = Manifest.Features
            .SelectMany(f => f.Client.Select(provider => (f, provider)))
            .Where(x => !Blocks(config, x.f.Condition).Any(block => block.Contains($"{x.provider}(")))
            .Select(x => $"{x.f.Id}: {x.provider}() inside //#if ({x.f.Condition})")
            .ToList();

        missing.Should().BeEmpty();
    }

    [Fact]
    public void Appsettings_holds_each_features_section_under_its_condition()
    {
        var appsettings = TemplateRepository.Read("SparkApp/appsettings.json");
        var missing = Manifest.Features.Where(f => f.Appsettings is not null)
            .Where(f => !Blocks(appsettings, f.Condition).Any(block => block.Contains($"\"{f.Appsettings!.Split(':').Last()}\":")))
            .Select(f => $"{f.Id}: {f.Appsettings} inside //#if ({f.Condition})")
            .ToList();

        missing.Should().BeEmpty();
    }

    /// <summary>
    /// #728 Dec7: the client's frame is a choice, <c>&lt;spark-shell&gt;</c> by default or <c>&lt;spark-navbar&gt;</c>, and
    /// <c>dotnet new</c> (so <c>spark new</c>) takes it as <c>--layout</c>.
    /// </summary>
    [Fact]
    public void The_client_frame_is_the_layout_choice()
    {
        var layout = TemplateRepository.Symbols(Generated.TemplateJson)["Layout"]!;
        layout["choices"]!.AsArray().Select(c => c!["choice"]!.GetValue<string>()).Should().Equal("shell", "navbar");
        layout["defaultValue"]!.GetValue<string>().Should().Be("shell");
        JsonNode.Parse(Generated.CliHostJson)!["symbolInfo"]!["Layout"]!["longName"]!.GetValue<string>().Should().Be("layout");

        var shell = TemplateRepository.Read("SparkApp/ClientApp/src/app/shell/shell.component.ts");
        Blocks(shell, "IsNavbar").Should().Contain(block => block.Contains("<spark-navbar"))
            .And.Contain(block => block.Contains("'@mintplayer/ng-spark/layout/navbar'"));
        shell.Should().Contain("<spark-shell").And.Contain("'@mintplayer/ng-spark/layout/shell'");
    }

    [Fact]
    public void Every_condition_in_the_template_names_a_defined_symbol()
    {
        var symbols = TemplateRepository.Symbols(Generated.TemplateJson).Select(s => s.Key).ToHashSet();
        var conditions = Directory.EnumerateFiles(TemplateRepository.Template, "*", SearchOption.AllDirectories)
            .Where(path => !path.Split(Path.DirectorySeparatorChar).Any(part => part is "node_modules" or "bin" or "obj" or ".angular" or "dist"))
            .Where(path => Path.GetExtension(path) is ".cs" or ".csproj" or ".json" or ".ts" or ".html" or ".scss" or ".props")
            .SelectMany(path => File.ReadLines(path)
                .Select(line => Directive().Match(line))
                .Where(m => m.Success && m.Groups["kind"].Value is "if" or "elif")
                .Select(m => (file: Path.GetRelativePath(TemplateRepository.Template, path), condition: m.Groups["condition"].Value)))
            .Concat(JsonConditions(Generated.TemplateJson).Select(c => (file: "template.json", condition: c)));

        var unknown = conditions
            .SelectMany(c => Identifiers(c.condition).Select(name => (c.file, name)))
            .Where(x => x.name is not ("true" or "false") && !symbols.Contains(x.name))
            .Select(x => $"{x.file}: {x.name}")
            .Distinct()
            .ToList();

        unknown.Should().BeEmpty("a condition on an undefined symbol is silently false");
    }

    /// <summary>The text of every branch opened by <c>#if (condition)</c> or <c>#elif (condition)</c>, nested blocks included.</summary>
    private static IEnumerable<string> Blocks(string text, string condition)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n');
        for (var i = 0; i < lines.Length; i++)
        {
            var open = Directive().Match(lines[i]);
            if (!open.Success || open.Groups["kind"].Value is not ("if" or "elif") || open.Groups["condition"].Value != $"({condition})")
                continue;

            var depth = 0;
            var body = new List<string>();
            for (var j = i + 1; j < lines.Length; j++)
            {
                var directive = Directive().Match(lines[j]);
                var kind = directive.Success ? directive.Groups["kind"].Value : "";
                if (kind == "if") depth++;
                else if (kind == "endif" && depth > 0) depth--;
                else if (depth == 0 && kind is "elif" or "else" or "endif") break;
                body.Add(lines[j]);
            }
            yield return string.Join('\n', body);
        }
    }

    private static IEnumerable<string> JsonConditions(string templateJson)
    {
        var stack = new Stack<JsonNode?>([JsonNode.Parse(templateJson)]);
        while (stack.TryPop(out var node))
        {
            switch (node)
            {
                case JsonObject obj:
                    foreach (var (key, value) in obj)
                    {
                        if (key is "condition" or "isEnabled" or "isRequired" or "value" && value is JsonValue v && v.TryGetValue<string>(out var s)
                            && (key != "value" || obj["type"]?.GetValue<string>() == "computed"))
                            yield return s;
                        stack.Push(value);
                    }
                    break;
                case JsonArray array:
                    foreach (var item in array) stack.Push(item);
                    break;
            }
        }
    }

    [GeneratedRegex(@"^\s*(?://|<!--)?#(?<kind>if|elif|else|endif)\b\s*(?<condition>.*?)\s*(?:-->)?\s*$")]
    private static partial Regex Directive();

    /// <summary>Symbol names in a condition, once its quoted strings (choice values) are removed.</summary>
    private static IEnumerable<string> Identifiers(string condition)
        => IdentifierPattern().Matches(QuotedPattern().Replace(condition, "")).Select(m => m.Value);

    [GeneratedRegex(@"""[^""]*""")]
    private static partial Regex QuotedPattern();

    [GeneratedRegex(@"\b[A-Za-z_][A-Za-z0-9_]*\b")]
    private static partial Regex IdentifierPattern();
}
