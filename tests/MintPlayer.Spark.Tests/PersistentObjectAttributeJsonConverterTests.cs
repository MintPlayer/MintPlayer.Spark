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

    // The read path works on the reader since docs/stj_source_generation_PRD.md S2: the discriminator is found by reading
    // ahead on a copy, and names are matched as characters. These pin what reading from a JsonDocument used to do.

    [Fact]
    public void The_discriminator_is_found_after_the_nested_objects()
    {
        const string json = """
            {"objects":[{"name":"Line","objectTypeId":"11111111-2222-3333-4444-555555555555","attributes":[{"name":"Qty","dataType":"number","value":2}]}],
             "name":"Lines","isArray":true,"DATATYPE":"AsDetail"}
            """;

        var asDetail = JsonSerializer.Deserialize<PersistentObjectAttribute>(json, CamelCase)
            .Should().BeOfType<PersistentObjectAttributeAsDetail>().Which;

        asDetail.Name.Should().Be("Lines");
        asDetail.Objects.Should().ContainSingle().Which.Attributes.Should().ContainSingle()
            .Which.Should().BeOfType<PersistentObjectAttribute>();
    }

    [Fact]
    public void Escaped_names_bind_like_plain_ones()
    {
        const string json = """{"name":"Total","value":"x","dataType":"string","isRequired":true}""";

        var attribute = JsonSerializer.Deserialize<PersistentObjectAttribute>(json, CamelCase)!;

        attribute.Name.Should().Be("Total");
        ((JsonElement)attribute.Value!).GetString().Should().Be("x");
        attribute.IsRequired.Should().BeTrue();
    }

    [Theory]
    [InlineData("""{"value":1}""")]
    [InlineData("""{"name":1}""")]
    public void A_missing_or_non_string_name_is_rejected(string json)
    {
        Action read = () => JsonSerializer.Deserialize<PersistentObjectAttribute>(json, CamelCase);

        read.Should().Throw<JsonException>();
    }

    [Fact]
    public void A_null_value_reads_as_null_and_an_object_value_as_an_element_of_its_own()
    {
        var nullValue = JsonSerializer.Deserialize<PersistentObjectAttribute>("""{"name":"A","value":null}""", CamelCase)!;
        var objectValue = JsonSerializer.Deserialize<PersistentObjectAttribute>("""{"name":"A","value":{"street":"Main"}}""", CamelCase)!;

        nullValue.Value.Should().BeNull();
        ((JsonElement)objectValue.Value!).GetProperty("street").GetString().Should().Be("Main");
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

    // The converter's whole output, pinned: an attribute with every field set and one with every optional field null,
    // under each policy (#701, Spike C). The writer resolves its names and nested metadata once per options instance.
    private const string FullCamelCaseJson = """{"id":"orders/1","name":"Total","label":{"en":"Total","nl":"Totaal"},"description":{"en":"The sum of the lines"},"value":12.5,"dataType":"Decimal","isArray":false,"isRequired":true,"isReadOnly":true,"isValueChanged":true,"order":3,"query":"q1","breadcrumb":"b","breadcrumbs":{"orders/1":"One","orders/2":null},"showedOn":"Query, Summary","rules":[{"type":"range","value":null,"min":1,"max":9,"message":null}],"group":"11111111-2222-3333-4444-555555555555","renderer":"r","rendererOptions":{"size":2},"options":[{"key":"a","label":{"en":"A"}}],"canAddNewReference":true}""";
    private const string FullPascalCaseJson = """{"Id":"orders/1","Name":"Total","Label":{"en":"Total","nl":"Totaal"},"Description":{"en":"The sum of the lines"},"Value":12.5,"DataType":"Decimal","IsArray":false,"IsRequired":true,"IsReadOnly":true,"IsValueChanged":true,"Order":3,"Query":"q1","Breadcrumb":"b","Breadcrumbs":{"orders/1":"One","orders/2":null},"ShowedOn":"Query, Summary","Rules":[{"Type":"range","Value":null,"Min":1,"Max":9,"Message":null}],"Group":"11111111-2222-3333-4444-555555555555","Renderer":"r","RendererOptions":{"size":2},"Options":[{"Key":"a","Label":{"en":"A"}}],"CanAddNewReference":true}""";
    private const string SparseCamelCaseJson = """{"id":"orders/1","name":"Total","label":null,"value":null,"dataType":"Decimal","isArray":false,"isRequired":true,"isReadOnly":false,"isValueChanged":false,"order":3,"query":null,"breadcrumb":null,"breadcrumbs":null,"showedOn":"Query, PersistentObject","rules":[],"group":null,"renderer":null,"rendererOptions":null,"options":null,"canAddNewReference":true}""";
    private const string SparsePascalCaseJson = """{"Id":"orders/1","Name":"Total","Label":null,"Value":null,"DataType":"Decimal","IsArray":false,"IsRequired":true,"IsReadOnly":false,"IsValueChanged":false,"Order":3,"Query":null,"Breadcrumb":null,"Breadcrumbs":null,"ShowedOn":"Query, PersistentObject","Rules":[],"Group":null,"Renderer":null,"RendererOptions":null,"Options":null,"CanAddNewReference":true}""";

    [Theory]
    [InlineData("full", "camel", FullCamelCaseJson)]
    [InlineData("full", "none", FullPascalCaseJson)]
    [InlineData("sparse", "camel", SparseCamelCaseJson)]
    [InlineData("sparse", "none", SparsePascalCaseJson)]
    public void Writes_every_field_exactly_as_before(string sample, string options, string expected)
    {
        var attribute = sample == "full" ? Full() : Sample();

        JsonSerializer.Serialize(attribute, OptionsNamed(options)).Should().Be(expected);
    }

    [Theory]
    [InlineData("camel", "lookupReferenceType")]
    [InlineData("none", "LookupReferenceType")]
    public void A_lookup_travels_only_when_there_is_one(string options, string field)
    {
        var attribute = Sample();
        JsonSerializer.Serialize(attribute, OptionsNamed(options)).Should().NotContain(field);

        attribute.LookupReferenceType = "CarStatus";
        var json = JsonSerializer.Serialize(attribute, OptionsNamed(options));

        json.Should().Contain($"\"{field}\":\"CarStatus\"");
        JsonSerializer.Deserialize<PersistentObjectAttribute>(json, OptionsNamed(options))!.LookupReferenceType.Should().Be("CarStatus");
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

    private static PersistentObjectAttribute Full() => new()
    {
        Id = "orders/1",
        Name = "Total",
        Label = TranslatedString.Create("Total", nl: "Totaal"),
        Description = TranslatedString.Create("The sum of the lines"),
        Value = 12.5m,
        DataType = "Decimal",
        IsArray = false,
        IsRequired = true,
        IsReadOnly = true,
        IsValueChanged = true,
        Order = 3,
        Query = "q1",
        Breadcrumb = "b",
        Breadcrumbs = new Dictionary<string, string?> { ["orders/1"] = "One", ["orders/2"] = null },
        ShowedOn = EShowedOn.Query | EShowedOn.Summary,
        Rules =
        [
            new ValidationRule
            {
                Type = "range",
                Min = 1,
                Max = 9,
            },
        ],
        Group = new Guid("11111111-2222-3333-4444-555555555555"),
        Renderer = "r",
        RendererOptions = new Dictionary<string, object> { ["size"] = 2 },
        Options =
        [
            new PersistentObjectAttributeOption
            {
                Key = "a",
                Label = TranslatedString.Create("A"),
            },
        ],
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
