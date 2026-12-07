using System.Text.Json;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;
using HttpJsonOptions = Microsoft.AspNetCore.Http.Json.JsonOptions;

namespace MintPlayer.Spark.Tests.Serialization;

/// <summary>
/// The read guard of docs/stj_source_generation_PRD.md (S2, D6): what a client posts on a save is what it loaded, so a
/// persistent object Spark wrote must read back, through the attribute converter's reader, to the same bytes. The options
/// are the host's: ASP.NET Core's defaults with Spark's presentation net, as <c>AddSpark</c> configures them.
/// </summary>
public class PersistentObjectWireRoundTripTests
{
    private static readonly Guid OrderType = Guid.Parse("11111111-2222-3333-4444-555555555555");
    private static readonly Guid LineType = Guid.Parse("66666666-7777-8888-9999-000000000000");
    private static readonly Guid Group = Guid.Parse("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");

    private static JsonSerializerOptions Host()
    {
        var options = new HttpJsonOptions().SerializerOptions;
        SparkPresentation.Install(options);
        return options;
    }

    [Fact]
    public void A_persistent_object_reads_back_to_the_same_bytes()
    {
        var written = Serialize(Order());

        var read = JsonSerializer.Deserialize<PersistentObject>(written, Host())!;

        Serialize(read).Should().Be(written);
        read.Attributes.Should().HaveCount(Order().Attributes.Count);
    }

    /// <summary>
    /// A request body is read from a stream (<c>ReadFromJsonAsync</c>, MVC's formatter, the client's responses), so a
    /// converter's reader is not on its final block even though it holds the whole value. A small buffer forces that.
    /// </summary>
    [Fact]
    public async Task A_persistent_object_read_from_a_stream_reads_back_to_the_same_bytes()
    {
        var written = Serialize(Order());
        var streaming = new JsonSerializerOptions(Host()) { DefaultBufferSize = 16 };
        using var body = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(written));

        var read = (await JsonSerializer.DeserializeAsync<PersistentObject>(body, streaming))!;

        Serialize(read).Should().Be(written);
    }

    [Fact]
    public void An_AsDetail_attribute_reads_back_as_nested_objects()
    {
        var read = JsonSerializer.Deserialize<PersistentObject>(Serialize(Order()), Host())!;

        var lines = read.Attributes.Single(a => a.Name == "Lines").Should().BeOfType<PersistentObjectAttributeAsDetail>().Which;
        lines.Objects.Should().HaveCount(2);
        lines.Objects![1].Attributes.Single(a => a.Name == "Quantity").Value.Should().BeOfType<JsonElement>()
            .Which.GetInt32().Should().Be(3);
        var address = read.Attributes.Single(a => a.Name == "Address").Should().BeOfType<PersistentObjectAttributeAsDetail>().Which;
        address.Object!.Attributes.Single(a => a.Name == "City").Value.Should().BeOfType<JsonElement>()
            .Which.GetString().Should().Be("Ghent");
    }

    private static string Serialize<T>(T value) => JsonSerializer.Serialize(value, Host());

    /// <summary>An order with every data type the models use (PRD F5), a reference, two AsDetail shapes and a file.</summary>
    private static PersistentObject Order() => new()
    {
        Id = "orders/1",
        Name = "Order",
        ObjectTypeId = OrderType,
        Breadcrumb = "Order 1",
        Etag = "\"etag-1\"",
        Attributes =
        [
            Attribute("Number", "string", "SO-0001"),
            Attribute("Notes", "MultiLineString", "First line\nSecond line \"quoted\" <b>é</b>"),
            Attribute("Quantity", "number", 42),
            Attribute("Weight", "number", 12.75d),
            Attribute("Total", "decimal", 1234.5600m),
            Attribute("Paid", "boolean", true),
            Attribute("OrderedAt", "datetime", new DateTimeOffset(2026, 12, 7, 9, 30, 15, TimeSpan.FromHours(1))),
            Attribute("ShipOn", "date", new DateOnly(2026, 12, 24)),
            Attribute("Colour", "color", "#336699"),
            Attribute("Status", "string", "Confirmed"),
            Attribute("Title", "TranslatedString", TranslatedString.Create("Order", "Commande", "Bestelling")),
            new PersistentObjectAttribute
            {
                Name = "Customer",
                DataType = "Reference",
                Query = "GetCustomers",
                Value = "customers/7",
                Breadcrumb = "Ada Lovelace",
                Breadcrumbs = new() { ["customers/7"] = "Ada Lovelace" },
                CanAddNewReference = true,
                Group = Group,
            },
            Attribute("Tags", "Reference", new List<string> { "tags/1", "tags/2" }),
            Attribute("Invoice", "BinaryFile", new SparkFile
            {
                FileId = "files/1",
                FileName = "invoice.pdf",
                ContentType = "application/pdf",
                Length = 2048,
                Sha256 = "abc",
                UploadedAt = new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.Zero),
            }),
            new PersistentObjectAttributeAsDetail
            {
                Name = "Lines",
                DataType = "AsDetail",
                IsArray = true,
                AsDetailType = "Line",
                Objects = [Line(1, 2), Line(2, 3)],
            },
            new PersistentObjectAttributeAsDetail
            {
                Name = "Address",
                DataType = "AsDetail",
                AsDetailType = "Address",
                Object = new PersistentObject
                {
                    Name = "Address",
                    ObjectTypeId = LineType,
                    Attributes = [Attribute("Street", "string", "Main street 1"), Attribute("City", "string", "Ghent")],
                },
            },
            Attribute("Empty", "string", null),
        ],
    };

    private static PersistentObject Line(int number, int quantity) => new()
    {
        Id = $"orders/1/lines/{number}",
        Name = "Line",
        ObjectTypeId = LineType,
        Attributes = [Attribute("Product", "string", $"Product {number}"), Attribute("Quantity", "number", quantity)],
    };

    private static PersistentObjectAttribute Attribute(string name, string dataType, object? value) => new()
    {
        Name = name,
        Label = TranslatedString.Create(name, $"{name} (fr)"),
        DataType = dataType,
        Value = value,
        IsRequired = name == "Number",
        Order = name.Length,
        Rules = name == "Quantity" ? [new ValidationRule { Type = "range", Min = 1, Max = 99 }] : [],
    };
}
