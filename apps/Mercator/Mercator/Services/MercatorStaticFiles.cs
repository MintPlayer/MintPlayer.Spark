using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace Mercator.Services;

/// <summary>
/// How the app's own static files go out: the content types of what the SPA and pdf.js load from their folders, and which of
/// them are compressed. One place, so <c>Program</c> and its test use the same settings.
/// </summary>
public static class MercatorStaticFiles
{
    /// <summary>
    /// The new-drawing template (<c>.dxf</c>, PRD §5.49) and what pdf.js loads from its own folder (annotation PRD D26): its
    /// modules (<c>.mjs</c> as text/javascript: a module script with another type is refused), its WebAssembly decoders
    /// (<c>.wasm</c>), the CJK character maps (<c>.bcmap</c>), the standard fonts (<c>.pfb</c>, <c>.ttf</c>) and colour
    /// profiles (<c>.icc</c>). Without a mapping the static files skip the file and the SPA answers its index.html instead.
    /// </summary>
    public static FileExtensionContentTypeProvider ContentTypes()
    {
        var types = new FileExtensionContentTypeProvider();
        types.Mappings[".dxf"] = "image/vnd.dxf";
        types.Mappings[".mjs"] = "text/javascript";
        types.Mappings[".wasm"] = "application/wasm";
        types.Mappings[".bcmap"] = "application/octet-stream";
        types.Mappings[".pfb"] = "application/octet-stream";
        types.Mappings[".icc"] = "application/octet-stream";
        types.Mappings[".ttf"] = "font/ttf";
        types.Mappings[".otf"] = "font/otf";
        return types;
    }

    /// <summary>
    /// The built-in PCB part packs at <c>/packs</c> (docs/mercator_pcb_PRD.md §5.4 L5): LibrePCB's and KiCad's libraries,
    /// converted, one gzipped JSON file per library plus the index the browser searches. They are built, never committed: the
    /// image's <c>packs</c> stage puts them in <c>packs/</c> beside the app, and in development
    /// <c>npx nx run Mercator.Pcb.Packs:packs</c> writes them into the project folder. Not under <c>wwwroot</c>, so the Web
    /// SDK's static web assets never hash or compress them on a build. Without the folder, or for a file that is not there,
    /// <c>/packs</c> answers 404, never the SPA's index.html.
    /// </summary>
    public static void UsePacks(IApplicationBuilder app, string contentRoot, IContentTypeProvider contentTypes)
    {
        var root = Path.Combine(contentRoot, "packs");
        // Middleware, not a route: the static files under their request path, then a 404 for whatever they did not serve.
        if (Directory.Exists(root))
            app.UseStaticFiles(new StaticFileOptions { RequestPath = "/packs", FileProvider = new PhysicalFileProvider(root), ContentTypeProvider = contentTypes });
        app.UseWhen(context => context.Request.Path.StartsWithSegments("/packs"), packs => packs.Run(context =>
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return Task.CompletedTask;
        }));
    }

    /// <summary>Brotli and gzip for the text types, SVG, the manifest, fonts, WebAssembly and modules. A drawing's JSON is large, so the fastest level.</summary>
    public static void AddCompression(IServiceCollection services)
    {
        services.AddResponseCompression(options =>
        {
            options.EnableForHttps = true;
            options.Providers.Add<BrotliCompressionProvider>();
            options.Providers.Add<GzipCompressionProvider>();
            options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(["image/svg+xml", "application/manifest+json", "font/ttf", "font/otf", "application/wasm", "text/javascript", "image/vnd.dxf"]);
        });
        services.Configure<BrotliCompressionProviderOptions>(options => options.Level = System.IO.Compression.CompressionLevel.Fastest);
        services.Configure<GzipCompressionProviderOptions>(options => options.Level = System.IO.Compression.CompressionLevel.Fastest);
    }
}
