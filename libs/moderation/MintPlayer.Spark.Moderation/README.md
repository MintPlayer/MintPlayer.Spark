# MintPlayer.Spark.Moderation

Community moderation for MintPlayer.Spark (#460, item 12): votes and a reputation ledger on your own
entities, privileges earned as `security.json` groups, ten vote-fraud defences, flags and a review
queue, locks, suspensions, removal with a statement of reasons and one appeal, reports without an
account, and an audit log.

- `MintPlayer.Spark.Moderation.Abstractions` — `IModeratable`, `IModerationRemovable`, `ModerationRights`, `ReputationEventKinds`.
  Reference it from Domain/Library projects.
- `MintPlayer.Spark.Moderation` — the host package. References `MintPlayer.Spark`,
  `MintPlayer.Spark.Authorization` (accounts, lockout, the GDPR hooks) and `MintPlayer.Spark.Cron`.
- UI: `@mintplayer/ng-spark/moderation` (vote widget, flag button, review queue, reputation badge,
  moderator panel, report dialog, removal notice).

Moderation's data are plain documents behind `/spark/moderation/*` (T6), not persistent
objects: an application does not own or sync a model for them. It runs on any Spark store (RavenDB,
SQL Server, PostgreSQL, in memory; #536); the store must support document expiration.

## Setup

```csharp
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.AddAuthentication<SparkUser>();
    spark.AddSoftDelete();   // optional: restore / purge for moderators
    spark.AddHistory();      // optional: revert for moderators
    spark.AddMessaging();    // required: the vote reversal is a durable after-commit interceptor
    spark.AddModeration<SparkUser>();
});
```

```csharp
public class Question : IModeratable
{
    public string? Id { get; set; }
    public string Title { get; set; } = "";
    public string? AuthorId { get; set; }          // stamped by Moderation, immutable after create
    public DateTimeOffset? PostedAt { get; set; }  // stamped by Moderation
}
```

`AuthorId` and `PostedAt` belong to the framework: the interceptor stamps them on create (current user
id, now) and restores the stored values on every later write, whatever the client posted —
otherwise anyone could collect the reputation of someone else's post. Ids only, never names (D8).

A vote never touches the target document (its etag would move and an author editing at the same
time would get a 409): scores live in `moderationtallies/{targetId}`.

## Configuration: `App_Data/moderation.json` (D14)

The file holds the **contents** of `Spark:Moderation`. `AddModeration` inserts it as the
**lowest-precedence** configuration source (for a `WebApplicationBuilder`; otherwise call
`configuration.AddSparkModerationFile()`), so appsettings, user secrets, environment variables and
the command line override any value: `Spark__Moderation__Fraud__MaxVotesCastPerDay=10`. Code
passed to `AddModeration(o => …)` sets defaults that configuration then overrides.

The library ships the defaults as its own layer, `App_Data/moderation.json` (alias `moderation`,
composition D3): the reputation table and the `Upvote`, `Flag`, `Downvote` and `Review` privileges,
each conferring a **slot** (`"Group": "moderation:voters|flaggers|downvoters|reviewers"`). The
application's file composes on top per key (a privilege or event by name, `null` removes, arrays
replaced whole), so it states only what differs, and its `security.json` binds the slots:
`"bindings": { "moderation:voters": ["Voters"], … }`. A privilege's slot resolves to exactly one
group; an unbound one refuses startup. `--spark-describe moderation --layers` prints the composed
section with each value's layer. A fuller application file:

```json
{
  "DownvoteCastTypes": [ "Answer" ],
  "ReverseVotesOnModeratorDelete": true,
  "Privileges": {
    "Upvote":   { "Rep": 15 },
    "Review":   { "Rep": 500, "MinAccountAgeDays": 30, "MinActiveDays": 10 }
  },
  "Earnable": [],
  "Fraud": { "MaxVotesCastPerDay": 30 },
  "NewAccounts": { "AccountAgeDays": 7, "MaxPostsPerDay": 5 },
  "Jobs": { "CreditingSchedule": "*/5 * * * *", "DetectorSchedule": "17 3 * * *" }
}
```

Startup validates the **layered** result against `security.json` and refuses to start on:
an unknown reputation event name; an `Earnable` entry on the destructive list; a privilege whose
group does not exist, is well-known (`anonymous`/`authenticated`), holds a right that is not
earnable, or has no grant at all.

**Earned privileges are bounded (D12).** A reputation-earned group may hold `Query`, `Read`, `New`,
`Edit` (reversible through History), `Vote`, `Downvote`, `Flag`, `Review`, plus what `Earnable`
adds. `Lock`, `Remove`, `Suspend`, `Audit`, `Purge`, `Restore`, `Revert` and `ViewDeleted` are **never**
earnable, not even through `Earnable`.

`dotnet run -- --spark-init-moderation` prints the `security.json` rights to add for each privilege
(`Grants` × every `IModeratable` type in `App_Data/Model`) and for a moderators group. The
`Moderation` pseudo-type's grants (`Review`, `Suspend`, `Audit`) ship in the library's own
`App_Data/security.json`, granted to the slots `moderation:reviewers` and `moderation:moderators`, so
the report leaves them out; the application binds those slots. It writes nothing:

```csharp
var app = builder.Build();
if (await app.RunSparkCommandIfRequestedAsync(args)) return;   // dotnet run -- --spark-init-moderation
```

## Rights (no wildcards, D3)

| Right | Target | Allows |
|---|---|---|
| `Vote` / `Downvote` / `Flag` | each moderatable type | up-vote / down-vote / flag |
| `Lock` | each moderatable type | lock and unlock; holders are exempt from locks |
| `Remove` | each removable type | remove, reinstate, decide appeals; holders may write a removed row |
| `Notice` | each moderatable type | report it, also anonymously (grant to `@anonymous` and `@authenticated`) |
| `Review` | `Moderation` | review queue, case detail, decisions |
| `Suspend` | `Moderation` | suspend, unsuspend, merge sock puppets; merge/suspend decisions |
| `Audit` | `Moderation` | the audit log |

Privileges are applied as groups by a composed group-membership provider (core's
`AddGroupMembershipProvider`, request-cached): the ids come back from `IGroupIdMembershipProvider`.

## Votes and the ledger

- One vote per voter and target: the id is `moderationvotes/{voterId}/{targetId}`; the vote, its
  ledger entries, the tally and the cap counters are one optimistic-concurrency transaction (spike
  S-MOD-E), retried on a fresh session when a concurrent vote won.
- Changing or withdrawing a vote writes a `Retraction` compensation; nothing in the ledger is ever
  edited or deleted except the `Credited` / `CompensatedById` flags.
- Voting on your own post, on a locked post, or while suspended is 400. A target the caller cannot
  see, that does not exist, or whose type is not `IModeratable` is the standard refusal (404, or 401
  when signing in would help) — byte-identical, so the vote and flag endpoints never reveal a hidden
  post (#453).
- Reputation is summed by `SparkView`s with a reduce (`Moderation_ReputationCells`,
  `Moderation_PendingReputation`, `Moderation_VotePairs`): a map-reduce index on RavenDB, a
  `GROUP BY` view on SQL Server and PostgreSQL, deployed from this assembly by core. Every other read
  goes through a row-per-entity view (`Moderation_Votes`, `_Flags`, `_Ledger`, `_IpObservations`,
  `_Cases`, `_Audit`) and loads the documents by id, so RavenDB never builds an auto index. A test
  asserts they deploy (a deploy failure only logs to the console). The privilege provider reads a per-user
  `reputationsummaries/{userId}` summary document, recomputed from the views by the crediting job
  and by every reversal, flag decision and deletion — so a request costs one batched load, never a
  query. A vote does not recompute (it would cost the vote path two index waits); the badge's
  "+N pending" is therefore read live from `Moderation_PendingReputation` by
  `GetReputationAsync`, so a new vote shows at once.
- A reversal of an entry that is already credited is itself credited at once (a decision, like a
  flag outcome), so the total drops when the reversal recomputes the summary, not at the next
  crediting run. A reversal of a still-pending entry, and every retraction, waits for the entry it
  cancels.

## The ten vote-fraud measures (D14)

Every threshold is under `Spark:Moderation:Fraud` (or `NewAccounts`) and overridable.

| # | Measure | Keys (defaults) |
|---|---|---|
| 1 | Every privilege has a reputation, account-age and active-days gate. | `Privileges:*:Rep`, `MinAccountAgeDays`, `MinActiveDays` |
| 2 | Diversity: vote-derived reputation counts toward privileges only from ≥ `max(3, votes/5)` distinct voters over ≥ `votes/4` distinct days; otherwise only non-vote reputation counts. | `DiversityMinVoters` 3, `DiversityVotersDivisor` 5, `DiversityDaysDivisor` 4 |
| 3 | A voter younger than 7 days or under 50 reputation changes the score but gives 0 reputation. | `EligibleVoterMinAgeDays` 7, `EligibleVoterMinReputation` 50 |
| 4 | Caps: 200 rep/recipient/day from votes; 30 votes cast/voter/day (429); a voter→author pair is credited 3×/day and 10×/30 days. | `MaxReputationPerRecipientPerDay`, `MaxVotesCastPerDay`, `MaxCreditedPairVotesPerDay`, `MaxCreditedPairVotesPer30Days` |
| 5 | Delayed crediting: a vote's entries count after `CreditableAfterUtc = cast + 48 h`, credited by a Cron job (a flag written with the vote, not a delayed message). | `CreditDelayHours` 48, `Jobs:CreditingSchedule` |
| 6 | Nightly detector over 30 days: serial (≥ 5 A→B in 24 h) and concentration (≥ 10 votes, ≥ 50 % on one author) are **reversed automatically**; reciprocal voting, fast voting (< 60 s after the post) and registration clusters (accounts created within 1 h sharing a network hash or a non-webmail domain, voting for each other) **open a review case only** (NAT false positives). | `DetectorWindowDays`, `SerialVotesIn24Hours`, `ConcentrationMinVotes`, `ConcentrationPercent`, `ReciprocalMinVotesEachWay`, `FastVoteSeconds`, `FastVoteMinCount`, `RegistrationClusterMinutes`, `WebmailDomains`, `Jobs:DetectorSchedule` |
| 7 | A reversal is a compensating `Reversal` entry `{RuleId, CaseId}`, one per original entry (idempotent by id), never a deletion. The recipient sees "Voting corrected (−N)" without the voters. Merging or deleting an account reverses every vote it cast. | — |
| 8 | Review surface per case: voter→target matrix, timeline vs post creation, account ages and registration methods side by side, "shares a network hash with N accounts" (never the address), reputation before/after, the rule fired; decisions dismiss / reverse / merge / suspend, each audited. | — |
| 9 | Only an HMAC-SHA256 of the truncated address (/24 IPv4, /48 IPv6) is stored, under a key rotated every 30 days and kept Data-Protection-protected; observations expire after 90 days. | `IpKeyRotationDays` 30, `IpObservationRetentionDays` 90 |
| 10 | `SparkUser.CreatedAtUtc` and `RegistrationMethod` (#460 M5, backfilled) feed the age gates and the review surface. An account with no known creation time is treated as brand new. | — |

Out of v1: device fingerprinting, ML/graph Sybil detection, vote fuzzing, shadow bans, automatic
suspension. **Limit:** a patient attacker still farms slowly — the thresholds are visible
configuration. What bounds the damage is that only reversible privileges are earnable.

## Flags, review, locks, suspensions

- `POST /spark/moderation/flag { objectTypeId, id, reason }`: one open flag per user and post,
  joined into `reviewcases/flag/{targetId}` (every id starts with its collection, which a
  relational store requires). Upheld: each flagger `FlagUpheld` (+2, credited at
  once); declined: `FlagDeclined` (0).
- **Lock** (`Lock/T`): `moderationlocks/{targetId}`. For everyone without `Lock/T` a save, AsDetail
  change, custom-action write, revert, delete, restore and purge of the post is **400 "This post is
  locked."**, and the detail page loads without Edit/Delete. A module **sync** passes (the owner
  already decided). `/spark/po/delete-row` writes nothing, so it is not refused — the parent save is.
- **Suspend** (`Suspend/Moderation`): writes `moderationsuspensions/{userId}` first — read by id on
  every request, so the write block and the loss of reputation groups apply to the **next request**
  — then Identity lockout + security-stamp refresh. Measured (spike S-MOD-C, 30-minute
  `SecurityStampValidatorOptions.ValidationInterval`, 1-hour bearer tokens): an existing **cookie**
  keeps authenticating until its next stamp validation (≤ the interval), a **bearer** access token
  until it expires (≤ 1 h); refresh and a new sign-in are refused at once. The server-side block
  covers that window: a suspended user can authenticate but cannot write.
- **New-account throttle**: an account younger than `NewAccounts:AccountAgeDays` creating more
  than `MaxPostsPerDay` moderatable posts in a UTC day gets **429** (`SparkThrottledException`,
  `Retry-After`), not 404.
- A moderator deleting (or purging) someone else's post reverses the votes it earned
  (`content-deleted`); an author deleting their own post keeps them. The reversal is a durable
  after-commit interceptor (`ModerationVoteReversal`): stored in the delete's own commit and run by Messaging
  with retries, so a committed delete always reverses its votes, shortly after.
- Every lock, unlock, suspension, merge, decision, automatic reversal, and moderator
  delete / purge / restore / revert of moderatable content is written to `ModerationAuditEntries`.

## Removal, appeal and notices

For content other people host: a way for anybody to report it, a statement of reasons to its author
when it is removed, one appeal per removal, and telling the reporter the outcome (what the EU Digital
Services Act asks of a hosting service; whether your service complies is yours to judge).

Opt a type in with `IModerationRemovable` (Abstractions):

```csharp
public class Song : IModerationRemovable
{
    public string? Id { get; set; }
    public string? AuthorId { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
    public DateTimeOffset? RemovedAt { get; set; }  // stamped by a removal, cleared by a reinstatement
}
```

⚠️ **A removal hides nothing by itself.** Hide removed rows with your row rules on `RemovedAt`,
keeping them visible to the author and to moderators:

```csharp
rules.For<Song>().Using("Removed")
    .Read((row, me) => row.RemovedAt == null || row.AuthorId == me.UserId || me.IsModerator);
```

- **Remove** (`Remove/T`, never earnable): `/remove { objectTypeId, id, ground, reason, caseId? }`. The
  ground is a configured code, the reason is required (the author reads it). The statement is
  `moderationremovals/{targetId}` (`ModerationRemoval`); it stays after the target is deleted, so you
  can refuse to bring the same thing back (`ISparkModeration.GetRemovalAsync`, which checks **no
  authorization**: application code only). An open flag/notice case of the target is upheld with it.
  `/reinstate { objectTypeId, id, reason? }` undoes it.
- While removed, a save, revert or restore is **400 "This was removed by a moderator."** for everyone
  without `Remove/T`. The author may still delete it.
- **Statement** (`/removal`): to the author (without who decided) and to holders of `Remove/T`; anybody
  else gets the standard refusal. No result without a standing removal.
- **Appeal** (`/appeal { text }`): the author only, once per removal; it opens a case of kind `appeal`.
  `/appeal/decide { reinstate, reason }` (`Remove/T`) records who decided; it may be the one who removed.
  A target that is soft-deleted and hidden from the moderator has to be restored before it is decided.
- **Notice** (`Notice/T`, grant it to `@anonymous` and `@authenticated`): `/notice { ground, explanation,
  name?, email?, goodFaith }`. Explanation and good faith are required, and an e-mail address unless
  signed in. A notice is `moderationnotices/{guid}` and joins the target's flag case (`NoticeCount`), so
  uphold, decline or removal settles it. Name and e-mail are personal data: reviewers see them, the
  content's author never does, and a decided notice expires after `Notices:RetentionDays` (180).
  Limits per UTC day: `Notices:MaxPerDayPerTarget` (20) and `MaxPerDayPerNetwork` (10, the HMAC of the
  truncated address, measure 9), answered 429. Texts are at most 5000 characters. Behind a proxy,
  configure forwarded headers, or every reporter shares one network.
- **Grounds**: `Spark:Moderation:Grounds` (default `copyright`, `illegal`, `harassment`, `spam`,
  `other`); `/grounds` lists them. The text of a code is the translation `moderation.ground.<code>`, so
  add one for a code of your own.

### Telling people: `IModerationDecisionHandler`

`services.AddScoped<IModerationDecisionHandler, MyMailer>()`, any number. `RemovedAsync`,
`ReinstatedAsync` (also an accepted appeal), `AppealDeclinedAsync`, `NoticeReceivedAsync` and
`NoticeDecidedAsync(notice, upheld)`, each optional. The message is stored in the decision's own
commit and delivered by Messaging, per handler, at least once: a handler that throws is logged and
retried, and never undoes the decision. It runs outside the request (no current user), and reads the
document when it is delivered.

### Writing content on your own session

A raw session write is **not intercepted**: it is not refused for a suspension, a lock or a removal,
and `AuthorId`, `PostedAt` and `RemovedAt` are whatever you write. Before storing an `IModeratable`
yourself, call `ISparkModeration.EnsureMayPostAsync(entity, id)`. It needs a signed-in caller and
**checks no right**.

- Nothing stored under `id`: refuses a suspended caller and an id with a standing removal (400),
  applies the new-account throttle (429; counted on the request session, so it commits with your
  `SaveChangesAsync`) and stamps `AuthorId` and `PostedAt`.
- Something stored: refuses a suspended caller, a lock and a removal as a save does, and restores
  `AuthorId`, `PostedAt` and `RemovedAt` from the stored document.

## Endpoints (`POST`, antiforgery, ids in the body)

`/spark/moderation/vote`, `/votes`, `/flag`, `/lock`, `/unlock`, `/status`, `/reputation`,
`/reputation/history`, `/cases`, `/case`, `/case/decide`, `/suspend`, `/unsuspend`, `/merge`,
`/audit`, `/remove`, `/reinstate`, `/removal`, `/appeal`, `/appeal/decide`, `/notice` (anonymous),
`/grounds` (anonymous). Service API: `ISparkModeration`.

`ISparkModerationJobs` runs the Cron jobs' work on demand — `RunCreditingAsync` (crediting +
summary recompute), `RunFraudDetectorAsync`, `RecomputeReputationAsync(userIds)` — for an operator
after a threshold change, or an end-to-end test that must not wait for the schedule. It checks no
right (the jobs have no caller either) and is never mapped by the package; `apps/QnA` exposes it only
to its E2E host.

## GDPR (D8)

- `ISparkAccountDeletionHandler`: reverses every vote the account cast, deletes its votes,
  flags, network observations, profile, summary and suspension, and anonymises the ledger (entries
  stay — other users' reputation is made of them — but name `deleted-user`). Notices the account sent
  lose their name and e-mail; removals about its content keep no user id. Idempotent.
- `ISparkPersonalDataContributor` (`moderation` section): votes cast, flags raised,
  reputation, suspension, the removals about the account's content and the notices it sent.
- RavenDB revisions of moderation documents are not rewritten (see the authorization guide).

### Network observations: legitimate-interest assessment (template)

*Purpose.* Detect coordinated voting fraud (sock-puppet rings) that would otherwise let accounts
earn moderation privileges they did not earn. *Necessity.* Account age and voting patterns alone
cannot tell one person with five accounts from five people; a coarse network signal can, and no less
intrusive signal was found. *Minimisation.* Only an HMAC of the /24 (IPv4) or /48 (IPv6) network is
stored, never the address; the key rotates every 30 days and is protected by the application's Data
Protection key ring, stored outside the database; observations expire after 90 days; a match only
opens a case for a human, never an automatic sanction; reviewers see a count ("shares a network with
N accounts"), never a network. *Balance.* Users can reasonably expect a community site to protect
its voting from manipulation; the data cannot identify a person or a location on its own.

### Privacy-notice text (template)

> To protect voting on this site from manipulation, we keep a one-way, keyed fingerprint of the
> network you connect from (not your IP address) for 90 days. It is used only to spot groups of
> accounts that vote for each other from the same network, and a moderator reviews every such case.

## Tests

`tests/MintPlayer.Spark.Tests/Moderation/`: spikes S-MOD-A (indexes), S-MOD-C (suspension), S-MOD-D
(lock per write path), S-MOD-E (atomic vote), and one deterministic test per fraud measure on a
controllable `TimeProvider`.
