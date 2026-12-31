namespace MintPlayer.Circuits.Tests;

/// <summary>A chart that drives pins. libs/circuits/solver/src/flowchart.test.ts has the rest, in TypeScript.</summary>
public class FlowchartTests
{
    [Fact]
    public void A_pulse_runs_until_the_pin_is_set_again()
    {
        var flow = new Flow();
        flow.nodes.Add(new FlowNode("s", "start"));
        flow.nodes.Add(new FlowNode("p", "pwm") { pin = "OUT", frequency = "1kHz", duty = "25%" });
        flow.nodes.Add(new FlowNode("d", "wait") { duration = "1.5 ms" });
        flow.nodes.Add(new FlowNode("o", "set") { pin = "OUT", mode = "open" });
        flow.links.Add(new FlowLink("s", "out", "p"));
        flow.links.Add(new FlowLink("p", "out", "d"));
        flow.links.Add(new FlowLink("d", "out", "o"));
        FlowchartModule.checkFlow(flow, new List<string> { "OUT" }).Should().BeEmpty();

        var run = new FlowRun(flow);
        run.start(0);
        run.advance(0.01);
        run.take().Select(change => change.state).Should().Equal(PinState.High, PinState.Low, PinState.High, PinState.Low, PinState.Open);
    }
}
