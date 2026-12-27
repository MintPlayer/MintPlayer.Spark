using Mintbeats.LookupReferences;

namespace Mintbeats.Services;

/// <summary>What the author says when they publish. The names of the members are those of the form, <c>SongPublish</c>.</summary>
public sealed record PublishRequest
{
    public string? Title { get; init; }
    public string? AuthorName { get; init; }
    public string? Description { get; init; }
    public ESongGenre? Genre { get; init; }
    public EMusicOrigin? Origin { get; init; }
    public string? Composer { get; init; }
    public string? Arranger { get; init; }
    public string? OriginSource { get; init; }
    public string? OriginUrl { get; init; }
    public EPublishLicence? Licence { get; init; }
    public bool AllowRemix { get; init; }
    public bool Declaration { get; init; }
}

/// <summary>The rules of publishing that need no store (D32, D44).</summary>
public static class GalleryRules
{
    public const int MaxTitle = 200;
    public const int MaxName = 60;
    public const int MaxText = 2_000;

    /// <summary>The licences a remix of a song under <paramref name="original"/> may be published with.</summary>
    /// <remarks>
    /// Share-alike and non-commercial pass on by their own terms. "All rights reserved, remixing allowed" lets others make a
    /// version here; it gives away nothing more, so the remix cannot either.
    /// </remarks>
    public static bool MayPublishRemixAs(EPublishLicence original, EPublishLicence remix) => original switch
    {
        EPublishLicence.Cc0 => true,
        EPublishLicence.CcBy => remix is not EPublishLicence.Cc0,
        _ => remix == original,
    };

    /// <summary>A Creative Commons licence already lets anybody make their own version, so remixing can't be refused with it.</summary>
    public static bool AllowsRemix(EPublishLicence licence, bool asked) => licence != EPublishLicence.AllRightsReserved || asked;

    /// <summary>Why this can't be published, or null. <paramref name="remixOf"/> is the licence of the song it is a remix of.</summary>
    public static SongRefusal? Check(PublishRequest request, EPublishLicence? remixOf)
    {
        if (request.Title is not { } title || string.IsNullOrWhiteSpace(title) || title.Length > MaxTitle)
            return SongRefusal.Invalid("titleMissing", nameof(request.Title));
        if (CheckName(request.AuthorName) is { } name)
            return name;
        foreach (var (text, field, limit) in new[]
        {
            (request.Description, nameof(request.Description), MaxText),
            (request.Composer, nameof(request.Composer), MaxTitle),
            (request.Arranger, nameof(request.Arranger), MaxTitle),
            (request.OriginSource, nameof(request.OriginSource), 500),
            (request.OriginUrl, nameof(request.OriginUrl), 500),
        })
        {
            if (text?.Length > limit)
                return new(StatusCodes.Status400BadRequest, new("textTooLong", field, limit));
        }

        if (request.Genre is not { } genre || !Enum.IsDefined(genre))
            return SongRefusal.Invalid("genreMissing", nameof(request.Genre));
        if (request.Origin is not { } origin || !Enum.IsDefined(origin))
            return SongRefusal.Invalid("originMissing", nameof(request.Origin));
        if (origin != EMusicOrigin.Own && string.IsNullOrWhiteSpace(request.Composer))
            return SongRefusal.Invalid("composerMissing", nameof(request.Composer));
        if (origin == EMusicOrigin.Permission && string.IsNullOrWhiteSpace(request.OriginSource))
            return SongRefusal.Invalid("permissionMissing", nameof(request.OriginSource));
        // A page shows it as a link: nothing but the web.
        if (!string.IsNullOrWhiteSpace(request.OriginUrl)
            && !(Uri.TryCreate(request.OriginUrl.Trim(), UriKind.Absolute, out var url) && url.Scheme is "http" or "https"))
            return SongRefusal.Invalid("invalidLink", nameof(request.OriginUrl));

        if (request.Licence is not { } licence || !Enum.IsDefined(licence))
            return SongRefusal.Invalid("licenceMissing", nameof(request.Licence));
        if (remixOf is { } original && !MayPublishRemixAs(original, licence))
            return SongRefusal.Invalid("licenceFromOriginal", nameof(request.Licence));
        return request.Declaration ? null : SongRefusal.Invalid("declarationMissing", nameof(request.Declaration));
    }

    /// <summary>A name to publish under: never an e-mail address, which people type where a name is asked.</summary>
    public static SongRefusal? CheckName(string? name)
    {
        name = name?.Trim();
        if (name is not { Length: >= 2 and <= MaxName } || name.Any(char.IsControl))
            return SongRefusal.Invalid("nameMissing", nameof(PublishRequest.AuthorName));
        return name.Contains('@') ? SongRefusal.Invalid("nameIsAddress", nameof(PublishRequest.AuthorName)) : null;
    }
}
