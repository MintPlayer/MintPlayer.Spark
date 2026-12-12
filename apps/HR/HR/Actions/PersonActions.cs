using HR.Indexes;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace HR.Actions;

public partial class PersonActions : DefaultPersistentObjectActions<Entities.Person>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkIds ids;

    /// <summary>
    /// Custom query: returns people belonging to a specific company.
    /// <para>
    /// Declared <c>Task&lt;IQueryable&lt;T&gt;&gt;</c>, the type every store's query has. What the method returns is
    /// the store's own queryable, and that is the case the executor has to get right: capabilities are inferred from
    /// the object, so this still gets index projection, includes and search pushdown (#294). Inferring from the
    /// signature would silently downgrade it to an in-memory queryable.
    /// </para>
    /// Source: "Custom.Company_People"
    /// </summary>
    public async Task<IQueryable<VPerson>> Company_People(CustomQueryArgs args)
    {
        args.EnsureParent("Company");
        var company = ids.Parse<Entities.Company>(args.Parent!.Id!);
        return await Task.FromResult(session.Query<VPerson, People_Overview_View>()
            .Where(p => p.Company == company));
    }
}
