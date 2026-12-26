namespace Cadenza.Services;

/// <summary>
/// Why a request was refused. <see cref="Error"/> is a code; its text is <c>songs.errors.{Error}</c> in
/// App_Data/translations.json, in every language.
/// </summary>
public sealed record SongRefusalBody(string Error, string? Field = null, long? Limit = null, long? Version = null, IReadOnlyList<SongPartHolder>? Holders = null);

/// <summary>A refusal with its HTTP status.</summary>
public sealed record SongRefusal(int Status, SongRefusalBody Body)
{
    public string TranslationKey => "songs.errors." + Body.Error;

    public IResult ToResult() => TypedResults.Json(Body, statusCode: Status);

    public static SongRefusal Invalid(string error, string? field = null) => new(StatusCodes.Status400BadRequest, new(error, field));

    /// <summary>422: a quota of the account or the song.</summary>
    public static SongRefusal Quota(string error, long limit) => new(StatusCodes.Status422UnprocessableEntity, new(error, Limit: limit));

    /// <summary>409: somebody saved first. The client fetches what it missed and saves again.</summary>
    public static SongRefusal Conflict(long version) => new(StatusCodes.Status409Conflict, new("versionConflict", Version: version));

    /// <summary>423: somebody else holds a part the save touches.</summary>
    public static SongRefusal Held(IReadOnlyList<SongPartHolder> holders) => new(StatusCodes.Status423Locked, new("partHeld", Holders: holders));

    /// <summary>410: the saves asked for are no longer kept; the client loads the content again.</summary>
    public static SongRefusal Gone(long version) => new(StatusCodes.Status410Gone, new("savesGone", Version: version));
}
