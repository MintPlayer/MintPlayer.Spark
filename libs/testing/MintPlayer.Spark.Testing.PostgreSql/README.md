# MintPlayer.Spark.Testing.PostgreSql

PostgreSQL for [MintPlayer.Spark.Testing](../MintPlayer.Spark.Testing/README.md): each test, or each class, gets a
database of its own, its schema built from the model as the app's migrations would build it. It is dropped afterwards.

```xml
<PackageReference Include="MintPlayer.Spark.Testing" />
<PackageReference Include="MintPlayer.Spark.Testing.PostgreSql" />
```

The server is `SPARK_TEST_POSTGRESQL` when it is set. Otherwise it is an embedded PostgreSQL 18 (no Docker needed): the
named instance `spark-tests`, started once and reused by later runs.

A run that is stopped drops nothing, so the next run cleans up after it. Each test process names its databases
`spark_t_<owner>_…` and holds its owner as an advisory lock for as long as it lives. The first use of the server drops
every such database whose owner's lock is free. It touches no database of another name.

A class deriving from `SparkTestDriver` runs on PostgreSQL. The package's build adds
`[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]` to the test project, so you write no line; set
`<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>` to name another provider yourself. See
[the SQL Server and PostgreSQL guide](../../../docs/guide-relational-stores.md#testing).
