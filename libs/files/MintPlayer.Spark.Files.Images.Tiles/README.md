# MintPlayer.Spark.Files.Images.Tiles

**Not published yet:** `IsPackable` is false until the owner decides to release this package, since a published package cannot be undone.

**EXIF orientation:** the tiles and the size are as stored; `ImageHeader.Orientation` (1 to 8) says how to turn the picture, which a viewer does when it shows it (5 to 8 swap width and height). **Progressive JPEG** is read up to `JpegRowSource.DefaultMaxProgressiveBytes` of coefficients (about 3 bytes a pixel in 4:2:0 colour, 6 in 4:4:4, 2 in grey), and refused as unsupported above it.

Cuts a large picture (a scan of hundreds of megapixels) into a pyramid of WebP tiles without decoding it whole. For a
viewer on a phone, which cannot decode such a picture or hold it as one texture. It knows nothing of Spark's file
store: pictures in, tiles out to an `ITileSink` you write (a folder, a blob container).

```csharp
using var source = ImageRowSources.Open(stream, maxPixels: 700_000_000);   // JPEG, TIFF, PNG by rows
var levels = await TilePyramid.BuildAsync(source, sink, new TilePyramidOptions { TileSize = 512, Quality = 80 }, ct);
```

- **Rows in, tiles out.** The source gives one row at a time; the builder keeps one strip of 512 rows per level and averages
  each level's rows two by two into the next, so every level (1:1, 1:2, 1:4, ... until one tile holds it) is made in one
  pass. A 267-megapixel JPEG took 57 MB and 4 s to read.
- **Sources.** Baseline JPEG (BitMiracle.LibJpeg.NET, BSD-3), strip-organised TIFF with CCITT G3/G4, LZW, Deflate,
  PackBits or no compression, 1 or 8 bits (BitMiracle.LibTiff.NET, BSD-3), and PNG (own reader on `ZLibStream`). WebP,
  GIF and BMP are decoded whole by SkiaSharp, so only up to 20 megapixels. `CcittRowSource.OpenG4` reads the raw G4 bytes
  of a PDF scan. Refused with a `TileSourceException`: progressive JPEG, CMYK, tiled or 16-bit TIFF, interlaced PNG.
- **Hostile headers.** The size is read from the header (`ImageHeader.Read`) and checked against your cap before any pixel
  is decoded. A picture that claims 100,000 x 100,000 pixels is refused without allocating for it.
- **Tiles.** Lossy WebP (quality 80). A black and white source keeps its two full-size levels lossless, since a lossless
  1-bit tile is small, and is grey and lossy below.
- **Licences.** Everything here is MIT or BSD-3.
