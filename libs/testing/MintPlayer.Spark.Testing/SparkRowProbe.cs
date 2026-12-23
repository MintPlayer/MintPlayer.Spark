using System.Net;
using System.Text.Json.Nodes;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Asks Spark's endpoints about a row the caller may not see and about one that does not exist, and compares the answers
/// (#912, D14, D16). Any difference tells the caller that the hidden row exists.
/// </summary>
/// <remarks>Unlike <see cref="AccessRulesEvaluator"/> this goes through a host, so it covers what a custom query, an actions class or an endpoint decides too.</remarks>
/// <example><code>
/// var differences = await SparkRowProbe.DifferencesAsync(bob.SendAsync, carTypeId, hiddenId: "cars/alices", missingId: "cars/none");
/// differences.Should().BeEmpty();
/// </code></example>
public static class SparkRowProbe
{
    /// <summary>Sends a body to a path as the caller, with their antiforgery token.</summary>
    public delegate Task<(HttpStatusCode Status, string Body)> Send(string path, JsonNode body);

    /// <summary>What differs, one line per request. Empty when nobody can tell the two rows apart.</summary>
    /// <param name="send">Sends as the caller who may not see the row.</param>
    /// <param name="objectTypeId">The type of the row.</param>
    /// <param name="hiddenId">A stored row that the caller may not see.</param>
    /// <param name="missingId">An id of the same shape that names no row.</param>
    /// <param name="queryId">A query over the type. With it a bulk delete and the custom actions are asked too.</param>
    /// <param name="customActions">Custom actions of the type that the caller holds the right for.</param>
    public static async Task<IReadOnlyList<string>> DifferencesAsync(
        Send send, Guid objectTypeId, string hiddenId, string missingId, string? queryId = null, params string[] customActions)
    {
        ArgumentNullException.ThrowIfNull(send);
        var requests = new List<(string Name, string Path, Func<string, JsonNode> Body)>
        {
            ("load", "/spark/po/load", id => Wire.Typed(objectTypeId, id: id)),
            ("update", "/spark/po/update", id => Wire.Typed(objectTypeId, new { persistentObject = Row(objectTypeId, id) }, id: id)),
            ("refresh", "/spark/po/refresh", id => Wire.Typed(objectTypeId, new { persistentObject = Row(objectTypeId, id) }, id: id)),
            ("delete", "/spark/po/delete", id => Wire.Typed(objectTypeId, id: id, etag: Etag)),
        };
        // Both name the query that the rows were selected in.
        if (queryId is not null)
            requests.Add(("delete-many", "/spark/po/delete-many", id => Wire.Typed(objectTypeId, new { queryId, items = new[] { new { id, etag = Etag } } })));
        requests.AddRange(customActions.Select(action => (action, "/spark/actions/execute",
            (Func<string, JsonNode>)(id => Wire.Action(objectTypeId, action, new { queryId, selectedItemIds = new[] { id } })))));

        var differences = new List<string>();
        foreach (var (name, path, body) in requests)
        {
            var hidden = await AnswerAsync(path, body, hiddenId);
            var missing = await AnswerAsync(path, body, missingId);
            if (hidden != missing)
                differences.Add($"{name}: a hidden row answers {hidden}, a missing one {missing}");
            if (hidden.StartsWith('2'))
                differences.Add($"{name}: a hidden row answers {hidden}, and that is no refusal");
        }
        return differences;

        // An answer may repeat the id it was asked about.
        async Task<string> AnswerAsync(string path, Func<string, JsonNode> body, string id)
        {
            var (status, text) = await send(path, body(id));
            return $"{(int)status} {text.Replace(id, "{id}", StringComparison.OrdinalIgnoreCase)}";
        }
    }

    /// <summary>Names no stored version, so nothing is ever written.</summary>
    private const string Etag = "\"spark-row-probe\"";

    private static object Row(Guid objectTypeId, string id) => new { id, name = "probe", objectTypeId, etag = Etag, attributes = Array.Empty<object>() };
}
