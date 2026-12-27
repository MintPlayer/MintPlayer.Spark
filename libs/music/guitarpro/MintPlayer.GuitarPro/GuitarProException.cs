namespace MintPlayer.GuitarPro;

/// <summary>Why a file can't be read.</summary>
public enum GuitarProError
{
    /// <summary>It isn't a Guitar Pro file, or says something impossible.</summary>
    Invalid,
    /// <summary>It ends too early.</summary>
    Truncated,
    /// <summary>It isn't a version that this package reads.</summary>
    Unsupported,
    /// <summary>It has more bars, tracks, notes or bytes than is taken.</summary>
    TooLarge,
}

/// <summary>A file that can't be read.</summary>
public sealed class GuitarProException : Exception
{
    internal GuitarProException(GuitarProError reason, Exception inner)
        : base($"The Guitar Pro file can't be read: {reason}.", inner)
    {
        Reason = reason;
    }

    public GuitarProError Reason { get; }
}
