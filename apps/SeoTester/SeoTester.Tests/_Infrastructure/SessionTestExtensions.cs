namespace SeoTester.Tests._Infrastructure;

internal static class SessionTestExtensions
{
    /// <summary>
    /// Every stored <typeparamref name="T"/> whose id starts with <paramref name="idPrefix"/>, in id order: the store's
    /// documents, not this session's unsaved changes (<see cref="ISparkSession.StreamStartingWithAsync{T}"/>, #756 A3).
    /// </summary>
    public static async Task<List<T>> StartingWithAsync<T>(this ISparkSession session, string idPrefix, CancellationToken cancellationToken = default)
        where T : class
    {
        var documents = new List<T>();
        await foreach (var result in session.StreamStartingWithAsync<T>(idPrefix, cancellationToken))
            documents.Add(result.Document);
        return documents;
    }
}
