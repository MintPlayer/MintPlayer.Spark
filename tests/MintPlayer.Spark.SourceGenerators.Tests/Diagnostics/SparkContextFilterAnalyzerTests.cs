using Microsoft.CodeAnalysis;
using MintPlayer.Spark.SourceGenerators.Tests._Infrastructure;
using MintPlayer.Spark.SourceGenerators.Tests.Generators;

namespace MintPlayer.Spark.SourceGenerators.Tests.Diagnostics;

/// <summary>
/// SPARK070 (#297): a context property that filters its source, for a type with no row rule. A by-id read, save or
/// delete never consults the property, only row rules, so such a filter is not access control.
/// </summary>
public class SparkContextFilterAnalyzerTests
{
    private const string AnalyzerName = "SparkContextFilterAnalyzer";

    private static readonly Type[] References =
    [
        .. ActionsRegistrationGeneratorTests.LibraryReferences,
        typeof(SparkContext),
        typeof(MintPlayer.Spark.Abstractions.Authorization.IRowPolicy),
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

    /// <summary>A second file of the application: actions classes and row policies.</summary>
    private static string Rules(string body) => $$"""
        using System;
        using System.Linq.Expressions;
        using System.Threading.Tasks;
        using MintPlayer.Spark.Abstractions.Authorization;
        using MintPlayer.Spark.Actions;
        using TestApp.Entities;

        namespace TestApp;

        {{body}}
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
            $"'AppContext.{property}' scopes the grid only: reading, saving or deleting a '{entity}' by id bypasses it. If this is access control, give '{entity}' a row rule.");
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

    [Fact]
    public async Task An_actions_class_that_overrides_GetRowFilterAsync_silences_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public class CarActions : DefaultPersistentObjectActions<Car>
            {
                public CarActions() : base(null!) { }

                public override Task<Expression<Func<Car, bool>>?> GetRowFilterAsync(string action)
                    => Task.FromResult<Expression<Func<Car, bool>>?>(c => c.IsPublic);
            }
            """)]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task An_actions_class_that_overrides_IsAllowedAsync_silences_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public class CarActions : DefaultPersistentObjectActions<Car>
            {
                public CarActions() : base(null!) { }

                public override Task<bool> IsAllowedAsync(string action, Car entity) => Task.FromResult(entity.IsPublic);
            }
            """)]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task An_override_in_a_base_between_the_actions_class_and_the_default_silences_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public abstract class OwnedActions<T> : DefaultPersistentObjectActions<T> where T : class
            {
                protected OwnedActions() : base(null!) { }

                public override Task<bool> IsAllowedAsync(string action, T entity) => Task.FromResult(true);
            }

            public class CarActions : OwnedActions<Car> { }
            """)]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task An_actions_class_without_a_row_override_does_not_silence_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public class CarActions : DefaultPersistentObjectActions<Car>
            {
                public CarActions() : base(null!) { }
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task An_actions_class_for_another_type_does_not_silence_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public class PersonActions : DefaultPersistentObjectActions<Person>
            {
                public PersonActions() : base(null!) { }

                public override Task<bool> IsAllowedAsync(string action, Person entity) => Task.FromResult(true);
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_visibility_policy_silences_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public sealed class OwnerPolicy : RowFilterPolicy<Car>
            {
                public override bool IsVisibilityDecision => true;

                public override ValueTask<Expression<Func<Car, bool>>?> GetFilterAsync(RowPolicyContext context)
                    => ValueTask.FromResult<Expression<Func<Car, bool>>?>(null);
            }
            """)]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task A_visibility_policy_on_an_interface_of_the_type_silences_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public sealed class OwnedPolicy : RowFilterPolicy<IOwned>
            {
                public override bool IsVisibilityDecision => true;

                public override ValueTask<Expression<Func<IOwned, bool>>?> GetFilterAsync(RowPolicyContext context)
                    => ValueTask.FromResult<Expression<Func<IOwned, bool>>?>(null);
            }
            """)]);

        diagnostics.Should().BeEmpty();
    }

    [Fact]
    public async Task A_visibility_check_policy_silences_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public sealed class OwnerCheck : RowCheckPolicy<Car>
            {
                public override bool IsVisibilityDecision { get { return true; } }

                public override ValueTask<bool> IsAllowedAsync(RowPolicyContext context, Car entity) => ValueTask.FromResult(true);
            }
            """)]);

        diagnostics.Should().BeEmpty();
    }

    /// <summary>A soft-delete policy hides rows from everyone: it does not decide who may see which, so it is no row rule here.</summary>
    [Fact]
    public async Task A_policy_that_keeps_the_default_still_warns()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public sealed class DeletedPolicy : RowFilterPolicy<Car>
            {
                public override ValueTask<Expression<Func<Car, bool>>?> GetFilterAsync(RowPolicyContext context)
                    => ValueTask.FromResult<Expression<Func<Car, bool>>?>(c => c.IsPublic);
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_policy_that_says_it_is_no_visibility_decision_still_warns()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public sealed class DeletedPolicy : RowFilterPolicy<IOwned>
            {
                public override bool IsVisibilityDecision => false;

                public override ValueTask<Expression<Func<IOwned, bool>>?> GetFilterAsync(RowPolicyContext context)
                    => ValueTask.FromResult<Expression<Func<IOwned, bool>>?>(null);
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_visibility_policy_for_another_type_does_not_silence_it()
    {
        var diagnostics = await RunAsync([Context(PublicCars), Rules("""
            public sealed class PersonPolicy : RowFilterPolicy<Person>
            {
                public override bool IsVisibilityDecision => true;

                public override ValueTask<Expression<Func<Person, bool>>?> GetFilterAsync(RowPolicyContext context)
                    => ValueTask.FromResult<Expression<Func<Person, bool>>?>(null);
            }
            """)]);

        ShouldWarnAbout(diagnostics, "PublicCars", "Car");
    }

    [Fact]
    public async Task A_visibility_policy_in_a_referenced_library_silences_it()
    {
        var library = GeneratorHarness.CompileToMetadataReference(
            "CarPolicies",
            ["""
                using System;
                using System.Linq.Expressions;
                using System.Threading.Tasks;
                using MintPlayer.Spark.Abstractions.Authorization;

                namespace CarPolicies;

                public class LibraryCar { public string? Id { get; set; } public bool IsPublic { get; set; } }

                public sealed class LibraryCarPolicy : RowFilterPolicy<LibraryCar>
                {
                    public override bool IsVisibilityDecision => true;

                    public override ValueTask<Expression<Func<LibraryCar, bool>>?> GetFilterAsync(RowPolicyContext context)
                        => ValueTask.FromResult<Expression<Func<LibraryCar, bool>>?>(null);
                }
                """],
            References);

        var diagnostics = await RunAsync(
            [Context("public IQueryable<CarPolicies.LibraryCar> LibraryCars => Session.Query<CarPolicies.LibraryCar>().Where(c => c.IsPublic);")],
            [library]);

        diagnostics.Should().BeEmpty();
    }

    /// <summary>The policy's <c>AppliesTo</c> is compiled away in the package; taking it as "everything" would silence the rule in every app with organizations.</summary>
    [Fact]
    public async Task The_organizations_policy_covers_only_what_belongs_to_an_organization()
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
                    internal sealed class OrganizationRowPolicy : IRowFilterPolicy
                    {
                        public bool AppliesTo(Type entityType)
                            => typeof(IOrganizationOwned).IsAssignableFrom(entityType) || typeof(Models.Organization).IsAssignableFrom(entityType);

                        public bool IsVisibilityDecision => true;

                        public ValueTask<LambdaExpression?> GetFilterAsync(RowPolicyContext context) => ValueTask.FromResult<LambdaExpression?>(null);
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
