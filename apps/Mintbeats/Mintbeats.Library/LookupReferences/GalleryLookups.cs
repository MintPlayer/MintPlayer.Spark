using MintPlayer.Spark.Abstractions;

namespace Mintbeats.LookupReferences;

/// <summary>What kind of music a published song is, to browse by.</summary>
public enum ESongGenre
{
    Other = 0,
    Classical = 1,
    Folk = 2,
    Pop = 3,
    Rock = 4,
    Jazz = 5,
    Electronic = 6,
    Soundtrack = 7,
    Sacred = 8,
    Children = 9,
}

public sealed class SongGenre : TransientLookupReference<ESongGenre>
{
    private SongGenre() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<SongGenre> Items { get; } =
    [
        new SongGenre
        {
            Key = ESongGenre.Classical,
            Values = _TS("Classical", "Classique", "Klassiek"),
        },
        new SongGenre
        {
            Key = ESongGenre.Folk,
            Values = _TS("Folk and traditional", "Folk et traditionnel", "Folk en traditioneel"),
        },
        new SongGenre
        {
            Key = ESongGenre.Pop,
            Values = _TS("Pop", "Pop", "Pop"),
        },
        new SongGenre
        {
            Key = ESongGenre.Rock,
            Values = _TS("Rock and metal", "Rock et metal", "Rock en metal"),
        },
        new SongGenre
        {
            Key = ESongGenre.Jazz,
            Values = _TS("Jazz and blues", "Jazz et blues", "Jazz en blues"),
        },
        new SongGenre
        {
            Key = ESongGenre.Electronic,
            Values = _TS("Electronic", "Électronique", "Elektronisch"),
        },
        new SongGenre
        {
            Key = ESongGenre.Soundtrack,
            Values = _TS("Film and games", "Films et jeux", "Film en games"),
        },
        new SongGenre
        {
            Key = ESongGenre.Sacred,
            Values = _TS("Sacred", "Musique sacrée", "Religieus"),
        },
        new SongGenre
        {
            Key = ESongGenre.Children,
            Values = _TS("For children", "Pour enfants", "Voor kinderen"),
        },
        new SongGenre
        {
            Key = ESongGenre.Other,
            Values = _TS("Something else", "Autre", "Iets anders"),
        },
    ];
}

/// <summary>What others may do with a published song (docs/mintbeats_PRD.md D32, D44).</summary>
public enum EPublishLicence
{
    /// <summary>Listening only, and remixing in Mintbeats when the author allows it.</summary>
    AllRightsReserved = 0,
    CcBy = 1,
    CcBySa = 2,
    CcByNc = 3,
    Cc0 = 4,
}

public sealed class PublishLicence : TransientLookupReference<EPublishLicence>
{
    private PublishLicence() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<PublishLicence> Items { get; } =
    [
        new PublishLicence
        {
            Key = EPublishLicence.AllRightsReserved,
            Values = _TS("All rights reserved", "Tous droits réservés", "Alle rechten voorbehouden"),
        },
        new PublishLicence
        {
            Key = EPublishLicence.CcBy,
            Values = _TS("CC BY 4.0: anything, with your name", "CC BY 4.0 : tout, avec votre nom", "CC BY 4.0: alles, met jouw naam erbij"),
        },
        new PublishLicence
        {
            Key = EPublishLicence.CcBySa,
            Values = _TS(
                "CC BY-SA 4.0: anything, with your name and under the same licence",
                "CC BY-SA 4.0 : tout, avec votre nom et sous la même licence",
                "CC BY-SA 4.0: alles, met jouw naam erbij en onder dezelfde licentie"),
        },
        new PublishLicence
        {
            Key = EPublishLicence.CcByNc,
            Values = _TS(
                "CC BY-NC 4.0: not for money, with your name",
                "CC BY-NC 4.0 : sans but commercial, avec votre nom",
                "CC BY-NC 4.0: niet voor geld, met jouw naam erbij"),
        },
        new PublishLicence
        {
            Key = EPublishLicence.Cc0,
            Values = _TS("CC0: anything, no conditions", "CC0 : tout, sans conditions", "CC0: alles, zonder voorwaarden"),
        },
    ];
}

/// <summary>Whose music it is, as the publisher states it (D27, D32).</summary>
public enum EMusicOrigin
{
    Own = 1,
    PublicDomain = 2,
    Permission = 3,
}

public sealed class MusicOrigin : TransientLookupReference<EMusicOrigin>
{
    private MusicOrigin() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MusicOrigin> Items { get; } =
    [
        new MusicOrigin
        {
            Key = EMusicOrigin.Own,
            Values = _TS("I wrote it myself", "Je l'ai écrit moi-même", "Ik heb het zelf geschreven"),
        },
        new MusicOrigin
        {
            Key = EMusicOrigin.PublicDomain,
            Values = _TS(
                "It is in the public domain (the composer died more than 70 years ago)",
                "Il est dans le domaine public (le compositeur est mort depuis plus de 70 ans)",
                "Het is publiek domein (de componist stierf meer dan 70 jaar geleden)"),
        },
        new MusicOrigin
        {
            Key = EMusicOrigin.Permission,
            Values = _TS(
                "Somebody else wrote it, and I have permission or a licence",
                "Quelqu'un d'autre l'a écrit, et j'ai une autorisation ou une licence",
                "Iemand anders schreef het, en ik heb toestemming of een licentie"),
        },
    ];
}
