using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using Mintbeats.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Retry;

namespace Mintbeats.CustomActions;

/// <summary>
/// Publishes the song in the gallery, or publishes it again (docs/mintbeats_PRD.md D32): the form <c>SongPublish</c>, the checks
/// of <see cref="GalleryRules"/>, and the page of what is published. The song's owner only (the row rules), and only while the
/// gallery is open (the right belongs to its members' group).
/// </summary>
internal sealed partial class PublishSongAction : ICustomAction
{
    public const string Name = "PublishSong";

    /// <summary>The prompt's form (<c>App_Data/Model/SongPublish.json</c>), never stored.</summary>
    internal const string PromptType = "SongPublish";

    [Inject] private readonly IManager manager;
    [Inject] private readonly GalleryService gallery;

    public async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (args.Parent?.Id is not { Length: > 0 } songId)
            return;
        var key = SongKeys.KeyOf(songId);
        var (start, refused) = await gallery.StartAsync(key, cancellationToken);
        if (refused is not null)
        {
            manager.Client.Notify(manager.GetTranslatedMessage("songs.errors.notAllowed"), NotificationKind.Error);
            return;
        }

        var form = await manager.GetPersistentObjectAsync(PromptType, cancellationToken: cancellationToken);
        Fill(form, start!);
        var publish = manager.GetTranslatedMessage("songs.publish");
        var message = manager.GetTranslatedMessage("songs.publishText");
        // A form that is refused comes back with what was filled in and with the reason.
        while (true)
        {
            manager.Retry.Action(
                title: manager.GetTranslatedMessage("songs.publishTitle"),
                options: [publish],
                defaultOption: publish,
                persistentObject: form,
                message: message,
                cancellable: true);

            var answer = manager.Retry.Result!;
            if (answer.Option == RetryResult.CancelOption || answer.PersistentObject is not { } filled)
                return;

            var request = Read(filled);
            var (refusal, error) = await gallery.PublishAsync(key, request, cancellationToken);
            if (error is not null)
            {
                manager.Client.Notify(manager.GetTranslatedMessage("songs.errors.notAllowed"), NotificationKind.Error);
                return;
            }
            if (refusal is null)
                break;
            // A new form with the same values: what a client sent is never sent back as it is.
            form = await manager.GetPersistentObjectAsync(PromptType, cancellationToken: cancellationToken);
            Fill(form, request);
            message = manager.GetTranslatedMessage(refusal.TranslationKey);
        }

        manager.Client.Notify(manager.GetTranslatedMessage("songs.published"), NotificationKind.Success);
        manager.Client.Navigate("/gallery/" + key);
    }

    private static void Fill(PersistentObject form, PublishRequest start)
    {
        form[nameof(start.Title)].Value = start.Title;
        form[nameof(start.AuthorName)].Value = start.AuthorName;
        form[nameof(start.Description)].Value = start.Description;
        form[nameof(start.Genre)].Value = start.Genre?.ToString();
        form[nameof(start.Origin)].Value = start.Origin?.ToString();
        form[nameof(start.Composer)].Value = start.Composer;
        form[nameof(start.Arranger)].Value = start.Arranger;
        form[nameof(start.OriginSource)].Value = start.OriginSource;
        form[nameof(start.OriginUrl)].Value = start.OriginUrl;
        form[nameof(start.Licence)].Value = (start.Licence ?? EPublishLicence.AllRightsReserved).ToString();
        form[nameof(start.AllowRemix)].Value = start.AllowRemix;
        form[nameof(start.Declaration)].Value = start.Declaration;
    }

    private static PublishRequest Read(PersistentObject form)
    {
        string? Text(string name) => form.TryGetAttribute(name, out var attribute) ? attribute.Value?.ToString() : null;
        T? Choice<T>(string name) where T : struct, Enum => Enum.TryParse<T>(Text(name), ignoreCase: true, out var value) ? value : null;
        bool Box(string name) => bool.TryParse(Text(name), out var value) && value;

        return new()
        {
            Title = Text(nameof(PublishRequest.Title)),
            AuthorName = Text(nameof(PublishRequest.AuthorName)),
            Description = Text(nameof(PublishRequest.Description)),
            Genre = Choice<ESongGenre>(nameof(PublishRequest.Genre)),
            Origin = Choice<EMusicOrigin>(nameof(PublishRequest.Origin)),
            Composer = Text(nameof(PublishRequest.Composer)),
            Arranger = Text(nameof(PublishRequest.Arranger)),
            OriginSource = Text(nameof(PublishRequest.OriginSource)),
            OriginUrl = Text(nameof(PublishRequest.OriginUrl)),
            Licence = Choice<EPublishLicence>(nameof(PublishRequest.Licence)),
            AllowRemix = Box(nameof(PublishRequest.AllowRemix)),
            Declaration = Box(nameof(PublishRequest.Declaration)),
        };
    }
}
