namespace MintPlayer.MP3;

/// <summary>What an MP3 file says about itself, for players to show. Empty texts are left out.</summary>
public sealed record Mp3About
{
    public string? Title { get; init; }

    public string? Composer { get; init; }

    public string? Comment { get; init; }
}
