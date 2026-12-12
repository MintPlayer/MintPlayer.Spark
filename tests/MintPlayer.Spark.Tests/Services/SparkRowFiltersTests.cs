using System.Linq.Expressions;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// #756 M8i: an app's predicate over an entity, applied to a view's rows. The rows carry the entity's members by name, so
/// the predicate is rebound member by member, as row security rebinds a rule onto an index projection.
/// </summary>
public class SparkRowFiltersTests
{
    public class Thing
    {
        public string? Id { get; set; }
        public string OwnerKey { get; set; } = string.Empty;
        public bool IsPrivate { get; set; }
        public int Secret { get; set; }
    }

    public class VThing
    {
        public string? Id { get; set; }
        public string OwnerKey { get; set; } = string.Empty;
        public bool IsPrivate { get; set; }
    }

    [Fact]
    public void A_predicate_over_the_entity_filters_rows_by_the_same_members()
    {
        string[] allowed = ["github:a"];
        Expression<Func<Thing, bool>> visible = t => !t.IsPrivate || allowed.Contains(t.OwnerKey);

        var onRows = visible.ForRows<VThing>().Compile();

        VThing[] rows =
        [
            new() { Id = "public", OwnerKey = "github:b" },
            new() { Id = "own", OwnerKey = "github:a", IsPrivate = true },
            new() { Id = "hidden", OwnerKey = "github:b", IsPrivate = true },
        ];
        rows.Where(onRows).Select(r => r.Id).Should().Equal("public", "own");
    }

    [Fact]
    public void A_member_the_rows_lack_is_refused()
    {
        Expression<Func<Thing, bool>> secret = t => t.Secret > 0;

        var act = () => secret.ForRows<VThing>();

        act.Should().Throw<ArgumentException>().WithMessage("*VThing*");
    }
}
