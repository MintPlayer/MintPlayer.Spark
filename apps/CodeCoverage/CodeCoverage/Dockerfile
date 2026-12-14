FROM mcr.microsoft.com/dotnet/aspnet:11.0 AS base
# Mount point for the Data Protection key ring (docker-compose.yml mounts the dataprotection-keys
# volume here and points Spark__DataProtection__KeysPath at it). Created as root and handed to `app`
# because a fresh named volume copies the mount point's ownership from the image: without this the
# directory would be root-owned and the non-root app could not write its first key.
RUN mkdir -p /var/lib/codecoverage/dataprotection-keys && chown app:app /var/lib/codecoverage/dataprotection-keys
USER app
WORKDIR /app
# 8080 only, deliberately. Traefik's port detection picks the single exposed port; exposing 8081 as
# well makes it ambiguous and the router can end up pointing at the wrong one.
EXPOSE 8080

FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
# No .git in the build context: the package versioning targets would only warn MPV003 per library (#565).
ENV MintPlayerVersioningSkip=true
# Node.js for the Angular build
RUN apt-get update && \
    apt-get -y install curl && \
    curl -sL https://deb.nodesource.com/setup_24.x | bash && \
    apt-get -y install nodejs && \
    rm -rf /var/lib/apt/lists/*

ARG BUILD_CONFIGURATION=Release
# The image's architecture (amd64, arm64), set by BuildKit. The publish is ReadyToRun, which precompiles for one runtime,
# so the restore and the publish both name it (docs/reflection_source_generators_PRD.md Q5).
ARG TARGETARCH
WORKDIR /src
# Selective csproj COPY for restore-layer caching. This must be CodeCoverage's full transitive
# ProjectReference closure, because `dotnet restore` below runs before `COPY . .` -- a missing entry
# fails the restore inside the image rather than at review time.
COPY ["apps/CodeCoverage/CodeCoverage/CodeCoverage.csproj", "apps/CodeCoverage/CodeCoverage/"]
COPY ["apps/CodeCoverage/CodeCoverage.Library/CodeCoverage.Library.csproj", "apps/CodeCoverage/CodeCoverage.Library/"]
COPY ["apps/CodeCoverage/CodeCoverage.Git/CodeCoverage.Git.csproj", "apps/CodeCoverage/CodeCoverage.Git/"]
COPY ["apps/CodeCoverage/CodeCoverage.Versioning/CodeCoverage.Versioning.csproj", "apps/CodeCoverage/CodeCoverage.Versioning/"]
COPY ["apps/CodeCoverage/CodeCoverage.GithubIntegration/CodeCoverage.GithubIntegration.csproj", "apps/CodeCoverage/CodeCoverage.GithubIntegration/"]
COPY ["apps/CodeCoverage/CodeCoverage.GitlabIntegration/CodeCoverage.GitlabIntegration.csproj", "apps/CodeCoverage/CodeCoverage.GitlabIntegration/"]
COPY ["apps/CodeCoverage/CodeCoverage.BitbucketIntegration/CodeCoverage.BitbucketIntegration.csproj", "apps/CodeCoverage/CodeCoverage.BitbucketIntegration/"]
COPY ["apps/CodeCoverage/CodeCoverage.GitWriter/CodeCoverage.GitWriter.csproj", "apps/CodeCoverage/CodeCoverage.GitWriter/"]
COPY ["libs/spark/MintPlayer.Spark/MintPlayer.Spark.csproj", "libs/spark/MintPlayer.Spark/"]
COPY ["libs/spark/MintPlayer.Spark.SafeHttp/MintPlayer.Spark.SafeHttp.csproj", "libs/spark/MintPlayer.Spark.SafeHttp/"]
COPY ["libs/spark/MintPlayer.Spark.Abstractions/MintPlayer.Spark.Abstractions.csproj", "libs/spark/MintPlayer.Spark.Abstractions/"]
COPY ["libs/spark/MintPlayer.Spark.RavenDB/MintPlayer.Spark.RavenDB.csproj", "libs/spark/MintPlayer.Spark.RavenDB/"]
COPY ["libs/model/MintPlayer.Spark.Model/MintPlayer.Spark.Model.csproj", "libs/model/MintPlayer.Spark.Model/"]
COPY ["libs/authorization/MintPlayer.Spark.Authorization.Abstractions/MintPlayer.Spark.Authorization.Abstractions.csproj", "libs/authorization/MintPlayer.Spark.Authorization.Abstractions/"]
COPY ["libs/attributes/MintPlayer.Spark.Attributes/MintPlayer.Spark.Attributes.csproj", "libs/attributes/MintPlayer.Spark.Attributes/"]
COPY ["libs/authorization/MintPlayer.Spark.Authorization/MintPlayer.Spark.Authorization.csproj", "libs/authorization/MintPlayer.Spark.Authorization/"]
COPY ["libs/boards/MintPlayer.Spark.Boards/MintPlayer.Spark.Boards.csproj", "libs/boards/MintPlayer.Spark.Boards/"]
COPY ["libs/controllers/MintPlayer.Spark.Controllers/MintPlayer.Spark.Controllers.csproj", "libs/controllers/MintPlayer.Spark.Controllers/"]
COPY ["libs/cron/MintPlayer.Spark.Cron/MintPlayer.Spark.Cron.csproj", "libs/cron/MintPlayer.Spark.Cron/"]
COPY ["libs/dashboards/MintPlayer.Spark.Dashboards/MintPlayer.Spark.Dashboards.csproj", "libs/dashboards/MintPlayer.Spark.Dashboards/"]
COPY ["libs/messaging/MintPlayer.Spark.Messaging/MintPlayer.Spark.Messaging.csproj", "libs/messaging/MintPlayer.Spark.Messaging/"]
COPY ["libs/messaging/MintPlayer.Spark.Messaging.Abstractions/MintPlayer.Spark.Messaging.Abstractions.csproj", "libs/messaging/MintPlayer.Spark.Messaging.Abstractions/"]
COPY ["libs/mail/MintPlayer.Spark.MailManager/MintPlayer.Spark.MailManager.csproj", "libs/mail/MintPlayer.Spark.MailManager/"]
COPY ["libs/mail/MintPlayer.Spark.MailManager.Abstractions/MintPlayer.Spark.MailManager.Abstractions.csproj", "libs/mail/MintPlayer.Spark.MailManager.Abstractions/"]
COPY ["libs/mcp/MintPlayer.Spark.Mcp/MintPlayer.Spark.Mcp.csproj", "libs/mcp/MintPlayer.Spark.Mcp/"]
COPY ["libs/identity_provider/MintPlayer.Spark.IdentityProvider/MintPlayer.Spark.IdentityProvider.csproj", "libs/identity_provider/MintPlayer.Spark.IdentityProvider/"]
COPY ["libs/logging/MintPlayer.Spark.Logging/MintPlayer.Spark.Logging.csproj", "libs/logging/MintPlayer.Spark.Logging/"]
COPY ["libs/migrations/MintPlayer.Spark.Migrations/MintPlayer.Spark.Migrations.csproj", "libs/migrations/MintPlayer.Spark.Migrations/"]
COPY ["libs/webhooks/MintPlayer.Spark.Webhooks.GitHub/MintPlayer.Spark.Webhooks.GitHub.csproj", "libs/webhooks/MintPlayer.Spark.Webhooks.GitHub/"]
COPY ["libs/webhooks/MintPlayer.Spark.Webhooks.GitHub.DevTunnel/MintPlayer.Spark.Webhooks.GitHub.DevTunnel.csproj", "libs/webhooks/MintPlayer.Spark.Webhooks.GitHub.DevTunnel/"]
COPY ["libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker.Abstractions/MintPlayer.Spark.SubscriptionWorker.Abstractions.csproj", "libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker.Abstractions/"]
COPY ["libs/source_generators/MintPlayer.Spark.SourceGenerators/MintPlayer.Spark.SourceGenerators.csproj", "libs/source_generators/MintPlayer.Spark.SourceGenerators/"]
COPY ["libs/source_generators/MintPlayer.Spark.LibraryGenerators/MintPlayer.Spark.LibraryGenerators.csproj", "libs/source_generators/MintPlayer.Spark.LibraryGenerators/"]
COPY ["libs/socket_extensions/MintPlayer.Dotnet.SocketExtensions/MintPlayer.Dotnet.SocketExtensions.csproj", "libs/socket_extensions/MintPlayer.Dotnet.SocketExtensions/"]
# Outgoing webhooks (#691); missing from this list until #700 M11, when only the publish's second restore found it.
COPY ["libs/webhooks/MintPlayer.Spark.Apps/MintPlayer.Spark.Apps.csproj", "libs/webhooks/MintPlayer.Spark.Apps/"]
# Apps' own references, and the notifications with their web push: missing from this list until #739.
COPY ["libs/webhooks/MintPlayer.Webhooks.Receiver/MintPlayer.Webhooks.Receiver.csproj", "libs/webhooks/MintPlayer.Webhooks.Receiver/"]
COPY ["libs/organizations/MintPlayer.Spark.Organizations/MintPlayer.Spark.Organizations.csproj", "libs/organizations/MintPlayer.Spark.Organizations/"]
COPY ["libs/notifications/MintPlayer.Spark.Notifications/MintPlayer.Spark.Notifications.csproj", "libs/notifications/MintPlayer.Spark.Notifications/"]
COPY ["libs/webpush/MintPlayer.Spark.WebPush/MintPlayer.Spark.WebPush.csproj", "libs/webpush/MintPlayer.Spark.WebPush/"]
# File attributes (#700 M11). SkiaSharp's Linux native library is the NoDependencies build: the aspnet base image needs
# no extra OS packages for it.
COPY ["libs/files/MintPlayer.Spark.Files/MintPlayer.Spark.Files.csproj", "libs/files/MintPlayer.Spark.Files/"]
COPY ["libs/files/MintPlayer.Spark.Files.S3/MintPlayer.Spark.Files.S3.csproj", "libs/files/MintPlayer.Spark.Files.S3/"]
COPY ["libs/files/MintPlayer.Spark.Files.ClamAV/MintPlayer.Spark.Files.ClamAV.csproj", "libs/files/MintPlayer.Spark.Files.ClamAV/"]
COPY ["libs/files/MintPlayer.Spark.Files.Images.SkiaSharp/MintPlayer.Spark.Files.Images.SkiaSharp.csproj", "libs/files/MintPlayer.Spark.Files.Images.SkiaSharp/"]
# The file system store (#756); missing from this list until #739.
COPY ["libs/files/MintPlayer.Spark.Files.FileSystem/MintPlayer.Spark.Files.FileSystem.csproj", "libs/files/MintPlayer.Spark.Files.FileSystem/"]
# The same runtime and ReadyToRun as the publish, so this layer holds the runtime and crossgen packs it needs.
RUN dotnet restore "./apps/CodeCoverage/CodeCoverage/CodeCoverage.csproj" -a "$TARGETARCH" -p:PublishReadyToRun=true
COPY . .

# Angular build through Nx: there is no per-app angular.json in this workspace, so `ng build` sees
# no workspace at all. The build target lives in
# apps/CodeCoverage/CodeCoverage/ClientApp/project.json.
#
# --skip-nx-cache is intentional. This Dockerfile produces the artifact that ships to production, so
# it must be hermetic: every byte rebuildable from the sources COPY'd above, with no possibility of
# a cached entry (potentially written by an earlier compromised CI run) being replayed into the
# deployed image. Cache speedups belong in the workflows, where the artifact is not what deploys.
# See docs/guide-nx-remote-cache.md.
WORKDIR /src
# NX_DAEMON=false: Nx leaves its daemon off in Docker, but does not recognise an image build. The daemon can stop
# itself halfway and take the build down with it (#825).
ENV NX_DAEMON=false
RUN npm ci
RUN npx nx run @spark-apps/code-coverage:build --configuration=production --skip-nx-cache

FROM build AS publish
ARG BUILD_CONFIGURATION=Release
ARG TARGETARCH
WORKDIR "/src/apps/CodeCoverage/CodeCoverage"
# No separate `dotnet build` step: publish compiles the app itself. The template's
# `dotnet build -o /app/build` wrote output nothing ever copied, so every image compiled the whole
# closure twice (~30 s each, measured locally 2026-09-29).
# EnableSpaBuilder=false: the SPA was already built above by Nx. Left on, the SpaServices targets
# would try to build it a second time from inside the publish.
# ReadyToRun (#701 Q5): the app and every NuGet dependency are precompiled, so the JIT has less to do at start. It took a
# quarter off the benchmark's host start and first query. Still framework-dependent: the base image's runtime runs it.
RUN dotnet publish "./CodeCoverage.csproj" -c $BUILD_CONFIGURATION -a "$TARGETARCH" --self-contained false -o /app/publish /p:UseAppHost=false /p:EnableSpaBuilder=false /p:PublishReadyToRun=true

FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
COPY --from=build /src/apps/CodeCoverage/CodeCoverage/ClientApp/dist ./ClientApp/dist
ENTRYPOINT ["dotnet", "CodeCoverage.dll"]
