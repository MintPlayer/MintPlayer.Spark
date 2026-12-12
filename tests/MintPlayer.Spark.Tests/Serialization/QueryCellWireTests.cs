using System.Text.Json;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;
using HttpJsonOptions = Microsoft.AspNetCore.Http.Json.JsonOptions;

namespace MintPlayer.Spark.Tests.Serialization;

/// <summary>
/// T7 of docs/stj_source_generation_PRD.md (D11, Q3 decided by the owner): a query cell leaves out the reference and hint
/// fields it does not have, instead of writing them as <c>null</c>. ng-spark declares the four optional, so an absent field
/// reads as it did. <c>key</c> and <c>value</c> are always written; a <c>null</c> value is a value.
/// </summary>
public class QueryCellWireTests
{
    private static JsonSerializerOptions Host()
    {
        var options = new HttpJsonOptions().SerializerOptions;
        SparkPresentation.Install(options);
        return options;
    }

    [Fact]
    public void A_plain_cell_writes_its_key_and_value_only()
        => JsonSerializer.Serialize(new QueryResultItemValue { Key = "Number", Value = "SO-0001" }, Host())
            .Should().Be("""{"key":"Number","value":"SO-0001"}""");

    [Fact]
    public void A_cell_without_a_value_still_writes_the_value_as_null()
        => JsonSerializer.Serialize(new QueryResultItemValue { Key = "Notes" }, Host())
            .Should().Be("""{"key":"Notes","value":null}""");

    [Fact]
    public void A_reference_cell_writes_the_fields_it_has()
    {
        var cell = new QueryResultItemValue
        {
            Key = "Customer",
            Value = "customers/7",
            ObjectId = "customers/7",
            Breadcrumb = "Ada Lovelace",
            Breadcrumbs = new() { ["customers/7"] = "Ada Lovelace" },
            TypeHints = new Dictionary<string, string> { ["style"] = "bold" },
        };

        JsonSerializer.Serialize(cell, Host()).Should().Be(
            """{"key":"Customer","value":"customers/7","objectId":"customers/7","breadcrumb":"Ada Lovelace","breadcrumbs":{"customers/7":"Ada Lovelace"},"typeHints":{"style":"bold"}}""");
    }

    [Fact]
    public void An_absent_field_reads_back_as_null()
    {
        var read = JsonSerializer.Deserialize<QueryResultItemValue>("""{"key":"Number","value":"SO-0001"}""", Host())!;

        read.ObjectId.Should().BeNull();
        read.Breadcrumb.Should().BeNull();
        read.Breadcrumbs.Should().BeNull();
        read.TypeHints.Should().BeNull();
    }
}
