using MintPlayer.Spark.EditorHosting;

namespace Mintbeats.Services;

/// <summary>
/// Why a request was refused. <see cref="Code"/> is a code; its text is <c>songs.errors.{Code}</c> in
/// App_Data/translations.json, in every language. <c>lease</c> and <c>content.version</c> are the names the shared co-editing
/// client knows (<c>@mintplayer/ng-spark/co-editing</c>).
/// </summary>
public sealed record SongRefusalBody(string Code, string? Field = null, long? Limit = null, long? Version = null, IReadOnlyList<EditorPartElsewhere>? Holders = null);

/// <summary>A refusal with its HTTP status.</summary>
public sealed record SongRefusal(int Status, SongRefusalBody Body)
{
    public string TranslationKey => "songs.errors." + Body.Code;

    public IResult ToResult() => TypedResults.Json(Body, statusCode: Status);

    public static SongRefusal Invalid(string error, string? field = null) => new(StatusCodes.Status400BadRequest, new(error, field));

    /// <summary>422: a quota of the account or the song.</summary>
    public static SongRefusal Quota(string error, long limit) => new(StatusCodes.Status422UnprocessableEntity, new(error, Limit: limit));

    /// <summary>409: somebody saved first. The client fetches what it missed and saves again.</summary>
    public static SongRefusal Conflict(long version) => new(StatusCodes.Status409Conflict, new("content.version", Version: version));

    /// <summary>409: the page is older than one that saved the song, and would drop what it does not know. It has to be loaded anew.</summary>
    public static SongRefusal Outdated() => new(StatusCodes.Status409Conflict, new("outdated"));

    /// <summary>423: somebody else holds a part the save touches.</summary>
    public static SongRefusal Held(IReadOnlyList<EditorPartElsewhere> holders) => new(StatusCodes.Status423Locked, new("lease", Holders: holders));

    /// <summary>409: the saves asked for are no longer kept; the client loads the content again.</summary>
    public static SongRefusal Gone(long version) => new(StatusCodes.Status409Conflict, new("savesGone", Version: version));
}
