using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Endpoints.PersistentObject.Selection;

/// <summary>#912, D14, D16: over HTTP, a row the caller may not see answers exactly like one that does not exist.</summary>
public class RowProbeTests : SparkTestDriver
{
    private I467Host host = null!;

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        host = await I467Host.StartAsync(Database);
        await host.Factory.SeedFromJsonAsync("Endpoints/PersistentObject/Selection/Data/notes.json");
    }

    public override async Task DisposeAsync()
    {
        await host.DisposeAsync();
        await base.DisposeAsync();
    }

    [Fact]
    public async Task Nobody_can_tell_a_hidden_row_from_a_missing_one()
        // The rule lets everyone delete a note and only its owner read it, so a delete that asks its own rule alone would tell.
        => (await SparkRowProbe.DifferencesAsync(host.SendAsync, I467Models.NoteTypeId, "i467notes/bob-1", "i467notes/none-1",
            I467Models.NotesQueryId.ToString(), I467TouchAction.Name)).Should().BeEmpty();

    [Fact]
    public async Task The_probe_reports_a_row_that_answers()
        => (await SparkRowProbe.DifferencesAsync(host.SendAsync, I467Models.NoteTypeId, "i467notes/alice-1", "i467notes/none-1"))
            .Should().Contain(difference => difference.StartsWith("load"));
}
