using System.Reflection;
using MintPlayer.Spark.Legal;

namespace Mercator.Legal;

/// <summary>
/// What Mercator serves from its own folders rather than as an npm or NuGet package the licence lists find by themselves
/// (annotation PRD D2): the fonts, the stroke font's table, pdf.js' data files, and the browser libraries of the editor, each
/// with its licence's full text. The texts are embedded copies (<c>Legal/Licences</c>), so the page needs neither the
/// <c>node_modules</c> folder nor the Angular build. The server's NuGet packages (BitMiracle.LibJpeg.NET, BitMiracle.LibTiff.NET,
/// PdfPig, SkiaSharp) come from the build's own list (<c>SparkLicenseList.ReadServerPackages</c>).
/// </summary>
public static class MercatorBundledLicences
{
    private static string? Text(string name)
    {
        using var stream = typeof(MercatorBundledLicences).Assembly.GetManifestResourceStream($"Mercator.Licences.{name}.txt");
        if (stream is null) return null;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private const string Newstroke = """
        Newstroke is a stroke font from KiCad's glyph files. The glyph files are dedicated to the public domain under CC0 1.0 Universal
        (https://creativecommons.org/publicdomain/zero/1.0/); KiCad's commit 4b85adb7 of 2015-11-19 names the author's permission.
        Font author: Vladimir Uryvaev. Mercator ships its own table of the glyph outlines; nothing of KiCad's GPL-licensed generated code is used.
        """;

    /// <summary>The fonts and browser libraries Mercator serves, in the order of the licences page.</summary>
    public static IReadOnlyList<SparkLicensedPackage> All { get; } =
    [
        new("Liberation fonts", "2.1.5", "OFL-1.1", Text("liberation"), null, "https://github.com/liberationfonts/liberation-fonts",
            "© 2010 Google Corporation with Reserved Font Arimo, Tinos and Cousine; © 2012 Red Hat, Inc. with Reserved Font Name Liberation. Stands in for Arial, Times New Roman and Courier New."),
        new("Carlito", null, "OFL-1.1", Text("carlito"), null, "https://github.com/googlefonts/carlito",
            "© 2013 The Carlito Project Authors, with Reserved Font Name Carlito. Stands in for Calibri."),
        new("Newstroke", null, "CC0-1.0", Newstroke, "https://creativecommons.org/publicdomain/zero/1.0/", "https://gitlab.com/kicad/libraries/kicad-symbols",
            "Public domain. Font author Vladimir Uryvaev, from KiCad."),
        new("opentype.js", "1.3.4", "MIT", Text("opentypejs"), null, "https://github.com/opentypejs/opentype.js", "© 2020 Frederik De Bleser"),
        new("pdf.js (pdfjs-dist)", "6.5.438", "Apache-2.0", Text("pdfjs"), null, "https://github.com/mozilla/pdf.js", "© Mozilla Foundation and contributors"),
        new("pdf.js character maps (cmaps)", "6.5.438", "BSD-3-Clause", Text("pdfjs-cmaps"), null, "https://github.com/adobe-type-tools/cmap-resources", "© 1990-2009 Adobe Systems Incorporated"),
        new("pdf.js standard fonts: Foxit", "6.5.438", null, Text("pdfjs-foxit"), null, "https://github.com/mozilla/pdf.js", "© 2014 PDFium Authors"),
        new("pdf.js standard fonts: Liberation (1.x)", "6.5.438", "GPL-2.0-only WITH Font-exception-2.0", Text("pdfjs-liberation"), null, "https://github.com/liberationfonts/liberation-fonts",
            "© Red Hat, Inc. Under the GPL v2 with the font exception its text sets out."),
        new("@cantoo/pdf-lib", "2.11.1", "MIT", Text("pdf-lib"), null, "https://github.com/cantoo-scribe/pdf-lib", "© 2019 Andrew Dillon"),
        new("flatbush", "4.9.0", "ISC", Text("flatbush"), null, "https://github.com/mourner/flatbush", "© 2022 Vladimir Agafonkin"),
    ];
}
