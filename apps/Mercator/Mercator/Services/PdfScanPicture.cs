using MintPlayer.Spark.Files.Images.Tiles;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Tokens;

namespace Mercator.Services;

/// <summary>Where the picture of a scanned PDF page lies on the page, in the page's own units (points).</summary>
public sealed record PdfPicturePlacement(double PageWidth, double PageHeight, int Rotation, double X, double Y, double Width, double Height);

/// <summary>
/// The one picture of a scanned PDF page (annotation PRD D26, D27): a page that is one large picture, read from its raw JPEG
/// (<c>DCTDecode</c>) or CCITT G4 (<c>CCITTFaxDecode</c>) stream and cut into tiles by rows, as an image file is. PdfPig
/// (Apache-2.0) finds the page's image and hands over its still-encoded stream; the stream is never inflated to pixels.
/// A page with text, drawn lines or more than one picture is not a scan, and the viewer draws it with pdf.js. A page whose picture
/// is Flate, JPX or JBIG2 coded is a scan too, but not one that is read here.
/// </summary>
public static class PdfScanPicture
{
    /// <summary>What a page is, when it is not a picture that can be tiled.</summary>
    public enum Refusal
    {
        None,
        NoSuchPage,
        NotAPicture,
        Unsupported,
        Unreadable,
    }

    public sealed record Opened(IImageRowSource? Source, PdfPicturePlacement? Placement, Refusal Refusal, string? Reason, int Pages);

    /// <summary>
    /// Opens <paramref name="pdf"/> (a seekable stream that stays open while the source is used) and the picture of
    /// <paramref name="pageNumber"/> (from 1). The returned source owns nothing of the stream.
    /// </summary>
    public static Opened Open(Stream pdf, int pageNumber, long maxPixels)
    {
        try
        {
            using var document = PdfDocument.Open(pdf, new ParsingOptions { UseLenientParsing = true, SkipMissingFonts = true });
            var pages = document.NumberOfPages;
            if (pageNumber < 1 || pageNumber > pages) return new Opened(null, null, Refusal.NoSuchPage, "The PDF has no such page.", pages);
            var page = document.GetPage(pageNumber);
            if (page.Letters.Count > 0) return NotAPicture(pages, "The page has text.");
            var images = page.GetImages().ToList();
            if (images.Count != 1) return NotAPicture(pages, images.Count == 0 ? "The page has no picture." : "The page has more than one picture.");
            var image = images[0];
            var bounds = image.Bounds;
            // A picture that is a small part of the page is a figure, not a scan.
            if (bounds.Width * bounds.Height < 0.5 * page.Width * page.Height) return NotAPicture(pages, "The picture is a small part of the page.");
            var placement = new PdfPicturePlacement(page.Width, page.Height, page.Rotation.Value, bounds.Left, bounds.Bottom, bounds.Width, bounds.Height);
            // Drawn lines over the picture: a plan with its scan behind it.
            if (page.Paths.Count > 0) return NotAPicture(pages, "The page has drawn lines.");

            var (filter, parms) = LastFilter(image.ImageDictionary);
            var width = image.WidthInSamples;
            var height = image.HeightInSamples;
            var bytes = image.RawMemory;
            if ((long)width * height > maxPixels)
                return new Opened(null, placement, Refusal.Unsupported, $"The picture is {width} x {height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", pages);

            switch (filter)
            {
                case "DCTDecode":
                {
                    var stream = ToStream(bytes);
                    return new Opened(JpegRowSource.Open(stream, maxPixels, leaveOpen: false), placement, Refusal.None, null, pages);
                }
                case "CCITTFaxDecode":
                {
                    var k = Number(parms, "K") ?? 0;
                    if (k >= 0) return new Opened(null, placement, Refusal.Unsupported, "Only CCITT G4 (K below 0) is read.", pages);
                    var columns = (int)(Number(parms, "Columns") ?? 1728);
                    var rows = (int)(Number(parms, "Rows") ?? 0);
                    if (rows == 0) rows = height;
                    var blackIs1 = Flag(parms, "BlackIs1");
                    var inverted = image.Decode is { Count: 2 } decode && decode[0] > decode[1];
                    return new Opened(CcittRowSource.OpenG4(bytes, columns, rows, blackIs1, inverted, maxPixels), placement, Refusal.None, null, pages);
                }
                default:
                    return new Opened(null, placement, Refusal.Unsupported, $"A picture coded as {filter ?? "raw samples"} is not read.", pages);
            }
        }
        catch (TileSourceException ex)
        {
            return new Opened(null, null, ex.Unsupported ? Refusal.Unsupported : Refusal.Unreadable, ex.Message, 0);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new Opened(null, null, Refusal.Unreadable, "The PDF could not be read.", 0);
        }
    }

    private static Opened NotAPicture(int pages, string reason) => new(null, null, Refusal.NotAPicture, reason, pages);

    private static MemoryStream ToStream(ReadOnlyMemory<byte> bytes)
        => System.Runtime.InteropServices.MemoryMarshal.TryGetArray(bytes, out var segment) && segment.Offset == 0 && segment.Count == segment.Array!.Length
            ? new MemoryStream(segment.Array, writable: false)
            : new MemoryStream(bytes.ToArray(), writable: false);

    /// <summary>The image filter is the last in a chain; its parameters are the entry of the same position.</summary>
    private static (string? Filter, DictionaryToken? Parms) LastFilter(DictionaryToken dictionary)
    {
        if (!dictionary.Data.TryGetValue("Filter", out var filter) && !dictionary.Data.TryGetValue("F", out filter)) return (null, null);
        dictionary.Data.TryGetValue("DecodeParms", out var parms);
        if (parms is null) dictionary.Data.TryGetValue("DP", out parms);
        switch (filter)
        {
            case NameToken name:
                return (name.Data, parms as DictionaryToken ?? (parms as ArrayToken)?.Data.OfType<DictionaryToken>().FirstOrDefault());
            case ArrayToken array when array.Data.Count > 0:
            {
                var last = array.Data.Count - 1;
                var token = array.Data[last] as NameToken;
                var p = parms is ArrayToken ps && ps.Data.Count > last ? ps.Data[last] as DictionaryToken : parms as DictionaryToken;
                return (token?.Data, p);
            }
            default:
                return (null, null);
        }
    }

    private static double? Number(DictionaryToken? parms, string key)
        => parms is not null && parms.Data.TryGetValue(key, out var token) && token is NumericToken number ? (double)number.Data : null;

    private static bool Flag(DictionaryToken? parms, string key)
        => parms is not null && parms.Data.TryGetValue(key, out var token) && token is BooleanToken flag && flag.Data;
}
