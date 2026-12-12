using CodeCoverage.Ingestion;

namespace CodeCoverage.Tests.Ingestion;

/// <summary>
/// The names of an upload's objects in Files' store (#756 A4, PRD D13), and the pre-#756 attachment names
/// (<c>sessions/{id}/{index}-{file}</c>) that <c>M_202612061200_BuildAttachmentsIntoFiles</c> moves and that a build
/// written before it still reports under.
/// </summary>
public class UploadAttachmentsTests
{
    [Fact]
    public void A_report_and_a_file_list_are_named_by_session_and_index_in_Files_alphabet()
    {
        UploadAttachments.ReportName("0123456789ab", 2, "coverage.cobertura.xml").Should().Be("s-0123456789ab-2-coverage.cobertura.xml");
        UploadAttachments.ReportName("0123456789ab", 0, "rapport é/x.xml").Should().Be("s-0123456789ab-0-rapport---x.xml");
        UploadAttachments.ReportName("0123456789ab", 0, new string('a', 200)).Length.Should().Be(128);
        UploadAttachments.FileListName("0123456789ab").Should().Be("s-0123456789ab-filelist");
    }

    [Theory]
    [InlineData("s-0123456789ab-filelist", true)]
    [InlineData("s-0123456789ab-0-filelist", false)]
    [InlineData("sessions/0123456789ab/filelist", true)]
    [InlineData("sessions/0123456789ab/0-filelist.xml", false)]
    public void Only_a_sessions_own_file_list_is_one(string name, bool fileList)
        => UploadAttachments.IsFileList(name).Should().Be(fileList);

    [Theory]
    [InlineData("sessions/0123456789ab/1-lcov.info", "s-0123456789ab-1-lcov.info")]
    [InlineData("sessions/0123456789ab/filelist", "s-0123456789ab-filelist")]
    [InlineData("sessions/0123456789ab/0-résumé.xml", "s-0123456789ab-0-r-sum-.xml")]
    [InlineData("sessions/", null)]
    [InlineData("s-0123456789ab-1-lcov.info", null)]
    public void A_legacy_name_moves_by_the_new_rule(string legacy, string? moved)
        => UploadAttachments.FromLegacy(legacy).Should().Be(moved);

    [Theory]
    [InlineData("s-0123456789ab-3-coverage-final.xml", "coverage-final.xml")]
    [InlineData("s-0123456789ab-filelist", "s-0123456789ab-filelist")]
    [InlineData("sessions/0123456789ab/3-lcov.info", "lcov.info")]
    [InlineData("sessions/0123456789ab/filelist", "filelist")]
    [InlineData("sessions/0123456789ab/x-report.xml", "x-report.xml")]
    [InlineData("sessions/0123456789ab/", "sessions/0123456789ab/")]
    public void The_display_name_is_the_uploaded_files_own(string name, string display)
        => UploadAttachments.DisplayName(name).Should().Be(display);
}
