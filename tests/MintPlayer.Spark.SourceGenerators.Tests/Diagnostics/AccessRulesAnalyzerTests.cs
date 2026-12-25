using Microsoft.CodeAnalysis;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.SourceGenerators.Tests._Infrastructure;

namespace MintPlayer.Spark.SourceGenerators.Tests.Diagnostics;

/// <summary>SPARK071–073 (#912, D3, D8), and the generated <c>AddAccessRules</c>.</summary>
public class AccessRulesAnalyzerTests
{
    private static string Rules(string name, string attribute = "") => $$"""
        using MintPlayer.Spark.Abstractions.Authorization;

        namespace TestApp;

        {{attribute}}
        public sealed partial class {{name}} : SparkAccessRules
        {
            protected override void Configure(AccessRulesBuilder rules) { }
        }
        """;

    private const string Main = "internal static class Program { private static void Main() { } }";

    private static async Task<IReadOnlyList<Diagnostic>> AnalyzeAsync(OutputKind kind, bool testProject, params string[] sources)
        => await GeneratorHarness.RunAnalyzerAsync(
            "AccessRulesAnalyzer",
            kind == OutputKind.ConsoleApplication ? [.. sources, Main] : sources,
            [typeof(SparkAccessRules)],
            outputKind: kind,
            globalOptions: testProject ? new Dictionary<string, string> { ["build_property.IsTestProject"] = "true" } : null);

    [Fact]
    public async Task A_second_class_in_an_application_is_an_error()
    {
        var diagnostics = await AnalyzeAsync(OutputKind.ConsoleApplication, testProject: false, Rules("AppRules"), Rules("MoreRules"));

        var diagnostic = diagnostics.Should().ContainSingle().Which;
        diagnostic.Id.Should().Be("SPARK071");
        diagnostic.Severity.Should().Be(DiagnosticSeverity.Error);
        diagnostic.GetMessage().Should().Contain("'MoreRules' is a second access rules class beside 'AppRules'");
    }

    [Fact]
    public async Task One_partial_class_a_library_and_a_test_project_are_clean()
    {
        const string part = "namespace TestApp; public sealed partial class AppRules { }";

        (await AnalyzeAsync(OutputKind.ConsoleApplication, testProject: false, Rules("AppRules"), part)).Should().BeEmpty();
        (await AnalyzeAsync(OutputKind.DynamicallyLinkedLibrary, testProject: false, Rules("AppRules"), Rules("MoreRules"))).Should().BeEmpty();
        (await AnalyzeAsync(OutputKind.ConsoleApplication, testProject: true, Rules("AppRules"), Rules("MoreRules"))).Should().BeEmpty();
    }

    [Fact]
    public async Task A_replaced_library_rule_is_reported_and_needs_a_reason()
    {
        var stated = await AnalyzeAsync(OutputKind.ConsoleApplication, testProject: false,
            Rules("AppRules", "[ReplacesAccessRule(\"Own account\", Reason = \"Names are public.\")]"));
        stated.Select(d => d.Id).Should().Equal("SPARK072");
        stated[0].Severity.Should().Be(DiagnosticSeverity.Warning);

        var unstated = await AnalyzeAsync(OutputKind.ConsoleApplication, testProject: false,
            Rules("AppRules", "[ReplacesAccessRule(\"Own account\", Reason = \"\")]"));
        unstated.Select(d => d.Id).OrderBy(id => id).Should().Equal("SPARK072", "SPARK073");
    }

    [Fact]
    public void The_generated_registration_names_the_class_once()
    {
        var result = GeneratorHarness.Run(
            "AccessRulesRegistrationGenerator",
            [Rules("AppRules"), "namespace TestApp; public sealed partial class AppRules { }"],
            referenceTypes: [typeof(SparkAccessRules)],
            rootNamespace: "TestApp");

        var generated = result.GeneratedSources.Should().ContainSingle().Which.Source;
        generated.Should().Contain("AddAccessRules(this global::MintPlayer.Spark.Abstractions.Builder.ISparkBuilder builder)");
        generated.Split("UseAccessRules<global::TestApp.AppRules>(builder);").Length.Should().Be(2);
    }
}
