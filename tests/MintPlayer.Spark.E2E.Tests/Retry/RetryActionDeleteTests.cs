using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Client;
using MintPlayer.Spark.Client.Authorization;
using MintPlayer.Spark.E2E.Tests._Infrastructure;

using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.E2E.Tests.Retry;

/// <summary>
/// PRD §3 — retry-action delete round-trip. Fleet's <c>CarActions.OnDeleteAsync</c>
/// pauses the delete via <c>manager.Retry.Action</c>, which surfaces as HTTP 449 with a
/// scaffolded <c>ConfirmDeleteCar</c> Virtual PO. The client is expected to fill
/// <c>Confirmation</c> and retry; the server only actually deletes when the typed plate
/// matches. SparkClient doesn't yet re-submit retryResults on Delete (tracked
/// separately), so these tests drive the wire with raw HTTP to verify the server loop.
/// </summary>
[Collection(FleetE2ECollection.Name)]
public class RetryActionDeleteTests
{
    private readonly FleetE2ECollectionFixture _fixture;
    public RetryActionDeleteTests(FleetE2ECollectionFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task Delete_with_correct_confirmation_completes_the_removal()
    {
        using var adminClient = await SparkClientFactory.ForFleetAsAdminAsync(_fixture.Host);
        var plate = CarFixture.RandomLicensePlate("RD");
        var created = await adminClient.CreatePersistentObjectAsync(CarFixture.New(plate));
        created.Id.Should().NotBeNullOrEmpty();

        // 1. First delete — server throws SparkRetryActionException, endpoint returns 449
        //    with a scaffolded ConfirmDeleteCar PO.
        var first = await adminClient.SendAsync(HttpMethod.Post, DeleteUrl, DeleteBody(created), requiresAntiforgery: true);
        ((int)first.StatusCode).Should().Be(449,
            $"first delete must surface the retry-action\n--- Fleet log tail ---\n{_fixture.Host.RecentLog()}");

        var payload = await first.Content.ReadFromJsonAsync<JsonElement>();
        var retry = ExtractRetryOperation(payload);
        retry.GetProperty("title").GetString().Should().Be("Delete car");
        // Cancel is no option (a label the client would show untranslated) but the client's own, asked for by `cancellable`.
        retry.GetProperty("options").EnumerateArray().Select(o => o.GetString()).Should().Equal("Delete");
        retry.GetProperty("cancellable").GetBoolean().Should().BeTrue();
        var step = retry.GetProperty("step").GetInt32();
        var po = retry.GetProperty("persistentObject").Clone();

        // 2. Fill the Confirmation attribute with the correct plate.
        var populated = PopulatePoConfirmation(po, plate);

        // 3. Retry with Option="Delete" — server validates Confirmation matches and deletes.
        var second = await adminClient.SendAsync(
            HttpMethod.Post,
            DeleteUrl,
            DeleteBody(created, new[] { new { step, option = "Delete", persistentObject = populated } }),
            requiresAntiforgery: true);
        // Fleet's delete hook notifies on its way out, so the answer is 200 with that operation: a 204 may carry no body
        // (ClientResult.Envelope, #851).
        var secondBody = await second.Content.ReadAsStringAsync();
        second.StatusCode.Should().Be(HttpStatusCode.OK,
            $"retry delete with correct plate must succeed, with the hook's notification — response: {secondBody}");
        secondBody.Should().Contain("\"type\":\"notify\"", "the delete hook's notification must still reach the client");

        // 4. Confirm the car really is gone (admin would still see it via row-level rules;
        //    getting null confirms actual deletion vs row-level filtering).
        var refetch = await adminClient.GetPersistentObjectAsync(CarFixture.TypeId, created.Id!);
        refetch.Should().BeNull("car must be gone after a confirmed delete");
    }

    [Fact]
    public async Task Delete_with_Cancel_leaves_the_car_intact()
    {
        using var adminClient = await SparkClientFactory.ForFleetAsAdminAsync(_fixture.Host);
        var plate = CarFixture.RandomLicensePlate("RC");
        var created = await adminClient.CreatePersistentObjectAsync(CarFixture.New(plate));

        var first = await adminClient.SendAsync(HttpMethod.Post, DeleteUrl, DeleteBody(created), requiresAntiforgery: true);
        ((int)first.StatusCode).Should().Be(449);
        var payload = await first.Content.ReadFromJsonAsync<JsonElement>();
        var retry = ExtractRetryOperation(payload);
        var step = retry.GetProperty("step").GetInt32();
        var po = retry.GetProperty("persistentObject").Clone();

        // Cancel — server returns NoContent but doesn't delete.
        var second = await adminClient.SendAsync(
            HttpMethod.Post,
            DeleteUrl,
            DeleteBody(created, new[] { new { step, option = "Cancel", persistentObject = po } }),
            requiresAntiforgery: true);
        second.StatusCode.Should().Be(HttpStatusCode.NoContent);

        var refetch = await adminClient.GetPersistentObjectAsync(CarFixture.TypeId, created.Id!);
        refetch.Should().NotBeNull("car must survive a Cancel");
    }

    [Fact]
    public async Task Delete_with_wrong_confirmation_refuses_the_delete_and_leaves_the_car()
    {
        using var adminClient = await SparkClientFactory.ForFleetAsAdminAsync(_fixture.Host);
        var plate = CarFixture.RandomLicensePlate("RW");
        var created = await adminClient.CreatePersistentObjectAsync(CarFixture.New(plate));

        var first = await adminClient.SendAsync(HttpMethod.Post, DeleteUrl, DeleteBody(created), requiresAntiforgery: true);
        ((int)first.StatusCode).Should().Be(449);
        var payload = await first.Content.ReadFromJsonAsync<JsonElement>();
        var retry = ExtractRetryOperation(payload);
        var step = retry.GetProperty("step").GetInt32();
        var po = retry.GetProperty("persistentObject").Clone();

        var populated = PopulatePoConfirmation(po, "WRONG-PLATE");
        var second = await adminClient.SendAsync(
            HttpMethod.Post,
            DeleteUrl,
            DeleteBody(created, new[] { new { step, option = "Delete", persistentObject = populated } }),
            requiresAntiforgery: true);
        ((int)second.StatusCode).Should().BeGreaterThanOrEqualTo(400,
            "a mismatched confirmation refuses the delete (400 since #482, D33(j); it used to be a 500)");

        var refetch = await adminClient.GetPersistentObjectAsync(CarFixture.TypeId, created.Id!);
        refetch.Should().NotBeNull("car must survive a mismatched confirmation");
    }

    private const string DeleteUrl = "/spark/po/delete";

    /// <summary>
    /// The delete request body: the car to remove, plus any retry answers accumulated so far.
    /// </summary>
    /// <remarks>
    /// ⚠️ A delete always carries a body now. It used to be a <c>DELETE</c> whose id was a catch-all
    /// path segment, and which attached a body <i>only</i> once there were retry answers to send —
    /// the frontend did the same, and the endpoint sniffed <c>Content-Type</c> to decide whether to
    /// read one. That conditional is gone with the verb.
    /// </remarks>
    /// <para>It names the version it deletes (#467, D14): the etag the create handed back.</para>
    private static HttpContent DeleteBody(PersistentObject car, object? retryResults = null)
        => JsonContent.Create(retryResults is null
            ? Wire.Typed(CarFixture.TypeId, id: car.Id, etag: car.Etag)
            : Wire.Typed(CarFixture.TypeId, new { retryResults }, id: car.Id, etag: car.Etag));

    /// <summary>
    /// Server wraps action responses in a <c>ClientOperationEnvelope</c> — the retry payload
    /// lives at <c>operations[i]</c> where <c>type == "retry"</c>, not at the envelope root.
    /// </summary>
    private static JsonElement ExtractRetryOperation(JsonElement envelope)
    {
        foreach (var op in envelope.GetProperty("operations").EnumerateArray())
        {
            if (op.GetProperty("type").GetString() == "retry")
                return op;
        }
        throw new InvalidOperationException("envelope contains no retry operation");
    }

    /// <summary>
    /// Shallow-clones the scaffolded PersistentObject JSON, finds the <c>Confirmation</c>
    /// attribute, and sets its <c>value</c> / <c>isValueChanged</c>. Keeps every other
    /// field byte-equal so the server round-trips the rest of the metadata intact.
    /// </summary>
    private static JsonNode PopulatePoConfirmation(JsonElement scaffold, string confirmation)
    {
        var node = JsonNode.Parse(scaffold.GetRawText())!;
        var attributes = (JsonArray)node["attributes"]!;
        foreach (var attr in attributes)
        {
            var name = attr!["name"]?.GetValue<string>();
            if (name == "Confirmation")
            {
                attr["value"] = confirmation;
                attr["isValueChanged"] = true;
            }
        }
        return node;
    }

}
