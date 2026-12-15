using Mercator.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;

namespace Mercator.Tests;

/// <summary>
/// What pdf.js and the fonts are fetched as (annotation PRD D26): the content types of a font, a module, WebAssembly and a character
/// map, and that Brotli applies to those that compress, asked with the same settings <c>Program</c> uses.
/// </summary>
public sealed class MercatorStaticFilesTests : IAsyncLifetime
{
    private readonly string folder = Path.Combine(Path.GetTempPath(), "mercator-static-" + Guid.NewGuid().ToString("N"));
    private IHost? host;

    public async Task InitializeAsync()
    {
        System.IO.Directory.CreateDirectory(folder);
        // Compressible content: a real font or module is, and the middleware skips what is too small to gain.
        foreach (var name in new[] { "a.ttf", "a.otf", "a.mjs", "a.wasm", "a.bcmap", "a.pfb", "a.icc" })
            await File.WriteAllBytesAsync(Path.Combine(folder, name), Enumerable.Repeat((byte)'x', 20_000).ToArray());
        host = await new HostBuilder().ConfigureWebHost(web => web
            .UseTestServer()
            .ConfigureServices(MercatorStaticFiles.AddCompression)
            .Configure(app =>
            {
                app.UseResponseCompression();
                app.UseStaticFiles(new StaticFileOptions
                {
                    FileProvider = new PhysicalFileProvider(folder),
                    ContentTypeProvider = MercatorStaticFiles.ContentTypes(),
                });
            })).StartAsync();
    }

    public async Task DisposeAsync()
    {
        if (host is not null) await host.StopAsync();
        host?.Dispose();
        System.IO.Directory.Delete(folder, recursive: true);
    }

    [Theory]
    [InlineData("a.ttf", "font/ttf", true)]
    [InlineData("a.otf", "font/otf", true)]
    [InlineData("a.mjs", "text/javascript", true)]
    [InlineData("a.wasm", "application/wasm", true)]
    [InlineData("a.bcmap", "application/octet-stream", false)]
    [InlineData("a.pfb", "application/octet-stream", false)]
    [InlineData("a.icc", "application/octet-stream", false)]
    public async Task A_static_file_has_its_type_and_is_compressed_with_brotli_where_it_should_be(string name, string type, bool compressed)
    {
        using var client = host!.GetTestServer().CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/" + name);
        request.Headers.TryAddWithoutValidation("Accept-Encoding", "br");
        using var response = await client.SendAsync(request);

        response.StatusCode.Should().Be(System.Net.HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be(type);
        response.Content.Headers.ContentEncoding.Contains("br").Should().Be(compressed);
    }
}
