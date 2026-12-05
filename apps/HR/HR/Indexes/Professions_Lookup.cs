using System.ComponentModel;
using System.Linq.Expressions;
using HR.Entities;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;

namespace HR.Indexes;

/// <summary>
/// Profession's default index, written by hand beside the one <c>[GenerateIndex]</c> emits for it
/// (<c>Professions_Overview</c>). The explicit claim wins (<c>docs/default_index_PRD.md</c>, D5): the generator sees it
/// and emits its own index without the <c>[DefaultIndex]</c> marker, so the catalog elects this one at startup with no
/// conflict. The generated index stays deployed and queryable; it simply no longer shapes the model or serves lookups.
/// </summary>
/// <remarks>
/// <para>
/// A hand-written index earns its place by computing what the generator cannot: here the <see cref="VProfessionLookup.Label"/>
/// that pairs a profession with its regime, so the list tells "Nurse (Employee)" from "Nurse (Freelance)" and search
/// finds either word. Naming the type in <c>[DefaultIndex]</c> is the point of the demo; naming another type is SPARK051.
/// </para>
/// <para>
/// A view (#756), so it runs on every store: a RavenDB static index there, a SQL view elsewhere. It keeps the name of the
/// native index it replaces, and the deployment deletes that one (<c>Professions/Lookup</c>). Search matches a part of
/// the label on every store: a view's string fields are searched by wildcard, which needs no full-text field.
/// </para>
/// </remarks>
[DefaultIndex(typeof(Profession))]
[Description("Professions with their regime in one label")]
public sealed class Professions_Lookup : SparkView<VProfessionLookup>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VProfessionLookup>>> Map => s =>
        from profession in s.Set<Profession>()
        select new VProfessionLookup
        {
            Id = s.IdOf(profession),
            Description = profession.Description,
            Regime = profession.Regime,
            Label = profession.Description + " (" + profession.Regime + ")",
        };
}

/// <summary>The row of <see cref="Professions_Lookup"/>, and so the shape of <c>Profession.json</c>'s list columns.</summary>
public class VProfessionLookup
{
    public string? Id { get; set; }
    public string Description { get; set; } = string.Empty;
    public string Regime { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
}
