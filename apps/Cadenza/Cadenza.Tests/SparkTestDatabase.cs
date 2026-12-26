using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

// The database line (#777 D6). This suite runs its SparkDatabase=Any classes on every store, one CI leg each, so it names
// the repository's switching provider, which picks the store SPARK_TEST_DATABASE names. To run on one store, name its
// provider here instead, for example SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>.
[assembly: SparkTestDatabase<SparkCiTestDatabaseProvider>]
