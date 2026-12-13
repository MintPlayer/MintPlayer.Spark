using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using MintPlayer.Spark.Relational.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Which schema template a store's database is copied from: a hash of the model's create script, so two models with the
/// same tables share a template (#777 D5). Linked source, as <see cref="IRelationalSchemaTemplates"/> is.
/// </summary>
/// <remarks>
/// Writing the script of a model of 79 tables took longer than anything else but the copy itself (0.7 s of a 3.2 s set-up
/// on a local server), and stores with the same model share one EF model, so it is written once per EF model.
/// </remarks>
internal static class RelationalSchemaKey
{
    private static readonly ConditionalWeakTable<IModel, string> Scripts = new();

    public static string Of(RelationalSparkStore store, string serverConnectionString)
    {
        using var context = store.NewContext();
        var script = Scripts.GetValue(context.GetService<IDesignTimeModel>().Model, _ => Hash(context.Database.GenerateCreateScript()));
        return Hash(serverConnectionString + "\n" + script);
    }

    private static string Hash(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
}
