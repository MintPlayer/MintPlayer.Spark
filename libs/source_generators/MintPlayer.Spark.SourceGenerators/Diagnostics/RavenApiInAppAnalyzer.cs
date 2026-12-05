using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Operations;
using System.Collections.Immutable;
using System.Linq;

namespace MintPlayer.Spark.SourceGenerators.Diagnostics;

/// <summary>
/// SPARK069 (#756 D6): a Spark application names its store in one line, its registration, and runs on any store. RavenDB's
/// own API anywhere else in the application ties it to RavenDB, so it is an error (owner, O7).
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item><b>An application</b> is an executable that declares a <c>SparkContext</c> and is not a test project
/// (<c>IsTestProject</c>, which Microsoft.NET.Test.Sdk sets; it builds test projects as executables too). Libraries are
/// out of scope: a feature package declares its store requirement instead (SPARK060).</item>
/// <item><b>RavenDB's API</b> is a type in the <c>Raven</c> namespace or under it, a type that derives from one (a native
/// index on <c>SparkIndexCreationTask</c>), or a member declared on one, extension methods included. It is found where
/// the application uses it (a call, a member, a construction, a cast, a type test, a <c>catch</c>, a type argument) and
/// where it declares it (a field, a property, a signature, a base type).</item>
/// <item><b>The seams</b> (#756 D3) are not reported: a type that implements <c>ISparkMigration</c>, which takes
/// <c>IDocumentStore?</c> and skips itself on another store, and the arguments of a <c>[SparkStoreProvider]</c> call,
/// the registration line.</item>
/// <item>An application not yet ported keeps building with one section per file in its own <c>.editorconfig</c>
/// (<c>dotnet_diagnostic.SPARK069.severity = none</c>), under a comment naming the milestone that ports it. The port
/// deletes the section, so the file lists the work left.</item>
/// </list>
/// It works on the bound operation tree and on declared symbols, as Roslyn's banned-API analyzer does, rather than
/// binding every identifier: that cost 8.8 s on CodeCoverage's build (#756 A8).
/// </remarks>
[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed class RavenApiInAppAnalyzer : DiagnosticAnalyzer
{
    private const string SparkContextName = "MintPlayer.Spark.SparkContext";
    private const string MigrationName = "MintPlayer.Spark.Migrations.ISparkMigration";
    private const string ProviderAttributeName = "MintPlayer.Spark.Abstractions.Storage.SparkStoreProviderAttribute";
    private const string TestProjectProperty = "build_property.IsTestProject";

    internal static readonly DiagnosticDescriptor Rule = new(
        id: "SPARK069",
        title: "RavenDB's API in a Spark application",
        messageFormat: "'{0}' is RavenDB's API. A Spark application names its store only in its registration line: use ISparkSession, ISparkStore or a SparkView, or a migration that takes IDocumentStore? and skips itself on another store.",
        category: "Storage",
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true,
        description: "See docs/guide-relational-stores.md, \"Porting a RavenDB app\", for the store-neutral replacement of each RavenDB construct.");

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => [Rule];

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();
        context.RegisterCompilationStartAction(start =>
        {
            var compilation = start.Compilation;
            if (compilation.Options.OutputKind is not (OutputKind.ConsoleApplication or OutputKind.WindowsApplication))
                return;
            if (start.Options.AnalyzerConfigOptionsProvider.GlobalOptions.TryGetValue(TestProjectProperty, out var test)
                && string.Equals(test, "true", System.StringComparison.OrdinalIgnoreCase))
                return;
            if (compilation.GetTypeByMetadataName(SparkContextName) is not { } sparkContext
                || !DeclaresContext(compilation.Assembly.GlobalNamespace, sparkContext))
                return;

            var seams = new Seams(
                compilation.GetTypeByMetadataName(MigrationName),
                compilation.GetTypeByMetadataName(ProviderAttributeName));

            start.RegisterOperationAction(
                operation => AnalyzeUse(operation, seams),
                OperationKind.Invocation,
                OperationKind.PropertyReference,
                OperationKind.FieldReference,
                OperationKind.EventReference,
                OperationKind.MethodReference,
                OperationKind.ObjectCreation,
                OperationKind.TypeOf,
                OperationKind.Conversion,
                OperationKind.IsType,
                OperationKind.DeclarationPattern,
                OperationKind.TypePattern,
                OperationKind.CatchClause);
            start.RegisterSymbolAction(
                symbol => AnalyzeDeclaration(symbol, seams),
                SymbolKind.NamedType,
                SymbolKind.Field,
                SymbolKind.Property,
                SymbolKind.Method,
                SymbolKind.Event);
        });
    }

    private static bool DeclaresContext(INamespaceSymbol ns, INamedTypeSymbol sparkContext)
    {
        foreach (var type in ns.GetTypeMembers())
            for (var t = type.BaseType; t is not null; t = t.BaseType)
                if (SymbolEqualityComparer.Default.Equals(t, sparkContext))
                    return true;
        return ns.GetNamespaceMembers().Any(child => DeclaresContext(child, sparkContext));
    }

    private sealed class Seams(INamedTypeSymbol? migration, INamedTypeSymbol? providerAttribute)
    {
        /// <summary>
        /// RavenDB's own code compiled from source, or (b) a migration, which takes <c>IDocumentStore?</c> and skips
        /// itself on another store.
        /// </summary>
        public bool Exempt(ISymbol? symbol)
        {
            for (var type = symbol as INamedTypeSymbol ?? symbol?.ContainingType; type is not null; type = type.ContainingType)
            {
                if (InRavenNamespace(type))
                    return true;
                if (migration is not null && type.AllInterfaces.Contains(migration, SymbolEqualityComparer.Default))
                    return true;
            }
            return false;
        }

        /// <summary>(c) The registration line: the arguments of the store provider's own call.</summary>
        public bool InRegistration(IOperation operation)
        {
            if (providerAttribute is null)
                return false;
            for (var current = operation; current.Parent is { } parent; current = parent)
                if (current is IArgumentOperation && parent is IInvocationOperation invocation
                    && (invocation.TargetMethod.ReducedFrom ?? invocation.TargetMethod).GetAttributes()
                        .Any(a => SymbolEqualityComparer.Default.Equals(a.AttributeClass, providerAttribute)))
                    return true;
            return false;
        }
    }

    private static void AnalyzeUse(OperationAnalysisContext context, Seams seams)
    {
        var operation = context.Operation;
        var found = operation switch
        {
            IInvocationOperation invocation => Member(invocation.TargetMethod) ?? TypeArguments(invocation.TargetMethod.TypeArguments),
            IPropertyReferenceOperation property => Member(property.Property),
            IFieldReferenceOperation field => Member(field.Field),
            IEventReferenceOperation @event => Member(@event.Event),
            IMethodReferenceOperation method => Member(method.Method),
            IObjectCreationOperation creation => Type(creation.Type),
            ITypeOfOperation typeOf => Type(typeOf.TypeOperand),
            IConversionOperation { IsImplicit: false } conversion => Type(conversion.Type),
            IIsTypeOperation isType => Type(isType.TypeOperand),
            IDeclarationPatternOperation declaration => Type(declaration.MatchedType),
            ITypePatternOperation typePattern => Type(typePattern.MatchedType),
            ICatchClauseOperation catchClause => Type(catchClause.ExceptionType),
            _ => null,
        };
        if (found is null || seams.Exempt(context.ContainingSymbol) || seams.InRegistration(operation))
            return;

        context.ReportDiagnostic(Diagnostic.Create(Rule, NameLocation(operation.Syntax), found));
    }

    private static void AnalyzeDeclaration(SymbolAnalysisContext context, Seams seams)
    {
        var symbol = context.Symbol;
        if (symbol.IsImplicitlyDeclared || seams.Exempt(symbol))
            return;

        var found = symbol switch
        {
            INamedTypeSymbol type => (type.BaseType is { } baseType ? Type(baseType) : null)
                ?? type.Interfaces.Select(Type).FirstOrDefault(name => name is not null),
            IFieldSymbol field => Type(field.Type),
            IPropertySymbol property => Type(property.Type),
            IEventSymbol @event => Type(@event.Type),
            IMethodSymbol { MethodKind: MethodKind.Ordinary or MethodKind.Constructor or MethodKind.UserDefinedOperator or MethodKind.Conversion } method
                => Type(method.ReturnType) ?? method.Parameters.Select(p => Type(p.Type)).FirstOrDefault(name => name is not null),
            _ => null,
        };
        if (found is null || symbol.Locations.FirstOrDefault(l => l.IsInSource) is not { } location)
            return;

        context.ReportDiagnostic(Diagnostic.Create(Rule, location, found));
    }

    /// <summary>How the message names a member declared on a RavenDB type, or <see langword="null"/>.</summary>
    private static string? Member(ISymbol member)
    {
        var declaring = (member as IMethodSymbol)?.ReducedFrom?.ContainingType ?? member.ContainingType;
        return declaring is not null && InRavenNamespace(declaring) ? $"{declaring.Name}.{member.Name}" : null;
    }

    private static string? TypeArguments(ImmutableArray<ITypeSymbol> arguments)
        => arguments.Select(Type).FirstOrDefault(name => name is not null);

    /// <summary>
    /// How the message names a RavenDB type <paramref name="type"/> is, derives from or takes as a type argument, or
    /// <see langword="null"/>.
    /// </summary>
    private static string? Type(ITypeSymbol? type)
    {
        switch (type)
        {
            case IArrayTypeSymbol array:
                return Type(array.ElementType);
            case INamedTypeSymbol named:
                for (var t = named; t is not null; t = t.BaseType)
                    if (InRavenNamespace(t))
                        return named.Name;
                return TypeArguments(named.TypeArguments);
            default:
                return null;
        }
    }

    private static bool InRavenNamespace(ITypeSymbol type)
    {
        var ns = type.OriginalDefinition.ContainingNamespace;
        if (ns is null || ns.IsGlobalNamespace)
            return false;
        while (!ns.ContainingNamespace.IsGlobalNamespace)
            ns = ns.ContainingNamespace;
        return ns.Name == "Raven";
    }

    /// <summary>The member's name in <c>a.B(…)</c> or <c>a.B</c>, so the squiggle sits on what is RavenDB's.</summary>
    private static Location NameLocation(SyntaxNode syntax) => syntax switch
    {
        InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax access } => access.Name.GetLocation(),
        MemberAccessExpressionSyntax access => access.Name.GetLocation(),
        _ => syntax.GetLocation(),
    };
}
