# Signing out ends the session on the server — PRD and plan

Issue: [#919](https://github.com/MintPlayer/MintPlayer.Spark/issues/919).

**Status (2027-01-02):** researched in the code and in the source of ASP.NET Core 11 (`release/11.0`). Nothing is built, and no spike has run. Q1 to Q3 (§5) are for the owner. Every decision in §4 is
Claude's and open to the owner's override.

This file is both the PRD and the plan.

## 0. Resume here

- **NOW:** the owner answers Q1 to Q3, then M0 (the spikes).
- One pull request, with this file in it (no pull request with only documents).

## 1. Goal

Somebody who signs out is signed out, also for a copy of their cookie. Today that copy keeps working, for as long as it is used.

Done when:

- [ ] After `POST /spark/auth/logout` a request with the old cookie is **anonymous**, also after a restart: an endpoint that needs a sign-in refuses it, and `/spark/auth/me` says `isAuthenticated: false`.
  (The issue says "gets a 401". That doesn't hold everywhere: a refused cookie continues as anonymous, and `/spark/auth/me` answers 200.)
- [ ] The user's other sessions stay signed in.
- [ ] Both hold for deleting an account, except that all of its sessions end.
- [ ] A new password is at least as good against a copy as it is today.
- [ ] An open `/spark/live` socket of the session closes.
- [ ] The tests run on every store (`SparkDatabase=Any`).
- [ ] The guide says what signing out ends, and what it doesn't.

## 2. What is there now

### 2.1 The cookie

| What | Where |
|---|---|
| Signing out only has the browser delete its cookie | `Authorization/Endpoints/Logout.cs:20`, `Endpoints/Account/DeleteAccount.cs:106` |
| The cookie and the bearer scheme are registered apart, behind Spark's composite scheme | `Authorization/Extensions/SparkBuilderExtensions.cs:101-106` |
| A refused cookie is logged as a warning, on every request, and the request goes on as anonymous | `SparkCompositeAuthenticationHandler.cs:91-95` |
| No app sets a lifetime, sliding or the stamp's interval; ten apps set a cookie name | `ConfigureApplicationCookie` in each `Program.cs` |
| The one hook on the cookie's events in `libs/` is the identity provider's `OnSigningIn` | `SparkIdentityProviderExtensions.cs:81-90` |

So ASP.NET Core's defaults apply: 14 days, sliding, and the security stamp compared every 30 minutes.

**Every way to sign in ends in `SignInManager.SignInWithClaimsAsync`** or the cookie handler behind it: password, two factors, passkey, external login, the provider's own pages, and `RefreshSignInAsync` after a new
password or a linked or unlinked login. No code that builds a cookie by hand was found.

### 2.2 What changes the stamp

| Event | Other sessions | This session |
|---|---|---|
| New password (`SetPassword`), external login unlinked | end at the next stamp check | refreshed |
| New password through `POST /manage/info`, two factors on or off, new email | end at the next stamp check | not refreshed: it ends at its own check too |
| Password reset, ban | end at the next stamp check | – |
| Account deleted | end at the next stamp check | signed out |

### 2.3 Who else depends on the cookie

- **The identity provider** keeps an `OidcToken` of type Session for each `sid`, made when a client first gets a code (`OidcSessionStore.cs:52-74`). `/connect/logout` ends it; `/spark/auth/logout` doesn't touch it. In that
  record *missing means not ended*, the opposite of what a sign-in session needs.
- **`/spark/live`** checks the sign-in when it connects, and closes with `4401` when the ticket ends or after 30 minutes. `LiveHub` counts sockets per user and doesn't know whose session they are.
- **`/mcp`** accepts bearer tokens only, and personal access tokens work only there. A request that carries a cookie still has it read, as authentication runs for the whole pipeline.
- **Busy endpoints behind a sign-in:** Mercator's tiles (one request each), Mintbeats' audio, leases every 30 s. Static files are served before authentication.
- **HR, Fleet and QnA** keep their own session when SparkId's ends: no receiver for a back-channel logout exists. Not in this work (§9).

### 2.4 Found on the way: the provider forgets how somebody signed in

From reading the code; S5 has to show it.

At the 30-minute check, `SecurityStampValidator` replaces the principal with a new one and keeps only the ticket's properties. Two things live in claims that nothing puts back:

- **`spark_idp_sid`.** From then on `/connect/logout` finds no session: no refresh token is revoked and no client is told.
- **`amr`** and the authentication method. `OidcInteractiveSession` then falls back to `pwd`, so a sign-in with two factors or a passkey is reported to clients as one factor (`acr` 1fa).

`SparkSignInManager.AuthenticatedAtItem` is in the properties for exactly this reason.

## 3. Two ways to keep a session

| | **A. `ITicketStore`** (the issue's proposal) | **C. A session record beside the cookie** |
|---|---|---|
| The cookie holds | a key | the whole ticket, as now, plus a session id in its properties |
| The store holds | the whole ticket: claims, email, roles | a user id and dates |
| A request is checked by | the handler, through `RetrieveAsync` | `OnValidatePrincipal`: does the record exist and is it valid? |
| A sign-in over a live session | **keeps the key** (T1) | gets a new id, and the old record goes |
| Sliding | rewrites the ticket in the store (T2) | moves the record's end date |
| Cookies from before the deploy | always refused | refused, or taken over (Q2) |
| Reads per request | one | one |
| Framework code | more | less: three cookie events of ours |

(The issue's option B, a new stamp on sign-out, signs out every device and takes up to 30 minutes. Not considered further.)

**The traps of A**, read in `CookieAuthenticationHandler.cs` of `release/11.0`:

- **T1. A new password would protect less than today.** `HandleSignInAsync` calls `RenewAsync` with the *same key* when the request already has a session. After `SetPassword`, a copied cookie points to the renewed
  ticket, with the new stamp, and stays signed in. Today it ends within 30 minutes. Signing in as somebody else over it even gives the copy *that* account.
- **T2. Signing out can be undone.** A request that is under way renews the ticket when its response starts, which can be after the sign-out removed it. A `RenewAsync` that writes blindly brings the session back.
- **T3. Signing out can be cancelled.** `RemoveAsync` gets `RequestAborted`. Somebody who signs out and closes the tab at once can leave the session in place.

All three can be worked around: sign out before each sign-in, a renewal that only updates, and a removal that ignores the token. C doesn't have T1 and T2 by construction, and avoids T3 as the code is ours.

**C has a trap of its own (T4).** When the stamp check fails, the validator signs out *while the cookie is still being authenticated*. An `OnSigningOut` that asks for the current ticket with `AuthenticateAsync` then waits for itself.
The session id therefore goes into `HttpContext.Features` before the stamp is checked, and `OnSigningOut` reads it there.

## 4. Decisions

- **D1 (proposal, Q1).** C: a record beside the cookie, in `MintPlayer.Spark.Authorization`. Every app with `AddAuthentication` has it, with no code and no switch.
- **D2.** The record, `SignInSession`: user id, created, expires. No claims, address or browser: an account page can add those when it exists. It is registered with `AddSparkStoredType`, so it is no part of an app's model and no generic endpoint reaches it.
- **D3.** Its id is natural, `signinsessions/{userId}/{sha256(session id)}`, as `AgentGrant`'s is. The session id is 32 random bytes and exists only inside the encrypted cookie, so a row that leaks says nothing usable. The user id in
  front lets all sessions of a user be found without an index.
- **D4.** **Missing means ended.** So does expired: the store's clean-up may come a day or more late, so the date is checked at each read.
- **D5.** Each sign-in makes a new session id, `RefreshSignInAsync` included, and ends the one it replaces.
- **D6.** The session is checked before the security stamp: an ended one costs no user lookup.
- **D7.** Sliding moves the record's end date in the same request that renews the cookie (at most once in seven days). It updates and never creates, and a write that lost to a sign-out is dropped.
- **D8.** Ending a session ignores `RequestAborted`. When the store can't be reached, signing out fails visibly: the browser must not say "signed out" when the server didn't do it.
- **D9.** Deleting an account ends all of its sessions, through the prefix (D3). A new password or a ban could do the same; Q3 asks.
- **D10.** No cache at first. S2 measures the read. If it is too slow: 5 seconds in memory, as `AgentGrantStore` has, where signing out takes effect at once in its own process and within 5 seconds in another. Every production app is one process today.
- **D11.** A live socket knows its session. Ending the session in the same process closes it at once with `4401`, and the re-check every minute covers the rest. The client already comes back after `4401` with the cookie it then has.
- **D12.** An ended session is no suspicious credential: the composite handler logs it at debug level. Otherwise the first deploy writes a warning for each request with an old cookie.
- **D13.** The provider's record stays apart from this one. Its "missing" means the opposite, and in CodeCoverage and SeoTester, which are their own provider, signing out of the site would otherwise cut off the AI agents the user allowed.
- **D14.** §2.4 is fixed here, as the same events are touched: `sid` moves to the ticket's properties, and `amr` and the authentication method are carried over when the principal is rebuilt.
- **D15.** **Bearer tokens are out of scope, and the guide says so.** `/spark/auth/login` without cookies gives an access token (1 hour) and a refresh token (14 days). Both Spark clients use the cookie; only tests use the tokens. A new
  password stops the refresh token, signing out doesn't.
- **D16.** The clean-up of expired records is asked for by the library (`RequireDocumentExpiration`), not by each app.

## 5. Questions

**Q1. Which way: A or C?** Recommended: **C**. Both cost a read per request. C stores no personal data beyond a user id, and can't make a new password protect less (T1). *A* follows the framework's own extension point, and keeps
the cookie small; it needs three workarounds that a later change can break without anybody noticing.

**Q2. The first deploy: sign everybody out once, or take old cookies over?** Recommended: **sign out once.** It is simple, and it also ends every copy that exists now. Taking over (possible only with C) means that an old copy keeps
working, and that a list of ended old cookies has to be kept for 14 days or more. The price is that the users of the five production apps sign in again once. S4 looks at what an open editor does then.

**Q3. Should a new password, a reset and a ban end the user's other sessions at once?** Recommended: **yes.** It is a few lines with D3, and today it takes up to 30 minutes. The issue has it under "possible afterwards", so it is the owner's choice.

## 6. Design (of D1)

- `Identity/SignInSession.cs`, `SignInSessionStore.cs`: create, is it valid, extend, end one, end all of a user except one. Each opens its own `ISparkStore` session, so an endpoint's request budget isn't touched. Reads are by id, never through an index.
- A `PostConfigure` on the application cookie, which chains what is there, as the provider's does:

| Event | Does |
|---|---|
| `OnSigningIn` | ends the session it replaces, makes a new one, puts its id in the properties |
| `OnValidatePrincipal` | reads the id, sets the feature, rejects an ended session; then the stamp check that was there |
| `OnCheckSlidingExpiration` | moves the end date when the cookie is renewed (D7) |
| `OnSigningOut` | ends the session in the feature (T4) |

- A rejected cookie is also deleted from the browser, so it isn't sent again.
- `/spark/live`: `LiveSocket` gives the session id to `LiveConnection`; `LiveHub` keeps the connections per session.
- **Databases:** SqlDemo and Readings (PostgreSQL) get a migration, through `--spark-synchronize-model`. The apps on RavenDB need nothing. An app of somebody else on a relational store needs the migration before it starts: that goes in the release notes.

## 7. Spikes

Each is small, has its answer written here, and leaves no code behind unless it says so. S1 to S3 decide whether D1 holds.

| | Question | How | Good enough |
|---|---|---|---|
| **S1** | Does C do it, and are T1 to T4 real? | a test host with Spark's sign-in and each of A and C in its plainest form. Copy the cookie, then: sign out; restart; new password; sign in as another user; fail the stamp check | C: the copy is anonymous in each case, no request hangs, and a second session stays. For A: T1 seen or refuted |
| **S2** | What does the read cost? | the time of a signed-in request with and without it, on RavenDB and PostgreSQL: one after the other, and 50 at once (a screen of tiles) | at most 2 ms more at the median and 5 ms at p95. Otherwise the cache of D10 |
| **S3** | What happens when requests cross each other? | the cookie past half its life; a slow request under way during a sign-out, a sign-in and a `SetPassword`; also two tabs that refresh at once | the ended session stays ended, and nobody is signed out by a late `Set-Cookie` that carries the old session |
| **S4** | What does an open page do when its session ends? | in the running app, a changed drawing in Mercator and a song in Mintbeats; end the session from outside | the page goes to sign-in and comes back, and it is known whether unsaved work survives. If it doesn't: to the owner, before Q2 is final |
| **S5** | Is §2.4 real? | the provider's test host, a sign-in with two factors, the clock 31 minutes on; then `/connect/authorize` and `/connect/logout` | seen or refuted: `acr`, and whether the refresh token is revoked |
| **S6** | Does an open socket close? | two sessions of one user, each with a socket; sign one out | that one closes within a second, the other stays; through the re-check alone within a minute |

S1, S3, S5 and S6 need a clock that can be moved: `CookieAuthenticationOptions.TimeProvider`, as `ModerationSuspensionSpikeTests` sets it. No tests run on the owner's machine, so a spike is a small program of its own, or the running app.

## 8. Plan

One pull request. Code and tests are written together and run in CI.

- [ ] **M0** Q1 to Q3; the spikes, with their answers in §7. S1, S2, S3 and S5 don't depend on each other
- [ ] **M1** the record, its store and the cookie events (D1 to D8, D12, D16); signing out, deleting an account, and Q3
- [ ] **M2** the migrations of SqlDemo and Readings
- [ ] **M3** the live socket (D11)
- [ ] **M4** the provider (D14)
- [ ] **M5** `docs/guide-authorization.md` (what signing out ends, and what it doesn't: bearer tokens, other apps signed in through SparkId), `docs/guide-live-updates.md`, the release note; the wrong comment at `UnlinkExternalLogin.cs:79`; the browser check

### Tests

| What | Store-neutral |
|---|---|
| A copy of the cookie after signing out, after a restart, after deleting the account; another session stays | yes |
| A copy after a new password and after another user signed in over it (T1) | yes |
| A renewal that loses to a sign-out; a sign-out whose request is aborted (T2, T3) | yes |
| A failed stamp check ends the session and doesn't hang (T4) | yes |
| An expired record that wasn't cleaned up is refused (D4) | yes |
| The socket of the ended session closes, the other stays | yes |
| `sid`, `amr` and `acr` after the stamp check (§2.4) | where the provider's tests are |

## 9. Not in this work

- A page that lists where somebody is signed in and ends a session. D3 makes it possible.
- HR, Fleet and QnA ending their own session when SparkId's ends: a receiver for back-channel logout.
- Ending bearer tokens at sign-out (D15).
- Telling other server processes at once (D10, D11): no production app has more than one.

## 10. Log

- **2027-01-02, research.** Three investigations: the ways to sign in, the storage, and who else depends on the cookie. Checked afterwards in the source of ASP.NET Core 11: T1, T2, T3, and that the stamp check rebuilds the principal. They turned the
  recommendation from the issue's `ITicketStore` to a record beside the cookie.
