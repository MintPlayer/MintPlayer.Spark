using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Endpoints.PersistentObject.Selection;

/// <summary>
/// #803 (D22): delete-many answers 200 with its envelope. It used to answer 204 with a body, which the
/// browser's HTTP/2 stack refuses once response compression has touched it (ERR_HTTP2_PROTOCOL_ERROR), so
/// the deleted row stayed in the list. This reads the answer through a Brotli-compressed response, for delete-many and for the
/// single delete, which had the same defect.
/// </summary>
public class Issue467DeleteManyCompressedTests : SparkTestDriver
{
    private const string Id = "I467Items/1";

    private I467Host _host = null!;

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        _host = await I467Host.StartAsync(Database, compress: true);
    }

    public override async Task DisposeAsync()
    {
        await _host.DisposeAsync();
        await base.DisposeAsync();
    }

    [Fact]
    public async Task A_compressed_delete_many_answers_200_with_an_envelope_and_deletes_the_row()
    {
        await _host.Factory.SeedAsync(session => session.StoreAsync(new I467Item { Id = Id, Name = "item", Remark = "original" }));
        var etag = await _host.LoadEtagAsync(I467Models.ItemTypeId, Id);

        var request = new HttpRequestMessage(HttpMethod.Post, "/spark/po/delete-many")
        {
            Content = JsonContent.Create(Wire.Typed(I467Models.ItemTypeId, new
            {
                items = new[] { new { id = Id, etag } },
                queryId = I467Models.ItemsQueryId.ToString(),
            })),
        };
        request.Headers.Add("Cookie", _host.Cookie);
        request.Headers.Add("X-XSRF-TOKEN", _host.Xsrf);
        request.Headers.AcceptEncoding.ParseAdd("br");

        using var response = await _host.Client.SendAsync(request);
        await using var brotli = new BrotliStream(await response.Content.ReadAsStreamAsync(), CompressionMode.Decompress);
        using var reader = new StreamReader(brotli, Encoding.UTF8);
        var body = await reader.ReadToEndAsync();

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentEncoding.Should().Equal("br");
        using var json = JsonDocument.Parse(body);
        json.RootElement.ValueKind.Should().Be(JsonValueKind.Object, "the envelope is the answer, as for every other action");
        using var session = _host.Factory.OpenSession();
        (await session.LoadAsync<I467Item>(Id)).Should().BeNull();
    }

    /// <summary>
    /// The single delete had the same defect (#851): it answered 204 with its envelope, and the browser reported a failed
    /// request for a delete that happened. A 204 with nothing to report now goes out without a body (ClientResult.Envelope).
    /// </summary>
    [Fact]
    public async Task A_compressed_delete_answers_204_without_a_body_and_deletes_the_row()
    {
        await _host.Factory.SeedAsync(session => session.StoreAsync(new I467Item { Id = Id, Name = "item", Remark = "original" }));
        var etag = await _host.LoadEtagAsync(I467Models.ItemTypeId, Id);

        var request = new HttpRequestMessage(HttpMethod.Post, "/spark/po/delete")
        {
            Content = JsonContent.Create(Wire.Typed(I467Models.ItemTypeId, id: Id, etag: etag)),
        };
        request.Headers.Add("Cookie", _host.Cookie);
        request.Headers.Add("X-XSRF-TOKEN", _host.Xsrf);
        request.Headers.AcceptEncoding.ParseAdd("br");

        using var response = await _host.Client.SendAsync(request);
        var body = await response.Content.ReadAsByteArrayAsync();

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
        body.Should().BeEmpty("a 204 carries no body, and writing one is what Kestrel refuses");
        using var session = _host.Factory.OpenSession();
        (await session.LoadAsync<I467Item>(Id)).Should().BeNull();
    }
}
