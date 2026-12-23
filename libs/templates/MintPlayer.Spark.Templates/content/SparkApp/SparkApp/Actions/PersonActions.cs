using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;
using SparkApp.Library.Entities;

namespace SparkApp.Actions;

/// <summary>
/// Person's actions: lifecycle hooks (OnBeforeSaveAsync, OnAfterDeleteAsync, …) and custom actions go here. Which persons a
/// caller reaches is in Security/AppAccessRules.cs.
/// </summary>
public class PersonActions : DefaultPersistentObjectActions<Person>
{
    public PersonActions(IEntityMapper entityMapper) : base(entityMapper) { }
}
