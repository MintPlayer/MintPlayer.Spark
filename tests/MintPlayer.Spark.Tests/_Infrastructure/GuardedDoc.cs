using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;
using Raven.Client.Documents;
using Raven.Client.Documents.Linq;

[assembly: SparkLibraryAccessRules(typeof(MintPlayer.Spark.Tests._Infrastructure.GuardedRules))]

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>
/// Shared test entity whose access rule (<see cref="GuardedRules"/>) judges <see cref="IsVisible"/> per row. Lets two unrelated
/// test classes exercise the row checks (DatabaseAccess + Execute.cs parent-fetch gate).
/// </summary>
public class GuardedDoc
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool IsVisible { get; set; }
}

public class GuardedDocActions : DefaultPersistentObjectActions<GuardedDoc>
{
    public GuardedDocActions(IEntityMapper entityMapper) : base(entityMapper) { }

    /// <summary>
    /// A parent-scoped sub-query source, for tests whose subject is the parent gate.
    /// <para>
    /// It exists because a <c>Database.*</c> source may no longer be used as a sub-query: that
    /// branch reads a SparkContext property and cannot express "belonging to this parent", so
    /// serving it would list the whole collection under one parent's page. Scoping a sub-query is
    /// what an actions method is for, and this is the smallest honest one.
    /// </para>
    /// </summary>
    public IEnumerable<GuardedDoc> ChildrenOf(CustomQueryArgs args)
    {
        // The parent must actually arrive — routing a sub-query through an actions method is only
        // worth anything if the method can see what it is scoping to. Tests using this source are
        // about the parent GATE rather than the rows, so the scoped set is deliberately empty.
        ArgumentNullException.ThrowIfNull(args.Parent);
        return [];
    }
}

/// <summary>
/// A natural-id entity (id derived from <see cref="Code"/>) with no row rule. Used to exercise the
/// create-collision gate (security sweep H2): a second "create" replaying an existing Code must be
/// treated as an edit, not a silent overwrite under the New right.
/// </summary>
public class GuardedCoded : IHasNaturalId
{
    public string? Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Payload { get; set; } = string.Empty;

    public static string GetId(string code) => $"GuardedCodeds/{code.ToUpperInvariant()}";
    string IHasNaturalId.GetId() => GetId(Code);
}

public class GuardedCodedActions : DefaultPersistentObjectActions<GuardedCoded>
{
    public GuardedCodedActions(IEntityMapper entityMapper) : base(entityMapper) { }
}

/// <summary>
/// A row-scoped entity whose rule is an EXPRESSION rather than a per-row check.
/// <para>
/// The distinction is the point. <see cref="GuardedDoc"/> covers the per-row check;
/// nothing covered an expression on the write paths, so edit and delete of a row the
/// filter hides went untested — and those are precisely the paths a query-level filter would fail
/// to guard if someone ever moved row scoping into <c>OnQueryAsync</c>.
/// </para>
/// </summary>
public class FilteredDoc
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Owner { get; set; } = string.Empty;
}

public class FilteredDocActions : DefaultPersistentObjectActions<FilteredDoc>
{
    public FilteredDocActions(IEntityMapper entityMapper) : base(entityMapper) { }
}

public static class FilteredDocModel
{
    public static EntityTypeFile For(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "FilteredDoc",
            ClrType = typeof(FilteredDoc).FullName!,
            Breadcrumb = "{Name}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Name", DataType = "string" },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Owner", DataType = "string" },
            ],
        }
    };
}

public class GuardedContext : SparkContext
{
    public IQueryable<GuardedDoc> Docs => Session.Query<GuardedDoc>();
    public IQueryable<GuardedCoded> Codeds => Session.Query<GuardedCoded>();
    public IQueryable<FilteredDoc> FilteredDocs => Session.Query<FilteredDoc>();
}

public static class GuardedDocModel
{
    public static EntityTypeFile For(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "GuardedDoc",
            ClrType = typeof(GuardedDoc).FullName!,
            Breadcrumb = "{Name}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Name", DataType = "string" },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "IsVisible", DataType = "bool" },
            ],
        }
    };
}

public static class GuardedCodedModel
{
    public static EntityTypeFile For(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "GuardedCoded",
            ClrType = typeof(GuardedCoded).FullName!,
            Breadcrumb = "{Code}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Code", DataType = "string" },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Payload", DataType = "string" },
            ],
        }
    };
}

/// <summary>The rules of the shared guarded entities, which every host in this assembly has.</summary>
public sealed class GuardedRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.For<GuardedDoc>().Using("Visible documents")
            .Check<GuardedRules>("Judged after the database answered, on purpose: the subject is that path.", (_, rows, _, _) =>
                ValueTask.FromResult<IReadOnlyCollection<GuardedDoc>>([.. rows.Where(row => row.IsVisible)]));

        // Allows creation and reading, denies Edit: a natural-id create-collision that the framework re-routes through the
        // Edit path is observably refused (security sweep H2).
        rules.For<GuardedCoded>().Using("Never edited")
            .Read((row, _) => true)
            .WriteAsRead()
            .Edit((row, _) => false);

        // Rows belong to alice, as an expression that the database applies.
        rules.For<FilteredDoc>().Using("Alice's documents")
            .Read((row, _) => row.Owner == "alice")
            .WriteAsRead();
    }
}
