using MintPlayer.Spark.Abstractions;

namespace Mintbeats.LookupReferences;

/// <summary>
/// What somebody may do with a song (docs/mintbeats_PRD.md D10). The owner is the song's creator and has no member document;
/// a member is a viewer or an editor. The values are ordered, so "at least an editor" is <c>&gt;=</c>.
/// </summary>
public enum ESongRole
{
    Viewer = 1,
    Editor = 2,
    Owner = 3,
}

/// <summary>The roles a member can be given. Ownership is not given away, so it is not in the list.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class SongRole : TransientLookupReference<ESongRole>
{
    private SongRole() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<SongRole> Items { get; } =
    [
        new SongRole
        {
            Key = ESongRole.Viewer,
            Values = _TS("Viewer", "Lecteur", "Lezer"),
        },
        new SongRole
        {
            Key = ESongRole.Editor,
            Values = _TS("Editor", "Éditeur", "Bewerker"),
        },
    ];
}
