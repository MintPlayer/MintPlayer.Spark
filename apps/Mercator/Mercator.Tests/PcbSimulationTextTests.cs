using Mercator.Services;

namespace Mercator.Tests;

/// <summary>What the server takes as a library component's simulation model (docs/mercator_simulation_PRD.md D16, D20).</summary>
public class PcbSimulationTextTests
{
    private const string Own = """{"kind":7,"part":"generic diode","settings":[],"pins":[{"unit":0,"node":"a","gate":"","number":"2"},{"unit":0,"node":"k","gate":"","number":"1"}],"text":null}""";
    private const string Text = """{"kind":8,"part":"","settings":[{"name":"volt","value":"5V1"}],"pins":[],"text":{"name":"Mine","entry":"MINE","text":".subckt MINE a b\nr1 a b 1k\n.ends"}}""";

    [Theory]
    [InlineData(Own)]
    [InlineData(Text)]
    [InlineData("""{"kind":1,"part":"","settings":[],"pins":[]}""")]
    public void A_model_as_the_window_writes_it_is_taken(string value) => PcbSimulationText.IsValid(value).Should().BeTrue();

    [Theory]
    [InlineData("")]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("""{"kind":9,"part":"","settings":[],"pins":[]}""")]
    [InlineData("""{"kind":"7","part":"generic diode","settings":[],"pins":[]}""")]
    [InlineData("""{"kind":7,"part":"","settings":[],"pins":[]}""")]
    [InlineData("""{"kind":1,"part":"generic diode","settings":[],"pins":[]}""")]
    [InlineData("""{"kind":8,"part":"","settings":[],"pins":[]}""")]
    [InlineData("""{"kind":8,"part":"","settings":[],"pins":[],"text":{"name":"Mine","entry":"","text":"r1"}}""")]
    [InlineData("""{"kind":1,"part":"","settings":[null],"pins":[]}""")]
    [InlineData("""{"kind":1,"part":"","settings":[],"pins":[{"unit":-1,"node":"a","gate":"","number":"1"}]}""")]
    [InlineData("""{"kind":1,"part":"","settings":[],"pins":[{"unit":0,"node":"a","gate":""}]}""")]
    [InlineData("""{"kind":1,"part":"","settings":[],"pins":[],"more":1}""")]
    public void Anything_else_is_refused(string value) => PcbSimulationText.IsValid(value).Should().BeFalse();

    [Fact]
    public void A_model_text_has_a_limit()
    {
        static string With(int length) => Text.Replace("r1 a b 1k", new string('r', length));
        PcbSimulationText.IsValid(With(PcbSimulationText.MaxModelText - 100)).Should().BeTrue();
        PcbSimulationText.IsValid(With(PcbSimulationText.MaxModelText + 1)).Should().BeFalse();
    }
}
