using Microsoft.CodeAnalysis;
using MintPlayer.Spark.SourceGenerators.Tests._Infrastructure;
using MintPlayer.Spark.SourceGenerators.Tests.Generators;

namespace MintPlayer.Spark.SourceGenerators.Tests.Diagnostics;

/// <summary>
/// SPARK070 (#297): a context property that filters its source, for a type with no access rule. A by-id read, save or
/// delete never consults the property, only access rules, so such a filter is not access control.
/// </summary>
public class SparkContextFilterAnalyzerTests
{
    private const string AnalyzerName = "SparkContextFilterAnalyzer";

    private static readonly Type[] References =
    [
        .. ActionsRegistrationGeneratorTests.LibraryReferences,
        typeof(SparkContext),
        typeof(MintPlayer.Spark.Abstractions.Authorization.SparkAccessRules),
    ];

    private const string Entities = """
        namespace TestApp.Entities;

        public interface IOwned { string? OwnerId { get; } }

        public class Car : IOwned
        {
            public string? Id { get; set; }
            public string? Name { get; set; }
            public string? OwnerId { get; set; }
            public bool IsPublic { get; set; }
        }

        public class Person { public string? Id { get; set; } public string? Email { get; set; } }

        public class CarsView { }
        """;

    private const string PublicCars = "public IQueryable<Car> PublicCars => Session.Query<Car>().Where(c => c.IsPublic);";

    private static string Context(string body, string constructor = "") => $$"""
        using System;
        using System.Linq;
        using MintPlayer.Spark;
        using TestApp.Entities;

        namespace TestApp;

        public class AppContext : SparkContext
        {
            {{constructor}}
            {{body}}
        }
        """;

    /// <summary>A second file of the application: its access rules class, with these statements.</summary>
    private static string Rules(string body) => $$"""
        using System.Collections.Generic;
        using System.Linq;
        using System.Threading.Tasks;
        using MintPlayer.Spark.Abstractions.Authorization;
        using TestApp.Entities;

        namespace TestApp;

        public sealed class AppRules : SparkAccessRules
        {
            protected override void Configure(AccessRulesBuilder rules)
            {
                {{body}}
            }
        }
        """;

    private static async Task<IReadOnlyList<Diagnostic>> RunAsync(
        IReadOnlyList<string> files, IEnumerable<MetadataReference>? libraries = null, bool testProject = false)
    {
        var sources = files.Select((text, index) => ($"App{index}.cs", text)).Prepend(("Entities.cs", Entities)).ToList();
        var result = await GeneratorHarness.RunGeneratorThenAnalyzersAsync(
            null,
            [GeneratorHarness.CreateAnalyzer(AnalyzerName)],
            sources,
            referenceTypes: References,
            additionalReferences: libraries);

        // A fixture that does not compile analyzes to nothing, and "clean" would pass for the wrong reason.
        result.Compilation.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error).Should().BeEmpty();

        if (!testProject)
            return result.Diagnostics.Where(d => d.Id == "SPARK070").ToList();

        // Without the option the same sources warn, so the silence below is the option's doing.
        result.Diagnostics.Should().Contain(d => d.Id == "SPARK070");

        var asTestProject = await GeneratorHarness.RunAnalyzerAsync(
            AnalyzerName,
            sources.Select(s => s.Item2),
            References,
            additionalReferences: libraries,
            globalOptions: new Dictionary<string, string> { ["build_property.IsTestProject"] = "true" });
        return asTestProject.Where(d => d.Id == "SPARK070").ToList();
    }

    private static void ShouldWarnAbout(IReadOnlyList<Diagnostic> diagnostics, string property, string entity)
    {
        var diagnostic = diagnostics.Should().ContainSingle().Which;
        diagnostic.Severity.Should().Be(DiagnosticSeverity.Warning);
        diagnostic.GetMessage().Should().Be(
            $"'AppContext.{property}' scopes the grid only: reading, saving or deleting a '{entity}' by id bypasses it. If this is access control, give '{entity}' an access rule.");
    }

    [Fact]
    public async Task A_bare_root_is_clean()
    {
        var diagnostics = await RunAsync([Context("public IQueryable<Car> Cars => Session.Query<Car>();")]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task A_root_over_a_view_is_clean()
    {
        var diagnostics = await RunAsync([Context("public IQueryable<Car> Cars => Session.Query<Car, CarsView>();")]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task A_sorted_root_is_clean()
    {
        var diagnostics = await RunAsync([Context("public IQueryable<Car> Cars => Session.Query<Car>().OrderBy(c => c.Name).ThenByDescending(c => c.Id);")]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task A_static_filter_warns()
    {
        var diagnostics = await RunAsync([Context(PublicCars)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_filter_on_the_user_warns()
    {
        var diagnostics = await RunAsync([Context(
            "public IQueryable<Car> PublicCars => Session.Query<Car>().Where(c => c.OwnerId == userId);",
            constructor: "private readonly string userId; public AppContext(string userId) { this.userId = userId; }")]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_getter_with_a_return_and_a_chain_of_calls_warns()
    {
        var diagnostics = await RunAsync([Context("""
            public IQueryable<Car> PublicCars
            {
                get
                {
                    return Session.Query<Car>()
                        .OrderBy(c => c.Name)
                        .Where(c => c.IsPublic)
                        .Take(10);
                }
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_filter_under_a_sort_warns()
    {
        var diagnostics = await RunAsync([Context("""
            public IQueryable<Car> PublicCars
            {
                get => Session.Query<Car>().Where(c => c.IsPublic).OrderBy(c => c.Name);
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_getter_it_cannot_judge_is_silent()
    {
        var diagnostics = await RunAsync([Context("""
            public IQueryable<Car> PublicCars => Scoped();

            private IQueryable<Car> Scoped() => Session.Query<Car>().Where(c => c.IsPublic);
            """)]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task A_property_of_a_class_that_is_no_context_is_ignored()
    {
        var diagnostics = await RunAsync(["""
            using System.Linq;
            using TestApp.Entities;

            namespace TestApp;

            public class Reports
            {
                public IQueryable<Car> PublicCars => new Car[0].AsQueryable().Where(c => c.IsPublic);
            }
            """]);

        diagnostics.Should().BeEmpty();
    }

    [Theory]
    [InlineData("""rules.For<Car>().Using("Public").Read((row, _) => row.IsPublic).WriteAsRead();""")]
    [InlineData("""rules.For<IOwned>().Using("Owned").Read((row, _) => row.OwnerId != null);""")]
    [InlineData("""
        rules.For<Car>().Using("Checked").Check<AppRules>("In code", (_, rows, _, _) =>
            ValueTask.FromResult<IReadOnlyCollection<Car>>([.. rows.Where(row => row.IsPublic)]));
        """)]
    public async Task An_access_rule_that_says_who_may_read_silences_it(string rule)
        => (await RunAsync([Context(PublicCars), Rules(rule)])).Should().BeEmpty();

    [Theory]
    // Another type.
    [InlineData("""rules.For<Person>().Using("Known").Read((row, _) => row.Email != null).WriteAsRead();""")]
    // As soft deletion: it hides rows from everyone, and says nothing about who may see which.
    [InlineData("""rules.For<Car>().Using("Not gone").Read((row, _) => row.IsPublic).DoesNotDecideWho();""")]
    // An attribute, and no row.
    [InlineData("""rules.For<Car>().Using("Owner").Hide(["OwnerId"], unless: (row, _) => row.IsPublic);""")]
    // The statement that every row is fine contradicts the filter.
    [InlineData("""rules.NoRowRule("Every car is public", typeof(Car));""")]
    public async Task An_access_rule_that_does_not_say_who_may_read_the_type_still_warns(string rule)
        => ShouldWarnAbout(await RunAsync([Context(PublicCars), Rules(rule)]), "PublicCars", "Car");

    /// <summary>The body of another library's rules cannot be read, so it may cover any type.</summary>
    [Fact]
    public async Task Access_rules_in_a_referenced_library_silence_it()
    {
        var library = GeneratorHarness.CompileToMetadataReference(
            "CarRules",
            ["""
                using MintPlayer.Spark.Abstractions.Authorization;

                namespace CarRules;

                public class LibraryCar { public string? Id { get; set; } public bool IsPublic { get; set; } }

                public sealed class LibraryCarRules : SparkAccessRules
                {
                    protected override void Configure(AccessRulesBuilder rules)
                        => rules.For<LibraryCar>().Using("Public").Read((row, _) => row.IsPublic);
                }
                """],
            References);

        var diagnostics = await RunAsync(
            [Context("public IQueryable<CarRules.LibraryCar> LibraryCars => Session.Query<CarRules.LibraryCar>().Where(c => c.IsPublic);")],
            [library]);

        diagnostics.Should().BeEmpty();
    }

    /// <summary>The body of the package's rules is compiled away; taking it as "everything" would silence the warning in every app with organizations.</summary>
    [Fact]
    public async Task The_organizations_rule_covers_only_what_belongs_to_an_organization()
    {
        var library = GeneratorHarness.CompileToMetadataReference(
            "MintPlayer.Spark.Organizations",
            ["""
                using System;
                using System.Linq.Expressions;
                using System.Threading.Tasks;
                using MintPlayer.Spark.Abstractions.Authorization;

                namespace MintPlayer.Spark.Organizations
                {
                    public interface IOrganizationOwned { string? OrganizationId { get; set; } }
                }

                namespace MintPlayer.Spark.Organizations.Models
                {
                    public class Organization { public string? Id { get; set; } }
                }

                namespace MintPlayer.Spark.Organizations.Services
                {
                    internal sealed class OrganizationAccessRules : SparkAccessRules
                    {
                        protected override void Configure(AccessRulesBuilder rules)
                            => rules.For<IOrganizationOwned>().Using("Own organization").Read((row, _) => row.OrganizationId != null);
                    }
                }
                """],
            References);

        var diagnostics = await RunAsync(
            [Context("""
                public IQueryable<Site> Sites => Session.Query<Site>().Where(s => s.IsPublic);
                public IQueryable<Note> Notes => Session.Query<Note>().Where(n => n.IsPublic);
                """),
             """
                namespace TestApp;

                public class Site : MintPlayer.Spark.Organizations.IOrganizationOwned
                {
                    public string? Id { get; set; }
                    public string? OrganizationId { get; set; }
                    public bool IsPublic { get; set; }
                }

                public class Note
                {
                    public string? Id { get; set; }
                    public bool IsPublic { get; set; }
                }
                """],
            [library]);

        diagnostics.Should().ContainSingle().Which.GetMessage().Should().Contain("AppContext.Notes");
    }

    [Fact]
    public async Task A_test_project_is_left_out()
    {
        var diagnostics = await RunAsync([Context(PublicCars)], testProject: true);

        diagnostics.Should().BeEmpty();
    }
}
