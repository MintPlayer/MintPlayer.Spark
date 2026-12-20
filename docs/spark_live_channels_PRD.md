# One WebSocket per tab: an app's own channels over `/spark/live` — PRD and plan

Issue: [#916](https://github.com/MintPlayer/MintPlayer.Spark/issues/916).

**Status (2026-12-20):** researched; the spikes S1 and S2 are answered (§7). D1, D2 and D3 are the owner's. Every other decision in §4 is Claude's and open to the owner's override.

This file is both the PRD and the plan. It builds on:
- `docs/guide-live-updates.md` and `docs/seo_analyzer_PRD.md` X4, D24, D33–D36: Spark's live socket;
- `docs/mercator_multi_board_PRD.md` §8.2 ("MB"): the saves, leases and replay that Mercator's channel carries.

## 0. Resume here

- **Order:** after #915 (MB M3), which changes the channel this replaces, and before MB M4 (projects), whose page follows its documents over the same socket.
- **NOW:** everything is written and S5 is answered; what is left is the queue.
- One pull request, with this file in it (no pull request with only documents).

## 1. Goal

The owner, 2026-12-20:

> So will we now only need a single websocket per client? Or is that something you want to fix later?
>
> Maybe we should make "single websocket per tab" a separate issue with a separate pull-request? … Addressed first, before continuing on this pull-request?
>
> Make sure you also investigated the already-existing "/live" spark endpoint
>
> And I prefer websocket over signalR

A tab has one WebSocket, whatever it follows: a list, the bell, an open drawing, the drawings it is linked to, a project.

## 2. What is there now

### 2.1 The sockets of one Mercator tab

| What | Where | Sockets |
|---|---|---|
| The bell, on every page of a signed-in user | `shell.component.ts:33`, over `/spark/live` | 1 |
| The open drawing: saves, leases, restores, rasters | `viewer/drawing-edit-session.ts`, `/api/mercator/drawings/{key}/live?since=` | 1 |
| The drawings it is linked to | `viewer/links/document-links.ts`, through `live-channels.ts` | 1 per source |
| The enclosures around a design's boards | `viewer/links/enclosures.ts`, through a `LiveChannels` of its own | 1 per enclosure |

A design whose edge comes from its enclosure has two sockets for that one drawing.

### 2.2 Spark's `/spark/live`

It is a plain WebSocket with one JSON object per text frame, and `docs/guide-live-updates.md` says what it is for: "One WebSocket per browser tab carries every subscription". Read in the code:

| | What it does | Where |
|---|---|---|
| Subscriptions | named by the client (`sub`), at most 50 per socket; one that is refused leaves the socket open, with one answer for unknown, forbidden and not live | `Live/LiveConnection.cs` `SubscribeAsync` |
| Access | every push reads again in a fresh scope, and everything is read again once a minute | `EvaluateAsync`, `Revalidate` |
| Sign-in | closed with `4401` when the ticket expires or after 30 minutes; the client comes back at once with its current cookie | `Endpoints/Live/LiveSocket.cs`, `WorkAsync` |
| Sockets | 5 per user; the next one is closed with `4429`, and that tab doesn't try again | `SparkLiveOptions`, `LiveHub` |
| Slow client | a frame that isn't taken in 10 s aborts the socket | `SendAsync` |
| Heartbeat | `ping` after 30 s of silence | `WorkAsync` |
| Client | one service for the whole tab; opens at the first watcher, closes after the last; 1–30 s backoff with jitter; subscribes to everything again | `ng-spark/services/src/spark-live.service.ts` |

**What it can't do:** a subscription is the latest state of an object or a page, kept as a "dirty" mark. What happens in between is skipped, by design. An editor needs every save, in order, from
the version it has. Nothing in the service or on the server lets an app add a kind of subscription.

**What it says about direction:** subscriptions are reads; whatever changes something stays on HTTP, where antiforgery is.

### 2.3 What Mercator's channel does that has to stay

1. Messages: `ops` (a save: up to 10,000 operations, in a request of up to 32 MB), `lease` (asked, let go, taken), `restored`, `raster`. All go from the server to the tab; what a tab sends is dropped.
2. Each socket gets its messages in one order. A save comes before the lease that is let go after it.
3. The saves after `since` first, under the same lock that registers the tab, so none is missed or doubled. The server keeps two minutes of saves, at most 1 MiB per drawing.
4. After a reconnect the edit session also renews its leases.
5. Only the drawing's owner may follow it.

### 2.4 What is wrong with it today

Found by reading on 2026-12-20; none was reproduced yet.

- **F1.** When `since` is older than what the server keeps, nobody says so. The tab finds out when a later save arrives, waits ten seconds, and reports a conflict if it has changes.
- **F2.** One save larger than 1 MiB pushes all the older ones out of what is kept.
- **F3.** A changed coordinate system is told with the version unchanged, so a tab that was disconnected at that moment never hears of it.
- **F4.** A lease that is asked for while the holder is disconnected is never heard: "Edit here" stays waiting.
- **F5.** A linked drawing's channel reads nothing again after a reconnect. What was saved meanwhile shows at the next save.
- **F6.** When a save goes through but its answer is lost, the tab ignores the news of its own save, sends the old version again, and ends in a conflict.
- **F7.** The owner is checked once. After signing out, an expired sign-in or a deleted drawing the socket stays open. A delete is told to nobody.
- **F8.** Refused sockets (signed out, deleted) are tried again every five seconds, for ever. There is no heartbeat, no limit on what waits for a slow tab, and no jitter after a server restart.
- **F9.** A linked drawing's saves are sent whole to a tab that only wants to know that something changed.

F7 and F8 are what `/spark/live` already does right.

## 3. How others do it

Read on 2026-12-20:

- **graphql-ws** ([protocol](https://github.com/enisdenjo/graphql-ws/blob/master/PROTOCOL.md)): the client picks each id; an error ends only that subscription; only a malformed frame closes the socket. `/spark/live` has the same shape.
- **Phoenix Channels** ([guide](https://phoenix.hexdocs.pm/channels.html)): an app defines channels by topic; each join is checked and answered by itself; after a drop the client joins again.
- **Hocuspocus** ([release 2.0](https://github.com/ueberdosis/hocuspocus/releases/tag/v2.0.0)): many documents over one socket, each message with its document's name.
- **SignalR** ([security](https://learn.microsoft.com/en-us/aspnet/core/signalr/authn-and-authz)): keeps the user of the moment of connecting, and advises to send notices over the socket and large contents over HTTP. Not used (D2).
- **Figma** ([article](https://madebyevan.com/figma/how-figmas-multiplayer-technology-works/)): after a drop it loads the document afresh instead of replaying.

No source was found for replay per channel, for keeping a large message from holding up small ones, or for whether Traefik passes WebSockets over HTTP/2 on. The first two are S2 and S3, the last is S4: here it isn't asked to, as the proxy doesn't offer it.

## 4. Decisions

- **D1 (owner).** One WebSocket per tab, in an issue and a pull request of its own, before MB M4.
- **D2 (owner).** Plain WebSockets, no SignalR.
- **D3 (owner, 2026-12-20: Q1 = A).** `/spark/live` carries channels that an app defines. Mercator gets no socket of its own: the guide promises one per tab, the bell already holds one, and signing in again, the heartbeat,
  backoff and the slow client are solved there. *Not chosen: a second socket with the same shape in Mercator (Q1).*
- **D4.** A channel goes one way, from the server to the tab. A tab says what it follows and from where; everything that changes something stays on HTTP, as the guide has it. Mercator sends nothing
  over its channel today either.
- **D5.** The framework checks a channel as it checks any subscription: at the subscribe and again every `Revalidate`, each time in a fresh scope, with the app's answer. Refused is `unavailable`, the one
  answer for unknown and forbidden. One that may no longer be followed ends with `gone`.
- **D6.** Each channel has an ordered queue of its own, and a socket has one pump that sends a message of each in turn. It is apart from the worker that evaluates lists and objects, which may wait five seconds for an index. The two share only the lock on sending (S1).
- **D7.** The queue is bounded by a number of messages (`MaxWaitingMessages`, 256). A tab that falls too far behind loses what waits for that channel, and the app's `Follow` is asked again: it says how things stand now. The socket stays open.
- **D8 (S2).** **News goes over the socket, contents over HTTP.** A channel's message is small: at most `MaxMessageBytes` (64 KB), and a larger one is an error of the app. A save is told in one line, and the tab fetches it, compressed. In
  one frame, a save of 8 MB holds up the bell for ten seconds on a line of 10 Mbit/s; in parts of 16 or 64 KB still 0.3 to 0.5 s, because what is sent already stands in the buffers on the way. As news
  with a fetch: 0.04 s, and the save itself is there in a third of the time, as HTTP compresses it.
- **D9.** **A channel begins with how things stand,** at the subscribe and after every reconnect, the half-hourly one included: `Follow` writes that first, under the same lock that registers the tab. A list
  does the same. So the protocol needs no `since` and no "you missed something": a tab that is behind sees the version it doesn't have, and fetches from its own. *Changed after S2; it was a `since` in the
  subscribe, and a `reset`.*
- **D10.** Mercator has one kind of channel, `drawing`, for the drawing that is edited, the linked ones and the enclosures alike: news is small, so nothing has to be left out for a tab that only wants to know that
  something changed (F9). MB M4 adds `project`.
- **D11.** Mercator allows 20 sockets per user, in its `appsettings.json`. With five, a user's sixth tab would not see what the others save.
- **D12.** `/api/mercator/drawings/{key}/live` and `live-channels.ts` go. No backward compatibility.
- **D13.** A channel's news reaches the sockets of the process that has it. Mercator is one process, and its leases are in memory too. The guide says so.
- **D14.** Mercator's news is worked off in order, one by one, and a save is fetched in its turn. So a tab has a save before it hears of the lease that was let go after it, without a word about that in the protocol.
- **D15 (owner, 2026-12-20, on #917).** A source generator registers every channel of a project with one call, `spark.AddLiveChannels()`, as `AddActions` and `AddCronJobs` do, and `AddSparkFull` calls it.
  `AddLiveChannel<T>()` stays, for a channel that a library brings.
- **D16.** The tab in which somebody signs in or out tells the browser's other tabs (a `BroadcastChannel`), and each asks the server who is signed in. It comes from S5. Signing out only has the browser delete its cookie: `SignOutAsync`, also by way
  of `SignInManager`, ends nothing on the server. The tabs share that cookie, so each new request is refused, but a socket that is open makes none. The message says only that something changed, and who was told doesn't tell it on. On the server side there is
  no channel, as Node's would reach other visitors' pages. A tab that isn't told (a browser without such a channel) has its socket closed when the ticket ends or after 30 minutes, as before.

## 5. Questions

**Q1. Extend Spark's live socket, or give Mercator a second one? Answered: A, extend it** (the owner, 2026-12-20).

- **A: extend `/spark/live` (D3).** Really one socket per tab, and any Spark app can define channels. It adds public API to Spark and to ng-spark that has to stay, and the bell and the lists
  share their socket with an editor, which is why D6 to D8 exist.
- *Not chosen, B: one socket for all of Mercator's channels beside Spark's.* Two per tab instead of 2 + N. Mercator then keeps its own reconnect, heartbeat, sign-in and limits, and the next app that needs a
  channel writes them again.

**The trap of A** was that large saves could hold up the bell and the lists. S1 and S2 show that they don't when the contents stay off the socket.

## 6. Design (of D3)

### 6.1 Server: `MintPlayer.Spark.Abstractions`, `MintPlayer.Spark`

```csharp
/// <summary>A kind of channel that an app serves over /spark/live: spark.AddLiveChannels().</summary>
public interface ISparkLiveChannel
{
    /// <summary>The name a tab follows it by.</summary>
    static abstract string Kind { get; }

    /// <summary>Whether the caller may follow this key: asked at the subscribe and again every Revalidate, in a fresh scope.</summary>
    Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken);

    /// <summary>Starts following: writes how things stand, then what comes. Disposing the result stops it.</summary>
    IDisposable Follow(string key, ISparkLiveChannelWriter writer);
}

public interface ISparkLiveChannelWriter
{
    /// <summary>Queues one small JSON message (D8). In order, never blocking.</summary>
    void Write(ReadOnlyMemory<byte> json);

    /// <summary>There is nothing left to follow: the document is gone.</summary>
    void End();
}
```

The class is resolved in the scope of each question, with the socket's `HttpContext`, so it asks for the user as any service does. `Follow` is synchronous, so an app can say how things stand and register under one lock of its own, as
`DrawingChannels` does now. `Kind` is static, so two channels with one name are refused when they are registered.

### 6.2 The protocol

```jsonc
// client
{ "op": "subscribe", "sub": "s3", "channel": { "kind": "drawing", "key": "0f…" } }
// server
{ "type": "open",    "sub": "s3" }                     // how things stand comes now; also after the server had to skip messages (D7)
{ "type": "message", "sub": "s3", "message": { … } }   // the app's own
{ "type": "gone",    "sub": "s3" }                     // as for an object
```

`error`, `ping` and the close codes stay as they are.

### 6.3 Client: `@mintplayer/ng-spark/services`

```ts
watchChannel<T>(kind: string, key: string): Observable<LiveChannelEvent<T>>;
// { type: 'open' } | { type: 'message', message: T } | { type: 'gone' } | { type: 'error', code, message }
```

`open` comes after every subscribe, also after a reconnect: the edit session then renews its leases. Each watcher has a server subscription of its own. One that joins later has to hear how things stand, which only the app can say, and
sharing would make the others start over for it. A message is small, so one that comes twice costs little. *Changed while building; watchers of one channel shared a subscription.*

`SparkAuthService` replaces the socket when the server says that somebody else is signed in than before, or nobody: the server keeps the user of the moment the socket was opened.

The tabs of a browser tell each other (D16).

### 6.4 Mercator

- `DrawingChannels` keeps the saves and who listens, and writes news to `ISparkLiveChannelWriter` instead of to sockets. Its own queue goes.
- **How things stand:** `{ type: 'state', version, crs }`: the content's version and the coordinate system, which can change without a new version (F3). A tab that has another one than it opened with opens the drawing again. After it come the parts
  that a tab asked for and still waits for, each as the `lease` message it was (F4): for two minutes when a user asked, for ten seconds when a command did. *Changed while building: no number that counts other changes, and no list of requests in the state.*
- **The version of the state** is the later of what the store has and what was told last. The store is read before the channel is joined, so a save may come in between.
- **News of a save:** `{ type: 'saved', version, origin, entities }`, where `entities` says whether anything drawn changed. `lease`, `restored` and `raster` stay as they are.
- **`GET /api/mercator/drawings/{key}/saves?since=`** gives the saves after a version, or `409` when they are not all kept any more: then the tab opens the drawing again (F1), or reports a conflict when it has edits that aren't saved. One that is
  stored and not told yet is waited for, half a second at most. It is compressed as every answer is. Saves are kept for two minutes and up to 16 MiB (S6) beside the last one, which is always kept, as everybody who follows the drawing still has to fetch it (F2).
- **A save that is stored is told,** also when its caller left meanwhile or the drawing's own document could not be saved after it: without it no other tab can go on.
- `drawing-edit-session.ts` takes its news from `watchChannel` (`drawing-news.ts`), and works it off one by one (D14). It doesn't depend on the channel to go on: a refused save and a lease say which version there is, and the tab fetches up to that one.
  `document-links.ts` and `enclosures.ts` follow the same kind of channel (`links/followed-drawings.ts`), and read a source again when its version is another one after a reconnect (F5), or when it is gone.
- **F6, a save without an answer:** it stays on its way until the tab knows. Its own news says that it is stored, another tab's save at that version says that it is not, and with neither the next try asks `saves?since=` first.
- **Refused** (`4429`, or signed out): the bar says that this tab can't show what others change. Saving still works. It is tried again every 30 s.
- A drawing that is deleted ends its channel (`gone`): the tab opens it again, which says so.

## 7. Spikes

Each is small, has its answer written here, and leaves no code behind unless it says so.

| | Question | How | Good enough |
|---|---|---|---|
| **S1** | Does a channel's message wait for a list that is being read again? | `LiveConnection` with a second pump (D6), a fake evaluation of 5 s, and a message every 100 ms | each message sent within 50 ms. **Yes: 0.3 ms as a rule, at most 4.9 ms** (111 messages) |
| **S2** | Large saves: one frame, parts between which others get their turn, or a notice with a fetch over HTTP? | a save of 1, 8 and 32 MB to a tab at full speed and at 10 Mbit/s, with the bell's frames in between | a small frame waits at most 200 ms. **Only the notice with a fetch does that** (the table below) |
| **S3** | Is nothing lost when the socket is replaced while two tabs edit? | the probe of MB S11, in which each tab's connection is away every second or so, for up to three seconds, and save answers get lost | the same drawing in every tab and on the server. **Yes:** 24 runs with two tabs, 24 with boards that come and go and 16 with three tabs, each with some 30 to 70 drops and 10 to 20 lost answers; no conflict, nothing reopened. What is not kept any more opens the drawing again (`two-tabs.spec.ts`) |
| **S4** | What does production's Traefik do with it? | in the browser, on the live site: HTTP/1.1 or HTTP/2, and whether an idle socket outlives ten minutes with the heartbeat | known, and written in `guide-docker-deployment.md`. **HTTP/1.1:** the site speaks HTTP/2 but doesn't announce `enableConnectProtocol`, so a browser opens the WebSocket over a connection of its own. **An idle one stays:** a socket that followed nothing was open for 11 minutes, with 21 pings, until it was closed from here (2026-12-20, mercator.mintplayer.com) |
| **S5** | Does the socket follow signing in and out, and a page that comes out of the back-forward cache? | in the running app: sign out in one tab, watch the other; go to another site and back | nothing is followed as the old user after a minute; everything is followed again after "back". **Yes, since D16.** "Back" opens the page anew and follows everything again. After signing out, the other tab still followed the bell as the old user 75 s later and showed "Logout"; with D16 its socket is replaced, and refused, within seconds |
| **S6** | How long are the real saves of designs and drawings? | the lengths of the saves in the probe, and of one with the most operations | what is kept follows from it. **A design's saves are 1 to 22 KB** (0.4 to 4 KB compressed; 230 to 1000 bytes for each change), so one with the most changes (10,000), as of a large paste, is 3 to 8 MB |

S1 and S2 decided that D3 holds.

**S2's numbers** (2026-12-20; a server and a client on one Windows machine, with a relay of 10 Mbit/s between them; a small message every 100 ms; "fetch" goes over a connection of its own through the same relay):

| At 10 Mbit/s | 1 MB: save, longest wait | 8 MB | 32 MB | On the server, 32 MB |
|---|---|---|---|---|
| one frame | 1.3 s, 1211 ms | 10.3 s, 10,248 ms | 40.9 s, 40,883 ms | 92 MB |
| parts of 64 KB | 1.3 s, 317 ms | 10.2 s, 385 ms | 41.2 s, 444 ms | 0.1 MB |
| parts of 16 KB | 1.3 s, 432 ms | 10.2 s, 403 ms | 41.3 s, 493 ms | 0.2 MB |
| notice, fetch | 1.3 s, 31 ms | 10.4 s, 38 ms | 40.1 s, 39 ms | 27 MB |
| **notice, fetch compressed** | **0.4 s, 2 ms** | **3.1 s, 37 ms** | **12.0 s, 47 ms** | 0.4 MB |

At full speed every way is fast enough (at most 92 ms, in one frame of 32 MB).

- Parts are no answer: the wait is in the buffers of the two machines and of what is between them, which the server does not control. Only another connection goes past them.
- **Also seen:** the frame of 32 MB took 41 s and the socket was not aborted, although `SendTimeout` is 10 s. The send was over long before the bytes were there, probably because Windows takes a whole
  send into its own memory. Not measured on Linux. It matters little once every frame is small, but a page of a live list has no limit either.

## 8. Plan

One pull request. Code and tests are written together and run in CI.

- [x] **M0** the spikes, their answers in §7, and Q1
- [x] **M1** the server: `ISparkLiveChannel`, the registration, the queue and pump, `open`/`message`, the re-check; tests in `tests/MintPlayer.Spark.Tests/Live`
- [x] **M2** the client: `watchChannel` with its spec; signing in and out reconnects
- [x] **M3** Mercator over it: the channel's three users, the saves over HTTP, the old endpoint and `live-channels.ts` gone, F1 to F9, the route snapshot; its tests
- [x] **M4** `docs/guide-live-updates.md` (a chapter "Your own channel"), `docs/Spark-API-Specification.md` and the E2E test that counts the sockets of a tab (written); the browser check with two tabs

### Tests

| What | Where |
|---|---|
| Subscribe, refuse, `gone`, re-check after a right is taken away; order; a full queue says how things stand again; a channel isn't held up by a list; a large message is an error | `MintPlayer.Spark.Tests/Live` |
| The same-origin guard covers it | `WebSocketOriginTests` (unchanged: the same endpoint) |
| `open` after a reconnect, two watchers of one channel, `4401`, `4429` | `spark-live.service.spec.ts` |
| The socket is replaced when somebody signs in or out, and not when the connection was away; the other tabs are told, and each asks once (D16) | `spark-auth.service.spec.ts` |
| A request that is refused on the sign-in page leaves the way back as it is | `spark-auth.interceptor.spec.ts` |
| The saves after a version, "too old" is refused, the last one is always kept, requests told again, a delete gives `gone`, another user's drawing is refused, news without operations | `Mercator.Tests/DrawingChannelsTests` and `DrawingServiceTests`, store-neutral |
| News in order, a save fetched before the lease after it, catching up, a save without an answer, a refused channel | `drawing-edit-session.spec.ts` |
| Which saves of a linked drawing have it read again | `links/followed-drawings.spec.ts` |
| Two tabs over a channel that drops, and over lost answers | `two-tabs.spec.ts`, with `two-tabs-test-kit.ts` on the new client API |
| One socket in an editor tab with a linked drawing and an enclosure | `MercatorPcbLinksTests` (E2E) |

## 9. Not in this work

- One socket for several tabs (`SharedWorker`): a tab holds a lease, and closing it has to let that go. Support on phones is uneven.
- Messages from a tab to the server over a channel (D4).
- Several server processes (D13).
- A cookie that ends on the server when somebody signs out. A copy of it works until it expires: seen here, when the cookie from before the sign-out was put back. That needs sessions that the server keeps, or a new security stamp, which signs out
  every device of that user. It is a choice for all of Spark's sign-in, not for its socket.

## 10. Log

- **2026-12-20, the check in the browser (S5).** One design in two tabs, each with one `/spark/live` socket: a board is taken over, a save in one tab is told in a line and fetched by the other, and a dropped connection with changes in both tabs
  ends in the same version without a conflict. D16 comes from it. Also found: a request that was refused while the sign-in page was already shown replaced the way back by the sign-in page itself.
- **2026-12-20, a subscription's name after it ended.** The server told that a subscription had ended and removed it after that, so a client that used the name again at once could hear "already exists". It is removed first now. A test met it on CI, once.

- **2026-12-20, M3.** Two things are simpler than planned: the state carries the coordinate system itself instead of a number that counts changes, and requests are told again as the messages they were.
  Found on the way: a caller that left while its save was being stored would have kept that save from the other tabs, as the rest of the request was cancelled with it.

- **2026-12-20, S1 and S2, and Q1 = A.** S2 made the design smaller: with the contents off the socket, `since`, `reset`, the second kind of channel and the turns between parts are not needed (D8, D9, D10).
  A save waits a second before it goes out (`SAVE_DELAY_MS`), so one more request for who follows it isn't noticed.

- **2026-12-20** — The owner's question and decisions (§1). Three read-only investigators: Spark's live socket, Mercator's channel, and how others share one socket. Claude read Spark's endpoint, its
  connection and its guide itself.
  - **Not followed:** the first investigator advised against extending `/spark/live` in this issue. It had not weighed that the guide already promises one socket per tab, nor that Mercator's channel only
    goes one way, which halves the change. Its risks are D6, D7, D8 and D11.
  - **Corrected:** #916 says at first that Spark's socket stays apart. It was written before the investigation, which showed that the bell holds one in every tab of a signed-in user.
