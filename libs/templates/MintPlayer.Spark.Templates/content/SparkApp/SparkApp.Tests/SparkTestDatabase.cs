using MintPlayer.Spark.Testing;

// The database these tests run on. A store's testing package (MintPlayer.Spark.Testing.PostgreSql, …) adds this line
// itself; InMemory has no package of its own, so the project writes it. To switch to a store, reference its testing
// package and delete this file.
[assembly: SparkTestDatabase<InMemorySparkTestDatabaseProvider>]
