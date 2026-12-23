using HR.Entities;
using HR.Replicated;
using MintPlayer.Spark.Abstractions.Authorization;

namespace HR.Security;

/// <summary>Which rows a caller reaches: every row of a type they hold a right on.</summary>
public sealed class HRAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.NoRowRule("Companies are the tenant boundary, not something inside it: every signed-in HR user may see their names.", typeof(Company));
        rules.NoRowRule("Public reference data (a description and a regime), and nothing about a person.", typeof(Profession));
        // Two open ends of the demo, stated as they are: a real HR application would narrow both.
        rules.NoRowRule("Every HR role sees every person, home address and birth date included.", typeof(Person));
        rules.NoRowRule("Every HR role sees every car copied from Fleet, although Fleet itself shows a user only their own.", typeof(Car));
    }
}
