using MintPlayer.Spark.Abstractions.Authorization;
using DemoApp.Library.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace DemoApp.Actions;

public partial class PersonActions : DefaultPersistentObjectActions<Person>, IBeforeSave<Person>
{
    [Inject] private readonly ISparkSession session;

    public ValueTask OnBeforeSaveAsync(Person entity, SaveContext context)
    {
        if (!string.IsNullOrEmpty(entity.Email))
        {
            entity.Email = entity.Email.Trim().ToLowerInvariant();
        }

        entity.FirstName = entity.FirstName?.Trim() ?? string.Empty;
        entity.LastName = entity.LastName?.Trim() ?? string.Empty;
        return ValueTask.CompletedTask;
    }

    /// <summary>
    /// Custom query: returns people belonging to a specific company.
    /// Source: "Custom.Company_People". Plain LINQ over the collection, so it runs on any store provider.
    /// </summary>
    public IQueryable<Person> Company_People(CustomQueryArgs args)
    {
        args.EnsureParent("Company");
        return session.Query<Person>()
            .Where(p => p.Company == args.Parent!.Id);
    }
}
