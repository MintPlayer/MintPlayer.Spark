# MintPlayer.Spark.Testing.RavenDB

RavenDB for [MintPlayer.Spark.Testing](../MintPlayer.Spark.Testing/README.md): an embedded RavenDB server
(`RavenDB.TestDriver`) for Spark's test drivers.

```xml
<PackageReference Include="MintPlayer.Spark.Testing" />
<PackageReference Include="MintPlayer.Spark.Testing.RavenDB" />
```

- **Provider-neutral tests:** a class deriving from `SparkTestDriver` runs on RavenDB. The package's build adds
  `[assembly: SparkTestDatabase<RavenSparkTestDatabaseProvider>]` to the test project, so you write no line; set
  `<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>` to name another provider yourself.
- **Tests of RavenDB itself:** `RavenSparkTestDriver<TContext>`, the driver pinned to RavenDB whatever the project's
  line says (a fresh database per test case; `Store` is the `IDocumentStore`, `SparkStore` Spark's store), and
  `RavenSparkSharedDatabase` (one per class). `Store.AsSparkTestDatabase()` hands the store to
  `SparkEndpointFactory`. Neither carries the `SparkDatabase=Any` trait, so no other store's leg runs them.
- JSON fixture seeding, index deployment and waits, and the RQL recorder.

RavenDB 7.x needs a licence even for the embedded server: the `RAVENDB_LICENSE` environment variable (its JSON), or a
`raven-license.log` file at the repository root. See [the Testing README](../MintPlayer.Spark.Testing/README.md) for
the details.
