using System.Drawing;

namespace MintPlayer.Spark.Benchmarks.Fixture;

/// <summary>
/// Deterministic fixture rows: the same index gives the same order, run after run. Ids carry their collection's own
/// prefix, because a reference id is checked against the referenced collection (#609).
/// </summary>
public static class BmData
{
    public const int Customers = 20;

    /// <summary>
    /// Orders seeded for the whole-request scenarios: exactly one page. The in-memory provider never pages in the store
    /// (<c>InMemorySparkQueryProvider.IsStoreQuery</c> is false), so it deserializes and maps every row of the collection
    /// and cuts the page afterwards. RavenDB and the relational stores page in the database when no per-row filter
    /// remains (<c>QueryExecutor</c>, paging pushdown #431 M14). One page seeded keeps the in-memory host doing the work
    /// a real store's host does, so the request is not dominated by rows a real store would never have sent.
    /// </summary>
    public const int RequestOrders = 50;

    private static readonly Color[] Accents = [Color.FromArgb(0x1F, 0x77, 0xB4), Color.FromArgb(0xFF, 0x7F, 0x0E), Color.FromArgb(0x2C, 0xA0, 0x2C)];

    public static string OrderId(int i) => $"bmorders/{i}";

    public static string CustomerId(int i) => $"bmcustomers/{i}";

    public static BmCustomer Customer(int i) => new()
    {
        Id = CustomerId(i),
        Name = $"Customer {i}",
    };

    public static BmOrder Order(int i) => new()
    {
        Id = OrderId(i),
        Number = $"ORD-{i:D6}",
        Description = $"Order {i}: three lines, shipped to the customer's main address.",
        Priority = i % 5,
        Weight = 1_000L + i,
        Total = 99.95m + i,
        Discount = (i % 10) / 100d,
        Paid = i % 2 == 0,
        CreatedAt = new DateTime(2026, 1, 1, 8, 0, 0, DateTimeKind.Utc).AddHours(i),
        DueDate = new DateOnly(2026, 2, 1).AddDays(i % 28),
        Status = (BmStatus)(i % 4),
        Accent = Accents[i % Accents.Length],
        Customer = CustomerRef(1 + i % Customers),
        Watchers =
        [
            CustomerRef(1 + (i + 1) % Customers),
            CustomerRef(1 + (i + 2) % Customers),
        ],
        Lines =
        [
            Line(i, 1),
            Line(i, 2),
            Line(i, 3),
        ],
        ShippingAddress = new BmAddress
        {
            Street = $"Main Street {i}",
            City = "Antwerp",
            PostalCode = "2000",
            Location = new BmCoordinates
            {
                Latitude = 51.2194 + i / 10_000d,
                Longitude = 4.4025 + i / 10_000d,
            },
        },
    };

    private static Id<BmCustomer> CustomerRef(int i) => Id<BmCustomer>.FromTrusted(CustomerId(i));

    private static BmLine Line(int order, int n) => new()
    {
        Id = $"{order}-{n}",
        Product = $"Product {n}",
        Quantity = n,
        Price = 10m * n,
    };
}
