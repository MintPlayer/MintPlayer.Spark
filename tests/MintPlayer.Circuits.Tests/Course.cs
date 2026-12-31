using System.Text.Json;
using MintPlayer.Circuits.Spice;

namespace MintPlayer.Circuits.Tests;

/// <summary>A circuit that ran, with what every variable did. The TypeScript tests have the same in libs/circuits/testing.</summary>
public sealed class Course
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly Circuit circuit;
    private readonly List<double> moments = [0];
    private readonly List<double[]> variables = [];

    /// <summary>Starts a circuit and runs it to its end.</summary>
    public Course(string text, double until, double step)
    {
        (circuit, var engine) = CircuitOf(text);
        engine.largestStep = step;
        engine.start();
        variables.Add(Variables(engine));
        while (engine.t < until * (1 - 1e-9))
        {
            engine.step(until).Should().BeTrue($"it is stuck at {engine.t}, at {engine.unsettled}");
            moments.Add(engine.t);
            variables.Add(Variables(engine));
        }
    }

    public static T Fixture<T>(string name) =>
        JsonSerializer.Deserialize<T>(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", name)), Json)!;

    /// <summary>The circuit of a text, set up. Fails when the reader names a problem.</summary>
    public static (Circuit Circuit, Engine Engine) CircuitOf(string text)
    {
        var circuit = new Circuit(Library.read(text));
        circuit.whole();
        var engine = circuit.finish();
        string.Join("; ", circuit.problems.Select(p => $"{p.kind} {p.subject} in {p.path}")).Should().Be("");
        return (circuit, engine);
    }

    /// <summary>The voltage at a moment, on the line between two steps.</summary>
    public double At(string node, double when)
    {
        var n = circuit.node(node);
        var i = Math.Max(1, moments.FindIndex(t => t >= when));
        return variables[i - 1][n] + (variables[i][n] - variables[i - 1][n]) * (when - moments[i - 1]) / (moments[i] - moments[i - 1]);
    }

    /// <summary>The first moment after another one at which the voltage crosses a level, upwards or downwards.</summary>
    public double Crossing(string node, double level, double after, bool up)
    {
        var n = circuit.node(node);
        for (var i = 1; i < moments.Count; i++)
        {
            double before = variables[i - 1][n], now = variables[i][n];
            if (moments[i] > after && (before - level) * (now - level) <= 0 && now != before && now > before == up)
                return moments[i - 1] + (moments[i] - moments[i - 1]) * (level - before) / (now - before);
        }
        return double.NaN;
    }

    public double Highest(string node, double after)
    {
        var n = circuit.node(node);
        return variables.Where((_, i) => moments[i] > after).Max(x => x[n]);
    }

    private static double[] Variables(Engine engine) => [.. Enumerable.Range(0, engine.size).Select(i => engine.x[i])];
}
