using Microsoft.CodeAnalysis;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.SourceGenerators.Tests._Infrastructure;

namespace MintPlayer.Spark.SourceGenerators.Tests.Diagnostics;

/// <summary>
/// SPARK069 (#756 D6, O7): a Spark application names its store in its registration line only. RavenDB's API anywhere
/// else is an error, except behind D3's seams: a migration (which takes <c>IDocumentStore?</c> and skips itself on another
/// store) and the arguments of the store provider's own call. The fixture declares its own RavenDB types, as the client
/// does, so only the namespace matters.
/// </summary>
public class RavenApiInAppAnalyzerTests
{
    private const string RavenClient = """
        namespace Raven.Client.Documents
        {
            public interface IDocumentStore { Session.IAsyncDocumentSession OpenAsyncSession(); }
            public static class LinqExtensions
            {
                public static System.Threading.Tasks.Task<bool> AnyAsync<T>(this System.Linq.IQueryable<T> query) => null!;
            }
        }
        namespace Raven.Client.Documents.Session
        {
            public interface IAsyncDocumentSession { System.Linq.IQueryable<T> Query<T>(); }
        }
        namespace Raven.Client.Documents.Indexes
        {
            public abstract class AbstractIndexCreationTask { }
        }
        namespace Raven.Client.Documents.Conventions
        {
            public sealed class DocumentConventions { }
        }
        """;

    /// <summary>What the provider and migration packages declare.</summary>
    private const string Spark = """
        using MintPlayer.Spark.Abstractions.Storage;

        namespace MintPlayer.Spark.Migrations
        {
            public interface ISparkMigration { }
        }

        namespace TestApp.Registration
        {
            public sealed class Builder { }
            public sealed class StoreOptions { public object? Conventions { get; set; } }

            public static class Registrations
            {
                [SparkStoreProvider(SparkStoreProviders.RavenDb, SparkStoreCapabilities.None)]
                public static Builder UseRaven(this Builder builder, System.Action<StoreOptions>? configure = null) => builder;
            }
        }
        """;

    private const string App = """
        using System.Threading.Tasks;
        using MintPlayer.Spark;
        using Raven.Client.Documents;
        using Raven.Client.Documents.Session;
        using TestApp.Registration;

        namespace TestApp
        {
            public class AppContext : SparkContext { }

            public class Car { public string? Id { get; set; } }

            public class CarService
            {
                private readonly IAsyncDocumentSession session = null!;
                public Task<bool> AnyAsync() => session.Query<Car>().AnyAsync();
            }

            public class Cars_ByPlate : Raven.Client.Documents.Indexes.AbstractIndexCreationTask { }

            /// <summary>Behind seam (b): a <see cref="IDocumentStore"/> in a migration.</summary>
            public class M_1_Backfill : MintPlayer.Spark.Migrations.ISparkMigration
            {
                private readonly IDocumentStore? raven = null;
                public void Up() => raven?.OpenAsyncSession();
            }

            public static class Program
            {
                // Seam (c): the registration line, arguments included.
                public static void Main()
                    => new Builder().UseRaven(o => o.Conventions = new Raven.Client.Documents.Conventions.DocumentConventions());
            }
        }
        """;

    private const string NeutralApp = """
        using MintPlayer.Spark;

        namespace TestApp
        {
            public class AppContext : SparkContext { }

            public static class Program
            {
                public static void Main() { }
            }
        }
        """;

    private static Task<IReadOnlyList<Diagnostic>> RunAsync(
        IEnumerable<string> sources, OutputKind kind = OutputKind.ConsoleApplication, bool testProject = false)
        => GeneratorHarness.RunAnalyzerAsync(
            "RavenApiInAppAnalyzer",
            sources,
            [typeof(SparkContext), typeof(SparkStoreCapabilities)],
            outputKind: kind,
            globalOptions: testProject ? new Dictionary<string, string> { ["build_property.IsTestProject"] = "true" } : null);

    [Fact]
    public async Task Each_RavenDB_use_outside_the_seams_is_an_error()
    {
        var diagnostics = await RunAsync([RavenClient, Spark, App]);

        diagnostics.Select(d => d.GetMessage()).Should().HaveCount(4)
            .And.Contain(m => m.StartsWith("'IAsyncDocumentSession'"))
            .And.Contain(m => m.StartsWith("'IAsyncDocumentSession.Query'"))
            .And.Contain(m => m.StartsWith("'LinqExtensions.AnyAsync'"))
            .And.Contain(m => m.StartsWith("'AbstractIndexCreationTask'"));
        diagnostics.Should().AllSatisfy(d => d.Id.Should().Be("SPARK069"));
        diagnostics.Should().AllSatisfy(d => d.Severity.Should().Be(DiagnosticSeverity.Error));
    }

    [Fact]
    public async Task A_library_and_a_test_project_are_not_an_application()
    {
        (await RunAsync([RavenClient, Spark, App], OutputKind.DynamicallyLinkedLibrary)).Should().BeEmpty();
        (await RunAsync([RavenClient, Spark, App], testProject: true)).Should().BeEmpty();
    }

    /// <remarks>The fixture's RavenDB client is compiled from source here, and its own code is not the application's.</remarks>
    [Fact]
    public async Task A_store_neutral_application_gets_nothing()
        => (await RunAsync([RavenClient, Spark, NeutralApp])).Should().BeEmpty();
}
