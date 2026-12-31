namespace MintPlayer.Circuits.Tests;

/// <summary>What the fixtures, which are SPICE texts, cannot say. libs/circuits/solver/src/solver.test.ts does the same in TypeScript.</summary>
public class SolverTests
{
    [Fact]
    public void It_tells_what_has_a_way_to_ground_and_where_a_current_is_forced_into_what_has_none()
    {
        var engine = new Engine(6);
        engine.add(new Source(1, 0, 10));
        engine.add(new Resistor(1, 2, 1000));
        // Behind a capacitor.
        engine.add(new Capacitor(2, 3, 1e-9, 0));
        engine.add(new Diode(3, 4, 1e-14, 1, 0));
        engine.add(new CurrentSource(1, 5, 1e-3));
        // Round in what hangs together: nothing goes in or out.
        engine.add(new CurrentSource(3, 4, 1e-3));
        var paths = engine.paths(6);
        new[] { 1, 2, 3, 4, 5, 6 }.Select(paths.root).Should().Equal(0, 0, 3, 3, 5, 6);
        new[] { 3, 4, 5, 6 }.Select(paths.pushed).Should().Equal(false, false, true, false);
    }

    [Fact]
    public void A_knob_can_be_turned_while_it_runs()
    {
        var engine = new Engine(2);
        var knob = new Resistor(1, 2, 1000);
        engine.add(new Source(1, 0, 10));
        engine.add(knob);
        engine.add(new Resistor(2, 0, 1000));
        engine.add(new Capacitor(2, 0, 1e-9, 0));
        engine.setup();
        engine.start().Should().Be(Start.Rested);
        Run(engine, 1e-5);
        SpiceTests.Near(engine.x[2], 5, 1e-6, "before");
        knob.ohm = 3000;
        engine.jump();
        Run(engine, 1e-4);
        SpiceTests.Near(engine.x[2], 2.5, 1e-4, "after");
    }

    [Fact]
    public void A_source_is_swept_over_a_diode()
    {
        var engine = new Engine(2);
        var source = new Source(1, 0, 0);
        engine.add(source);
        engine.add(new Resistor(1, 2, 1000));
        engine.add(new Diode(2, 0, 1e-14, 1, 0));
        engine.setup();
        var sweep = new DcSweep(engine, source, 0, 5, 11);
        var volts = new List<double>();
        while (sweep.next()) volts.Add(engine.x[2]);
        volts.Count.Should().Be(11);
        SpiceTests.Near(volts[0], 0, 1e-6, "without a voltage");
        SpiceTests.Near(volts[10], 0.6931, 5e-4, "at 5 V");
    }

    [Fact]
    public void A_counter_follows_the_clock_of_a_Schmitt_inverter()
    {
        const int bits = 4, supply = 3 + bits;
        var engine = new Engine(supply);
        var logic = new Logic(engine);
        engine.add(new Source(supply, 0, 5));
        Signal level = new(), clock = new(), reset = new() { high = true };
        logic.reads(new InputPin(2, 0, supply, 1.6, 2.7, false, level));
        logic.gate(GateKind.Not, [level], clock, 1e-8);
        logic.drives(new OutputPin(1, 0, supply, 50, 6e-9), clock);
        engine.add(new Resistor(1, 2, 10_000));
        engine.add(new Capacitor(2, 0, 6.4e-8, 0));
        var counted = new List<Signal>();
        var from = clock;
        for (var i = 0; i < bits; i++)
        {
            Signal q = new(), not = new();
            logic.gate(GateKind.FlipFlop, [not, from, reset], q, 1.5e-8);
            logic.gate(GateKind.Not, [q], not, 8e-9);
            logic.drives(new OutputPin(3 + i, 0, supply, 50, 6e-9), q);
            engine.add(new Resistor(3 + i, 0, 330));
            counted.Add(q);
            from = not;
        }
        engine.largestStep = 1e-5;
        engine.setup();
        logic.start();
        var rises = new List<double>();
        var was = clock.high;
        while (engine.t < 0.02 * (1 - 1e-9))
        {
            logic.step(0.02).Should().BeTrue();
            if (clock.high && !was) rises.Add(engine.t);
            was = clock.high;
        }
        var period = 10_050 * 6.4e-8 * (Math.Log(3.4 / 2.3) + Math.Log(2.7 / 1.6));
        SpiceTests.Near((rises[^1] - rises[0]) / (rises.Count - 1) / period, 1, 0.005, "the period");
        counted.Select((bit, i) => bit.high ? 1 << i : 0).Sum().Should().Be(rises.Count % 16);
    }

    [Theory]
    [InlineData(5, 4, 5 * 1000 / 1050.0)]
    [InlineData(3.3, 2.5, 3.3 * 1000 / 1050)]
    [InlineData(5, 3, 0)]
    [InlineData(0, 4, 0)]
    public void An_output_takes_its_level_and_its_current_from_the_supply(double volt, double input, double wanted)
    {
        var engine = new Engine(3);
        var logic = new Logic(engine);
        var supply = new Source(1, 0, volt);
        Signal signal = new(), q = new();
        engine.add(supply);
        engine.add(new Source(2, 0, input));
        logic.reads(new InputPin(2, 0, 1, 0.3, 0.7, true, signal));
        logic.gate(GateKind.Buffer, [signal], q, 1e-8);
        logic.drives(new OutputPin(3, 0, 1, 50, 5e-9), q);
        engine.add(new Resistor(3, 0, 1000));
        engine.setup();
        logic.start();
        SpiceTests.Near(engine.x[3], wanted, 1e-5, "the output");
        SpiceTests.Near(-engine.x[supply.branch], wanted / 1000, 1e-7, "the supply's current");
    }

    private static void Run(Engine engine, double until)
    {
        while (engine.t < until * (1 - 1e-9)) engine.step(until).Should().BeTrue();
    }
}
