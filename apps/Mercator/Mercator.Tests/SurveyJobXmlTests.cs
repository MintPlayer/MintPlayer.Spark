using System.Text;
using System.Xml.Linq;
using Mercator.Entities;
using Mercator.Services;

namespace Mercator.Tests;

/// <summary>
/// A survey's JobXML as a drawing keeps it (field notes PRD D53, S29): what could be personal emptied by the server, everything that is the
/// field data left as it came, and a file that is not a well-formed JobXML not kept. The XML is made up here; no real survey is used.
/// </summary>
public sealed class SurveyJobXmlTests
{
    private const string MadeUp = """
        <?xml version="1.0" encoding="UTF-8"?>
        <JOBFile jobName="made-up" controllerSerialNumber="MADEUPSERIAL1" version="5.72">
          <Environment>
            <JobProperties><Operator>Made-up operator</Operator><Description>Made-up description</Description><Reference>kept</Reference></JobProperties>
            <AssociatedFiles>
              <ActiveMapFiles><File>C:\Users\someone\Maps\plan.dxf</File><File>already-plain.dxf</File></ActiveMapFiles>
              <LinkedFiles><File>D:/Made up/Linked/photo.jpg</File></LinkedFiles>
            </AssociatedFiles>
          </Environment>
          <FieldBook>
            <JobPropertiesRecord ID="00000001"><Operator>Made-up operator</Operator><Description>Made-up description</Description></JobPropertiesRecord>
            <InstrumentRecord ID="00000002"><Type>Made-up model</Type><Serial>12345678</Serial><UserDefinedName>Made-up name</UserDefinedName></InstrumentRecord>
            <GPSEquipmentRecord ID="00000003"><ReceiverSerialNumber>MADEUPRX01</ReceiverSerialNumber><AntennaSerialNumber>MADEUPANT1</AntennaSerialNumber><Model>kept</Model></GPSEquipmentRecord>
            <NTRIPDataSourceRecord ID="00000004"><IPAdress>192.0.2.1</IPAdress><IPPort>2101</IPPort><MountPoint>MADEUPMOUNT</MountPoint><Name>kept</Name></NTRIPDataSourceRecord>
            <ActiveMapFilesRecord ID="00000005"><File>C:\Made up\folder\other.dxf</File></ActiveMapFilesRecord>
            <LinkedFilesRecord ID="00000006"><File>\\server\share\linked.pdf</File></LinkedFilesRecord>
            <PointRecord ID="0000000a" TimeStamp="2026-01-02T10:00:00"><Name>P1</Name><Notes><Note>A made-up note</Note></Notes></PointRecord>
          </FieldBook>
        </JOBFile>
        """;

    private static XDocument Kept(string xml) => XDocument.Parse(Encoding.UTF8.GetString(SurveyJobXml.Kept(Encoding.UTF8.GetBytes(xml))!));

    private static string Text(XDocument document, string name) => string.Join("|", document.Descendants().Where(e => e.Name.LocalName == name).Select(e => e.Value));

    [Fact]
    public void Empties_the_serials_the_endpoint_and_the_operator_and_keeps_the_field_data()
    {
        var kept = Kept(MadeUp);

        kept.Root!.Attribute("controllerSerialNumber")!.Value.Should().BeEmpty();
        foreach (var name in new[] { "Serial", "UserDefinedName", "ReceiverSerialNumber", "AntennaSerialNumber", "IPAdress", "IPPort", "MountPoint", "Operator", "Description" })
            Text(kept, name).Replace("|", "").Should().BeEmpty(name);

        // The same elements are still there, so a reader finds what it looks for.
        kept.Descendants("Serial").Should().ContainSingle();
        kept.Descendants("Operator").Should().HaveCount(2);

        // The field data and the other texts of those records stay.
        Text(kept, "Note").Should().Be("A made-up note");
        Text(kept, "Name").Should().Be("kept|P1");
        Text(kept, "Model").Should().Be("kept");
        Text(kept, "Type").Should().Be("Made-up model");
        Text(kept, "Reference").Should().Be("kept");
        kept.Root.Attribute("jobName")!.Value.Should().Be("made-up");
        kept.Descendants("PointRecord").Single().Attribute("TimeStamp")!.Value.Should().Be("2026-01-02T10:00:00");
    }

    [Fact]
    public void Reduces_the_files_the_job_names_to_their_base_names()
    {
        Text(Kept(MadeUp), "File").Should().Be("plan.dxf|already-plain.dxf|photo.jpg|other.dxf|linked.pdf");
    }

    [Fact]
    public void Keeps_no_text_of_what_it_emptied_anywhere_in_the_bytes()
    {
        var bytes = SurveyJobXml.Kept(Encoding.UTF8.GetBytes(MadeUp))!;
        var text = Encoding.UTF8.GetString(bytes);
        foreach (var secret in new[] { "MADEUPSERIAL1", "12345678", "Made-up name", "MADEUPRX01", "MADEUPANT1", "192.0.2.1", "2101", "MADEUPMOUNT", "Made-up operator", "Made-up description", "someone", "Made up", "server" })
            text.Should().NotContain(secret, secret);
        Encoding.UTF8.GetString(bytes[..3]).Should().NotBe("\u00ef\u00bb\u00bf", "no byte order mark");
    }

    [Fact]
    public void Is_recognised_by_its_root_element_and_by_nothing_else()
    {
        SurveyJobXml.IsJobXml(Encoding.UTF8.GetBytes(MadeUp)).Should().BeTrue();
        SurveyJobXml.IsJobXml("<JOBFile>"u8).Should().BeTrue();
        SurveyJobXml.IsJobXml("<JOBFileOther>"u8).Should().BeFalse();
        SurveyJobXml.IsJobXml("<FeatureCodingDefinitions />"u8).Should().BeFalse();
        SurveyJobXml.IsJobXml("Point,X,Y,Z\nP1,1,2,3\n"u8).Should().BeFalse();
    }

    [Fact]
    public void Does_not_keep_a_file_that_is_no_well_formed_JobXML()
    {
        SurveyJobXml.Kept("<?xml version=\"1.0\"?><JOBFile><FieldBook>"u8).Should().BeNull();
        SurveyJobXml.Kept("<JOBFile><a></b></JOBFile>"u8).Should().BeNull();
        SurveyJobXml.Kept("<FeatureCodingDefinitions />"u8).Should().BeNull();
        SurveyJobXml.Kept("not xml at all"u8).Should().BeNull();
    }

    [Fact]
    public void Does_not_read_a_DTD_or_an_entity_and_so_reaches_no_other_file()
    {
        var xxe = "<?xml version=\"1.0\"?><!DOCTYPE JOBFile [<!ENTITY secret SYSTEM \"file:///C:/Windows/win.ini\">]><JOBFile><FieldBook><PointRecord ID=\"1\"><Notes><Note>&secret;</Note></Notes></PointRecord></FieldBook></JOBFile>";
        SurveyJobXml.Kept(Encoding.UTF8.GetBytes(xxe)).Should().BeNull();
        var bomb = "<?xml version=\"1.0\"?><!DOCTYPE JOBFile [<!ENTITY a \"aaaaaaaaaa\"><!ENTITY b \"&a;&a;&a;&a;&a;&a;&a;&a;\">]><JOBFile>&b;</JOBFile>";
        SurveyJobXml.Kept(Encoding.UTF8.GetBytes(bomb)).Should().BeNull();
    }

    [Fact]
    public void Is_for_whoever_may_edit_the_drawing_only()
    {
        DrawingFileService.IsEditorsOnly(new DrawingFile { Kind = DrawingFile.KindJobXml }).Should().BeTrue();
        DrawingFileService.IsEditorsOnly(new DrawingFile { Kind = DrawingFile.KindJob }).Should().BeTrue();
        DrawingFileService.IsEditorsOnly(new DrawingFile { Kind = DrawingFile.KindPdf }).Should().BeFalse();
    }
}
