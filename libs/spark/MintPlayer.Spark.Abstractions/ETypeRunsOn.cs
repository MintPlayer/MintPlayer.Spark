using System.Text.Json.Serialization;

namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// Where a type's lifecycle runs: what loads, refreshes and saves its objects. <c>actions.json</c> uses the same two words
/// for a custom action.
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter<ETypeRunsOn>))]
public enum ETypeRunsOn
{
    /// <summary>On the server, by its <c>{Name}Actions</c> class.</summary>
    [JsonStringEnumMemberName("server")] Server,

    /// <summary>In the browser, by the client actions the app registers (<c>SparkClientActions</c>).</summary>
    [JsonStringEnumMemberName("client")] Client,
}
