# MintPlayer.Spark.Testing.PostgreSql

PostgreSQL for [MintPlayer.Spark.Testing](../MintPlayer.Spark.Testing/README.md): each test, or each class, gets a
database of its own, its schema built from the model as the app's migrations would build it. It is dropped afterwards.

```xml
<PackageReference Include="MintPlayer.Spark.Testing" />
<PackageReference Include="MintPlayer.Spark.Testing.PostgreSql" />
```

The server is `SPARK_TEST_POSTGRESQL` when it is set. Otherwise it is an embedded PostgreSQL 18 (no Docker needed): the
named instance `spark-tests`, started once and reused by later runs.

A class deriving from `SparkTestDriver` runs on PostgreSQL. The package's build adds
`[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]` to the test project, so you write no line; set
`<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>` to name another provider yourself. See
[the SQL Server and PostgreSQL guide](../../../docs/guide-relational-stores.md#testing).
