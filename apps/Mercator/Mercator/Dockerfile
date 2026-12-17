FROM mcr.microsoft.com/dotnet/aspnet:11.0 AS base
# No Node.js at runtime, unlike mintplayer.com's image: Mercator does no server rendering. The drawing is read, drawn
# and measured in the browser (docs/mercator_PRD.md D9), and the server serves the SPA's static files.
# Mount point for the Data Protection key ring (the compose file mounts a volume here and points
# Spark__DataProtection__KeysPath at it). Created as root and handed to `app` because a fresh named volume copies the
# mount point's ownership from the image: without this the non-root app could not write its first key.
RUN mkdir -p /var/lib/mercator/dataprotection-keys && chown app:app /var/lib/mercator/dataprotection-keys
# The tiles of large scans (annotation PRD D27): regenerable, so a volume of their own, kept off the backups. Set
# Mercator__Tiles__Root to this folder in the deployment.
RUN mkdir -p /var/lib/mercator/tiles && chown app:app /var/lib/mercator/tiles
# The libraries' 3D models (#876, D29): LibrePCB's and KiCad's, downloaded once and checked, so a folder on the server's attached
# volume (a bind mount in the compose file). Set Mercator__Models__Root to this folder in the deployment.
RUN mkdir -p /var/lib/mercator/models && chown app:app /var/lib/mercator/models
USER app
WORKDIR /app
# 8080 only: Traefik's port detection picks the single exposed port (see apps/CodeCoverage/CodeCoverage/Dockerfile).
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
# The image's architecture, set by BuildKit: the publish is ReadyToRun (see apps/CodeCoverage/CodeCoverage/Dockerfile).
ARG TARGETARCH
WORKDIR /src
# Selective csproj COPY for restore-layer caching. This must be Mercator's full transitive ProjectReference closure,
# because `dotnet restore` below runs before `COPY . .`: a missing entry fails the restore inside the image.
# tools/verify-mercator-deploy.test.mjs keeps it equal to the csproj graph.
COPY ["apps/Mercator/Mercator/Mercator.csproj", "apps/Mercator/Mercator/"]
COPY ["apps/Mercator/Mercator.Library/Mercator.Library.csproj", "apps/Mercator/Mercator.Library/"]
COPY ["libs/attributes/MintPlayer.Spark.Attributes/MintPlayer.Spark.Attributes.csproj", "libs/attributes/MintPlayer.Spark.Attributes/"]
COPY ["libs/authorization/MintPlayer.Spark.Authorization/MintPlayer.Spark.Authorization.csproj", "libs/authorization/MintPlayer.Spark.Authorization/"]
COPY ["libs/authorization/MintPlayer.Spark.Authorization.Abstractions/MintPlayer.Spark.Authorization.Abstractions.csproj", "libs/authorization/MintPlayer.Spark.Authorization.Abstractions/"]
COPY ["libs/editor_hosting/MintPlayer.Spark.EditorHosting/MintPlayer.Spark.EditorHosting.csproj", "libs/editor_hosting/MintPlayer.Spark.EditorHosting/"]
COPY ["libs/files/MintPlayer.Spark.Files/MintPlayer.Spark.Files.csproj", "libs/files/MintPlayer.Spark.Files/"]
COPY ["libs/files/MintPlayer.Spark.Files.FileSystem/MintPlayer.Spark.Files.FileSystem.csproj", "libs/files/MintPlayer.Spark.Files.FileSystem/"]
COPY ["libs/files/MintPlayer.Spark.Files.Images.Tiles/MintPlayer.Spark.Files.Images.Tiles.csproj", "libs/files/MintPlayer.Spark.Files.Images.Tiles/"]
COPY ["libs/history/MintPlayer.Spark.History/MintPlayer.Spark.History.csproj", "libs/history/MintPlayer.Spark.History/"]
COPY ["libs/history/MintPlayer.Spark.History.Abstractions/MintPlayer.Spark.History.Abstractions.csproj", "libs/history/MintPlayer.Spark.History.Abstractions/"]
COPY ["libs/mail/MintPlayer.Spark.MailManager/MintPlayer.Spark.MailManager.csproj", "libs/mail/MintPlayer.Spark.MailManager/"]
COPY ["libs/mail/MintPlayer.Spark.MailManager.Abstractions/MintPlayer.Spark.MailManager.Abstractions.csproj", "libs/mail/MintPlayer.Spark.MailManager.Abstractions/"]
COPY ["libs/messaging/MintPlayer.Spark.Messaging/MintPlayer.Spark.Messaging.csproj", "libs/messaging/MintPlayer.Spark.Messaging/"]
COPY ["libs/messaging/MintPlayer.Spark.Messaging.Abstractions/MintPlayer.Spark.Messaging.Abstractions.csproj", "libs/messaging/MintPlayer.Spark.Messaging.Abstractions/"]
COPY ["libs/migrations/MintPlayer.Spark.Migrations/MintPlayer.Spark.Migrations.csproj", "libs/migrations/MintPlayer.Spark.Migrations/"]
COPY ["libs/notifications/MintPlayer.Spark.Notifications/MintPlayer.Spark.Notifications.csproj", "libs/notifications/MintPlayer.Spark.Notifications/"]
COPY ["libs/webpush/MintPlayer.Spark.WebPush/MintPlayer.Spark.WebPush.csproj", "libs/webpush/MintPlayer.Spark.WebPush/"]
COPY ["libs/model/MintPlayer.Spark.Model/MintPlayer.Spark.Model.csproj", "libs/model/MintPlayer.Spark.Model/"]
COPY ["libs/source_generators/MintPlayer.Spark.LibraryGenerators/MintPlayer.Spark.LibraryGenerators.csproj", "libs/source_generators/MintPlayer.Spark.LibraryGenerators/"]
COPY ["libs/source_generators/MintPlayer.Spark.SourceGenerators/MintPlayer.Spark.SourceGenerators.csproj", "libs/source_generators/MintPlayer.Spark.SourceGenerators/"]
COPY ["libs/spark/MintPlayer.Spark/MintPlayer.Spark.csproj", "libs/spark/MintPlayer.Spark/"]
COPY ["libs/spark/MintPlayer.Spark.Abstractions/MintPlayer.Spark.Abstractions.csproj", "libs/spark/MintPlayer.Spark.Abstractions/"]
COPY ["libs/spark/MintPlayer.Spark.RavenDB/MintPlayer.Spark.RavenDB.csproj", "libs/spark/MintPlayer.Spark.RavenDB/"]
COPY ["libs/spark/MintPlayer.Spark.SafeHttp/MintPlayer.Spark.SafeHttp.csproj", "libs/spark/MintPlayer.Spark.SafeHttp/"]
COPY ["libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker.Abstractions/MintPlayer.Spark.SubscriptionWorker.Abstractions.csproj", "libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker.Abstractions/"]
RUN dotnet restore "./apps/Mercator/Mercator/Mercator.csproj" -a "$TARGETARCH" -p:PublishReadyToRun=true
COPY . .

# Angular build through Nx (there is no per-app angular.json; the target is in ClientApp/project.json).
# --skip-nx-cache: this image is what ships to production, so it is built hermetically from the sources above,
# never from a cached entry (docs/guide-nx-remote-cache.md).
# The build runs its dependencies' `generate` first (`^generate`), because neither output is committed (CLAUDE.md,
# "Generated files are never committed"):
# - @mintplayer/mercator-core: the coordinate grids. tools/mercator-grids.mjs downloads NGI's grid from cdn.proj.org and
#   checks its pinned SHA-256 (docs/mercator_PRD.md §5.25).
# - @mintplayer/mercator-cad: the DWG/DXF library's TypeScript twin. tools/polyglot-generate.mjs restores the Polyglot
#   CLI that Mercator.Cad.csproj pins, and transpiles pg/**/*.pg.
# NX_DAEMON=false: Nx leaves its daemon off in Docker, but doesn't recognise an image build (it looks for /.dockerenv). The
# daemon stops itself when the generated files change what is ignored, and took a build down with it (2026-12-12, #824).
ENV NX_DAEMON=false
WORKDIR /src
RUN npm ci
RUN npx nx run @spark-apps/mercator:build --configuration=production --skip-nx-cache

# The built-in PCB part packs (docs/mercator_pcb_PRD.md §5.4 L5): LibrePCB's and KiCad's libraries at the versions pins.txt
# pins, converted by the PCB library's readers. Never committed, so built here, in a stage of its own:
# - the pins and fetch.sh come first, so Docker keeps the ~100 MB of downloads while the pins hold;
# - then the PCB library and the builder, restored from nuget.org alone (the image has no GitHub Packages token, and
#   Directory.Build.* stay out: the two projects build on their own).
FROM mcr.microsoft.com/dotnet/sdk:11.0 AS packs
# Directory.Build.* stay out of this stage, so the versioning targets are never imported; the skip is set anyway, as in every
# stage that runs the dotnet CLI (#565, DockerfileVersioningSkipTests).
ENV MintPlayerVersioningSkip=true
WORKDIR /src
COPY ["libs/mercator/pcb/Mercator.Pcb.Packs/pins.txt", "libs/mercator/pcb/Mercator.Pcb.Packs/fetch.sh", "libs/mercator/pcb/Mercator.Pcb.Packs/"]
RUN sh libs/mercator/pcb/Mercator.Pcb.Packs/fetch.sh libs/mercator/pcb/Mercator.Pcb.Packs/pins.txt /packs-cache
COPY ["libs/mercator/pcb/Mercator.Pcb/", "libs/mercator/pcb/Mercator.Pcb/"]
COPY ["libs/mercator/pcb/Mercator.Pcb.Packs/", "libs/mercator/pcb/Mercator.Pcb.Packs/"]
RUN dotnet restore libs/mercator/pcb/Mercator.Pcb.Packs --configfile libs/mercator/pcb/Mercator.Pcb.Packs/packs.nuget.config
RUN dotnet run --project libs/mercator/pcb/Mercator.Pcb.Packs -c Release --no-restore -- --pins libs/mercator/pcb/Mercator.Pcb.Packs/pins.txt --cache /packs-cache --out /packs --offline

FROM build AS publish
ARG BUILD_CONFIGURATION=Release
ARG TARGETARCH
WORKDIR "/src/apps/Mercator/Mercator"
# publish compiles the app itself; EnableSpaBuilder=false because Nx built the SPA above. ReadyToRun, framework-dependent
# (#701 Q5).
RUN dotnet publish "./Mercator.csproj" -c $BUILD_CONFIGURATION -a "$TARGETARCH" --self-contained false -o /app/publish /p:UseAppHost=false /p:EnableSpaBuilder=false /p:PublishReadyToRun=true

FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
COPY --from=build /src/apps/Mercator/Mercator/ClientApp/dist ./ClientApp/dist
COPY --from=packs /packs ./packs
ENTRYPOINT ["dotnet", "Mercator.dll"]
