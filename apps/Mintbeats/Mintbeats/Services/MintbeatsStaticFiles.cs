using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace Mintbeats.Services;

/// <summary>Compression, and the instrument bank's folder. In one place so a test asks the same settings.</summary>
public static class MintbeatsStaticFiles
{
    public const string BankPath = "/bank";

    public static void AddCompression(IServiceCollection services)
        => services.AddResponseCompression(options =>
        {
            options.EnableForHttps = true;
            options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(["image/svg+xml"]);
        });

    /// <summary>The default content types, and the bank's: the default map knows no SoundFont.</summary>
    public static FileExtensionContentTypeProvider ContentTypes()
    {
        var types = new FileExtensionContentTypeProvider();
        types.Mappings[".sf2"] = "audio/x-soundfont";
        types.Mappings[".sf3"] = "audio/x-soundfont";
        types.Mappings[".opus"] = "audio/ogg";
        types.Mappings[".sfz"] = "text/plain";
        return types;
    }

    /// <summary>
    /// Serves <c>/bank/**</c> from <paramref name="root"/>, a volume. A bank file is cached for a year, so a changed file
    /// takes a new name (D23's manifest records each file's hash); the manifest itself is asked for again every time.
    /// Unset, or the folder missing: no bank, and <c>/bank</c> answers 404.
    /// </summary>
    public static void UseBank(IApplicationBuilder app, string? root)
    {
        if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root))
            return;

        app.UseStaticFiles(new StaticFileOptions
        {
            RequestPath = BankPath,
            FileProvider = new PhysicalFileProvider(Path.GetFullPath(root)),
            ContentTypeProvider = ContentTypes(),
            OnPrepareResponse = context => context.Context.Response.Headers.CacheControl =
                context.File.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)
                    ? "no-cache"
                    : "public, max-age=31536000, immutable",
        });
    }
}
