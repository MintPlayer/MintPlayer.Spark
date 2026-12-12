using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Reflection;

namespace MintPlayer.Spark.Tests.Reflection;

/// <summary>
/// <see cref="SparkIdValues"/> runs for every id the framework reads or writes: the mapper asks
/// <see cref="SparkIdValues.CollectionElementOf"/> for every property it writes, and every deserialized
/// <see cref="Id{T}"/> goes through <see cref="SparkIdValues.FromText"/> (#701 M1).
/// </summary>
public class SparkIdValuesTests
{
    private sealed class Widget;

    private static object? sink;

    [Fact]
    public void CollectionElementOf_finds_the_id_element_of_a_list_an_array_and_an_enumerable()
    {
        SparkIdValues.CollectionElementOf(typeof(List<Id<Widget>>)).Should().Be(typeof(Id<Widget>));
        SparkIdValues.CollectionElementOf(typeof(Id<Widget>[])).Should().Be(typeof(Id<Widget>));
        SparkIdValues.CollectionElementOf(typeof(IEnumerable<Id<Widget>>)).Should().Be(typeof(Id<Widget>));
        SparkIdValues.CollectionElementOf(typeof(List<string>)).Should().BeNull();
        SparkIdValues.CollectionElementOf(typeof(string)).Should().BeNull();
    }

    [Fact]
    public void CollectionElementOf_a_type_asked_before_allocates_nothing()
    {
        // GetInterfaces() builds a new array on every call, so the answer is cached per type.
        var allocated = AllocatedBy(static () => SparkIdValues.CollectionElementOf(typeof(List<Id<Widget>>)));

        allocated.Should().Be(0, "the mapper asks it for every property it writes");
    }

    [Fact]
    public void FromText_makes_a_lowered_typed_id_and_null_for_an_empty_nullable_one()
    {
        SparkIdValues.FromText(typeof(Id<Widget>), "Widgets/A1").Should().Be(Id<Widget>.FromTrusted("widgets/a1"));
        SparkIdValues.FromText(typeof(Id<Widget>?), "Widgets/A1").Should().Be(Id<Widget>.FromTrusted("widgets/a1"));
        SparkIdValues.FromText(typeof(Id<Widget>?), "").Should().BeNull();
        SparkIdValues.FromText(typeof(Id<Widget>), null).Should().Be(default(Id<Widget>));
        SparkIdValues.FromText(typeof(string), "Widgets/A1").Should().Be("Widgets/A1");
    }

    [Fact]
    public void FromText_allocates_no_more_than_boxing_the_id_itself()
    {
        // The id is a struct and FromText returns object, so one box is unavoidable. A MethodInfo.Invoke per call
        // added its argument array on top: 56 bytes a call against the box's 24. The box escapes into a field, or the
        // JIT drops it and the baseline reads 0.
        var direct = AllocatedBy(static () => sink = Id<Widget>.FromTrusted("widgets/a1"));
        var throughFromText = AllocatedBy(static () => sink = SparkIdValues.FromText(typeof(Id<Widget>), "widgets/a1"));

        throughFromText.Should().BeLessThanOrEqualTo(direct, "every deserialized id comes through here");
    }

    private static long AllocatedBy(Action call)
    {
        call();
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 100; i++)
            call();
        return GC.GetAllocatedBytesForCurrentThread() - before;
    }
}
