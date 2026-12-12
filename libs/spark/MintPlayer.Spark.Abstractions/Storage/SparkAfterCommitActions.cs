namespace MintPlayer.Spark.Abstractions.Storage;

/// <summary>
/// The actions a session runs after its next commit (<see cref="ISparkSession.AfterSaveChanges"/>), for a provider's
/// session to hold: <see cref="Add"/> queues one, <see cref="RunAsync"/> runs them once the commit succeeded, and
/// <see cref="Clear"/> forgets them with the session's other changes.
/// </summary>
public sealed class SparkAfterCommitActions
{
    private readonly List<Func<CancellationToken, Task>> actions = [];

    public void Add(Func<CancellationToken, Task> action)
    {
        ArgumentNullException.ThrowIfNull(action);
        actions.Add(action);
    }

    /// <summary>
    /// Runs the queued actions in order and forgets them, so a later save does not run them again. An action added
    /// while they run waits for the next commit; one that throws stops the rest, which are forgotten with it.
    /// </summary>
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        if (actions.Count == 0)
            return;
        var pending = actions.ToList();
        actions.Clear();
        foreach (var action in pending)
            await action(cancellationToken);
    }

    public void Clear() => actions.Clear();
}
