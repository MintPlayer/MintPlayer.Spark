FROM mcr.microsoft.com/dotnet/aspnet:11.0 AS base
# No Node.js at runtime: Cadenza does no server rendering. Sound is made in the browser (docs/cadenza_PRD.md D18).
# Mount point for the Data Protection key ring (the compose file mounts a volume here). Created as root and handed to
# `app` because a fresh named volume copies the mount point's ownership from the image.
RUN mkdir -p /var/lib/cadenza/dataprotection-keys && chown app:app /var/lib/cadenza/dataprotection-keys
# The instrument bank (D23): samples are not in git or in the image; a folder on the server is mounted here read-only.
RUN mkdir -p /var/lib/cadenza/bank && chown app:app /var/lib/cadenza/bank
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
# Selective csproj COPY for restore-layer caching: Cadenza's full transitive ProjectReference closure, because
# `dotnet restore` runs before `COPY . .`. tools/verify-cadenza-deploy.test.mjs keeps it equal to the csproj graph.
COPY ["apps/Cadenza/Cadenza.Library/Cadenza.Library.csproj", "apps/Cadenza/Cadenza.Library/"]
COPY ["apps/Cadenza/Cadenza/Cadenza.csproj", "apps/Cadenza/Cadenza/"]
COPY ["libs/attributes/MintPlayer.Spark.Attributes/MintPlayer.Spark.Attributes.csproj", "libs/attributes/MintPlayer.Spark.Attributes/"]
COPY ["libs/authorization/MintPlayer.Spark.Authorization.Abstractions/MintPlayer.Spark.Authorization.Abstractions.csproj", "libs/authorization/MintPlayer.Spark.Authorization.Abstractions/"]
COPY ["libs/authorization/MintPlayer.Spark.Authorization/MintPlayer.Spark.Authorization.csproj", "libs/authorization/MintPlayer.Spark.Authorization/"]
COPY ["libs/cron/MintPlayer.Spark.Cron/MintPlayer.Spark.Cron.csproj", "libs/cron/MintPlayer.Spark.Cron/"]
COPY ["libs/editor_hosting/MintPlayer.Spark.EditorHosting/MintPlayer.Spark.EditorHosting.csproj", "libs/editor_hosting/MintPlayer.Spark.EditorHosting/"]
COPY ["libs/history/MintPlayer.Spark.History.Abstractions/MintPlayer.Spark.History.Abstractions.csproj", "libs/history/MintPlayer.Spark.History.Abstractions/"]
COPY ["libs/history/MintPlayer.Spark.History/MintPlayer.Spark.History.csproj", "libs/history/MintPlayer.Spark.History/"]
COPY ["libs/mail/MintPlayer.Spark.MailManager.Abstractions/MintPlayer.Spark.MailManager.Abstractions.csproj", "libs/mail/MintPlayer.Spark.MailManager.Abstractions/"]
COPY ["libs/mail/MintPlayer.Spark.MailManager/MintPlayer.Spark.MailManager.csproj", "libs/mail/MintPlayer.Spark.MailManager/"]
COPY ["libs/messaging/MintPlayer.Spark.Messaging.Abstractions/MintPlayer.Spark.Messaging.Abstractions.csproj", "libs/messaging/MintPlayer.Spark.Messaging.Abstractions/"]
COPY ["libs/messaging/MintPlayer.Spark.Messaging/MintPlayer.Spark.Messaging.csproj", "libs/messaging/MintPlayer.Spark.Messaging/"]
COPY ["libs/migrations/MintPlayer.Spark.Migrations/MintPlayer.Spark.Migrations.csproj", "libs/migrations/MintPlayer.Spark.Migrations/"]
COPY ["libs/model/MintPlayer.Spark.Model/MintPlayer.Spark.Model.csproj", "libs/model/MintPlayer.Spark.Model/"]
COPY ["libs/moderation/MintPlayer.Spark.Moderation.Abstractions/MintPlayer.Spark.Moderation.Abstractions.csproj", "libs/moderation/MintPlayer.Spark.Moderation.Abstractions/"]
COPY ["libs/moderation/MintPlayer.Spark.Moderation/MintPlayer.Spark.Moderation.csproj", "libs/moderation/MintPlayer.Spark.Moderation/"]
COPY ["libs/source_generators/MintPlayer.Spark.LibraryGenerators/MintPlayer.Spark.LibraryGenerators.csproj", "libs/source_generators/MintPlayer.Spark.LibraryGenerators/"]
COPY ["libs/source_generators/MintPlayer.Spark.SourceGenerators/MintPlayer.Spark.SourceGenerators.csproj", "libs/source_generators/MintPlayer.Spark.SourceGenerators/"]
COPY ["libs/spark/MintPlayer.Spark.Abstractions/MintPlayer.Spark.Abstractions.csproj", "libs/spark/MintPlayer.Spark.Abstractions/"]
COPY ["libs/spark/MintPlayer.Spark.RavenDB/MintPlayer.Spark.RavenDB.csproj", "libs/spark/MintPlayer.Spark.RavenDB/"]
COPY ["libs/spark/MintPlayer.Spark.SafeHttp/MintPlayer.Spark.SafeHttp.csproj", "libs/spark/MintPlayer.Spark.SafeHttp/"]
COPY ["libs/spark/MintPlayer.Spark/MintPlayer.Spark.csproj", "libs/spark/MintPlayer.Spark/"]
COPY ["libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker.Abstractions/MintPlayer.Spark.SubscriptionWorker.Abstractions.csproj", "libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker.Abstractions/"]
RUN dotnet restore "./apps/Cadenza/Cadenza/Cadenza.csproj" -a "$TARGETARCH" -p:PublishReadyToRun=true
COPY . .

# Angular build through Nx. --skip-nx-cache: this image is what ships, so it is built hermetically from the sources.
# NX_DAEMON=false: Nx's daemon can stop itself halfway an image build (#824).
ENV NX_DAEMON=false
WORKDIR /src
RUN npm ci
RUN npx nx run @spark-apps/cadenza:build --configuration=production --skip-nx-cache

FROM build AS publish
ARG BUILD_CONFIGURATION=Release
ARG TARGETARCH
WORKDIR "/src/apps/Cadenza/Cadenza"
# EnableSpaBuilder=false because Nx built the SPA above. ReadyToRun, framework-dependent (#701 Q5).
RUN dotnet publish "./Cadenza.csproj" -c $BUILD_CONFIGURATION -a "$TARGETARCH" --self-contained false -o /app/publish /p:UseAppHost=false /p:EnableSpaBuilder=false /p:PublishReadyToRun=true

FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
COPY --from=build /src/apps/Cadenza/Cadenza/ClientApp/dist ./ClientApp/dist
ENTRYPOINT ["dotnet", "Cadenza.dll"]
