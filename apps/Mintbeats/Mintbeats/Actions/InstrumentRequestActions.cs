using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Moderation.Documents;

namespace Mintbeats.Actions;

/// <summary>Requests for an instrument (D62). Who may do what with which request is the row rules' (<c>MintbeatsAccessRules</c>).</summary>
public partial class InstrumentRequestActions : DefaultPersistentObjectActions<InstrumentRequest>, IBeforeSave<InstrumentRequest>
{
    public const int MaxNameLength = 100;
    public const int MaxTextLength = 1000;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkIds ids;

    /// <summary>A new request has no decision yet, so its form does not ask for one.</summary>
    public override async Task OnNewAsync(SparkNewArgs args)
    {
        await base.OnNewAsync(args);
        args.PersistentObject[nameof(InstrumentRequest.Status)].ShowedOn = EShowedOn.Query;
        args.PersistentObject[nameof(InstrumentRequest.Answer)].ShowedOn = EShowedOn.Query;
    }

    public async ValueTask OnBeforeSaveAsync(InstrumentRequest entity, SaveContext context)
    {
        entity.Name = entity.Name?.Trim() ?? string.Empty;
        entity.Description = Clean(entity.Description);
        entity.Answer = Clean(entity.Answer);
        entity.Link = Clean(entity.Link);

        if (entity.Name.Length is 0 or > MaxNameLength)
            throw new SparkValidationException(TranslatedString.Create(
                $"Name the instrument, in at most {MaxNameLength} characters.",
                $"Nommez l'instrument, en {MaxNameLength} caractères au plus.",
                $"Geef de naam van het instrument, in hoogstens {MaxNameLength} tekens."), nameof(InstrumentRequest.Name));
        CheckLength(entity.Description, nameof(InstrumentRequest.Description));
        CheckLength(entity.Answer, nameof(InstrumentRequest.Answer));
        CheckLength(entity.Link, nameof(InstrumentRequest.Link));
        if (entity.Link is { } link && !(Uri.TryCreate(link, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)))
            throw new SparkValidationException(TranslatedString.Create(
                "Give a web address that starts with https://.",
                "Indiquez une adresse web qui commence par https://.",
                "Geef een webadres dat met https:// begint."), nameof(InstrumentRequest.Link));

        // The votes are the counter's, whatever was posted.
        entity.Votes = 0;
        if (context.Before is InstrumentRequest stored)
        {
            entity.Tally = stored.Tally;
            return;
        }

        entity.Status = EInstrumentRequestStatus.Requested;
        entity.Answer = null;
        // The counter exists from now on, not from the first vote: on a relational store the reference is a foreign key.
        entity.Id = (await ids.NewAsync<InstrumentRequest>()).Value;
        var tally = ModerationIds.Tally(entity.Id!);
        await session.StoreAsync(new ModerationTally { Id = tally, TargetId = entity.Id! }, tally.Value);
        entity.Tally = tally;
    }

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    private static void CheckLength(string? text, string attribute)
    {
        if (text?.Length > MaxTextLength)
            throw new SparkValidationException(TranslatedString.Create(
                $"Use at most {MaxTextLength} characters.",
                $"Utilisez {MaxTextLength} caractères au plus.",
                $"Gebruik hoogstens {MaxTextLength} tekens."), attribute);
    }
}
