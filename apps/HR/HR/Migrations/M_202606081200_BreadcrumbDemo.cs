using HR.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Migrations;

namespace HR.Migrations;

/// <summary>
/// Seeds a clean 3-level breadcrumb chain so the recursive resolution is visible end-to-end:
/// <c>Person (Ada Lovelace) → Company (Acme Corp) → Profession (Software Engineering)</c>.
/// Renders as "Ada Lovelace @ Acme Corp · Software Engineering".
/// </summary>
/// <remarks>
/// On the neutral session since #756, so it seeds any store. The ids are drawn from the store (<c>NewAsync</c>), where
/// the first version wrote readable ones (<c>People/demo-ada</c>): a key that is not a uuid fits RavenDB only. A database
/// that ran the first version keeps its rows; nothing reads them by id.
/// </remarks>
public partial class M_202606081200_BreadcrumbDemo : ISparkMigration
{
    public static long Version => 202606081200;
    public static string? Description => "Seed 3-level breadcrumb demo (Person → Company → Profession)";

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkIds ids;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        var profession = new Profession
        {
            Id = await ids.NewAsync<Profession>(cancellationToken),
            Description = "Software Engineering",
            Regime = "Full-time",
        };
        var company = new Company
        {
            Id = await ids.NewAsync<Company>(cancellationToken),
            Name = "Acme Corp",
            Website = "https://acme.example",
            EmployeeCount = 250,
            Sector = profession.Id,
        };
        var person = new Person
        {
            Id = await ids.NewAsync<Person>(cancellationToken),
            FirstName = "Ada",
            LastName = "Lovelace",
            Email = "ada@acme.example",
            Company = company.Id,
        };

        await session.StoreAsync(profession, cancellationToken);
        await session.StoreAsync(company, cancellationToken);
        await session.StoreAsync(person, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
    }
}
