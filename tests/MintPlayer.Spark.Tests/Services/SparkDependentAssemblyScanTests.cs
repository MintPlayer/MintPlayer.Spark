using System.Reflection;
using System.Runtime.Loader;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// The type scans for custom actions, actions classes and lookup references read only the assemblies built on Spark
/// (#701 Spike D). They used to call <c>GetTypes()</c> on every loaded assembly. That loaded every type of the runtime,
/// ASP.NET Core and RavenDB's client at startup, and it was the largest piece of Spark's own cold start.
/// </summary>
public class SparkDependentAssemblyScanTests
{
    [Fact]
    public void An_assembly_that_reaches_Spark_only_through_a_library_still_counts()
    {
        var suffix = Guid.NewGuid().ToString("N");
        var libraryName = "ScanLibrary" + suffix;
        var library = Compile(libraryName,
            $"namespace ScanLibrary{suffix} {{ public class Base {{ public MintPlayer.Spark.Abstractions.TranslatedString? Label; }} }}",
            MetadataReference.CreateFromFile(typeof(TranslatedString).Assembly.Location));
        var app = Compile("ScanApp" + suffix,
            $"namespace ScanApp{suffix} {{ public class Derived : ScanLibrary{suffix}.Base {{ }} }}",
            MetadataReference.CreateFromImage(library),
            MetadataReference.CreateFromFile(typeof(TranslatedString).Assembly.Location));
        var plain = Compile("ScanPlain" + suffix, $"namespace ScanPlain{suffix} {{ public class Thing {{ }} }}");

        Assembly? OnResolving(AssemblyLoadContext context, AssemblyName name)
            => name.Name == libraryName ? context.LoadFromStream(new MemoryStream(library)) : null;
        AssemblyLoadContext.Default.Resolving += OnResolving;
        try
        {
            var appAssembly = AssemblyLoadContext.Default.LoadFromStream(new MemoryStream(app));
            AssemblyLoadContext.Default.LoadFromStream(new MemoryStream(plain));
            appAssembly.GetReferencedAssemblies().Select(r => r.Name).Should().NotContain(typeof(TranslatedString).Assembly.GetName().Name,
                "because the app must reach Spark only through the library for this test to mean anything");

            var names = SparkAssemblies.DependingOnSpark().Select(a => a.GetName().Name).ToList();

            names.Should().Contain("ScanApp" + suffix);
            names.Should().Contain(libraryName);
            names.Should().Contain(typeof(ActionsResolver).Assembly.GetName().Name);
            names.Should().NotContain("ScanPlain" + suffix);
            names.Should().NotContain(typeof(object).Assembly.GetName().Name);
            names.Should().NotContain(typeof(FactAttribute).Assembly.GetName().Name);
            names.Should().NotContain(typeof(Raven.Client.Documents.IDocumentStore).Assembly.GetName().Name);
        }
        finally
        {
            AssemblyLoadContext.Default.Resolving -= OnResolving;
        }
    }

    [Fact]
    public void An_actions_class_in_an_assembly_that_does_not_reference_Spark_is_not_a_match()
    {
        var suffix = Guid.NewGuid().ToString("N");
        var spark = AssemblyLoadContext.Default.LoadFromStream(new MemoryStream(Compile("ActionsSpark" + suffix,
            $"namespace ActionsSpark{suffix} {{ public class Thing{suffix} {{ }} public class Thing{suffix}Actions {{ public MintPlayer.Spark.Abstractions.TranslatedString? Label; }} }}",
            MetadataReference.CreateFromFile(typeof(TranslatedString).Assembly.Location))));
        AssemblyLoadContext.Default.LoadFromStream(new MemoryStream(Compile("ActionsPlain" + suffix,
            $"namespace ActionsPlain{suffix} {{ public class Thing{suffix}Actions {{ }} }}")));

        var found = ActionsResolver.FindActionsTypeFor(spark.GetType($"ActionsSpark{suffix}.Thing{suffix}")!);

        found.Should().Be(spark.GetType($"ActionsSpark{suffix}.Thing{suffix}Actions"),
            "a class in an assembly that knows nothing of Spark cannot be an actions class, so it does not make the name ambiguous");
    }

    private static byte[] Compile(string name, string source, params MetadataReference[] references)
    {
        var compilation = CSharpCompilation.Create(name, [CSharpSyntaxTree.ParseText(source)],
            [MetadataReference.CreateFromFile(typeof(object).Assembly.Location),
             MetadataReference.CreateFromFile(Path.Combine(Path.GetDirectoryName(typeof(object).Assembly.Location)!, "System.Runtime.dll")),
             .. references],
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, nullableContextOptions: NullableContextOptions.Enable));
        using var dll = new MemoryStream();
        var emitted = compilation.Emit(dll);
        emitted.Success.Should().BeTrue(string.Join(Environment.NewLine, emitted.Diagnostics.Where(d => d.Severity == DiagnosticSeverity.Error)));
        return dll.ToArray();
    }
}
