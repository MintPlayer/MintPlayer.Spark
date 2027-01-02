# Signing out ends the session on the server — PRD and plan

Issue: [#919](https://github.com/MintPlayer/MintPlayer.Spark/issues/919).

**Status (2027-01-02):** built, in one pull request. The owner answered Q1 to Q6 (§5); the
decisions in §4 that don't name the owner are Claude's and open to the owner's override.

This file is both the PRD and the plan.

## 0. Resume here

- **NOW:** M7: the browser check (S4) and the security review. The suites run in CI.
- One pull request, with this file in it (no pull request with only documents).

## 1. Goal

Somebody who signs out is signed out, also for a copy of their cookie. Today that copy keeps working, for as long as it is used.

Done when:

- [ ] After `POST /spark/auth/logout` a request with the old cookie is **anonymous**, also after a restart: an endpoint that needs a sign-in refuses it, and `/spark/auth/me` says `isAuthenticated: false`.
  (The issue says "gets a 401". That doesn't hold everywhere: a refused cookie continues as anonymous, and `/spark/auth/me` answers 200.)
- [ ] The user's other sessions stay signed in.
- [ ] A new password, a ban and the other changes of D10 end the sessions named there at once.
- [ ] A session of more than 15 minutes old can't add a way to sign in without proof (D14).
- [ ] No app gives bearer tokens (D19).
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
| Passkey removed | **stay signed in**: the stamp doesn't change | stays |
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
| A request is checked by | the handler, through `RetrieveAsync` | our handler: does the record exist and is it valid? |
| A sign-in over a live session | **keeps the key** (T1) | gets a new id, and the old record goes |
| Sliding | rewrites the ticket in the store (T2) | moves the record's end date |
| Cookies from before the deploy | always refused | refused (D9); taking them over was possible |
| Reads per request | one | one |
| Framework code | more | less: a small handler of ours (D6) |

(The issue's option B, a new stamp on sign-out, signs out every device and takes up to 30 minutes. Not considered further.)

**The traps of A**, read in `CookieAuthenticationHandler.cs` of `release/11.0`:

- **T1. A new password would protect less than today.** `HandleSignInAsync` calls `RenewAsync` with the *same key* when the request already has a session. After `SetPassword`, a copied cookie points to the renewed
  ticket, with the new stamp, and stays signed in. Today it ends within 30 minutes. Signing in as somebody else over it even gives the copy *that* account.
- **T2. Signing out can be undone.** A request that is under way renews the ticket when its response starts, which can be after the sign-out removed it. A `RenewAsync` that writes blindly brings the session back.
- **T3. Signing out can be cancelled.** `RemoveAsync` gets `RequestAborted`. Somebody who signs out and closes the tab at once can leave the session in place.

All three can be worked around: sign out before each sign-in, a renewal that only updates, and a removal that ignores the token. C doesn't have T1 and T2 by construction, and avoids T3 as the code is ours.

**C has a trap of its own (T4).** When the stamp check fails, the validator signs out *while the cookie is still being authenticated*. An `OnSigningOut` that asks for the current ticket with `AuthenticateAsync` then waits for itself.
The handler of D6 therefore reads the session id from the request's cookie itself.

## 4. Decisions

The owner's rule for all of it (2027-01-02): **introduce no vulnerability.** Where something can't be checked, the request counts as signed out.

### 4.1 The session

- **D1 (owner, Q1).** C: a record beside the cookie, built into Spark (`MintPlayer.Spark.Authorization`). Every app with `AddAuthentication` has it, with no code and no switch.
- **D2.** The record, `SignInSession`: user id, created, expires, and what started it (D12). No address or browser: an account page can add those when it exists. It is registered with `AddSparkStoredType`, so it is no part of an app's
  model and no generic endpoint reaches it.
- **D3.** Its id is natural, `signinsessions/{userId}/{sha256(session id)}`, as `AgentGrant`'s is. The session id is 32 random bytes and exists only inside the encrypted cookie, so a row that leaks says nothing usable. The user id in
  front lets all sessions of a user be found without an index.
- **D4.** **Missing means ended.** So do expired (the store's clean-up may come a day or more late, so the date is checked at each read), a cookie without a session id, and a database that doesn't answer.
- **D5.** Each sign-in makes a new session id, `RefreshSignInAsync` included, and ends the one it replaces.
- **D6 (owner: out of reach of an app's own code).** The check is in **a cookie handler of Spark's own**, a subclass of `CookieAuthenticationHandler`, and not in the cookie's events. The owner asked to assign `OnValidatePrincipal` as late as
  possible; but an app that sets `options.EventsType` replaces every event, however late it was assigned. An app keeps all events for its own use. A guard at startup refuses to start when the application scheme has another handler, as
  `SparkExternalSchemeGuard` does for external logins.
- **D7.** The record ends two lifetimes after it was last written, and is written again when less than one is left: about once in 14 days. The cookie's own end stays the framework's. It updates and never creates, and a write that lost to a sign-out is dropped.
- **D8.** Ending a session ignores `RequestAborted`. When the store can't be reached, signing out fails visibly: the browser must not say "signed out" when the server didn't do it.
- **D9 (owner, Q2).** **Cookies from before the deploy are refused:** everybody signs in once more. It leaves no path that accepts a cookie without a session, and ends every copy that exists now. S4 looks at unsaved work first; if that gets lost,
  the page is mended, not the rule.

### 4.2 What ends which sessions

- **D10 (owner, Q3).** At once, instead of within 30 minutes:

| Event | Other devices | This device |
|---|---|---|
| Signing out | stay | ends |
| New password | end | stays signed in, with a new session |
| Password reset | end | isn't signed in; signs in with the new password |
| Ban | end | ends |
| Two factors on or off, a new authenticator key | end | stays signed in, with a new session |
| New email address | end | ends; signs in with the new address |
| Account deleted | end | ends |
| External login unlinked | **only the sessions started with it** | stays signed in |
| Passkey removed | **only the sessions started with it** | stays signed in |
| External login linked, passkey added | stay | stays signed in |

  A reset never signs anybody in by itself: with two factors on, a mailbox would then be enough.

- **D11.** One place does it: Spark's own `UserStore`. When a user is saved with a new security stamp, or deleted, all sessions of that user end. So an app's own code that changes the stamp is covered too, and nobody has to remember it. "This
  device stays" is not an exception to that: the endpoint signs the device in again afterwards, with a new session. If it fails half-way, the user is signed out, and the stamp check is still there as a second lock.
- **D12 (owner).** Unlinking a login **keeps the security stamp**, so other devices stay signed in. The record says what started a session (password, a passkey, an external login, each by a hash of its key), and the sessions started with what was removed
  end. Two sign-ins record nothing today and get it: the first sign-in of a new external account, and a link confirmed by mail. The device on which it is done gets a new session, also when it was started with that login.
- **D13 (owner).** As the stamp stays, unlinking and removing a passkey **disconnect the user's AI agents and personal access tokens explicitly**. For unlinking that is what the changed stamp does today (`docs/spark_mcp_PRD.md` D11, D22); for a passkey it is
  new. The page says so before it asks for a confirmation.

### 4.3 Proving who you are, for what gives lasting access

- **D14 (owner, Q6).** A stolen session must not be able to give itself a way back in. What gives lasting access asks for a sign-in **of at most 15 minutes ago**, or proof. `AuthenticatedAtItem` already holds when somebody really signed in, and a
  renewed cookie doesn't change it. Deleting an account keeps its stricter 5 minutes.
- **D15.** It covers, from going through the account endpoints:

| Action | Today |
|---|---|
| Link an external login (at the start *and* at the callback) | no check |
| Add a passkey | no check |
| A first password, for an account without one | no check |
| A new email address | no check; the mail goes to the *new* address |
| Two factors on, off, a new key or new recovery codes, **and seeing the key** | no check. Microsoft's `/manage/2fa` answers any signed-in session with the shared key, also to an empty request |
| Create a personal access token; give an agent more rights | no check |

  A changed password already asks for the old one. Status that holds no secret (is it on, how many codes are left) stays readable without proof.

- **D16 (owner: a passkey too).** The proof is the password (counted for lockout, as for deleting an account) or a passkey, whichever the account has. The passkey must belong to the user who is signed in, not to any user it would sign in; the device must
  have verified the person (fingerprint, face or PIN), and the server's challenge works once. Deleting an account accepts the same proof. An account with neither signs in again with its external login and comes back. Proof makes a new session (D5), so a copy of the cookie from before it ends.
- **D17.** The server decides. The Angular pages show a dialog at `reauthentication_required`, the answer that exists for deleting an account.

### 4.4 Bearer tokens

- **D18 (owner, Q5).** `/spark/auth/login` gives **no bearer tokens by default**, and `/spark/auth/refresh` doesn't exist. They aren't bound to a session, so signing out can't end them. An app that needs them, as for a phone, turns on one option, whose text
  says that signing out doesn't end them. A login that asks for no cookie gets a 400 that says why, rather than a cookie it didn't ask for.
- **D19 (owner).** **Off in all our apps,** production and demos. A test checks each app. Spark's own tests of the tokens turn it on in their test host. Personal access tokens, agents and the identity provider's tokens are something else and stay.

### 4.5 The rest

- **D20.** No cache: S2 found the read fast enough. Checks of one session that run at the same moment share one read.
- **D21.** A live socket knows its session. Ending the session in the same process closes it at once with `4401`, and the re-check every minute covers the rest. The reason is `Session ended`, and the client then waits 1.5 s before it comes back, as a new password also brings this browser a new cookie.
- **D22.** An ended session is no suspicious credential: the composite handler logs it at debug level. Otherwise the first deploy writes a warning for each request with an old cookie.
- **D23.** The provider's record stays apart from this one. Its "missing" means the opposite, and in CodeCoverage and SeoTester, which are their own provider, signing out of the site would otherwise cut off the AI agents the user allowed.
- **D24.** §2.4 is fixed here, as the same code is touched: `sid` moves to the ticket's properties, and `amr` and the authentication method are carried over when the principal is rebuilt.
- **D25.** The clean-up of expired records is asked for by the library (`RequireDocumentExpiration`), not by each app.

## 5. Questions

All answered by the owner on 2027-01-02.

- **Q1. `ITicketStore` or a record beside the cookie?** The record (D1), built into the framework, and out of reach of an app's own events (D6). *Not chosen, `ITicketStore`: T1 to T3, each of which has to be worked around.*
- **Q2. Cookies from before the deploy?** Refused (D9). *Not chosen: taking them over, which gives a copy a session too; accepting them for 14 days.*
- **Q3. Which changes end other sessions at once?** D10. *Not chosen: ending all sessions at an unlinked login. The owner: unlinking by itself makes no vulnerability.*
- **Q4. What does unlinking end?** Only the sessions started with that login, with agents and tokens disconnected as today (D12, D13).
- **Q5. Bearer tokens?** Off by default, and off in all our apps (D18, D19).
- **Q6. May any session add a login or a passkey?** Only with a sign-in of at most 15 minutes ago, or proof by password or passkey, and in this pull request (D14, D16).

## 6. Design

- `Identity/SignInSession.cs`, `SignInSessionStore.cs`: create, is it valid, extend, end one, end all of a user, end those started with one login. Each opens its own `ISparkStore` session, so an endpoint's request budget isn't touched. Reads are by id or by
  the prefix of a user, never through an index.
- `Identity/SparkCookieAuthenticationHandler.cs`, set as the application scheme's handler type:

| Override | Does |
|---|---|
| `HandleSignInAsync` | ends the session it replaces, makes a new one, puts its id in the ticket's properties |
| `HandleAuthenticateAsync` | is there a session id, and is its record valid? Otherwise it fails. Then the framework's part, the stamp check included |
| `HandleSignOutAsync` | ends the session, then the framework's part. It reads the id from the request's cookie itself, so it never waits for an authentication that is under way (T4) |

- A refused cookie is left in the browser. Deleting it could delete the new one that a sign-in in another tab just set.
- A proof is kept apart from the sign-in (`ProvenAtItem` and `AuthenticatedAtItem`), so it doesn't move the `auth_time` the identity provider tells its clients.
- Two factors stay Microsoft's endpoint. A filter of Spark's asks for the proof (D14), leaves the key out of an answer without it, and signs the device in again afterwards (D11).
- `POST /spark/auth/manage/reauthenticate`, with an antiforgery token, for the proof by password or passkey (D16).
- `/spark/live`: `LiveSocket` gives the session id to `LiveConnection`; `LiveHub` keeps the connections per session.
- **Databases:** SqlDemo and Readings (PostgreSQL) get a migration, through `--spark-synchronize-model`. The apps on RavenDB need nothing.
- **Release notes:** everybody signs in once more; bearer tokens are off unless turned on; an app on a relational store needs the migration before it starts.

## 7. Spikes

Each is small, has its answer written here, and leaves no code behind unless it says so. S1 to S3 decide whether D1 and D6 hold.

| | Question | How | Good enough |
|---|---|---|---|
| **S1** | Does the handler do it? | a test host with Spark's sign-in and the handler in its plainest form. Copy the cookie, then: sign out; restart; new password; sign in as another user; fail the stamp check. Also an app that replaces `Events`, sets `EventsType`, or sets another handler | the copy is anonymous in each case, no request hangs, a second session stays; the events change nothing, and the other handler stops the start |
| **S2** | What does the read cost? | the time of a signed-in request with and without it, on RavenDB and PostgreSQL: one after the other, and 50 at once (a screen of tiles) | at most 2 ms more at the median and 5 ms at p95. Otherwise the cache of D20 |
| **S3** | What happens when requests cross each other? | the cookie past half its life; a slow request under way during a sign-out, a sign-in and a `SetPassword`; also two tabs that refresh at once | the ended session stays ended, and nobody is signed out by a late `Set-Cookie` that carries the old session |
| **S4** | What does an open page do when its session ends? | in the running app, a changed drawing in Mercator and a song in Mintbeats; end the session from outside | the page goes to sign-in and comes back with the work. If it doesn't, the page is mended before the deploy (D9) |
| **S5** | Is §2.4 real? | the provider's test host, a sign-in with two factors, the clock 31 minutes on; then `/connect/authorize` and `/connect/logout` | seen or refuted: `acr`, and whether the refresh token is revoked |
| **S6** | Does an open socket close? | two sessions of one user, each with a socket; sign one out | that one closes within a second, the other stays; through the re-check alone within a minute |
| **S7** | Can a login be unlinked without a new stamp? | `RemoveLoginAsync` of `UserManager` always renews it, so: through the store, with `UpdateAsync` after it; on RavenDB and PostgreSQL | one write, the same stamp, the login gone, and the concurrency check still works |

**Answers (2027-01-02).** One program, on InMemory, RavenDB and PostgreSQL, unless it says otherwise.

- **S1: yes.** The copy is anonymous in each case, nothing hangs, a second session stays, and another handler stops the start.
- **S2: no cache needed.** The check takes 0.33 ms at the median on RavenDB and 0.68 ms on PostgreSQL; 50 at once 0.34 and 0.80 ms.
- **S3: holds.** An ended session stays ended, also when a request that was under way finishes after it.
- **S4:** not run yet.
- **S5: partly.** `amr` and the method now survive the stamp check, and a test in CI covers the `sid`. That it went wrong before was read in the code, not seen.
- **S6: yes.** The socket closed 4 to 6 ms after the session ended, and the other stayed. The re-check alone closes it too.
- **S7: yes.** Through the store: one write, the same stamp, the login gone.

S1, S3, S5 and S6 need a clock that can be moved: `CookieAuthenticationOptions.TimeProvider`, as `ModerationSuspensionSpikeTests` sets it. No tests run on the owner's machine, so a spike is a small program of its own, or the running app.

## 8. Plan

One pull request. Code and tests are written together and run in CI.

- [ ] **M0** the spikes, with their answers in §7. S1, S2, S3, S5 and S7 don't depend on each other
- [x] **M1** the record, its store, the handler and its guard (D1 to D9, D22, D25); signing out and deleting an account
- [x] **M2** what ends which sessions (D10 to D13)
- [x] **M3** bearer tokens off (D18, D19)
- [x] **M4** the proof: the server (D14 to D16), then the dialog in `ng-spark/auth` (D17) and its translations (en, fr, nl, with the goldens)
- [x] **M5** the migrations of SqlDemo and Readings
- [x] **M6** the live socket (D21) and the provider (D24)
- [ ] **M7** `docs/guide-authorization.md` (what signing out ends, and what it doesn't), `docs/guide-authentication-schemes.md` (tokens), `docs/guide-live-updates.md`, the release notes; the wrong comment at `UnlinkExternalLogin.cs:79`; the browser check; a
  security review of the whole change before it is queued

### Tests

Each on every store, except where the provider's tests are.

| What |
|---|
| A copy of the cookie after signing out, after a restart, after deleting the account; another session stays |
| A copy after a new password and after another user signed in over it (T1) |
| A renewal that loses to a sign-out; a sign-out whose request is aborted (T2, T3); a failed stamp check that doesn't hang (T4) |
| Refused: no session id, an expired record that wasn't cleaned up, a store that fails (D4) |
| An app that replaces the events or sets `EventsType` is still checked; another handler stops the start (D6) |
| Each row of D10, for another device and for this one; a stamp changed by an app's own code (D11) |
| Unlinking ends the sessions of that login only, keeps the stamp, and disconnects agents and tokens (D12, D13); the same for a passkey |
| Each row of D15 at 14 and at 16 minutes, and with proof; a renewed cookie doesn't count as a sign-in; a wrong password counts for lockout; another user's passkey, one without verification of the person and a challenge used twice are refused (D16); the two-factor key isn't in an answer without proof |
| No bearer token and no `/refresh` in any app; both with the option (D18, D19) |
| The socket of the ended session closes, the other stays (D21) |
| `sid`, `amr` and `acr` after the stamp check (D24) |

## 9. Not in this work

- A page that lists where somebody is signed in and ends a session. D3 makes it possible.
- HR, Fleet and QnA ending their own session when SparkId's ends: a receiver for back-channel logout.
- Proof before an AI agent is allowed on the provider's consent page. It gives lasting access too, but it is a page of the provider with rules of its own (`max_age`, `prompt`). **Open to the owner.**
- Telling other server processes at once (D20, D21): no production app has more than one.
- A cookie that is stolen and used within 15 minutes of signing in can still add a login (D14). A mail to the user at each such change would show it; not asked for.

## 10. Log

- **2027-01-02, the questions.** The owner answered Q1 to Q6. Three things came up while asking. An app could get round a check in the cookie's events, so it moved to a handler. Removing a passkey ends nothing today. And `/manage/2fa` hands the two-factor key
  to any signed-in session.
- **2027-01-02, research.** Three investigations: the ways to sign in, the storage, and who else depends on the cookie. Checked afterwards in the source of ASP.NET Core 11: T1, T2, T3, and that the stamp check rebuilds the principal. They turned the
  recommendation from the issue's `ITicketStore` to a record beside the cookie.
