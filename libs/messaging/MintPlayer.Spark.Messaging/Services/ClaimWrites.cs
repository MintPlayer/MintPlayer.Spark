namespace MintPlayer.Spark.Messaging.Services;

/// <summary>
/// The writes this process makes to one claimed message, kept apart (#839): the owner's saves and the claim's renewal.
/// <para>
/// <b>Why.</b> On a relational store every save of a loaded message checks the version it was read at, and
/// <see cref="ClaimedExecution"/> renews the claim from its own session while the handlers run. A renewal that committed
/// between the owner's read and its save failed that save. <see cref="MessageSession"/> retries such a conflict against the
/// stored version, but its probe and its save were open to the next renewal as well. On a loaded CI runner one attempt
/// took about as long as the renewal interval, three renewals in a row failed all three attempts, and a message whose
/// handler had completed was parked as Failed (CI run 49891066600, SQL Server). RavenDB's session is last-write-wins and
/// never noticed.
/// </para>
/// <para>
/// <b>How.</b> The owner's save holds the gate across all its attempts. A renewal that finds it held skips its turn,
/// because the save carries a fresh claim expiry itself (<see cref="MessageProcessor.ExtendOwnClaim"/>). A renewal holds
/// it while it writes, so a save waits for that write to end and then retries once, against the version the renewal left.
/// </para>
/// <para>
/// In process only: the claim is this process's, so nothing else renews it. Another process that writes the message has
/// taken the claim, and <see cref="MessageSession"/> still reports that as a conflict.
/// </para>
/// </summary>
internal sealed class ClaimWrites
{
    // Never disposed: a run abandoned after its HandlerTimeout (#800 D15) may still save through its session after
    // ClaimedExecution has ended, and a SemaphoreSlim without its wait handle holds nothing to release.
    private readonly SemaphoreSlim gate = new(1, 1);

    /// <summary>For the owner's save: waits for a renewal that is writing, and holds the gate until disposed.</summary>
    public async Task<IDisposable> EnterAsync(CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        return new Held(gate);
    }

    /// <summary>For a renewal: the gate, or null while the owner is saving.</summary>
    public IDisposable? TryEnter() => gate.Wait(0) ? new Held(gate) : null;

    private sealed class Held(SemaphoreSlim gate) : IDisposable
    {
        private int released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref released, 1) == 0)
                gate.Release();
        }
    }
}
