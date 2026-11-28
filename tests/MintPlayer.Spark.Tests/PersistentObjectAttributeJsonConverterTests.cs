using System.Buffers;
using System.Text;
using System.Text.Json;
using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Spark.Tests;

/// <summary>
/// <see cref="PersistentObjectAttributeJsonConverter"/> binds every attribute of every PersistentObject the server reads
/// and writes, and the HTTP options use the camelCase policy. Converting the 21 field names through that policy on every
/// property allocated half of a save request (#701, PRD finding F5).
/// </summary>
public class PersistentObjectAttributeJsonConverterTests
{
    private static readonly JsonSerializerOptions CamelCase = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private static readonly JsonSerializerOptions CamelCaseIgnoringCase = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private static readonly JsonSerializerOptions NoPolicy = new();

    private const string CamelCaseJson = """
        {"id":"orders/1","name":"Total","value":12,"dataType":"Decimal","isArray":false,"isRequired":true,"isReadOnly":true,
         "isValueChanged":true,"order":3,"query":"q1","breadcrumb":"b","breadcrumbs":{"orders/1":"One"},"rules":[],
         "group":null,"renderer":"r","rendererOptions":null,"options":null,"canAddNewReference":true,"unknown":1}
        """;

    private const string PascalCaseJson = """
        {"Id":"orders/1","Name":"Total","Value":12,"DataType":"Decimal","IsArray":false,"IsRequired":true,"IsReadOnly":true,
         "IsValueChanged":true,"Order":3,"Query":"q1","Breadcrumb":"b","Breadcrumbs":{"orders/1":"One"},"Rules":[],
         "Group":null,"Renderer":"r","RendererOptions":null,"Options":null,"CanAddNewReference":true,"Unknown":1}
        """;

    [Theory]
    [InlineData(CamelCaseJson, "camel")]
    [InlineData(PascalCaseJson, "camel")]
    [InlineData(CamelCaseJson, "camel, ignoring case")]
    [InlineData(PascalCaseJson, "none")]
    [InlineData(CamelCaseJson, "none")]
    public void Binds_the_fields_whatever_the_casing_and_the_policy(string json, string options)
    {
        var attribute = JsonSerializer.Deserialize<PersistentObjectAttribute>(json, OptionsNamed(options))!;

        attribute.Should().BeOfType<PersistentObjectAttribute>();
        attribute.Id.Should().Be("orders/1");
        attribute.Name.Should().Be("Total");
        attribute.DataType.Should().Be("Decimal");
        attribute.IsRequired.Should().BeTrue();
        attribute.IsReadOnly.Should().BeTrue();
        attribute.IsValueChanged.Should().BeTrue();
        attribute.Order.Should().Be(3);
        attribute.Query.Should().Be("q1");
        attribute.Breadcrumb.Should().Be("b");
        attribute.Breadcrumbs!["orders/1"].Should().Be("One");
        attribute.Renderer.Should().Be("r");
        attribute.CanAddNewReference.Should().BeTrue();
        ((JsonElement)attribute.Value!).GetInt32().Should().Be(12);
    }

    [Fact]
    public void An_AsDetail_attribute_binds_its_nested_objects()
    {
        const string json = """
            {"name":"Lines","dataType":"AsDetail","isArray":true,
             "objects":[{"name":"Line","objectTypeId":"11111111-2222-3333-4444-555555555555","attributes":[{"name":"Qty","value":2}]}]}
            """;

        var attribute = JsonSerializer.Deserialize<PersistentObjectAttribute>(json, CamelCase);

        var asDetail = attribute.Should().BeOfType<PersistentObjectAttributeAsDetail>().Which;
        asDetail.Name.Should().Be("Lines");
        asDetail.IsArray.Should().BeTrue();
        asDetail.Objects.Should().ContainSingle().Which.Attributes.Should().ContainSingle().Which.Name.Should().Be("Qty");
    }

    [Theory]
    [InlineData("camel", "dataType", "DataType")]
    [InlineData("none", "DataType", "dataType")]
    public void Writes_the_field_names_through_the_policy(string options, string expected, string unexpected)
    {
        var json = JsonSerializer.Serialize(Sample(), OptionsNamed(options));

        json.Should().Contain($"\"{expected}\":\"Decimal\"").And.NotContain($"\"{unexpected}\"");
        json.Should().Contain(options == "camel" ? "\"canAddNewReference\":true" : "\"CanAddNewReference\":true");
    }

    [Fact]
    public void Reading_with_the_camelCase_policy_allocates_no_more_than_reading_without_one()
    {
        // The two payloads have the same names in another casing, so everything but the name resolution is equal.
        var camel = Encoding.UTF8.GetBytes(CamelCaseJson);
        var pascal = Encoding.UTF8.GetBytes(PascalCaseJson);

        var withoutPolicy = AllocatedBy(() => JsonSerializer.Deserialize<PersistentObjectAttribute>(pascal, NoPolicy));
        var withPolicy = AllocatedBy(() => JsonSerializer.Deserialize<PersistentObjectAttribute>(camel, CamelCase));

        withPolicy.Should().BeLessThanOrEqualTo(withoutPolicy, "the policy's names are the same for every attribute");
    }

    [Fact]
    public void Writing_with_the_camelCase_policy_allocates_no_more_than_writing_without_one()
    {
        var attribute = Sample();
        var buffer = new ArrayBufferWriter<byte>(4096);
        using var writer = new Utf8JsonWriter(buffer);

        var withoutPolicy = AllocatedBy(() => Write(writer, buffer, attribute, NoPolicy));
        var withPolicy = AllocatedBy(() => Write(writer, buffer, attribute, CamelCase));

        withPolicy.Should().BeLessThanOrEqualTo(withoutPolicy, "the policy's names are the same for every attribute");
    }

    private static void Write(Utf8JsonWriter writer, ArrayBufferWriter<byte> buffer, PersistentObjectAttribute attribute, JsonSerializerOptions options)
    {
        JsonSerializer.Serialize(writer, attribute, options);
        writer.Flush();
        writer.Reset();
        buffer.ResetWrittenCount();
    }

    private static PersistentObjectAttribute Sample() => new()
    {
        Id = "orders/1",
        Name = "Total",
        DataType = "Decimal",
        IsRequired = true,
        Order = 3,
        CanAddNewReference = true,
    };

    private static JsonSerializerOptions OptionsNamed(string name) => name switch
    {
        "camel" => CamelCase,
        "camel, ignoring case" => CamelCaseIgnoringCase,
        _ => NoPolicy,
    };

    private static long AllocatedBy(Action call)
    {
        call();
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 100; i++)
            call();
        return GC.GetAllocatedBytesForCurrentThread() - before;
    }
}
