using MintPlayer.Spark.Testing;

#if (IsRaven)
[assembly: SparkTestDatabase<RavenSparkTestDatabaseProvider>]
#elif (IsSqlServer)
[assembly: SparkTestDatabase<SqlServerSparkTestDatabaseProvider>]
#elif (IsPostgreSql)
[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]
#elif (IsInMemory)
[assembly: SparkTestDatabase<InMemorySparkTestDatabaseProvider>]
#endif

// The line above names the database these tests run on. To switch, change it and the testing package
// SparkApp.Tests.csproj references.
