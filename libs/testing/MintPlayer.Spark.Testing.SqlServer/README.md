# MintPlayer.Spark.Testing.SqlServer

SQL Server for [MintPlayer.Spark.Testing](../MintPlayer.Spark.Testing/README.md): each test, or each class, gets a
database of its own, its schema built from the model as the app's migrations would build it. It is dropped afterwards.

```xml
<PackageReference Include="MintPlayer.Spark.Testing" />
<PackageReference Include="MintPlayer.Spark.Testing.SqlServer" />
```

The server is the first of these that is available:

1. `SPARK_TEST_SQLSERVER`: a connection string without a database;
2. LocalDB, on Windows;
3. a Testcontainers container, which needs Docker.

The schema of each model is built once per test process and backed up beside its files in the server's data folder.
Every later database of that model is a restore of the backup, which costs a fraction of building it again.

A run that is stopped drops nothing, so the next run cleans up after it. Each test process names its databases and
backups `spark_t_<owner>_…` and holds its owner as an application lock (`sp_getapplock`) for as long as it lives. The
first use of the server drops every such database whose owner's lock is free, with the backup beside it. It touches no
database of another name.

A class deriving from `SparkTestDriver` runs on SQL Server. The package's build adds
`[assembly: SparkTestDatabase<SqlServerSparkTestDatabaseProvider>]` to the test project, so you write no line; set
`<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>` to name another provider yourself. See
[the SQL Server and PostgreSQL guide](../../../docs/guide-relational-stores.md#testing).
