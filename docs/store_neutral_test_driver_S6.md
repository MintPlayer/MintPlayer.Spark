# A store-neutral test driver: S6, the sort of Spark.Tests

Spike S6 of [`store_neutral_test_driver_plan.md`](store_neutral_test_driver_plan.md) (#777, D9). The summary and the
decisions it feeds are in the PRD, §9 S6. Paths are relative to `tests/MintPlayer.Spark.Tests`.

**How the sort was made (2026-12-06, at `910a94bf6`):**
1. A script found the 252 classes on a RavenDB driver (`RavenSparkTestDriver` 169, `RavenSparkSharedTestDriver` 68,
   `MessagingRavenTestDriver` 15; 1,860 tests by `[Fact]`/`[Theory]` count). It sorted them by the RavenDB constructs
   each file uses, not by its usings:
   - **RavenDB-specific** (123 files): `.Advanced.`, operations and maintenance, index types and deployment,
     attachments, RQL and document queries, `Customize`, `.Search(`, and features such as subscriptions, revisions,
     compare-exchange, time series and bulk insert;
   - **store only** (79): only the plain store or session, and index waits;
   - **none recognised** (50).
2. Two read-only passes judged each class: part A the RavenDB-specific files, part B the other 129.
3. Three verdicts were checked by hand against the code (`DisableActionsTests`, `ComposedQueryTests`,
   `MessageProcessorTests`): all three verdicts hold. One stated reason was wrong (`DisableActionsTests` moves for a
   non-stale `Customize` and RavenDB's `CountAsync` in a helper, not for a custom query).

⚠️ **An estimate, not a contract.** Many rows were decided from the constructs and the class summary, not from reading
every test. M4 re-reads each class as it moves it, and a class that turns out to test RavenDB itself stays.

## Part A: the RavenDB-specific files (123)

### Facts that decide most rows

- **Almost every file also names `RavenSparkTestDriver` / `RavenSparkSharedTestDriver` / `MessagingRavenTestDriver`, `Store`, `session.Advanced.WaitForIndexesAfterSaveChanges`, `GetChangeVectorFor`.** These are the mechanical part of a MOVES: `Database` from the neutral driver, `ISparkSession`, `WaitForConsistencyAsync`, `GetVersion` for a change vector (`PRD 2.2: OptimisticConcurrencyMode, change vector -> session.OptimisticConcurrency, StoreAsync(expectedVersion), GetVersion`).
- **Fixture index (`AbstractIndexCreationTask<T>` / `*_Overview`) plus `IRavenQueryable`:** it moves only when the index is a mere fixture for a query and the class is about Spark's behaviour (a `SparkView<TRow>` replaces it). It stays when the class is about the index (companion fields, Corax, `FieldIndexing`, the emitted RQL, the `[GenerateIndex]` mechanism).
- **Assertions on emitted RQL (`RqlRecorder`, `OnBeforeQuery`) stay:** they pin the Raven provider's translation.
- **`NumberOfRequests` / the 30-request session cap is Raven's request budget:** a test that asserts it stays. The rest of its class moves.
- **A legacy shape written by `GetMetadataFor(x)["@collection"]` / `RavenClrType` needs raw documents:** that test stays (a neutral store cannot express "a document saved before the field existed").
- **`Store.Maintenance` / `Operations` reads of the database record, revisions config, time-series policy, index names/errors, compare-exchange, subscriptions:** RavenDB's own features, they stay.

### Table

| Class (path) | Tests | Verdict | RavenDB constructs | Neutral replacement, or why it stays |
|---|---|---|---|---|
| SoftDelete/SoftDeleteTests | 32 | SPLIT (24 move, 8 stay) | `Revisions.GetCountForAsync`, `ConfigureRevisionsOperation` (EnableRevisionsAsync), `GetMetadataFor["@collection"]`/`Raven-Clr-Type` legacy doc, `IRavenQueryable` custom query | Stays: the purge/revision-count tests (`Purge_refuses_a_live_row_...`, `A_purge_the_revisions_probe_refuses_...`, the SdRefusingRevisions ones) and the legacy-shape test `A_document_stored_before_the_field_existed_counts_as_live`. Could use `ISparkRevisions` if the neutral driver offers revisions. The rest seed and read through the session. Stay count is approximate (grep only). |
| Services/BreadcrumbResolverTests | 27 | SPLIT (22 move, 5 stay) | `Advanced.NumberOfRequests` (4 tests: Three_level_chain..., Chain_deeper_than_MaxDepth..., Projection_only_root..., AsDetail_child_references...), `GetMetadataFor[RavenClrType]` (1) | The request-count tests are about the request budget and stay; the legacy clr-type one stays. The other 22 move. |
| Endpoints/Actions/DisableActionsTests | 24 | MOVES | `IRavenQueryable` in a custom query (2); `session.Query` seeding | Neutral `IQueryable` custom query (`SparkContextQueryables`); seed through `ISparkSession`. |
| Endpoints/PersistentObject/SubQueryActionsTests | 23 | MOVES | `IRavenQueryable` (1), raw store seeding | `IQueryable`; `ISparkSession`. |
| Expiration/ExpirationTests | 22 | SPLIT (15 move, 7 stay) | `Store.Maintenance.Server.SendAsync(GetDatabaseRecordOperation)` (6 tests read the Raven expiration config), `GetMetadataFor[@collection/RavenClrType/@expires]` | Stays: the 6 database-record tests (they test RavenDB's expiration configuration) and the legacy-shape test `Documents_with_no_expiry_or_no_field_at_all_stay_visible`. Rest: `IExpiring` / `SetExpiry`. |
| Messaging/MessageProcessorTests | 22 | MOVES | `GetMetadataFor` (2: reads `@expires` of a message and of an `IMessageProgress`) | Neutral expiry accessor for the stored `IExpiring` (check `SetExpiry`'s read side); otherwise `ISparkSession`. Flag: the read of `@expires`. |
| Mcp/McpPlanTests | 21 | MOVES | `GetMetadataFor[@expires]` (2 tests), `Customize(WaitForNonStaleResults)` (2) | `Query<T>(TimeSpan)` / `WaitForConsistencyAsync`; expiry read as above. |
| Services/RegCarQuerySortFilterTests | 21 | STAYS | Hand-written `RegCars_Overview` index, in-process comparer vs Raven term ordering ("the opposite of RavenDB") | Tests sort/filter behaviour of a Raven index over `DateTimeOffset`; it measures Raven terms. A neutral twin would be a different test (it already runs through neutral views elsewhere). |
| Authorization/ConstructionRightsTests | 20 | MOVES | `session.Advanced.WaitForIndexesAfterSaveChanges` (seed) | `WaitForConsistencyAsync`; plain `StoreAsync`. |
| Services/SearchPushdownTests | 19 | STAYS | `Cars_Search` index, "what a search term does once pushed into RavenDB (`search(...)`)", Raven behaviour | Tests Raven's search term semantics. |
| Endpoints/PersistentObject/RowLifecycleEndpointTests | 18 | MOVES | One `Attachments` mention that is only an attribute name (`asDetailAttribute = "Attachments"`) | None needed; seeds via the session. |
| Messaging/MessageBusTests | 18 | MOVES | 11 `Store.WaitForIndexingAsync`; `OptimisticConcurrencyMode.NoConcurrencyChecks` assert (1) | `Database.WaitForConsistencyAsync`; `session.OptimisticConcurrency`. |
| Authorization/AttributeRightsEnforcementTests | 17 | MOVES | `WaitForIndexesAfterSaveChanges` | `WaitForConsistencyAsync`. |
| Services/ReferenceTargetCollectionTests | 17 | SPLIT (16 move, 1 stay) | `GetMetadataFor[RavenClrType]` legacy doc (`A_reference_to_a_document_whose_stored_clr_type_no_longer_resolves_saves`); `AsyncDocumentQuery().WaitForNonStaleResults`; injects `IAsyncDocumentSession` (2) | The legacy clr-type test stays. Others: `ISparkSession`, `Query<T>(TimeSpan)`. |
| Contributions/ContributionsRuntimeTests | 15 | SPLIT (14 move, 1 stay) | `LoadStartingWithAsync<object>` (a sweep), `GetChangeVectorFor`, `AsRavenSession().Advanced.NumberOfRequests` in a probe | `StreamStartingWithAsync<object>`; `GetVersion`. The probe that counts requests (`probe.Before/After`) stays. Flag: which test uses the probe (grep only). |
| History/HistoryTests | 15 | SPLIT (6 move, 9 stay) | `ConfigureRevisionsOperation`, `GetDatabaseRecordOperation` / `ReadRevisionsConfigAsync` (revisions configuration kept/merged) | The tests of `RevisionsConfigurator.ApplyAsync` and the raven revisions config stay; those that go through `ISparkRevisions` (History view/revert) move. Approximate (grep only). |
| Services/ColumnFilterDisclosureTests | 15 | STAYS | Assertions on emitted RQL (clause position), `Crates_Overview` index, `WaitForIndexesAfterSaveChanges` | RQL assertions. |
| Cron/SparkCronSchedulerTests | 14 | MOVES | `PutCompareExchangeValueOperation` / `GetCompareExchangeValueOperation` (seed a lease, read it back), `IDocumentStore` singleton | `ISparkAtomicValues` (`Reserve`/`Release`, PRD 2.2). Flag: the scheduler takes `IDocumentStore` at line 138/380, so the production side must be neutral already; confirm. |
| Endpoints/PersistentObject/ReferenceAddNewEndpointTests | 14 | SPLIT (13 move, 1 stay) | `recorder.RequestsAtHook = session.Advanced.NumberOfRequests` | The hook-request-count test stays; the rest move. (grep only: confirm the count is asserted in one test.) |
| Storage/RavenSparkViewTests | 14 | STAYS | `RavenIndexDeployment`, `RavenSparkStore`, `driver.WaitForIndexes()`, `Operations` 14 | "#536 D32 / S5 on RavenDB": tests the Raven deployment of a `SparkView`. The neutral twin already exists (`SparkViewTests`). |
| Services/CustomQueryColumnFilterTests | 13 | STAYS | Emitted-RQL assertions, `IRavenQueryable` custom queries | RQL assertions. |
| Services/QueryExecutorAdvancedIntegrationTests | 13 | MOVES | `IRavenQueryable` custom queries (3), `WaitForNonStaleResults` (3) | Custom queries return `IQueryable`; `Query<T>(TimeSpan)`. Flag: tests "sync IRavenQueryable executes via cached MethodInfo" is Raven-typed (1 test could stay). |
| Moderation/ModerationConfigurationTests | 12 | SPLIT (11 move, 1 stay) | `GetIndexNamesOperation` + `GetIndexErrorsOperation` (1 test: generated indexes compile) | The index-compiles test stays; the rest are configuration tests. |
| Services/DurableAfterCommitInterceptorTests | 12 | MOVES | `Customize(WaitForNonStaleResults)` (1); `OnBeforeSave/Delete` are Spark interceptors, not Raven | `Query<T>(TimeSpan)` / `WaitForConsistencyAsync`. |
| Authorization/Identity/UserStorePasskeyTests | 11 | SPLIT (10 move, 1 stay) | `GetCompareExchangeValueOperation<string>` (reservation key) | The raw cmpxchg read could become `ISparkAtomicValues`; until then 1 stays. |
| Endpoints/Queries/DistinctValuesEndpointTests | 11 | MOVES | `WaitForIndexesAfterSaveChanges` | `WaitForConsistencyAsync`. |
| Messaging/ExpediteTests | 11 | MOVES | `Advanced.LoadStartingWithAsync<SparkMessage>` (2), `AddRavenDbSessions()` | `StreamStartingWithAsync<SparkMessage>`; the neutral driver registers the store. |
| Services/RowFilterPushdownTests | 11 | STAYS | "the predicate must land in the RQL itself", `IRavenQueryable` casts, request ceiling note | RQL assertion; a few tests are neutral but the class is organised around the pushdown (could be SPLIT later). |
| Services/RowPolicyCompositionTests | 11 | STAYS | `RpCars_Overview` index with `StoreAllFields`, `IRavenQueryable<VRpCar>` projections, pushed-down predicate | Index-projection pushdown (Issue285); Raven-specific. |
| Services/DatabaseAccessIntegrationTests | 11 | SPLIT (10 move, 1 stay) | `GetChangeVectorFor` (etag), `GuardedDocs_ByName` index (1 test) | `GetVersion`; the index-bound test would use a view if it matters. |
| Endpoints/PersistentObject/Selection/Issue467DeleteManyGateTests | 10 | MOVES | `GetChangeVectorFor` (etag) | `GetVersion`. |
| Endpoints/ProgramUnits/GetProgramUnitsEndpointTests | 10 | MOVES | `Raven` queryable (1) | `IQueryable`. |
| Endpoints/Queries/ExecuteQueryRequestValidationTests | 10 | MOVES | `WaitForIndexesAfterSaveChanges` | `WaitForConsistencyAsync`. |
| Messaging/MessageClaimsTests | 10 | SPLIT (9 move, 1 stay) | `OptimisticConcurrencyMode.Writes` (concurrent claims), `Advanced.NumberOfRequests == 2` (`Deferring_an_unstarted_message_parks_it_unwoken..._in_one_write`) | Concurrency test: `session.OptimisticConcurrency`. The request-count test stays. |
| Messaging/MessageSubscriptionManagerLifecycleTests | 10 | STAYS | `Store.Subscriptions.GetSubscriptions`, named `SparkMessaging` subscription | RavenDB data subscriptions. |
| Services/DateTimeOffsetRoundTripTests | 10 | STAYS | `Meetings_Overview` index, "RavenDB behaviour: these pin the defect itself" (#17901) | Pins a RavenDB defect. |
| Services/SparkRowRuleTests | 10 | SPLIT (8 move, 2 stay) | Emitted RQL asserted (1), 30-request cap (1), `RowRuleLedgers_Overview` index | The RQL test and the request-cap test stay; the row-rule tests move (index becomes a view). |
| Settings/SparkSettingsTests | 10 | MOVES | `Advanced.LoadStartingWithAsync<Setting>("Settings/")` (1) | `StreamStartingWithAsync<Setting>`. |
| Migrations/SparkMigrationRunnerTests | 9 | SPLIT (7 move, 2 stay) | Wires `RavenSparkStore`, `RavenAtomicValues`, `IDocumentStore` by hand; `Advanced` 10, `Operations` 5 | The runner is store-neutral (ISparkStore + ISparkAtomicValues), so those move; tests that read Raven documents/metadata stay. Flag: not read in full. |
| Services/QueryExecutorIntegrationTests | 9 | SPLIT (7 move, 2 stay) | Emitted RQL via `OnBeforeQuery` ("search(...)" clause), Raven store handler | The search-reached-Raven test(s) stay; the rest move. (grep only) |
| Storage/SparkIdConformanceTests | 9 | MOVES | The `RavenSparkIdConformanceTests` subclass binds the abstract suite to Raven (`RavenSparkStore`, `RavenIntegerIdSource`) | These conformance providers are the Raven leg of a store-neutral suite: they stay as the Raven binding of the suite, but the abstract tests are neutral. Flag: classification depends on how D8 treats provider-binding files. |
| Builder/SparkExtensionsPrivateHelpersTests | 8 | STAYS | `IsAbstractIndexCreationTask`, `CreateSparkIndexes`, `IndexCreation.CreateIndexes`, substitutes `IDocumentStore` | Tests the Raven index deployment helpers. |
| Services/AsyncCustomQueryTests | 8 | STAYS | Emitted-RQL assertions, `RqlRecorder`, `IRavenQueryable` | RQL. |
| Authorization/Identity/UserSecretsAtRestTests | 7 | SPLIT (5 move, 2 stay) | `GetMetadataFor` key listing, `ConfigureRevisionsOperation` (a user with no revisions), raw `RawAsync` read | The revisions/creation-date test and the metadata-keys test stay; the secrets round trip moves. |
| Builder/SparkDataProtectionTests | 7 | SPLIT (4 move, 3 stay) | `LoadStartingWith<RavenDataProtectionKeyRepository.KeyDocument>`, `GetMetadataFor["@collection"]`, `PutCommandData` for the legacy key ring | The Raven key repository and the legacy CodeCoverage ring stay (Raven store of keys); the Spark-owned data protection moves. Flag: not read in full. |
| Endpoints/PersistentObject/Selection/Issue467StaleDeleteTests | 7 | SPLIT (6 move, 1 stay) | `I467ItemsIndex` index, `GetChangeVectorFor`, `observed["index ProjectInto, metadata @change-vector"]` | The index-projection change-vector spike stays; stale-delete tests move (`GetVersion`). |
| Messaging/MessageRetrySweeperStaleIndexTests | 7 | STAYS | `StopIndexingOperation` to make an index stale | Raven index staleness. |
| Messaging/MessagingInvariantsTests | 7 | SPLIT (6 move, 1 stay) | `GetMetadataFor` + `Collection` = "SparkMessages" for a legacy message (`A_message_stranded_before_claims_existed_is_still_reclaimed`) | Legacy-shape test stays; the rest move. |
| Search/RavenSearchProviderTests | 7 | STAYS | `AbstractIndexCreationTask` generated search index, `GetIndexErrorsOperation` | Tests the RavenDB search provider. |
| Services/DatabaseAccessSelectionBatchingTests | 7 | STAYS | `NumberOfRequests` budget (30-request ceiling) | The class is about Raven's request ceiling. |
| Services/DistinctValuesDisclosureTests | 7 | MOVES | `DistinctVaults_Overview` index (fixture), `WaitForIndexesAfterSaveChanges`, `RavenSparkSharedDatabase` | `SparkView` for the index; `WaitForConsistencyAsync`. The facet remark is in a comment only. |
| Services/ValueObjectKeyVerifierTests | 7 | STAYS | `PatchByQueryOperation`/`Operations` (6) to strip keys, RQL (2), `RavenSparkStore`, `IRavenQueryable` | A RavenDB verifier (RQL over array paths). |
| Dashboards/DashboardHistoryTests | 6 | SPLIT (5 move, 1 stay) | `ConfigureRawTimeSeriesPolicyOperation`, `ConfigureRevisionsOperation`, `GetDatabaseRecordOperation`, `RavenAtomicValues` wiring | The database-record test (another collection's revisions/time-series kept) stays; sampler tests move with `ISparkAtomicValues`. |
| Endpoints/PersistentObject/ConcurrentWriteRaceTests | 6 | MOVES | `GetChangeVectorFor`, `RaceSwitch(IDocumentStore)` | `GetVersion`; race hook through an `ISparkSession` decorator. Flag: the race switch uses the raw store. |
| History/HistorySpikeTests | 6 | STAYS | `Advanced.Revisions.*`, `ConfigureRevisionsOperation`, `GetDatabaseRecordOperation` (spike) | RavenDB revisions spike. |
| Services/MaterializeInterceptorTests | 6 | SPLIT (5 move, 1 stay) | `LoadStartingWithAsync<MzLineDoc>` (2), `GetChangeVectorFor`, `AsRavenSession()` (1), revisions on an entity | `StreamStartingWithAsync`, `GetVersion`; the test that uses `AsRavenSession` stays unless the History revert goes through `ISparkRevisions`. |
| Services/PersistentObjectInterceptorTests | 6 | MOVES | `Query` Raven (2); `OnBeforeDeleteAsync` is Spark's | `ISparkSession`. |
| Services/RowFilterProjectionReloadTests | 6 | STAYS | `GetMetadataFor[RavenClrType] = unresolvable` (all six depend on it), `LoadAsync<object>` projection reload | Raven's clr-type metadata is the bug under test. |
| Services/RowLevelRedactionTests | 6 | SPLIT (4 move, 2 stay) | `NumberOfRequests == 1` and `== 0` | The two request-count tests stay. |
| Services/RowPolicyCompositionSpikeTests | 6 | STAYS | Static index vs auto index (`staticIndex ?`), `GetMetadataFor["@collection"]`, `IRavenQueryable` | Spikes pin query shapes against Raven. |
| Services/SortCompanionRedirectTests | 6 | STAYS | `Cars_Overview` index, companion fields, "deliberately about RavenDB behaviour" | `[GenerateIndex]` mechanism. |
| Authorization/AttributeWriteProbeAndValidationTests | 5 | MOVES | `Advanced.ExistsAsync` (1) | `LoadAsync(...) is not null` / `AnyAsync`. |
| Endpoints/PersistentObject/RequestWriteIndexWaitTests | 5 | STAYS | `StopIndexOperation`, `StartIndexOperation`, `DeleteIndexOperation`, `ResetIndexOperation`, `GetCollectionStatisticsOperation`, `People_ByFirstName` | The wait for the indexes a write touched: Raven index management. |
| Endpoints/PersistentObject/Selection/Issue467UpdateDeletedRowTests | 5 | MOVES | `DeleteRace(IDocumentStore)`, one `features` mention | Race hook through an `ISparkSession` decorator. Flag: raw store in the race helper. |
| Live/LiveSpikeTests | 5 | SPLIT (4 move, 1 stay) | `GetIndexesStatisticsOperation`, `StopIndexOperation`/`StartIndexOperation` (one test) | The index stop/start test stays. |
| Builder/AddSparkDocumentStoreFactoryTests | 4 | STAYS | The `IDocumentStore` factory inside `UseRavenDb()`, `GetDatabaseNamesOperation` | RavenDB provider setup. |
| Endpoints/PersistentObject/Selection/Issue467RawDeleteEventSpikeTests | 4 | STAYS | `Advanced.OnBeforeDelete`, `Evict`, `GetChangeVectorFor` | Raven session event spike. |
| Prerendering/SparkPrerenderEquivalenceTests | 4 | MOVES | `Raven.Client.Documents.LinqExtensions.CountAsync(session.Query<PeCar>())` (1) | `session.CountAsync(query)`. |
| Services/AbsentVersusNullFieldTests | 4 | STAYS | `NullProbes_Overview` index, `PatchByQueryOperation`, "state RavenDB's behaviour, not Spark's" | RavenDB behaviour. |
| Services/BreadcrumbCompanionRuntimeTests | 4 | STAYS | Corax index, `GetDocumentsCommand` raw read, `RavenIndexHelper.WaitForNonStaleAsync` | Companion field behaviour. |
| Services/ExactVersusSearchSemanticsTests | 4 | STAYS | `FieldIndexing.Exact`/`Search` | RavenDB analyzer semantics. |
| Services/NestedRowIdentityTests | 4 | STAYS | "Pins the RavenDB behaviour that AsDetail row identity is built on" | RavenDB serializer behaviour. |
| Services/PagingPushdownParityTests | 4 | MOVES | `PagedLedgers_Overview` index (fixture), `WaitForNonStale` | A view replaces the index: the test compares two Spark execution paths (in-memory vs pushed down), which a neutral store has too. Flag: lean MOVES, confirm. |
| Services/ReferenceIncludeTests | 4 | STAYS | `RavenSparkQueryProvider.Include`, `IRavenQueryable`, include landing in the RQL, `NumberOfRequests` | RavenDB includes (#239 M6). The neutral twin is `LoadAsync(ids, includePaths)`. |
| Services/RowPolicyPipelineTests | 4 | MOVES | `WaitForNonStaleResults` (1), `IAsyncDocumentSession` resolved from DI (1) | `Query<T>(TimeSpan)`, `ISparkSession` from DI. |
| Services/ScopedContextPropertyTests | 4 | MOVES | `Accounts_Overview` index (fixture), `WaitForNonStale` | A view; #293 is "composed predicate survives running against an index". Flag: lean MOVES, confirm (the claim is about indexes). |
| Services/SortColumnDisclosureTests | 4 | STAYS | Every assertion is on emitted RQL | RQL. |
| Storage/SparkStoreConformanceProviders | 4 | STAYS | `RavenSparkStoreConformanceTests : SparkStoreConformanceTests` | Raven binding of the neutral conformance suite; the suite itself is neutral. |
| SubscriptionWorker/SparkSubscriptionWorkerTests | 4 | STAYS | `RavenSparkSubscriptions` | Runs on RavenDB subscriptions; the neutral delivery is pinned elsewhere (class comment). |
| _Infrastructure/IndexWaitSemanticsTests | 4 | STAYS | `GetStatisticsOperation`, index staleness | Raven's seed-then-query semantics. |
| _Infrastructure/RavenIndexHelperSmokeTests | 4 | STAYS | `RavenIndexHelper`, `IndexAssemblies` | Raven test helper. |
| _Infrastructure/SparkEndpointFactoryIndexDeploymentTests | 4 | STAYS | `GetIndexNamesOperation`, armed/unarmed index classes | Raven index deployment by the endpoint factory. |
| Contributions/ContributionsAuditedTargetTests | 3 | MOVES | `GetChangeVectorFor` (1) | `GetVersion`. |
| Queries/MultiMapDefaultIndexTests | 3 | STAYS | Multi-map indexes, `GetIndexErrorsOperation`, `IRavenQueryable<MmVan>` over `SparkCollectionRow` | Index generation. |
| Services/ComplexFieldIndexingTests | 3 | STAYS | Corax `People_Verbatim`/`People_Repaired` | Index behaviour. |
| Services/FanOutIndexPagingTests | 3 | STAYS | `FanoutProbes_ByTag`: Skip skips index entries | Raven fan-out index. |
| Services/HandWrittenIndexCompanionTests | 3 | STAYS | `HwCars_Mapped/Unmapped/Exact` | Hand-written indexes. |
| Services/QueryDeclaredIndexBindingTests | 3 | STAYS | Two coexisting Raven indexes over one entity | Index binding. |
| Services/RefusedWriteEvictionTests | 3 | MOVES | `Advanced` (1; evict/tracking), `OnBeforeSave/Delete` are Spark's | `ISparkSession` tracking. Flag: "evicts documents tracked in the session" may need a neutral `IsTracked`; confirm. |
| Services/StaticIndexSearchTests | 3 | STAYS | Static index, "RavenDB refuses a query naming any other field", `IRavenQueryable` | RavenDB behaviour. |
| Services/UnindexedFieldDegradationTests | 3 | STAYS | `FieldIndexing.No`, "assert a RavenDB behaviour" | RavenDB behaviour. |
| Messaging/ThrottleAccuracySpikeTests | 2 | STAYS | `LicenceStatusOperation`, `Store.Subscriptions`, `ConfigureRevisionsOperation` | Spike on RavenDB. |
| Migrations/OidcStoreNeutralMigrationTests | 2 | STAYS | `PatchOperation`, `PutIndexesOperation`, `PutCompareExchangeValueOperation` | RavenDB data migrations. |
| Migrations/UserDocumentsMovedAssemblyMigrationTests | 2 | STAYS | `PatchByQueryOperation`, `RavenClrType` metadata | RavenDB data migration. |
| Migrations/UserNamesAreNotEmailsMigrationTests | 2 | STAYS | `GetChangeVectorFor` (the only Raven mention) | RavenDB data migration (the migration is the Raven one); flag: only a change vector, could move if the migration is neutral. |
| Moderation/ModerationSpikeTests | 2 | STAYS | `GetIndexNamesOperation`, `GetIndexOperation`, `NumberOfRequests == 1` | Index and request-budget spike. |
| Queries/DefaultIndexEndToEndTests | 2 | STAYS | `[DefaultIndex]` election, an auto index created by `Customize(WaitForNonStaleResults)` | RavenDB auto/static index election. |
| Services/ContextPropertyRerootTests | 2 | STAYS | Generated RQL asserted (the `RerootOntoIndexQuery` behaviour) | RQL. |
| Services/DateTimeOffsetFilterTests | 2 | STAYS | `Slots_Overview`, "RavenDB reduces a DateTimeOffset to a canonical instant" | RavenDB behaviour. |
| Services/DurableAfterCommitMessagingTests | 2 | MOVES | `Customize(WaitForNonStaleResults)` (2) | `Query<SparkMessage>(TimeSpan)`. |
| Services/IndexFieldsOnlyRedeployTests | 2 | STAYS | Side-by-side redeploy, `Operations` 22 | RavenDB index redeploy behaviour. |
| Services/RowPolicyBreadcrumbTests | 2 | SPLIT (1 move, 1 stay) | `NumberOfRequests` under 30 (S8) | The request-cap test stays. |
| Services/RowSecurityProjectionBatchingTests | 2 | STAYS | `NumberOfRequests == 1`, `MaxNumberOfRequestsPerSession` | Request budget. |
| Services/SparkIndexWaitQuotedNameTests | 2 | STAYS | `AsyncRawQuery` RQL, quoted auto-index name, `limit 0` wait | RQL / index wait. |
| Services/TranslatedStringPersistedShapeTests | 2 | STAYS | `GetDocumentsCommand` raw JSON read, `Cars_ByDescription` index | Persisted shape in Raven. |
| Storage/RavenBulkOperationTornStateTests | 2 | STAYS | `RavenBulkOperation`, `RavenCommand<OperationState>` | Raven provider internals. |
| Testing/SparkTestDriverLicenseTests | 2 | STAYS | `RavenSparkTestDriver.RequireLicense` | The Raven driver itself. |
| _Infrastructure/SparkTestDriverSmokeTests | 2 | STAYS | The Raven driver's `Store`, `IDocumentStore` same instance | The Raven driver itself. |
| _Infrastructure/SubscriptionQueryCapabilityTests | 2 | STAYS | `Store.Subscriptions.CreateAsync(Query)` | Raven subscription filtering. |
| Dashboards/DashboardSamplerLeaseMigrationTests | 1 | STAYS | `Put/GetCompareExchangeValueOperation` legacy lease | Raven data migration. |
| Expiration/ExpirationStorageSpikeTests | 1 | STAYS | `BulkInsert` with `@expires`, `GetDetailedCollectionStatisticsOperation` | Raven expiration spike. |
| Messaging/LeaderHandoverSpikeTests | 1 | STAYS | Two hosts each with its own `IDocumentStore`, `AddRavenDbSessions` | Spike; flag: the lease is `ISparkAtomicValues`, so it could move if both hosts can share a neutral database. |
| Migrations/OidcDataModelMigrationTests | 1 | STAYS | `PatchOperation`, `GetIndexNamesOperation` ("without making RavenDB build an index") | Raven data migration. |
| Services/DistinctValueOrderingTests | 1 | MOVES | `Tallies_Overview` index (fixture), `WaitForNonStale` | A view. Flag: lean MOVES, confirm. |
| Services/RuntimeQueryableInferenceTests | 1 | STAYS | `RavenQueryInspector<T>` vs `EnumerableQuery<T>` | Raven provider behaviour. |
| SoftDelete/PurgeRevisionsSpikeTests | 1 | STAYS | `DeleteRevisionsOperation`, `ConfigureRevisionsOperation` | Raven revisions spike. |
| Storage/RavenQueryWaitTests | 1 | STAYS | `StopIndexingOperation`, stale index after `Query(TimeSpan)` | Raven staleness. |
| Storage/RavenTypedIdIndexTests | 1 | STAYS | `RavenIndexIdRewriter`, static indexes over typed ids | Raven index translator. |
| Storage/SparkAtomicValuesConformanceProviders | 1 | STAYS | `RavenAtomicValuesConformanceTests`, `PutCompareExchangeValueOperation` | Raven binding of the conformance suite. |
| Files/FilesTestHost | 0 | MOVES | `Advanced.Attachments.GetNames` (2 helpers) | `ISparkEntityFiles` / `IFileStore` listing. Helper base class, no tests of its own. |
| Organizations/OrganizationsTestHost | 0 | MOVES | `Customize(WaitForNonStaleResults(30s))` (2) | `Query<T>(TimeSpan)`. Helper base class. |
| Storage/SparkRevisionsConformanceProviders | 0 | STAYS | `RavenRevisionsConformanceTests` | Raven binding of the conformance suite. |
| Storage/SparkSubscriptionsConformanceProviders | 0 | STAYS | `RavenSubscriptionsConformanceTests` | Raven binding of the conformance suite. |

### Notes on the decisions that depend on the driver design

- **Conformance providers** (`SparkStoreConformanceProviders`, `SparkAtomicValuesConformanceProviders`, `SparkRevisionsConformanceProviders`, `SparkSubscriptionsConformanceProviders`, `SparkIdConformanceTests`'s Raven subclass): the abstract suite is neutral, the file binds it to Raven. They stay on the Raven driver as the Raven leg; the SQL/InMemory legs live elsewhere. `SparkIdConformanceTests` is marked MOVES in the table only because the 9 tests are the abstract ones; the Raven subclass in the same file stays, so treat it as SPLIT by file.
- **A `SparkView` replacing a fixture index** assumes the neutral driver deploys views (`ISparkTestDatabase.UseProvider`). Without it, the "MOVES (index fixture)" rows stay.

### Totals

123 files. STAYS 67 classes / 311 tests; MOVES 33 / 327; SPLIT 23 / 267 (of which about 212 move and 55 stay). Tests that move in all: 539; stay in all: 366.

### Could not decide (flagged, with the lean)

- Storage/SparkIdConformanceTests: by file SPLIT (abstract tests move, the Raven subclass stays).
- Services/PagingPushdownParityTests, Services/ScopedContextPropertyTests, Services/DistinctValueOrderingTests: index is a fixture or the subject? Lean MOVES.
- Cron/SparkCronSchedulerTests, Messaging/LeaderHandoverSpikeTests: depend on whether the scheduler/lease code takes `ISparkAtomicValues` only; both register `IDocumentStore`.
- Migrations/SparkMigrationRunnerTests, Builder/SparkDataProtectionTests, History/HistoryTests, SoftDelete/SoftDeleteTests, Contributions/ContributionsRuntimeTests: the split counts are approximate; the stay counts were not counted test by test.
- Services/RefusedWriteEvictionTests, Endpoints/PersistentObject/ConcurrentWriteRaceTests, Selection/Issue467UpdateDeletedRowTests: use raw `IDocumentStore` in a race or tracking helper; they move only if an `ISparkSession` decorator can do the same.
- Migrations/UserNamesAreNotEmailsMigrationTests: only a change vector; stays because it is a Raven data migration.
- Messaging/MessageProcessorTests, Mcp/McpPlanTests: need a neutral way to read a stored expiry.
- Services/RowFilterPushdownTests: STAYS by its RQL test, but most of its 11 tests are neutral; could be a SPLIT.

## Part B: the store-only and unrecognised files (129)

| Class (path) | Tests | Verdict | What changes, or why it stays |
|---|---|---|---|
| ComposedQueryTests (Endpoints/Queries/ComposedQueryTests.cs) | 15 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| LookupReferenceEndpointTests (Endpoints/LookupReferences/LookupReferenceEndpointTests.cs) | 14 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| RefreshEndpointTests (Endpoints/PersistentObject/RefreshEndpointTests.cs) | 13 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync (no seeded data: needs only the database handle) |
| QueryIdRestrictionTests (Endpoints/Queries/QueryIdRestrictionTests.cs) | 12 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| UploadSessionTests (Files/UploadSessionTests.cs) | 10 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle |
| MetadataAnonymousDenialTests (Endpoints/Queries/MetadataAnonymousDenialTests.cs) | 9 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| SparkSearchTests (Search/SparkSearchTests.cs) | 9 | UNDECIDED | Class doc says "the real read path against RavenDB"; seeded via SeedFromJsonAsync, SrchContext uses Search()/fuzzy. .Search() semantics and fuzzy differ per store (no fuzzy on Corax); lean SPLIT: fuzzy/ranking tests stay, security/label tests move. |
| QueryWithoutReadTests (Authorization/QueryWithoutReadTests.cs) | 7 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| ExecuteQueryEndpointTests (Endpoints/Queries/ExecuteQueryEndpointTests.cs) | 7 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| OidcLocalCredentialModeTests (IdentityProvider/OidcLocalCredentialModeTests.cs) | 7 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| ExternalLoginTwoFactorBypassTests (Authorization/Extensions/ExternalLoginTwoFactorBypassTests.cs) | 6 | MOVES | Only the driver base class changes. (no seeded data: needs only the database handle) |
| StringPresentationColumnTests (Endpoints/Queries/StringPresentationColumnTests.cs) | 6 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| LiveAppStreamTests (Live/LiveAppStreamTests.cs) | 6 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync (no seeded data: needs only the database handle) |
| McpAgentPrincipalTests (Mcp/McpAgentPrincipalTests.cs) | 6 | MOVES | shared host helper (McpAccountHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload |
| MessagingLeaseManagerTests (Messaging/MessagingLeaseManagerTests.cs) | 6 | UNDECIDED | Uses Store.AtomicValues() (Raven extension). Moves if ISparkAtomicValues is on the neutral database; tests assert lease semantics only. |
| DenyAllEndpointMirrorTests (Authorization/DenyAllEndpointMirrorTests.cs) | 5 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; StoredEtag (change vector read via IDocumentStore) -> neutral etag helper |
| QueryExecuteAnonymousDenialTests (Endpoints/Queries/QueryExecuteAnonymousDenialTests.cs) | 5 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| MessageRecipientRegistryTests (Messaging/MessageRecipientRegistryTests.cs) | 5 | MOVES | NO STORE NEEDED. services.AddSingleton(Store)+AddRavenDbSessions() only satisfies DI; drop it (or register the neutral store). |
| PasskeyCloneDetectionTests (Authorization/Extensions/PasskeyCloneDetectionTests.cs) | 4 | MOVES | shared host helper (AccountTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload |
| SparkCorsDefaultTests (Builder/SparkCorsDefaultTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| EmbeddedDetailTypeTests (Endpoints/EntityTypes/EmbeddedDetailTypeTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| GetEndpointTests (Endpoints/PersistentObject/GetEndpointTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| VirtualObjectEndpointTests (Endpoints/PersistentObject/VirtualObjectEndpointTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| VirtualObjectWriteTests (Endpoints/PersistentObject/VirtualObjectWriteTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| KeyedEmbeddedBreadcrumbColumnTests (Endpoints/Queries/KeyedEmbeddedBreadcrumbColumnTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| MessageTypeAllowListTests (Messaging/MessageTypeAllowListTests.cs) | 4 | MOVES | NO STORE NEEDED. services.AddSingleton(Store)+AddRavenDbSessions() x4 only satisfies DI; drop it (or register the neutral store). |
| InterceptorOrderTests (Services/InterceptorOrderTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| SparkClientAliasAndActionTests (Client/SparkClientAliasAndActionTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| ContributionsHiddenVisibilityTests (Contributions/ContributionsHiddenVisibilityTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| ExecuteQueryParentGateTests (Endpoints/Queries/ExecuteQueryParentGateTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| GetQueryEndpointTests (Endpoints/Queries/GetQueryEndpointTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| SubQueryPruningTests (Endpoints/SubQueryPruningTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| DatabaseAccessRowLevelAuthzTests (Services/DatabaseAccessRowLevelAuthzTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| RowSecurityInvariantTests (Services/RowSecurityInvariantTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| RateLimiterPlacementTests (Builder/RateLimiterPlacementTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| ListQueriesEndpointTests (Endpoints/Queries/ListQueriesEndpointTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| SparkDenialPredicateTests (Endpoints/SparkDenialPredicateTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| UnbindableCoreBodiesTests (Endpoints/UnbindableCoreBodiesTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| DocumentFileStoreTests (Files/Stores/DocumentFileStoreTests.cs) | 2 | STAYS | Asserts GetDocumentFileStore() is a RavenAttachmentFileStore (RavenDB implementation type). |
| MailEndpointQueryTests (Mail/MailEndpointQueryTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| JsonSeededReflectionCacheTests (Reflection/JsonSeededReflectionCacheTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| DatabaseAccessCanBlockTests (Services/DatabaseAccessCanBlockTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| MultiPhaseInterceptorTests (Services/MultiPhaseInterceptorTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| RegCarLocalZoneFilterTests (Services/RegCarLocalZoneFilterTests.cs) | 2 | MOVES | NO STORE NEEDED by the class itself: the SeededRegCars fixture owns and seeds the database; swap the fixture base. |
| DevWebSocketOriginGuardTests (Webhooks/GitHub/DevWebSocketOriginGuardTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| AccountRouteClassificationTests (Authorization/Extensions/AccountRouteClassificationTests.cs) | 1 | MOVES | shared host helper (AccountTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload |
| Issue467RefusalCostTests (Endpoints/PersistentObject/Selection/Issue467RefusalCostTests.cs) | 1 | STAYS | Counts RavenDB server requests via Store.GetRequestExecutor().NumberOfServerRequests; StoredEtag reads change vectors. |
| RouteTableSnapshotTests (Endpoints/RouteTableSnapshotTests.cs) | 1 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle (no seeded data: needs only the database handle) |
| JsonFixtureImporterTests (Testing/JsonFixtureImporterTests.cs) | 1 | STAYS | Reads the stored value over the RavenDB HTTP API (Store.Urls[0]/databases/..) from an "@metadata" fixture; pins the Raven importer date handling. |
| SharedSparkHost (_Infrastructure/SharedSparkHost.cs) | 0 | MOVES | NO STORE NEEDED by the class itself: infrastructure with 0 tests; its base RavenSparkSharedDatabase becomes the neutral shared database. |
| MailManagerTests (Mail/MailManagerTests.cs) | 37 | MOVES | Store.OpenAsyncSession -> OpenSession |
| UserStoreTests (Authorization/Identity/UserStoreTests.cs) | 35 | MOVES | UserStore already runs on ISparkStore (Store.AsSparkStore()). Store.WaitForIndexingAsync x5 -> WaitForConsistencyAsync. Needs ISparkAtomicValues (email/name reservations; the class doc says compare/exchange). The ConcurrencyFailure test relies on SparkConcurrencyException semantics, not a Raven type. Verify takes_over_a_reservation and FindByEmail tests per provider. |
| LookupReferenceServiceTests (Services/LookupReferenceServiceTests.cs) | 26 | MOVES | Store.OpenAsyncSession -> OpenSession; Store.AsSparkStore() -> the neutral ISparkStore |
| AccountFlowTests (Authorization/Extensions/AccountFlowTests.cs) | 23 | MOVES | shared host helper (AccountTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload |
| ExternalLoginTwoFactorTests (Authorization/Extensions/ExternalLoginTwoFactorTests.cs) | 21 | MOVES | Only the driver base class changes. |
| McpExternalAuthorizationServerTests (Mcp/McpExternalAuthorizationServerTests.cs) | 21 | MOVES | shared host helper (McpExternalHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| McpServerTests (Mcp/McpServerTests.cs) | 21 | MOVES | shared host helper (McpTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| ContributionsSurfaceTests (Contributions/ContributionsSurfaceTests.cs) | 19 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| McpEmbeddedAuthorizationServerTests (Mcp/McpEmbeddedAuthorizationServerTests.cs) | 18 | MOVES | shared host helper (McpEmbeddedHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession; WaitForIndexing -> WaitForConsistencyAsync |
| McpPersonalAccessTokenTests (Mcp/McpPersonalAccessTokenTests.cs) | 18 | MOVES | shared host helper (McpAccountHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession |
| ExternalLoginHandoffTests (Authorization/Extensions/ExternalLoginHandoffTests.cs) | 16 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| ExternalLoginManagementTests (Authorization/Extensions/ExternalLoginManagementTests.cs) | 16 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| RoleStoreTests (Authorization/Identity/RoleStoreTests.cs) | 15 | MOVES | WaitForIndexing -> WaitForConsistencyAsync; Store.AsSparkStore() -> the neutral ISparkStore |
| SparkExternalLoginLinkerTests (Authorization/Identity/SparkExternalLoginLinkerTests.cs) | 15 | MOVES | Store.OpenAsyncSession -> OpenSession; Store.AsSparkStore() -> the neutral ISparkStore |
| SparkExternalLoginRemoteFailureTests (Authorization/Extensions/SparkExternalLoginRemoteFailureTests.cs) | 14 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| MessageSubscriptionWorkerE2ETests (Messaging/MessageSubscriptionWorkerE2ETests.cs) | 14 | UNDECIDED | Runs MessageSubscriptionWorker on Store.SparkSubscriptions() (RavenDB data subscriptions) + HeldLease + WaitForIndexing x18. Leans STAYS unless the neutral driver supplies ISparkSubscriptions. |
| SignInIdentifierTests (Authorization/Extensions/SignInIdentifierTests.cs) | 13 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; shared host helper (AccountTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession |
| NestedRefreshEndpointTests (Endpoints/PersistentObject/NestedRefreshEndpointTests.cs) | 13 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| McpRemoteResourceTests (Mcp/McpRemoteResourceTests.cs) | 13 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; shared host helper (McpRemoteHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession |
| AsDetailRowRightsTests (Services/AsDetailRowRightsTests.cs) | 13 | MOVES | Store.OpenAsyncSession -> OpenSession; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |
| ReferenceTargetRightsTests (Authorization/ReferenceTargetRightsTests.cs) | 12 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| EditorSnapshotServiceTests (EditorHosting/EditorSnapshotServiceTests.cs) | 12 | MOVES | Store.OpenAsyncSession -> OpenSession; new RavenSparkSession(IAsyncDocumentSession) -> ISparkSession from the driver |
| RetryFromEveryHookTests (Endpoints/PersistentObject/RetryFromEveryHookTests.cs) | 12 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; StoredEtag (change vector read via IDocumentStore) -> neutral etag helper; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| PasskeyEndpointTests (Authorization/Extensions/PasskeyEndpointTests.cs) | 11 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| OidcCorsScopeTests (IdentityProvider/OidcCorsScopeTests.cs) | 11 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| LogScopeTests (Logging/LogScopeTests.cs) | 11 | MOVES | Already an abstract base with a Raven subclass (RavenLogScopeTests, new RavenSparkStore(driver.DocumentStore)); add one subclass per provider, or fold into the neutral driver. |
| RetryAfterTests (Messaging/RetryAfterTests.cs) | 11 | UNDECIDED | MessagingRavenTestDriver + Store.SparkStore(); 11 tests. Moves if the neutral driver exposes ISparkStore (processor under test); several tests are pure budget arithmetic. |
| AuthCapabilitiesTests (Authorization/Extensions/AuthCapabilitiesTests.cs) | 10 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| LocalCredentialModeTests (Authorization/Extensions/LocalCredentialModeTests.cs) | 10 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| SyncActionHandlerIntegrationTests (Services/SyncActionHandlerIntegrationTests.cs) | 10 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| QueuePriorityTests (Messaging/QueuePriorityTests.cs) | 9 | UNDECIDED | MessagingRavenTestDriver, services.AddSingleton(Store)+AddRavenDbSessions(); the async tests drive a processor over the store. Moves with ISparkStore/atomic values; the pure-logic [Fact]s need no store. |
| AttributeWriteEnforcementTests (Authorization/AttributeWriteEnforcementTests.cs) | 8 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| ExternalLoginCallbackTests (Authorization/Extensions/ExternalLoginCallbackTests.cs) | 8 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| ExternalLoginRefusalTests (Authorization/Extensions/ExternalLoginRefusalTests.cs) | 8 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| ExternalProviderPolicyTests (Authorization/Extensions/ExternalProviderPolicyTests.cs) | 8 | MOVES | shared host helper (AccountTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload |
| McpAgentsOnlyProviderTests (Mcp/McpAgentsOnlyProviderTests.cs) | 8 | MOVES | shared host helper (McpEmbeddedHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.AsSparkStore() -> the neutral ISparkStore |
| MessageQueueRouterTests (Messaging/MessageQueueRouterTests.cs) | 8 | SPLIT | Stays: the test that builds new DocumentStore{Urls=Store.Urls, Database="missing-.."} and asserts Raven.Client.Exceptions.Database. Rest moves: Store.SparkStore()/HeldLease() -> neutral ISparkStore/atomic values; WaitForIndexing -> WaitForConsistencyAsync. |
| ViewlessDefaultIndexTests (Queries/ViewlessDefaultIndexTests.cs) | 8 | SPLIT | Stays: Without_the_minted_flags_the_same_sort_reaches_RavenDB_and_fails (asserts RavenDB fails a sort outside the index) and the live-query test (new RavenSparkStore(..)). Others: Session.Query context + WaitForIndexing(Store) -> neutral context + WaitForConsistencyAsync; the 4 Synchronize/dev-gate tests need no store. |
| ExternalLoginLinkingTests (Authorization/Extensions/ExternalLoginLinkingTests.cs) | 7 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| MapSparkIdentityApiTests (Authorization/Extensions/MapSparkIdentityApiTests.cs) | 7 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| XsrfMintingPlacementTests (Extensions/XsrfMintingPlacementTests.cs) | 7 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| AsDetailRowIdentityRoundTripTests (Services/AsDetailRowIdentityRoundTripTests.cs) | 7 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| QueryExecutorRowShapeTests (Services/QueryExecutorRowShapeTests.cs) | 7 | MOVES | Store.OpenAsyncSession -> OpenSession; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |
| SettingsEndpointTests (Settings/SettingsEndpointTests.cs) | 7 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; StoredEtag (change vector read via IDocumentStore) -> neutral etag helper |
| SparkQuotaTests (Settings/SparkQuotaTests.cs) | 7 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; shared host helper (McpAccountHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| McpSignInChallengeTests (Mcp/McpSignInChallengeTests.cs) | 6 | MOVES | shared host helper (McpTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| AsDetailStoredRowMergeTests (Services/AsDetailStoredRowMergeTests.cs) | 6 | MOVES | Store.OpenAsyncSession -> OpenSession; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |
| CrossCollectionBindingTests (Services/CrossCollectionBindingTests.cs) | 6 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |
| RowLevelWithCheckTests (Services/RowLevelWithCheckTests.cs) | 6 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |
| EmailSenderRegistrationTests (Authorization/Extensions/EmailSenderRegistrationTests.cs) | 5 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| GitHubChallengeShapeTests (Authorization/Extensions/GitHubChallengeShapeTests.cs) | 5 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| PasskeyCeremonyStateTests (Authorization/Extensions/PasskeyCeremonyStateTests.cs) | 5 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| McpToolReachTests (Mcp/McpToolReachTests.cs) | 5 | MOVES | shared host helper (McpTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| RowLevelQueryAuthorizationTests (Services/RowLevelQueryAuthorizationTests.cs) | 5 | MOVES | Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |
| AttributeVerbMatrixTests (Authorization/AttributeVerbMatrixTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| ConfirmByEmailStartupGuardTests (Authorization/Extensions/ConfirmByEmailStartupGuardTests.cs) | 4 | MOVES | registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| UserRoleNameTests (Authorization/Identity/UserRoleNameTests.cs) | 4 | MOVES | shared host helper (AccountTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession |
| CreateEndpointTests (Endpoints/PersistentObject/CreateEndpointTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; WaitForIndexing -> WaitForConsistencyAsync |
| RuntimeShowedOnTests (Endpoints/PersistentObject/RuntimeShowedOnTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| StandaloneNewEndpointTests (Endpoints/PersistentObject/StandaloneNewEndpointTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession |
| UpdateEndpointConcurrencyTests (Endpoints/PersistentObject/UpdateEndpointConcurrencyTests.cs) | 4 | MOVES | Etag comes from the server (po.Etag) via SparkClient, 409 is SparkConcurrencyException. SeedAsync(session => ...) -> neutral seed. "Etag advances after a write" is provider-neutral. |
| XsrfSurfaceTests (Extensions/XsrfSurfaceTests.cs) | 4 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; registers IDocumentStore and Store.AsSparkStore() into the host -> register the neutral ISparkStore only; check nothing resolves IDocumentStore |
| SparkEntityFilesTests (Files/Stores/SparkEntityFilesTests.cs) | 4 | STAYS | Every test is "On_RavenDB_": builds RavenSparkStore + RavenAttachmentFileStore over the raw store, Raven-style ids ("builds/1-A"), attachment commit semantics. |
| McpReferenceRedactionTests (Mcp/McpReferenceRedactionTests.cs) | 4 | MOVES | shared host helper (McpTestHost) takes the raw IDocumentStore -> give it an ISparkTestDatabase/ISparkStore overload; Store.OpenAsyncSession -> OpenSession |
| NaturalIdConventionTests (Services/NaturalIdConventionTests.cs) | 4 | STAYS | Tests the RavenDB client id conventions (IDocumentStore SparkStore() => Store, generated ids, "no WaitForIndexing: a point-load sees the write" i.e. stale-index contrast). |
| DeleteEndpointTests (Endpoints/PersistentObject/DeleteEndpointTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; WaitForIndexing -> WaitForConsistencyAsync |
| TypeConflationTests (Endpoints/PersistentObject/TypeConflationTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| UpdateEndpointTests (Endpoints/PersistentObject/UpdateEndpointTests.cs) | 3 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; WaitForIndexing -> WaitForConsistencyAsync; StoredEtag (change vector read via IDocumentStore) -> neutral etag helper |
| MessageReclaimDeadLetterTests (Messaging/MessageReclaimDeadLetterTests.cs) | 3 | UNDECIDED | MessagingRavenTestDriver + Store.SparkStore() + HeldLease() + WaitForIndexing. Moves if the neutral driver exposes ISparkStore and ISparkAtomicValues (lease). |
| RefreshQueryEnvelopeTests (Endpoints/Actions/RefreshQueryEnvelopeTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| SparkEntityRedirectSecurityTests (Prerendering/SparkEntityRedirectSecurityTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| MultiReferenceIntegrationTests (Services/MultiReferenceIntegrationTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding; context Session.Query<T>() is on ISparkSession; Raven-only stale auto-index risk covered by WaitForConsistencyAsync |
| RowFilterWritePathTests (Services/RowFilterWritePathTests.cs) | 2 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession; SeedAsync/SeedFromJsonAsync -> neutral seeding |
| UseSparkOptionsTests (Builder/UseSparkOptionsTests.cs) | 1 | STAYS | Calls spark.UseRavenDb() and inspects the IDocumentStore service descriptor. |
| MissingPersistentObjectBodyTests (Endpoints/PersistentObject/MissingPersistentObjectBodyTests.cs) | 1 | MOVES | Store.AsSparkTestDatabase() -> the neutral database handle; Store.OpenAsyncSession -> OpenSession |
| QueryRowEtagCasingTests (Endpoints/Queries/QueryRowEtagCasingTests.cs) | 1 | STAYS | Stores "LcItems/LEGACY" and expects the row id "lcitems/legacy": RavenDB case-insensitive ids plus change-vector etag. Neutral stores keep the id case. |
| RavenAttachmentFileStoreListingTests (Files/Stores/RavenAttachmentFileStoreListingTests.cs) | 1 | STAYS | Tests RavenAttachmentFileStore itself (attachment listing, "drawings/1-A" ids). |
| UserLookupReservationsMigrationTests (Migrations/UserLookupReservationsMigrationTests.cs) | 1 | STAYS | Constructs the migration with raven: Store (raw IDocumentStore) and seeds "SparkUsers/1" documents; a Raven data migration. |
| AsDetailFailClosedTests (Services/AsDetailFailClosedTests.cs) | 1 | MOVES | Store.OpenAsyncSession -> OpenSession; Store.OpenAsyncSession().AsSparkSession() and TestQueryResultProjector.For(Raven session) -> neutral session/projector; row etag is read from document metadata (change vector), so a neutral etag source is needed |

### Hidden dependencies (what the script could not see)

- **Shared host helpers take a raw `IDocumentStore`:** `AccountTestHost`, `McpTestHost`, `McpAccountHost`,
  `McpEmbeddedHost`, `McpExternalHost`, `McpRemoteHost` and `StoredEtag`. About 40 classes depend on them, so they move
  first.
- **Row etags read RavenDB change vectors:** `StoredEtag`, `QueryExecutorRowShapeTests`. They need a neutral etag source.
- **Undecided:**
  - `MessageSubscriptionWorkerE2ETests` leans STAYS, since it runs on RavenDB's data subscriptions.
  - `MessagingLeaseManagerTests`, `MessageReclaimDeadLetterTests`, `QueuePriorityTests` and `RetryAfterTests` move once the
    driver gives `ISparkStore` and `ISparkAtomicValues` (D2's `Services` does).
  - `SparkSearchTests` leans SPLIT, since `.Search()` and fuzzy matching differ per store.
  - `UserStoreTests` is marked MOVES, but its e-mail and name reservations need `ISparkAtomicValues`.
- **Not checked beyond their host-helper calls:** the Mcp, Oidc and ExternalLogin classes.

### Totals
- MOVES: 112 classes, 871 tests
- SPLIT: 2 classes, 16 tests
- STAYS: 9 classes, 16 tests
- UNDECIDED: 6 classes, 52 tests
- Needs no store at all (driver only as base): 4 (Messaging/MessageRecipientRegistryTests.cs, Messaging/MessageTypeAllowListTests.cs, Services/RegCarLocalZoneFilterTests.cs, _Infrastructure/SharedSparkHost.cs)
- Needs only a database handle, no seeded data (by grep): 26

## Part C: what the moves found (M4, 2026-12-06)

The sort was an estimate (above). Running each moved class on PostgreSQL, RavenDB and InMemory changed these rows, and
found these defects. Each batch ran its classes with a `FullyQualifiedName~` filter on the three stores; the logs stayed
in the session's scratch folder.

### Rows that changed

- **Moved whole, not split:** `ReferenceAddNewEndpointTests`, `UserStorePasskeyTests`, `MessageClaimsTests`,
  `MessageQueueRouterTests`, `RowLevelRedactionTests`, `RowPolicyBreadcrumbTests`, and `DatabaseAccessIntegrationTests`,
  whose fixture index no test queried.
- **Split, with a different count:** `HistoryTests` moves 11 and keeps 4; `QueryExecutorIntegrationTests` keeps 1;
  `LiveSpikeTests` keeps 2.
- **`ViewlessDefaultIndexTests` keeps 3, not 1.** The executor cases bind `VlBooks_ByTitle`, a native RavenDB index, and
  a store without native indexes refuses to register one ("Declare it as a SparkView"). A viewless default is RavenDB's.
- **`UserSecretsAtRestTests`' backfill case stays.** `SparkUserBackfill` runs on RavenDB only by design (#536: the
  documents it rewrites predate every other store), and elsewhere a pass reports `Skipped`. The class's other cases move,
  with a key directory of their own.
- **`SoftDeleteTests`' raw-session delete stays.** The refusal of a raw delete is RavenDB's guard.
- **`DashboardHistoryTests` stays whole.**
- **`MaterializeInterceptorTests` keeps 1** (the raw document read as another type), and its hydrating interceptor now
  reads and writes the side documents through the request's `ISparkSession`.
- **`ContributionsRuntimeTests` keeps 1** (the request count), and the race writes through the host's `ISparkStore`. The
  prefix sweep streams every collection the prefix can match (`StreamStartingWithAsync<object>`).
- **`QueryExecutorAdvancedIntegrationTests` keeps its RavenDB half** (nested `OnRavenDB`): a native index bound with a
  `[FromIndex]` projection, which a store without native indexes refuses, and a custom query typed `IRavenQueryable`.
- **`SparkSearchTests` moves whole**, not split: its search, fuzzy and hidden-row cases pass on every store.
  `RavenSearchProviderTests` stays, and seeds its own mixed-case ids (below).
- **`RegCarLocalZoneFilterTests` stays.** Its fixture is `RegCarQuerySortFilterTests.SeededRegCars`, a `SharedSparkHost`
  over the hand-written `RegCars_Overview` index, so it cannot move without its sibling, which stays.
- **`SharedSparkHost` stays on RavenDB**, not MOVES: all seven classes on it stay (emitted RQL, hand-written indexes).
- **`MessageSubscriptionWorkerE2ETests` moves** (it was undecided, leaning STAYS unless the neutral driver supplied
  `ISparkSubscriptions`). `MessagingTestDriver` does, and every store implements them: RavenDB's data subscriptions, and
  the cursor subscriptions of InMemory and the relational stores (#536 D39). `MessageReclaimDeadLetterTests`,
  `MessagingLeaseManagerTests`, `QueuePriorityTests` and `RetryAfterTests` moved onto the same driver.
- **`CredentialSchemeTests` and `AntiforgerySecurityTests` move.** The sort missed them: they sat on the pinned driver,
  and boot only a host on the database.
- **`SparkIdConformanceTests` needs no move.** The abstract suite has no driver base, and each store has its own
  binding (RavenDB, InMemory), as the other conformance providers do.
- **The Files host moves, with a file-system store off RavenDB.** `AddFiles()` defaults to RavenDB's attachments and
  refuses another store, so `FilesTestHost` gives the other stores a `FileSystemFileStore` in a folder per case, and
  reads and writes the files through `IFileStore` keys instead of attachments. `RavenEraseTests` skips off RavenDB: a
  revision keeps its attachments on RavenDB only.
- **The Organizations host moves, with every class on it** (the Apps, Live, Sharing, Notifications, Logging and Boards
  classes). Three RavenDB mechanisms skip off RavenDB:
  - `OrganizationFilterSpikeTests`: a bulk insert, and the cost of RQL's load and in-clause;
  - `LiveSocketTests`' two Changes API cases: another process's write, and the echo of this one's that the hub drops;
  - `WebhookChainRetryTests` (4): the race runs inside a save, through RavenDB's store-wide `OnBeforeStore`. A neutral
    session raises `BeforeStore` per session only, and the sessions that race are the product's own.

### What a moved test needed

- **Its stored types declared:** a relational store maps a table only for a type the model or a declaration names. A
  test that seeds or reads a type no model holds declares it (`ConfigureServices => services.AddSparkStoredType<T>()`), or
  seeds and reads through the host it started (`factory.SeedAsync`, `factory.OpenSession()`).
- **An executor built by hand takes one scope of the driver's container:** its `ISparkSession`, its
  `ISparkQueryProvider` and the projector on that session.
- **Etags from the session:** `session.GetVersion(entity)` and `StoredEtag.OfAsync<T>(ISparkStore, id)`, not a change
  vector. `StoredEtag`'s untyped overload takes at least one type, because a relational store finds a row by its table.
- **The stores' differences, asserted as differences:**
  - ids are lower case on every store (#536 D7; the owner, 2026-12-06: "ids are always lowercased in order to work
    consistently across all database systems"). A moved class seeds and expects lower-case ids, in its constants and
    its seed JSON's `@id`, and never compares ignoring case; the first batches' ignore-case asserts were reverted. A
    RavenDB class whose point is a legacy mixed-case id keeps one: `RavenSearchProviderTests` seeds
    `srch-songs-legacy.json`, because no migration lowers an existing RavenDB id (typed_ids O15);
  - PostgreSQL keeps timestamps to the microsecond, so a timestamp compares within 1 ms (`RetryAfterTests`: 1 µs);
  - EF Core cannot translate a cast to `PersistentObject` in a query, so `DatabaseAccessIntegrationTests` accepts that
    refusal on the relational stores;
  - a relational store has no foreign collection to collide with, so `CrossCollectionBindingTests`' save under a foreign
    id is a create there, and a refusal elsewhere; the foreign document stays untouched either way;
  - a schema store runs the contributions' shape check in the background (#536 D41), so `ContributionsRuntimeTests`
    waits for its marker before it asserts the rebuild;
  - InMemory has no expiration capability: `ExpirationTests` skips through `Store.Capabilities`, and
    `NotificationTests` expects the 90-day stamp only where the store has it (no stamper is installed otherwise);
  - relational stores key a `[Reference]` column, so a dangling reference cannot be stored (`ReferenceTargetCollectionTests`
    skips that case there);
  - a relational row's version counts from 1 per row (`HistoryTests` edits the other row twice);
  - only RavenDB batches a preload's loads (`ReferenceAddNewEndpointTests`' round-trip count).

### Defects the moves found, fixed in the product

- **`EntityMapper.TryWriteId`** rewrote an id that differed only in case.
- **`EditorSnapshotService`** compared ids case-sensitively.
- **`AddSearch`** registered RavenDB's search provider without a factory.
- **`InMemorySparkSession.GetStoredCollectionName`** returned null for a stored row not yet saved; a conformance assert
  now covers it.
- **The relational test database dropped an earlier container's tables.** The driver's container is built on its first
  use, which can come after a host started on the same database, and the migration from the host's model to the
  driver's dropped the host's outbox (and the reverse). Every later container now only adds: no drop, and nothing an
  earlier model created (table, column, index, key, sequence, view, stamp trigger) is created again.
  `HostFreeStoreTests.A_host_keeps_its_tables_when_the_drivers_store_is_readied_after_it` covers it. The first version
  skipped only whole tables; it re-added an existing table's columns (`42701`, 142 failures on PostgreSQL in one batch),
  so it now diffs columns, indexes and keys too.
- **`SparkStoredTypes` took a runtime value object for a stored type.** A type registered as a keyed value object at run
  time (`SparkValueObjects.IsKeyed`) has a writable `Id` too, so the relational model mapped it and refused its Guid
  id ("Id must be a string or Id<>", `RetryProbeLine`). It is excluded, as an attributed value object already was.
- **An unchanged document stored again was written on the relational stores and InMemory.** Loading a document and
  storing it with the version it was loaded at, without a change, still wrote it, so its version moved and a client
  holding that version conflicted (R3). RavenDB writes nothing. Both sessions now skip it.
  `SparkStoreConformanceTests.A_loaded_document_stored_with_its_version_and_unchanged_is_not_written` covers it, on
  all three stores.
- **A filtered context property returned every row under a view binding (fail-open).** `RerootOntoIndexQuery` replays a
  context property's operators onto the index query. On a store that serves the binding from a `SparkView`, the rows
  are the view's type, not the entity's, and the replay dropped the predicate. `ScopedContextPropertyTests` counted 3
  rows where the property allows 2, on PostgreSQL and InMemory. A rebinder now moves the operators onto the row type:
  the root (a constant on InMemory, EF Core's query root on the relational stores), the lambdas' parameters, the members
  by name, and the generic operators. A member the view does not carry throws, naming the view, instead of returning
  rows the property excludes.
- **No webhook could be created on SQL Server or PostgreSQL.** The Apps package keyed an owner's registry
  `webhookowners/{token}`, and a relational store keys a type's ids under its collection's name (`webhookownerregistries/`,
  #536 D7), so it refused every one: 47 of the Apps classes' cases failed on PostgreSQL. The prefix is the collection's
  now, and a RavenDB migration in the Apps package (`M_202612062000_WebhookOwnerRegistriesUnderTheirCollection`) moves
  the registries CodeCoverage holds in production, merging one into a registry already under the new id.
  `WebhookOwnerRegistryMigrationTests` covers it. A scan of every `IdPrefix` constant in `libs` and `apps` found no other
  type whose prefix is not its collection's.
- **The relational stores did not advertise expiration.** They register `RelationalExpiration` (the stamper and the
  sweep) since #536, but neither `RelationalSparkStore.Capabilities` nor the providers' `[SparkStoreProvider]` named
  `Expiration`. `NotificationTests`, conditioned on the capability, failed on PostgreSQL because the notification was
  stamped after all, and `ExpirationTests`' nine store-expiry cases skipped there. Both now name it.
  `ExpirationTests.The_store_advertises_expiration_exactly_when_it_stamps` covers it; the nine cases pass on PostgreSQL
  and SQL Server.
