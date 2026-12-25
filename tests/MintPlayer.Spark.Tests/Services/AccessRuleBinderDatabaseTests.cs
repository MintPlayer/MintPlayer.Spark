using System.Diagnostics;
using System.Linq.Expressions;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using Xunit.Abstractions;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// #912 S2: an access rule bound to a caller gives the same rows in the database as in memory, on every store. A list is
/// filtered by the database and a single row in memory, so a disagreement is a row that one of the two shows wrongly.
/// </summary>
public class AccessRuleBinderDatabaseTests : SparkTestDriver<AccessRuleBinderDatabaseTests.ArContext>
{
    private readonly ITestOutputHelper output;

    public AccessRuleBinderDatabaseTests(ITestOutputHelper output) => this.output = output;

    public sealed class ArContext : SparkContext;

    public class ArDoc
    {
        public string? Id { get; set; }
        public string? Owner { get; set; }
        public string Name { get; set; } = string.Empty;
        public bool Shared { get; set; }
        public DateTime? DeletedOn { get; set; }
    }

    private sealed record Me(string? UserId, bool ReadsAll = false)
    {
        public string[]? Teams { get; init; }
        public HashSet<string>? TeamSet { get; init; }
    }

    protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<ArDoc>();

    private static readonly (string Name, Expression<Func<ArDoc, Me, bool>> Rule)[] Rules =
    [
        ("own", (row, me) => row.Owner == me.UserId),
        ("all or own", (row, me) => me.ReadsAll || row.Owner == me.UserId),
        ("shared or own", (row, me) => row.Shared || row.Owner == me.UserId),
        ("not own", (row, me) => row.Owner != me.UserId),
        ("negated own", (row, me) => !(row.Owner == me.UserId)),
        ("negated and", (row, me) => !(row.Owner == me.UserId && row.Shared)),
        ("negated or", (row, me) => !(row.Owner == me.UserId || row.Shared)),
        ("condition", (row, me) => me.ReadsAll ? row.Shared : row.Owner == me.UserId),
        ("in teams", (row, me) => me.Teams!.Contains(row.Owner!)),
        ("in team set", (row, me) => me.TeamSet!.Contains(row.Owner!)),
        ("not in teams", (row, me) => !me.Teams!.Contains(row.Owner!)),
        ("not deleted", (row, me) => row.DeletedOn == null && (me.ReadsAll || row.Owner == me.UserId)),
    ];

    private static readonly (string Name, Me? Scope)[] Callers =
    [
        ("nobody", null),
        ("visitor", new(null)),
        ("ann", new("ann") { Teams = ["ann", "bob"], TeamSet = ["ann", "bob"] }),
        ("ann without teams", new("ann") { Teams = [], TeamSet = [] }),
        ("administrator", new("ann", ReadsAll: true) { Teams = ["bob"], TeamSet = ["bob"] }),
    ];

    private static List<ArDoc> Rows()
    {
        string?[] owners = [null, "ann", "bob", ""];
        return
        [
            .. from owner in owners.Select((value, index) => (value, index))
               from shared in new[] { false, true }
               from deleted in new[] { false, true }
               select new ArDoc
               {
                   Id = $"ardocs/{owner.index}-{(shared ? "s" : "p")}-{(deleted ? "d" : "l")}",
                   Owner = owner.value,
                   Name = $"{owner.value ?? "null"}/{shared}/{deleted}",
                   Shared = shared,
                   DeletedOn = deleted ? new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc) : null,
               },
        ];
    }

    [Fact]
    public async Task The_database_and_memory_agree_on_every_row()
    {
        await SeedAsync(async session =>
        {
            foreach (var row in Rows()) await session.StoreAsync(row);
        });

        var problems = new List<string>();
        foreach (var (ruleName, rule) in Rules)
        {
            foreach (var (callerName, scope) in Callers)
            {
                var filter = (Expression<Func<ArDoc, bool>>)AccessRuleBinder.Bind(rule, scope);
                // Spark never sends a constant to the database (RowSecurity.ComposeRowFilterAsync).
                if (filter.Body is ConstantExpression) continue;

                var inMemory = Rows().Where(filter.Compile()).Select(r => r.Name).Order(StringComparer.Ordinal).ToList();
                try
                {
                    using var session = OpenSession();
                    var found = await session.ToListAsync(session.Query<ArDoc>().Where(filter));
                    var inDatabase = found.Select(r => r.Name).Order(StringComparer.Ordinal).ToList();
                    var extra = inDatabase.Except(inMemory).ToList();
                    var missing = inMemory.Except(inDatabase).ToList();
                    if (extra.Count + missing.Count > 0)
                        problems.Add($"{ruleName} / {callerName}: {filter.Body}: database only [{string.Join(", ", extra)}], memory only [{string.Join(", ", missing)}]");
                }
                catch (Exception refused)
                {
                    problems.Add($"{ruleName} / {callerName}: {filter.Body}: {refused.GetType().Name}: {refused.Message.Split('\n')[0]}");
                }
            }
        }

        problems.Should().BeEmpty(string.Join(Environment.NewLine, problems));
    }

    /// <summary>
    /// The one difference S2 found: some stores compare text ignoring case, and memory never does. Spark judges the rows of
    /// a query again in memory, so the stricter answer holds, whichever side gives it.
    /// </summary>
    [Fact]
    public async Task A_row_that_differs_only_in_case_is_refused_in_memory()
    {
        await SeedAsync(session => session.StoreAsync(new ArDoc { Id = "ardocs/upper", Owner = "ANN", Name = "upper" }));
        var filter = (Expression<Func<ArDoc, bool>>)AccessRuleBinder.Bind(
            (Expression<Func<ArDoc, Me, bool>>)((row, me) => row.Owner == me.UserId), new Me("ann"));

        using var session = OpenSession();
        var found = await session.ToListAsync(session.Query<ArDoc>().Where(filter));
        output.WriteLine($"found by the database: {found.Count}");

        found.Where(filter.Compile()).Should().BeEmpty();
    }

    [Theory]
    [InlineData(10)]
    [InlineData(1_000)]
    [InlineData(10_000)]
    public async Task A_set_in_the_scope_reaches_the_database(int size)
    {
        await SeedAsync(async session =>
        {
            foreach (var row in Rows()) await session.StoreAsync(row);
        });
        var teams = Enumerable.Range(0, size - 1).Select(i => $"team-{i:D6}").Append("bob").ToArray();
        var filter = (Expression<Func<ArDoc, bool>>)AccessRuleBinder.Bind(
            (Expression<Func<ArDoc, Me, bool>>)((row, me) => me.Teams!.Contains(row.Owner!)), new Me("ann") { Teams = teams });

        using var session = OpenSession();
        var clock = Stopwatch.StartNew();
        var found = await session.ToListAsync(session.Query<ArDoc>().Where(filter));
        output.WriteLine($"{size} ids: {clock.ElapsedMilliseconds} ms");

        found.Should().HaveCount(4);
    }
}
