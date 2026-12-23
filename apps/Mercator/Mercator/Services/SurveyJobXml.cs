using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace Mercator.Services;

/// <summary>
/// A Trimble JobXML as a drawing keeps it (field notes PRD D53, S29): the XML as it came, but with what could be personal emptied: the
/// controller's serial, the instrument's and the receiver's serials and the name the user gave the instrument, the correction service's
/// host, port and mount point, the job properties' operator and description, and the folders of the files the job names (their base names
/// stay). The notes, attributes, times and file names of the photographs are the field data and stay. The server does this itself: no
/// browser is trusted to have done it.
/// </summary>
/// <remarks>
/// The text is read without a DTD and without any resolver, so a file cannot name another file or a host. A file that is not well formed,
/// or whose root is not <c>JOBFile</c>, is not kept: then it is not known where its serials are.
/// </remarks>
public static class SurveyJobXml
{
    /// <summary>How a kept JobXML is served: a file to download, never a page.</summary>
    public const string ContentType = "application/octet-stream";

    /// <summary>The largest JobXML kept. The 106 of the archive are 1 kB to 2.6 MB.</summary>
    public const long MostBytes = 64L * 1024 * 1024;

    private const string RootName = "JOBFile";

    /// <summary>The element names, under a parent of this name anywhere in the file, whose text is emptied.</summary>
    private static readonly (string Parent, string[] Children)[] Emptied =
    [
        ("InstrumentRecord", ["Serial", "UserDefinedName"]),
        ("GPSEquipmentRecord", ["ReceiverSerialNumber", "AntennaSerialNumber"]),
        ("NTRIPDataSourceRecord", ["IPAdress", "IPPort", "MountPoint"]),
        ("JobPropertiesRecord", ["Operator", "Description"]),
        ("JobProperties", ["Operator", "Description"]),
    ];

    /// <summary>The elements whose <c>File</c> texts are reduced to a base name.</summary>
    private static readonly string[] FileLists = ["ActiveMapFiles", "ActiveMapFilesRecord", "LinkedFiles", "LinkedFilesRecord"];

    /// <summary>Whether the bytes begin as a JobXML: its root element is named in the first 4 kB, as the browser's sniff does.</summary>
    public static bool IsJobXml(ReadOnlySpan<byte> head)
    {
        var text = Encoding.UTF8.GetString(head);
        var at = text.IndexOf('<' + RootName, StringComparison.Ordinal);
        return at >= 0 && at + RootName.Length + 1 < text.Length && !IsNameChar(text[at + RootName.Length + 1]);
    }

    private static bool IsNameChar(char c) => char.IsLetterOrDigit(c) || c is '_' or '-' or '.' or ':';

    /// <summary>
    /// The JobXML with what could be personal emptied, as UTF-8, or null when the bytes are not a well-formed XML whose root is
    /// <c>JOBFile</c>.
    /// </summary>
    public static byte[]? Kept(ReadOnlySpan<byte> bytes)
    {
        XDocument document;
        try
        {
            // No DTD and no resolver: an entity cannot reach another file or a host.
            var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersFromEntities = 0 };
            using var stream = new MemoryStream(bytes.ToArray(), writable: false);
            using var reader = XmlReader.Create(stream, settings);
            document = XDocument.Load(reader, LoadOptions.PreserveWhitespace);
        }
        catch (XmlException)
        {
            return null;
        }
        if (document.Root is not { } root || root.Name.LocalName != RootName) return null;

        if (root.Attribute("controllerSerialNumber") is { } serial) serial.Value = string.Empty;
        foreach (var (parent, children) in Emptied)
        {
            foreach (var element in root.Descendants().Where(e => e.Name.LocalName == parent).ToList())
            {
                foreach (var child in element.Elements().Where(c => children.Contains(c.Name.LocalName)))
                    child.Value = string.Empty;
            }
        }
        foreach (var list in root.Descendants().Where(e => FileLists.Contains(e.Name.LocalName)).ToList())
        {
            foreach (var file in list.Descendants().Where(e => e.Name.LocalName == "File" && !e.HasElements))
                file.Value = BaseName(file.Value);
        }

        using var output = new MemoryStream();
        using (var writer = XmlWriter.Create(output, new XmlWriterSettings { Encoding = new UTF8Encoding(false), OmitXmlDeclaration = false }))
            document.Save(writer);
        return output.ToArray();
    }

    /// <summary>The file's own name, after the last backslash or slash: the folders of a surveyor's PC may hold a Windows user's name.</summary>
    private static string BaseName(string path)
    {
        var trimmed = path.Trim();
        var cut = trimmed.LastIndexOfAny(['\\', '/']);
        return cut < 0 ? trimmed : trimmed[(cut + 1)..];
    }
}
