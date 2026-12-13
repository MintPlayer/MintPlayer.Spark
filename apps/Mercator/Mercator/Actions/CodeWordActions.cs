using Mercator.Entities;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Actions;

namespace Mercator.Actions;

/// <summary>
/// Says why the rights on <see cref="CodeWord"/> are safe: like <see cref="CodeFeature"/>, the type is a row of a code
/// library (<see cref="CodeLibrary.Words"/>).
/// </summary>
public partial class CodeWordActions : DefaultPersistentObjectActions<CodeWord>, ISparkOwnsRowSecurity
{
    /// <inheritdoc />
    public string RowSecurityRationale =>
        "This type has no query and no collection: its rows are the control words inside one CodeLibrary document, and they " +
        "reach a caller only as part of that library's page. CodeLibraryActions' row filter decides whose library it is, and a " +
        "row is written by the library's save alone. A document of this type on its own is refused by IsAllowedAsync.";

    /// <summary>Refuses a word on its own, for the reason <see cref="CodeFeatureActions.IsAllowedAsync"/> gives.</summary>
    public override Task<bool> IsAllowedAsync(string action, CodeWord entity) => Task.FromResult(false);
}
