using System.Globalization;
using System.Text;
using CodeCoverage.Entities;
using CodeCoverage.Forge;

namespace CodeCoverage.MergeQueue;

/// <summary>
/// The queue's own check run on the pull request's head (merge-queue PRD M5): position, state, eviction reason, the
/// effective configuration with each value's source (O15), the excluded checks (O12) and, when a call was refused for a
/// permission, the link to accept it (O17). On a pull request the queue does not hold, the "Not queued" check with the
/// "Add to merge queue" button (§0 O30, <see cref="RenderOffer"/>); on one waiting in line, the "Remove from queue" button
/// (§0 O32).
/// </summary>
public static class MergeQueueCheckRenderer
{
    /// <summary>The title of the check on a pull request the queue does not hold (§0 O30).</summary>
    public const string NotQueuedTitle = "Not queued";

    /// <summary>The title while the gate waits only for names that never reported (#714 C3).</summary>
    public const string StuckTitle = "Waiting for checks that never reported";

    /// <param name="offer">
    /// The run ended without merging and the pull request may be queued again: the check keeps the "Add to merge queue"
    /// button and says how to queue it (§0 O30).
    /// </param>
    /// <param name="buttons">The forge shows buttons on the check and reports clicks back; without it there are none.</param>
    public static ForgeQueueCheck Render(MergeQueueEntry entry, int? position, string? detailsUrl, string? note = null, bool offer = false, bool buttons = false)
    {
        var (state, title) = entry.State switch
        {
            // §0 O32: GitHub shows a check's buttons only once the check has completed, so a pull request waiting in line
            // gets a completed, neutral check with "Remove from queue"; its turn starts a new run, in progress.
            EMergeQueueEntryState.Queued => (buttons ? EForgeQueueCheckState.Neutral : EForgeQueueCheckState.Queued, position is { } p ? $"Queued: #{p} in line" : "Queued"),
            EMergeQueueEntryState.Preparing => (EForgeQueueCheckState.InProgress, "Rebasing onto the latest base"),
            EMergeQueueEntryState.Regenerating => (EForgeQueueCheckState.InProgress, "Regenerating generated files"),
            EMergeQueueEntryState.Publishing => (EForgeQueueCheckState.InProgress, "Publishing the rebased commit"),
            // #714 C3: a wait that only a late workflow, an outside status or a change to the rules can end says so.
            EMergeQueueEntryState.AwaitingChecks => (EForgeQueueCheckState.InProgress, entry.StuckChecks.Count > 0 ? StuckTitle : "Waiting for checks"),
            EMergeQueueEntryState.Merging => (EForgeQueueCheckState.InProgress, "Merging"),
            EMergeQueueEntryState.Merged => (EForgeQueueCheckState.Success, "Merged by the queue"),
            // The title says why the pull request left; with the button (§0 O30), the summary says how to queue it again.
            // An eviction ends red, so the pull request list shows its author an X to act on (owner, 2026-10-15); a
            // dequeue or a refusal is neutral, like a pull request that was never queued. GitHub shows a check's buttons
            // whatever it concluded.
            EMergeQueueEntryState.Evicted => (EForgeQueueCheckState.Failure, Why("Evicted", entry.EvictionReason)),
            EMergeQueueEntryState.Dequeued => (EForgeQueueCheckState.Neutral, "Dequeued"),
            EMergeQueueEntryState.Refused => (EForgeQueueCheckState.Neutral, Why("Refused", entry.EvictionReason)),
            // Red like an eviction: somebody has to act. The line waits for it, so it keeps "Remove from queue".
            EMergeQueueEntryState.Held => (EForgeQueueCheckState.Failure, Why("Held", entry.EvictionReason)),
            _ => (EForgeQueueCheckState.Neutral, entry.State.ToString()),
        };
        offer &= buttons && entry.State is EMergeQueueEntryState.Evicted or EMergeQueueEntryState.Dequeued or EMergeQueueEntryState.Refused;
        var dequeue = buttons && entry.State is EMergeQueueEntryState.Queued or EMergeQueueEntryState.Held;

        var summary = new StringBuilder();
        if (entry.EvictionMessage is { Length: > 0 } message)
        {
            summary.AppendLine(message);
            summary.AppendLine();
        }
        if (offer)
        {
            summary.AppendLine(CultureInfo.InvariantCulture, $"Queue it again with {HowToQueue(entry.Config.Label)}.");
            summary.AppendLine();
        }
        if (dequeue)
        {
            summary.AppendLine(CultureInfo.InvariantCulture,
                $"Take it out of the queue with the **{ForgeQueueCheckAction.Dequeue.Label}** button on this check or a `/dequeue` comment.");
            summary.AppendLine();
        }
        if (entry.EvictionPaths.Count > 0)
        {
            summary.AppendLine("Paths:");
            foreach (var path in entry.EvictionPaths.Take(50))
                summary.AppendLine(CultureInfo.InvariantCulture, $"- `{path}`");
            summary.AppendLine();
        }
        if (entry.PermissionsUrl is { Length: > 0 } url)
        {
            summary.AppendLine(CultureInfo.InvariantCulture, $"The App needs a permission that has not been accepted yet: [accept the new permissions]({url}).");
            summary.AppendLine();
        }
        if (note is { Length: > 0 })
        {
            summary.AppendLine(note);
            summary.AppendLine();
        }
        // #714 C3: each name the wait is stuck on, and the rule that waits for it.
        if (entry.State == EMergeQueueEntryState.AwaitingChecks && entry.StuckChecks.Count > 0)
        {
            summary.AppendLine("Every other check has finished, but these have not reported on the queue's commit:");
            summary.AppendLine();
            foreach (var missing in entry.StuckChecks.Take(50))
                summary.AppendLine(CultureInfo.InvariantCulture, $"- `{Cell(missing.Name)}`: {Cell(missing.Source())}");
            summary.AppendLine();
            summary.AppendLine(entry.StuckChecks.Any(m => m.Required)
                ? (entry.StuckCommented ? "The repository's managers are notified in CodeCoverage. " : string.Empty)
                    + "Running \"Set up rulesets\" there brings the rulesets in line; the queue picks the fix up by itself at its next look."
                : "A check that reported on the pull request before it was queued is waited for until it reports here too."
                    + (entry.RequiredChecks.Count == 0 ? " " + MergeQueueEngine.ExpectedNameFix : string.Empty));
            summary.AppendLine();
        }
        // #714 Dec9: expected names the base's workflow change removed.
        if (entry.DroppedExpectedChecks.Count > 0)
        {
            summary.AppendLine("**No longer waited for** (reported on the queued head, gone since the base changed its workflows): "
                + string.Join(", ", entry.DroppedExpectedChecks.Take(50).Select(c => $"`{Cell(c)}`")));
            summary.AppendLine();
        }

        summary.AppendLine("| | |");
        summary.AppendLine("|---|---|");
        summary.AppendLine(CultureInfo.InvariantCulture, $"| State | {entry.State} |");
        if (position is { } at) summary.AppendLine(CultureInfo.InvariantCulture, $"| Position | {at} |");
        summary.AppendLine(CultureInfo.InvariantCulture, $"| Queued by | @{entry.EnqueuedBy} ({entry.EnqueuedVia.ToString().ToLowerInvariant()}) |");
        summary.AppendLine(CultureInfo.InvariantCulture, $"| Pinned head | `{entry.PinnedHeadSha}` |");
        if (entry.FinalSha is { } final) summary.AppendLine(CultureInfo.InvariantCulture, $"| Final commit | `{final}` |");
        if (entry.DispatchRunUrl is { } run) summary.AppendLine(CultureInfo.InvariantCulture, $"| Regenerate run | {run} |");
        // O36: one row per regenerate workflow run, in the order they ran.
        foreach (var dispatch in entry.Dispatches)
        {
            var runState = dispatch.Succeeded ? "succeeded" : dispatch.Finished ? "finished" : "running";
            summary.AppendLine(CultureInfo.InvariantCulture,
                $"| Regenerate run | `{Cell(dispatch.Workflow)}` {runState}{(dispatch.RunUrl is { } runUrl ? $": {runUrl}" : string.Empty)} |");
        }
        if (entry.MergeCommitSha is { } merged) summary.AppendLine(CultureInfo.InvariantCulture, $"| Merge commit | `{merged}` |");

        // §10.6: how each conflicted path was resolved, and whether a workflow regenerates it.
        if (entry.Resolutions is { Count: > 0 } resolutions)
        {
            summary.AppendLine();
            summary.AppendLine("**Resolved conflicts**");
            summary.AppendLine();
            foreach (var resolution in resolutions.Take(50))
                summary.AppendLine(CultureInfo.InvariantCulture,
                    $"- `{Cell(resolution.Path)}`: {Cell(resolution.Strategy)}{(resolution.Regenerate ? ", regenerated" : string.Empty)}");
        }
        else if (entry.ResolvedPaths.Count > 0)
        {
            summary.AppendLine();
            summary.AppendLine("**Resolved conflicts**");
            summary.AppendLine();
            foreach (var path in entry.ResolvedPaths.Take(50))
                summary.AppendLine(CultureInfo.InvariantCulture, $"- `{Cell(path)}`: take-base, regenerated");
        }

        if (entry.Warnings.Count > 0)
        {
            summary.AppendLine();
            summary.AppendLine("**Warnings**");
            foreach (var warning in entry.Warnings)
                summary.AppendLine(CultureInfo.InvariantCulture, $"- {warning}");
        }

        summary.AppendLine();
        summary.AppendLine(MustReport(entry));

        summary.AppendLine();
        summary.AppendLine("**Checks not waited for** (organization or repository setting; a check a ruleset requires is always waited for): "
            + (entry.Config.CheckExclusions.Count == 0 ? "none" : string.Join(", ", entry.Config.CheckExclusions.Select(c => $"`{c}`"))));

        if (entry.Config.Values.Count > 0)
        {
            summary.AppendLine();
            summary.AppendLine("**Effective configuration**");
            summary.AppendLine();
            summary.AppendLine("| Setting | Value | Source |");
            summary.AppendLine("|---|---|---|");
            foreach (var value in entry.Config.Values)
                summary.AppendLine(CultureInfo.InvariantCulture, $"| `{value.Key}` | {Cell(value.Value)} | {Cell(value.Source)} |");
        }

        return new ForgeQueueCheck(state, title, summary.ToString(), detailsUrl)
        {
            PullRequestNumber = entry.Number,
            Actions = offer ? [ForgeQueueCheckAction.Enqueue] : dequeue ? [ForgeQueueCheckAction.Dequeue] : [],
        };
    }

    /// <summary>
    /// The check on an open, ready pull request into a queue branch that the queue does not hold (§0 O30): completed,
    /// neutral, "Not queued", with the "Add to merge queue" button. The summary says how to queue it and links the
    /// repository's queue panel and the setup guide, when there are https links to give.
    /// </summary>
    public static ForgeQueueCheck RenderOffer(int number, string label, string? panelUrl, string? setupUrl)
    {
        var summary = new StringBuilder();
        summary.AppendLine(CultureInfo.InvariantCulture,
            $"This pull request is not in the merge queue. Queue it with {HowToQueue(label)}. Queueing takes the `write` role on the repository.");
        var links = new[] { panelUrl is null ? null : $"[The repository's merge queue]({panelUrl})", setupUrl is null ? null : $"[Setting up the merge queue]({setupUrl})" }
            .OfType<string>()
            .ToList();
        if (links.Count > 0)
        {
            summary.AppendLine();
            summary.AppendLine(string.Join(" · ", links));
        }

        return new ForgeQueueCheck(EForgeQueueCheckState.Neutral, NotQueuedTitle, summary.ToString(), panelUrl)
        {
            PullRequestNumber = number,
            Actions = [ForgeQueueCheckAction.Enqueue],
        };
    }

    /// <summary>
    /// The check run a head move left behind (§0 D92): completed, neutral, saying where the queue went on. No button: the
    /// pull request's check on its new head carries the one that fits.
    /// </summary>
    public static ForgeQueueCheck RenderSuperseded(int number, string newSha, string? detailsUrl)
        => new(EForgeQueueCheckState.Neutral, $"Superseded: continued on {ShortSha(newSha)}",
            $"The queue moved this pull request to commit `{newSha}`, and its \"{CheckGate.QueueCheckName}\" check continues there.", detailsUrl)
        {
            PullRequestNumber = number,
        };

    /// <summary>
    /// #809 D5: the minimum, what must report on the queue's commit even if it has not started yet: the required checks, or
    /// on a branch that requires none, the queued head's (D45). An entry queued before #809 may carry both.
    /// </summary>
    private static string MustReport(MergeQueueEntry entry)
    {
        static string Names(IEnumerable<string> names) => string.Join(", ", names.Take(50).Select(name => $"`{Cell(name)}`"));

        const string Heading = "**Must report on the queue's commit**";
        if (entry.RequiredChecks.Count == 0)
            return entry.ExpectedChecks.Count == 0
                ? $"{Heading}: nothing beyond the checks that report (the branch requires no check, and none had reported on the queued head)"
                : $"{Heading} (reported on the queued head; the branch requires no check): {Names(entry.ExpectedChecks)}";
        return $"{Heading} (required by the branch): {Names(entry.RequiredChecks)}"
            + (entry.ExpectedChecks.Count == 0 ? string.Empty : $"; reported on the queued head: {Names(entry.ExpectedChecks)}");
    }

    private static string ShortSha(string sha) => sha.Length > 7 ? sha[..7] : sha;

    /// <summary>The ways to queue a pull request from the forge itself; the panel is the fourth.</summary>
    private static string HowToQueue(string label)
        => $"the **{ForgeQueueCheckAction.Enqueue.Label}** button on this check, the `{label}` label or a `/queue` comment";

    private static string Why(string what, string? reason) => reason is { Length: > 0 } ? $"{what}: {reason}" : what;

    private static string Cell(string text) => text.Replace("|", "\\|", StringComparison.Ordinal).Replace('\n', ' ');
}
