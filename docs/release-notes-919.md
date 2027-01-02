# Signing out ends the session on the server (#919)

**Packages:** NuGet `MintPlayer.Spark`, `MintPlayer.Spark.Abstractions`, `MintPlayer.Spark.Authorization` and
`MintPlayer.Spark.IdentityProvider`, and npm `@mintplayer/ng-spark`, each a minor with breaking changes.

Guide: [guide-authentication-schemes.md](guide-authentication-schemes.md#a-sign-in-is-a-session-on-the-server). Decisions and
evidence: [sign_in_sessions_PRD.md](sign_in_sessions_PRD.md).

---

## When you upgrade

1. **Everybody signs in once more.** A cookie from before the upgrade has no session on the server and is refused.
2. **An app on PostgreSQL or SQL Server needs a migration** for the `SignInSessions` table, or it doesn't start. Run
   `dotnet run --no-launch-profile -- --spark-synchronize-model --name SignInSessions` and commit what it writes. RavenDB needs
   nothing.
3. **Upgrade the server and `@mintplayer/ng-spark` together.** An older client shows an error where the new one asks for the
   password or a passkey.

## Breaking changes

4. **Bearer tokens are off.** `POST /spark/auth/login` without `useCookies` or `useSessionCookies` answers 400, and
   `/spark/auth/refresh` isn't mapped. `auth.BearerTokens = true` brings both back. Personal access tokens, AI agents and the
   identity provider's tokens aren't affected.
5. **Lasting changes need a sign-in of at most 15 minutes ago, or proof** by password or passkey (`AccountChangeMaxAge`):
   linking a login, adding a passkey, a first password, a new email address, two-factor changes and seeing the key, a new
   personal access token, and more rights for an agent. The answer is 403 `reauthentication_required`.
6. **`Identity.Application` must keep Spark's cookie handler.** An app that replaces it doesn't start. Its events and options stay
   the app's.

## New

7. **Sessions end at once** after signing out, a new or reset password, a suspension, a two-factor change, a new email address or a
   deleted account. They used to live until the cookie expired, or up to 30 minutes longer.
8. **Unlinking a login or removing a passkey** ends the sessions started with it, and disconnects AI agents and personal access
   tokens. Other devices stay signed in.
9. **`ISparkSignInSessions`** ends a user's sessions from your own code, and **`ISparkReauthentication`** asks for the proof
   before a change of your own.
10. **`@mintplayer/ng-spark/auth/reauthentication`**: the dialog, opened by `sparkAuthInterceptor`.

## Fixed

11. The identity provider lost its session id at the security stamp check, 30 minutes after the sign-in. From then on
    `/connect/logout` ended nothing, and a sign-in with two factors was reported to clients as one.
