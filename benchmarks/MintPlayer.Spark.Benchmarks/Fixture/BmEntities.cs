using System.Drawing;

namespace MintPlayer.Spark.Benchmarks.Fixture;

// Fixture names start with "Bm": ActionsResolver matches actions classes by simple name across every loaded assembly.
// The model in App_Data/Model is written from these types by --spark-synchronize-model (see README.md), never by hand.

public enum BmStatus
{
    Draft,
    Open,
    Shipped,
    Closed,
}

public class BmCustomer
{
    public string? Id { get; set; }
    public string Name { get; set; } = "";
}

/// <summary>A keyed AsDetail row: a value object, as an application declares one, so the generator registers its key.</summary>
[ValueObject]
public partial class BmLine
{
    [ValueKey]
    public string Id { get; set; } = "";
    public string Product { get; set; } = "";
    public int Quantity { get; set; }
    public decimal Price { get; set; }
}

/// <summary>A single embedded AsDetail object, which embeds another one: AsDetail two levels deep.</summary>
public class BmAddress
{
    public string Street { get; set; } = "";
    public string City { get; set; } = "";
    public string PostalCode { get; set; } = "";
    public BmCoordinates? Location { get; set; }
}

/// <summary>The second AsDetail level.</summary>
public class BmCoordinates
{
    public double Latitude { get; set; }
    public double Longitude { get; set; }
}

/// <summary>
/// One property per mapping branch the hot path takes: strings, the numeric kinds, a boolean, the date kinds, an enum,
/// a color, an <c>Id&lt;T&gt;</c> reference, a list of them, an AsDetail collection of value objects and a single AsDetail
/// object with one nested inside it.
/// </summary>
public class BmOrder
{
    public string? Id { get; set; }
    public string Number { get; set; } = "";
    public string Description { get; set; } = "";
    public int Priority { get; set; }
    public long Weight { get; set; }
    public decimal Total { get; set; }
    public double Discount { get; set; }
    public bool Paid { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateOnly DueDate { get; set; }
    public BmStatus Status { get; set; }
    public Color? Accent { get; set; }

    [Reference(typeof(BmCustomer))]
    public Id<BmCustomer>? Customer { get; set; }

    [Reference(typeof(BmCustomer))]
    public List<Id<BmCustomer>> Watchers { get; set; } = [];

    public List<BmLine> Lines { get; set; } = [];
    public BmAddress? ShippingAddress { get; set; }
}

public sealed partial class BmContext : SparkContext
{
    public IQueryable<BmOrder> Orders => Session.Query<BmOrder>();
    public IQueryable<BmCustomer> Customers => Session.Query<BmCustomer>();
}

public class BmOrderActions(IEntityMapper mapper) : DefaultPersistentObjectActions<BmOrder>(mapper), ISparkOwnsRowSecurity
{
    public string RowSecurityRationale => "Benchmark fixture: every row is visible.";
}

public class BmCustomerActions(IEntityMapper mapper) : DefaultPersistentObjectActions<BmCustomer>(mapper), ISparkOwnsRowSecurity
{
    public string RowSecurityRationale => "Benchmark fixture: every row is visible.";
}

public class BmLineActions(IEntityMapper mapper) : DefaultPersistentObjectActions<BmLine>(mapper), ISparkOwnsRowSecurity
{
    public string RowSecurityRationale => "Benchmark fixture: every row is visible.";
}

public class BmAddressActions(IEntityMapper mapper) : DefaultPersistentObjectActions<BmAddress>(mapper), ISparkOwnsRowSecurity
{
    public string RowSecurityRationale => "Benchmark fixture: every row is visible.";
}

public class BmCoordinatesActions(IEntityMapper mapper) : DefaultPersistentObjectActions<BmCoordinates>(mapper), ISparkOwnsRowSecurity
{
    public string RowSecurityRationale => "Benchmark fixture: every row is visible.";
}
