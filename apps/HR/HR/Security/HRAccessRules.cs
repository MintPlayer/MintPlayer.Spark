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
        // An open end of the demo, stated as it is: a real HR application would narrow it.
        rules.NoRowRule("Every HR role sees every person, home address and birth date included.", typeof(Person));
        // Fleet shows a user their own cars. The owner is a Fleet user id, which names nobody here, so HR can't tell whose car it is.
        rules.NoRowRule("Copied from Fleet, where most users see only their own cars, so only administrators and HR managers hold a right on it.", typeof(Car));
    }
}
