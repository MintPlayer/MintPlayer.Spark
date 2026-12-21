using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.Relational.Model;
using MintPlayer.Spark.Relational.Storage;
using MintPlayer.Spark.Relational.Tests.Storage;

namespace MintPlayer.Spark.Relational.Tests.Schema;

/// <summary>
/// Which stores share an EF model: those whose models are made of the same parts. No server is needed, since building a
/// model and rendering its views opens no connection.
/// </summary>
public class SparkModelIdentityTests
{
    private static readonly Type[] People = [typeof(VwPerson), typeof(VwCompany), typeof(VwSkill)];
    private static readonly Guid FirstNameId = Guid.NewGuid();

    private static RelationalSparkStore Store(
        IEnumerable<Type>? types = null, SparkIdKind kind = SparkIdKind.Guid, ISparkView? view = null, Guid? firstName = null,
        SparkRelationalDialect? dialect = null, Action<ModelBuilder>? configureModel = null, Action<DbContextOptionsBuilder>? configureContext = null)
    {
        dialect ??= new PostgreSqlSparkDialect();
        var model = SparkRelationalModel.Build(types ?? People, _ => kind, [view ?? new VwPeopleWithCompany()]);
        var attribute = firstName ?? FirstNameId;
        return new RelationalSparkStore(
            new SparkContextSetup(model, dialect, configureModel is null ? [] : [configureModel],
                (type, property) => type == typeof(VwPerson) && property == nameof(VwPerson.FirstName) ? attribute : null),
            dialect is SqlServerSparkDialect ? "Server=nowhere;Database=" + Guid.NewGuid() : "Host=nowhere;Database=" + Guid.NewGuid(),
            configureContext);
    }

    private static (IModel Runtime, IModel DesignTime) Models(RelationalSparkStore store)
    {
        using var context = store.NewContext();
        return (context.Model, context.GetService<IDesignTimeModel>().Model);
    }

    [Fact]
    public void Two_stores_with_the_same_model_share_the_EF_model_and_the_views_SQL()
    {
        var (one, two) = (Store(), Store());

        Models(two).Runtime.Should().BeSameAs(Models(one).Runtime);
        Models(two).DesignTime.Should().BeSameAs(Models(one).DesignTime);
        two.Setup.RenderedViews.Should().BeSameAs(one.Setup.RenderedViews);
        one.Setup.RenderedViews!.ContainsKey(nameof(VwPeopleWithCompany)).Should().BeTrue();
    }

    /// <summary>
    /// A base class that is not stored: its lists of plain objects are columns of each derived type's table, not relations
    /// that EF's conventions make of them (and refuse, when the object has no key).
    /// </summary>
    [Fact]
    public void What_an_unstored_base_class_declares_is_mapped_on_each_derived_types_table()
    {
        foreach (var dialect in new SparkRelationalDialect[] { new PostgreSqlSparkDialect(), new SqlServerSparkDialect() })
        {
            var model = Models(Store(types: [.. People, typeof(RelSkill), typeof(RelPlan), typeof(RelReport)], dialect: dialect)).Runtime;

            model.FindEntityType(typeof(RelSheet)).Should().BeNull();
            model.FindEntityType(typeof(RelFrame)).Should().BeNull();
            foreach (var type in new[] { typeof(RelPlan), typeof(RelReport) })
            {
                var entity = model.FindEntityType(type)!;
                string[] columns = [nameof(RelSheet.Name), nameof(RelSheet.Frames), nameof(RelSheet.Address), nameof(RelSheet.Heading)];
                columns.Where(c => entity.FindProperty(c) is null).Should().BeEmpty();
                entity.GetNavigations().Select(n => n.Name).Should().Equal(nameof(RelSheet.Parts));
            }
        }
    }

    [Fact]
    public void A_store_whose_model_differs_in_any_part_has_an_EF_model_of_its_own()
    {
        var plain = Models(Store()).Runtime;

        Models(Store(types: [.. People, typeof(VwElsewhere)])).Runtime.Should().NotBeSameAs(plain);
        Models(Store(kind: SparkIdKind.Integer)).Runtime.Should().NotBeSameAs(plain);
        // The same name and row type, with another definition.
        Models(Store(view: new VwPeopleWithCompanyV2())).Runtime.Should().NotBeSameAs(plain);
        Models(Store(firstName: Guid.NewGuid())).Runtime.Should().NotBeSameAs(plain);
        Models(Store(dialect: new SqlServerSparkDialect())).Runtime.Should().NotBeSameAs(plain);
    }

    [Fact]
    public void A_hook_of_the_app_cannot_be_compared_so_its_store_shares_no_model()
    {
        Action<ModelBuilder> hook = model => model.Entity(typeof(VwPerson)).ToTable("Renamed");

        var (one, two) = (Store(configureModel: hook), Store(configureModel: hook));

        Models(one).Runtime.Should().NotBeSameAs(Models(two).Runtime);
        Models(one).Runtime.Should().NotBeSameAs(Models(Store()).Runtime);
        Models(one).Runtime.FindEntityType(typeof(VwPerson))!.GetTableName().Should().Be("Renamed");
    }

    [Fact]
    public void A_store_with_context_options_of_its_own_renders_its_own_views()
    {
        var plain = Store();

        var configured = Store(configureContext: options => options.EnableSensitiveDataLogging());

        configured.Setup.RenderedViews.Should().NotBeSameAs(plain.Setup.RenderedViews);
        Store().Setup.RenderedViews.Should().BeSameAs(plain.Setup.RenderedViews);
    }

    [Fact]
    public void Revisions_stay_the_stores_own()
    {
        var (one, two) = (Store(), Store());

        one.Setup.Revisions["People"] = new(Enabled: true, null, null, false);

        two.Setup.RevisionsOf("People").Should().BeNull();
    }
}
