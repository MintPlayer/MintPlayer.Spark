using System.Globalization;
using Microsoft.Extensions.Options;
using Mintbeats.Security;
using Mintbeats.Services;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Legal;

namespace Mintbeats.Legal;

/// <summary>
/// Mintbeats's privacy policy, terms and About page (docs/mintbeats_PRD.md D54): server pages in English, French and Dutch, on
/// Spark's <see cref="SparkLegalPage"/>. The texts describe what the code does; the operator's identity comes from <c>Spark:Legal</c>.
/// </summary>
/// <remarks>
/// ⚠️ A draft written from the code for the owner to review, not legal advice. Raise <see cref="Version"/> and
/// <see cref="EffectiveDate"/> whenever a text that was online changes in substance.
/// </remarks>
public static class MintbeatsLegalPages
{
    public const string Version = "2";
    public const string EffectiveDate = "2026-12-28";

    /// <summary>The pages' languages; the first is the default.</summary>
    public static readonly string[] Languages = ["en", "nl", "fr"];

    /// <summary>The external providers Mintbeats can offer, by configuration key, as the policy names them.</summary>
    private static readonly (string Key, string Name)[] Providers =
        [("MicrosoftAccount", "Microsoft"), ("GitHub", "GitHub"), ("Google", "Google")];

    /// <summary>What the pages state that is configuration: the sign-in providers offered, the quotas, and whether the gallery is open (D43).</summary>
    public sealed record Facts(IReadOnlyList<string> SignInProviders, int MaxSongs, long MaxStorageBytes, long MaxAudioBytes, bool GalleryOpen);

    public static Facts FactsOf(MintbeatsQuotas quotas, IConfiguration configuration) => new(
        // As AddExternalProviders: a provider without a client id is not offered, so the policy does not name it.
        Providers.Where(p => !string.IsNullOrWhiteSpace(configuration[$"Spark:Auth:Providers:{p.Key}:ClientId"])).Select(p => p.Name).ToArray(),
        quotas.MaxSongs,
        quotas.MaxStorageBytes,
        quotas.MaxAudioBytes,
        GalleryMembership.IsOpen(configuration));

    private static TranslatedString T(string en, string fr, string nl) => TranslatedString.Create(en, fr, nl);

    private static SparkLegalPage Page(string language, SparkLegalOptions legal, TranslatedString title)
        => new SparkLegalPage(language, legal)
            .Link("app", "/", T("Mintbeats", "Mintbeats", "Mintbeats"))
            .Link("account", "/account", T("your account page", "la page de votre compte", "je accountpagina"))
            .Link("privacy", "/privacy", T("privacy policy", "politique de confidentialité", "privacyverklaring"))
            .Link("terms", "/terms", T("terms of use", "conditions d'utilisation", "gebruiksvoorwaarden"))
            .Link("about", "/about", T("about Mintbeats", "à propos de Mintbeats", "over Mintbeats"))
            .Link("credits", "/credits", T("credits", "mentions", "vermeldingen"))
            .Begin(title, "Mintbeats", Version, EffectiveDate)
            .Nav(
                T("← {app}", "← {app}", "← {app}"),
                T("{privacy}", "{privacy}", "{privacy}"),
                T("{terms}", "{terms}", "{terms}"),
                T("{about}", "{about}", "{about}"),
                T("{credits}", "{credits}", "{credits}"));

    /// <summary>"Microsoft, GitHub or Google".</summary>
    private static string ProviderList(IReadOnlyList<string> names, string language) => names.Count == 1
        ? names[0]
        : string.Join(", ", names.Take(names.Count - 1)) + language switch { "nl" => " of ", "fr" => " ou ", _ => " or " } + names[^1];

    public static string RenderPrivacy(string language, SparkLegalOptions legal, Facts facts)
    {
        var external = facts.SignInProviders.Count > 0;
        var w = Page(language, legal, T("Privacy policy", "Politique de confidentialité", "Privacyverklaring"));
        if (external)
            w.Value("providers", ProviderList(facts.SignInProviders, language));

        w.H2(T("Who is responsible", "Qui est responsable", "Wie is verantwoordelijk"));
        w.P(T("Mintbeats (a music studio in the browser) is operated by {who}. The operator is the controller of the personal data described below. Questions and requests: {mail}.",
              "Mintbeats (un studio de musique dans le navigateur) est exploité par {who}. L'exploitant est responsable du traitement des données personnelles décrites ci-dessous. Questions et demandes : {mail}.",
              "Mintbeats (een muziekstudio in de browser) wordt uitgebaat door {who}. De uitbater is verwerkingsverantwoordelijke voor de persoonsgegevens hieronder. Vragen en verzoeken: {mail}."));

        w.H2(T("What is stored, and for how long", "Ce qui est conservé, et combien de temps", "Wat er bewaard wordt, en hoe lang"));
        List<TranslatedString> stored =
        [
            T("Your account: your user name, your e-mail address, when you made it, and your password as a salted hash (never the password itself). A passkey you add is stored as its public key only. If you turn on two-step sign-in, also the key of your authenticator app and your recovery codes. Kept until you delete your account.",
              "Votre compte : votre nom d'utilisateur, votre adresse e-mail, sa date de création et votre mot de passe sous forme d'empreinte salée (jamais le mot de passe lui-même). Une clé d'accès (passkey) que vous ajoutez est conservée sous forme de clé publique uniquement. Si vous activez la connexion en deux étapes, aussi la clé de votre application d'authentification et vos codes de récupération. Conservé jusqu'à la suppression de votre compte.",
              "Je account: je gebruikersnaam, je e-mailadres, wanneer je het maakte en je wachtwoord als gezouten hash (nooit het wachtwoord zelf). Een passkey die je toevoegt, wordt enkel als publieke sleutel bewaard. Zet je aanmelden in twee stappen aan, dan ook de sleutel van je authenticator-app en je herstelcodes. Bewaard tot je je account verwijdert."),
        ];
        if (external)
        {
            stored.Add(T("When you sign in with {providers}: that provider's identifier for your account. Kept until you unlink it or delete your account.",
                "Si vous vous connectez avec {providers} : l'identifiant de votre compte chez ce fournisseur. Conservé jusqu'à ce que vous le dissociiez ou supprimiez votre compte.",
                "Wanneer je aanmeldt met {providers}: de identificatie van je account bij die provider. Bewaard tot je die ontkoppelt of je account verwijdert."));
        }
        stored.AddRange(
        [
            T("Your songs: the notes, instruments and settings, the named versions you keep, and what you fill in about a song (title, composer, arranger, description, where it comes from), with who made and last changed it, and when. A MIDI, MusicXML or ABC file you import is read in your browser; the file itself is not kept. Kept until you delete the song or your account.",
              "Vos morceaux : les notes, les instruments et les réglages, les versions nommées que vous gardez et ce que vous indiquez sur un morceau (titre, compositeur, arrangeur, description, provenance), avec qui l'a créé et modifié en dernier, et quand. Un fichier MIDI, MusicXML ou ABC que vous importez est lu dans votre navigateur ; le fichier lui-même n'est pas conservé. Conservés jusqu'à la suppression du morceau ou de votre compte.",
              "Je nummers: de noten, instrumenten en instellingen, de benoemde versies die je bewaart, en wat je over een nummer invult (titel, componist, arrangeur, beschrijving, herkomst), met wie het maakte en het laatst wijzigde, en wanneer. Een MIDI-, MusicXML- of ABC-bestand dat je importeert, wordt in je browser gelezen; het bestand zelf wordt niet bewaard. Bewaard tot je het nummer of je account verwijdert."),
            T("Recordings you add to a song, from your microphone or from a file: the sound, its name and length, who added it and when, and why you said you may use it. The microphone is on only while you record or measure its delay, and nothing is sent before you put the recording in a song. A recording that no song or version has any more is erased within two days.",
              "Les enregistrements que vous ajoutez à un morceau, depuis votre microphone ou un fichier : le son, son nom et sa durée, qui l'a ajouté et quand, et pourquoi vous avez dit pouvoir l'utiliser. Le microphone n'est actif que pendant que vous enregistrez ou mesurez son retard, et rien n'est envoyé avant que vous ne mettiez l'enregistrement dans un morceau. Un enregistrement qui n'est plus dans aucun morceau ni aucune version est effacé dans les deux jours.",
              "Opnames die je aan een nummer toevoegt, met je microfoon of uit een bestand: het geluid, de naam en de duur, wie ze toevoegde en wanneer, en waarom je zei ze te mogen gebruiken. De microfoon staat enkel aan terwijl je opneemt of de vertraging meet, en er wordt niets verstuurd voor je de opname in een nummer zet. Een opname die in geen enkel nummer of versie meer zit, wordt binnen twee dagen gewist."),
            T("Who works on a song: each member's user name, role and since when. Kept until the member is removed, or the song or the member's account is deleted.",
              "Qui travaille à un morceau : le nom d'utilisateur et le rôle de chaque membre, et depuis quand. Conservé jusqu'au retrait du membre ou à la suppression du morceau ou du compte du membre.",
              "Wie aan een nummer werkt: de gebruikersnaam en rol van elk lid, en sinds wanneer. Bewaard tot het lid verwijderd wordt, of het nummer of het account van het lid."),
            T("Invitations: the e-mail address somebody was invited with, also when that person has no account. Removed when the invitation is accepted or withdrawn, and otherwise after 14 days.",
              "Les invitations : l'adresse e-mail avec laquelle quelqu'un a été invité, même si cette personne n'a pas de compte. Supprimées quand l'invitation est acceptée ou retirée, et sinon après 14 jours.",
              "Uitnodigingen: het e-mailadres waarmee iemand werd uitgenodigd, ook als die persoon geen account heeft. Verwijderd wanneer de uitnodiging aanvaard of ingetrokken wordt, en anders na 14 dagen."),
            T("Instruments you ask for: what you wrote about them, and the votes you give. Everybody who is signed in sees a request and its number of votes, but not who asked or voted; the moderators see who asked. Kept until you delete the request or your account. Against fake votes, a hash of your shortened IP address is kept for up to 90 days, never the address itself.",
              "Les instruments que vous demandez : ce que vous en avez écrit, et les votes que vous donnez. Toute personne connectée voit une demande et son nombre de votes, mais pas qui a demandé ou voté ; les modérateurs voient qui a demandé. Conservés jusqu'à ce que vous supprimiez la demande ou votre compte. Contre les faux votes, une empreinte de votre adresse IP raccourcie est conservée jusqu'à 90 jours, jamais l'adresse elle-même.",
              "Instrumenten die je aanvraagt: wat je erover schreef, en de stemmen die je geeft. Iedereen die aangemeld is, ziet een aanvraag en het aantal stemmen, maar niet wie ze deed of wie stemde; de moderatoren zien wie ze deed. Bewaard tot je de aanvraag of je account verwijdert. Tegen valse stemmen wordt een hash van je ingekorte IP-adres tot 90 dagen bewaard, nooit het adres zelf."),
            T("E-mails Mintbeats sends (to confirm your address, reset your password or invite somebody): a record of the delivery with the address, removed after 30 days. When an address refuses mail, that is remembered for 90 days.",
              "Les e-mails envoyés par Mintbeats (pour confirmer votre adresse, réinitialiser votre mot de passe ou inviter quelqu'un) : une trace de l'envoi avec l'adresse, supprimée après 30 jours. Si une adresse refuse les e-mails, cela est retenu pendant 90 jours.",
              "E-mails die Mintbeats verstuurt (om je adres te bevestigen, je wachtwoord te herstellen of iemand uit te nodigen): een spoor van de verzending met het adres, na 30 dagen verwijderd. Weigert een adres mail, dan wordt dat 90 dagen onthouden."),
        ]);
        w.List([.. stored]);
        w.P(T("Why: your account and your songs are the service you asked for (GDPR art. 6(1)(b)). Invitations, delivery records and protection against abuse rest on the legitimate interest of members and the operator in a service that works (art. 6(1)(f)). Nothing is sold, used for advertising or used to train AI models.",
              "Pourquoi : votre compte et vos morceaux sont le service que vous avez demandé (RGPD art. 6(1)(b)). Les invitations, les traces d'envoi et la protection contre les abus reposent sur l'intérêt légitime des membres et de l'exploitant à un service qui fonctionne (art. 6(1)(f)). Rien n'est vendu, utilisé pour de la publicité ou pour entraîner des modèles d'IA.",
              "Waarom: je account en je nummers zijn de dienst waar je om vroeg (AVG art. 6(1)(b)). Uitnodigingen, verzendsporen en bescherming tegen misbruik steunen op het gerechtvaardigd belang van de leden en de uitbater bij een dienst die werkt (art. 6(1)(f)). Niets wordt verkocht, voor reclame gebruikt of gebruikt om AI-modellen te trainen."));

        w.H2(T("Who can see your songs", "Qui peut voir vos morceaux", "Wie je nummers kan zien"));
        w.List(
            T("Only you, until you share a song.",
              "Vous seul, tant que vous ne partagez pas un morceau.",
              "Alleen jij, tot je een nummer deelt."),
            T("Members you invite see the song, its members' user names and who is working on which track. What a member writes belongs to the song, and stays in it when that member leaves or deletes their account.",
              "Les membres que vous invitez voient le morceau, les noms d'utilisateur de ses membres et qui travaille sur quelle piste. Ce qu'un membre écrit fait partie du morceau et y reste quand ce membre part ou supprime son compte.",
              "Leden die je uitnodigt, zien het nummer, de gebruikersnamen van de leden en wie aan welk spoor werkt. Wat een lid schrijft, hoort bij het nummer en blijft erin wanneer dat lid vertrekt of zijn account verwijdert."),
            T("Anyone who has the link to play a song can hear it and read what you filled in about it, without an account. You can withdraw the link at any time.",
              "Toute personne qui a le lien d'écoute d'un morceau peut l'écouter et lire ce que vous y avez indiqué, sans compte. Vous pouvez retirer le lien à tout moment.",
              "Iedereen die de link heeft om een nummer af te spelen, kan het beluisteren en lezen wat je erover invulde, zonder account. Je kan de link altijd intrekken."));

        if (facts.GalleryOpen)
        {
            w.H2(T("The gallery", "La galerie", "De galerij"));
            w.List(
                T("A song you publish is public, with its details and the name and text of your artist page. Kept until you withdraw it or delete your account. Others may have remixed or exported it before that.",
                  "Un morceau que vous publiez est public, avec ses informations et le nom et le texte de votre page d'artiste. Conservé jusqu'à ce que vous le retiriez ou supprimiez votre compte. D'autres peuvent l'avoir remixé ou exporté avant.",
                  "Een nummer dat je publiceert, is openbaar, met de gegevens ervan en de naam en tekst van je artiestenpagina. Bewaard tot je het intrekt of je account verwijdert. Anderen kunnen het voordien geremixt of geëxporteerd hebben."),
                T("Your likes are stored with your account. Against fake likes, a hash of your shortened IP address is kept for up to 90 days, never the address itself.",
                  "Vos mentions « j'aime » sont conservées avec votre compte. Contre les fausses mentions, une empreinte de votre adresse IP raccourcie est conservée jusqu'à 90 jours, jamais l'adresse elle-même.",
                  "Je likes worden bij je account bewaard. Tegen valse likes wordt een hash van je ingekorte IP-adres tot 90 dagen bewaard, nooit het adres zelf."),
                T("A report about a song: what you write, and your name and e-mail address if you give them. Only the moderators see it, never the song's author. Removed 180 days after the decision.",
                  "Un signalement d'un morceau : ce que vous écrivez, et votre nom et votre adresse e-mail si vous les donnez. Seuls les modérateurs le voient, jamais l'auteur du morceau. Supprimé 180 jours après la décision.",
                  "Een melding over een nummer: wat je schrijft, en je naam en e-mailadres als je die opgeeft. Enkel de moderatoren zien ze, nooit de auteur van het nummer. Verwijderd 180 dagen na de beslissing."),
                T("When a moderator removes a song, a fingerprint (hash) of its recordings is kept, so that the same file can't be added again. The sound can't be made out of it, and it names nobody.",
                  "Quand un modérateur retire un morceau, une empreinte (hash) de ses enregistrements est conservée, pour que le même fichier ne puisse pas être ajouté à nouveau. Elle ne permet pas de reconstituer le son et ne nomme personne.",
                  "Wanneer een moderator een nummer verwijdert, wordt een vingerafdruk (hash) van de opnames bewaard, zodat hetzelfde bestand niet opnieuw toegevoegd kan worden. Het geluid kan er niet uit afgeleid worden, en er staat geen naam bij."));
        }

        w.H2(T("Who else receives data", "Qui reçoit encore des données", "Wie nog gegevens ontvangt"));
        List<TranslatedString> receivers =
        [
            T("The server and the e-mail it sends are hosted by {host}.",
              "Le serveur et les e-mails qu'il envoie sont hébergés par {host}.",
              "De server en de e-mails die hij verstuurt, worden gehost door {host}."),
        ];
        if (external)
        {
            receivers.Add(T("The sign-in provider you choose ({providers}) learns that you signed in to Mintbeats.",
                "Le fournisseur de connexion que vous choisissez ({providers}) apprend que vous vous êtes connecté à Mintbeats.",
                "De aanmeldprovider die je kiest ({providers}) weet dat je aanmeldde bij Mintbeats."));
        }
        receivers.Add(T("If you search for music in the import window, your browser asks the source itself: thesession.org gets your search words, and GitHub, which has OpenScore's scores, the score you choose. They see your IP address, as with any page you visit, and get no data of your account or your songs from us.",
            "Si vous recherchez de la musique dans la fenêtre d'importation, votre navigateur interroge la source lui-même : thesession.org reçoit vos mots de recherche, et GitHub, qui héberge les partitions d'OpenScore, la partition que vous choisissez. Ils voient votre adresse IP, comme pour toute page que vous visitez, et ne reçoivent de nous aucune donnée de votre compte ou de vos morceaux.",
            "Zoek je muziek in het importvenster, dan vraagt je browser die zelf aan de bron: thesession.org krijgt je zoekwoorden, en GitHub, waar de partituren van OpenScore staan, de partituur die je kiest. Zij zien je IP-adres, zoals bij elke pagina die je bezoekt, en krijgen van ons geen gegevens van je account of je nummers."));
        receivers.Add(T("Nobody else. Your IP address is used in memory to limit how many requests one address may send.",
            "Personne d'autre. Votre adresse IP est utilisée en mémoire pour limiter le nombre de requêtes qu'une adresse peut envoyer.",
            "Niemand anders. Je IP-adres wordt in het geheugen gebruikt om te beperken hoeveel verzoeken één adres mag sturen."));
        w.List([.. receivers]);

        w.H2(T("Cookies and your browser's storage", "Cookies et stockage de votre navigateur", "Cookies en de opslag van je browser"));
        w.P(T("Mintbeats sets only what it needs to work: the sign-in cookie (.SparkAuth.Mintbeats), antiforgery cookies that protect your actions against other sites, short-lived cookies while you sign in, and preferences (language, time zone, light or dark). Your browser also keeps the app itself and the instruments you used, so they load faster, and the delay of your microphone if you measured it. No analytics, advertising or tracking cookies, and no third-party scripts.",
              "Mintbeats ne dépose que ce qu'il lui faut pour fonctionner : le cookie de connexion (.SparkAuth.Mintbeats), des cookies anti-falsification qui protègent vos actions contre d'autres sites, des cookies de courte durée pendant la connexion, et des préférences (langue, fuseau horaire, clair ou sombre). Votre navigateur garde aussi l'application elle-même et les instruments que vous avez utilisés, pour les charger plus vite, et le retard de votre microphone si vous l'avez mesuré. Aucun cookie d'analyse, de publicité ou de suivi, et aucun script de tiers.",
              "Mintbeats zet enkel wat nodig is om te werken: de aanmeldcookie (.SparkAuth.Mintbeats), antiforgerycookies die je acties beschermen tegen andere sites, kortlevende cookies tijdens het aanmelden, en voorkeuren (taal, tijdzone, licht of donker). Je browser bewaart ook de app zelf en de instrumenten die je gebruikte, zodat ze sneller laden, en de vertraging van je microfoon als je die mat. Geen analyse-, reclame- of trackingcookies, en geen scripts van derden."));

        w.H2(T("Your rights", "Vos droits", "Je rechten"));
        w.P(T("You may ask for access to, correction, erasure, restriction or a copy of your data, and object to its processing. On {account}, \"Download my data\" exports your account, the lists of your songs, recordings and requests for an instrument, and the songs you are a member of. The music itself you export from the editor, as MIDI or MusicXML, and there you also download your recordings. \"Delete account\" erases your account with all your songs, also for their members, and your requests. For anything else, also if you were invited and have no account, write to {mail}. You may also complain to the Belgian Data Protection Authority (https://www.dataprotectionauthority.be).",
              "Vous pouvez demander l'accès à vos données, leur rectification, leur effacement, la limitation de leur traitement ou une copie, et vous opposer à leur traitement. Sur {account}, « Télécharger mes données » exporte votre compte, les listes de vos morceaux, de vos enregistrements et de vos demandes d'instrument, et les morceaux dont vous êtes membre. La musique elle-même s'exporte depuis l'éditeur, en MIDI ou MusicXML, où vous téléchargez aussi vos enregistrements. « Supprimer le compte » efface votre compte avec tous vos morceaux, aussi pour leurs membres, et vos demandes. Pour toute autre demande, même si vous avez été invité et n'avez pas de compte, écrivez à {mail}. Vous pouvez aussi introduire une plainte auprès de l'Autorité de protection des données (https://www.autoriteprotectiondonnees.be).",
              "Je kan inzage, verbetering, wissing, beperking of een kopie van je gegevens vragen, en bezwaar maken tegen de verwerking. Op {account} exporteert \"Mijn gegevens downloaden\" je account, de lijsten van je nummers, opnames en aanvragen voor een instrument, en de nummers waarvan je lid bent. De muziek zelf exporteer je vanuit de editor, als MIDI of MusicXML, en daar download je ook je opnames. \"Account verwijderen\" wist je account met al je nummers, ook voor de leden ervan, en je aanvragen. Voor al de rest, ook als je uitgenodigd werd en geen account hebt: schrijf naar {mail}. Je kan ook klacht indienen bij de Gegevensbeschermingsautoriteit (https://www.gegevensbeschermingsautoriteit.be)."));

        w.H2(T("Changes", "Modifications", "Wijzigingen"));
        w.P(T("A change in substance gets a new version and effective date, shown at the top of this page. See also the {terms}.",
              "Une modification de fond reçoit une nouvelle version et une nouvelle date d'entrée en vigueur, indiquées en haut de cette page. Voir aussi les {terms}.",
              "Een inhoudelijke wijziging krijgt een nieuwe versie en datum van inwerkingtreding, bovenaan deze pagina. Zie ook de {terms}."));
        return w.End();
    }

    public static string RenderTerms(string language, SparkLegalOptions legal, Facts facts)
    {
        var w = Page(language, legal, T("Terms of use", "Conditions d'utilisation", "Gebruiksvoorwaarden"))
            .Value("songs", facts.MaxSongs.ToString(CultureInfo.InvariantCulture))
            .Value("storage", $"{facts.MaxStorageBytes / (1024 * 1024)} MB")
            .Value("audio", $"{facts.MaxAudioBytes / (1024 * 1024)} MB");

        w.H2(T("The service", "Le service", "De dienst"));
        w.P(T("Mintbeats lets you write, play, share and export music in the browser, alone or together. It is operated by {who}; contact: {mail}. By making an account you accept these terms.",
              "Mintbeats vous permet d'écrire, d'écouter, de partager et d'exporter de la musique dans le navigateur, seul ou à plusieurs. Il est exploité par {who} ; contact : {mail}. En créant un compte, vous acceptez ces conditions.",
              "Met Mintbeats schrijf, beluister, deel en exporteer je muziek in de browser, alleen of samen. De dienst wordt uitgebaat door {who}; contact: {mail}. Door een account te maken aanvaard je deze voorwaarden."));

        w.H2(T("Your music", "Votre musique", "Je muziek"));
        w.List(
            T("What you write stays yours. The operator only stores it and shows and plays it to you and the people you share it with, which is what the service needs.",
              "Ce que vous écrivez reste à vous. L'exploitant se limite à le conserver, à l'afficher et à le jouer pour vous et les personnes avec qui vous le partagez, ce dont le service a besoin.",
              "Wat je schrijft, blijft van jou. De uitbater bewaart het enkel, en toont en speelt het af voor jou en de mensen met wie je het deelt, wat de dienst nodig heeft."),
            T("Import, copy or share only music you are allowed to use. A melody, an arrangement or a lyric of somebody else can be protected, also when you typed it in yourself.",
              "N'importez, ne copiez et ne partagez que de la musique que vous avez le droit d'utiliser. Une mélodie, un arrangement ou des paroles d'autrui peuvent être protégés, même si vous les avez saisis vous-même.",
              "Importeer, kopieer of deel enkel muziek die je mag gebruiken. Een melodie, arrangement of songtekst van iemand anders kan beschermd zijn, ook als je ze zelf intypte."),
            T("The same goes for recordings: add only what you recorded yourself, what its maker allowed you to use, or what has a licence that allows it. Whoever can be heard in it has to agree.",
              "Il en va de même pour les enregistrements : n'ajoutez que ce que vous avez enregistré vous-même, ce que son auteur vous a permis d'utiliser ou ce dont la licence le permet. Les personnes qu'on y entend doivent être d'accord.",
              "Hetzelfde geldt voor opnames: voeg enkel toe wat je zelf opnam, wat je van de maker mag gebruiken, of wat een licentie heeft die het toelaat. Wie erin te horen is, moet akkoord gaan."),
            T("People you invite as an editor can change your song. Agree among yourselves who owns what you make together.",
              "Les personnes que vous invitez comme éditeurs peuvent modifier votre morceau. Convenez entre vous de qui détient ce que vous créez ensemble.",
              "Mensen die je als bewerker uitnodigt, kunnen je nummer wijzigen. Spreek onderling af van wie is wat jullie samen maken."),
            T("The instruments come from sound sets with their own licences, listed on the {credits} page. You may use them in the music you make, also commercially; some ask you to name their author.",
              "Les instruments proviennent de banques de sons qui ont leur propre licence, indiquées sur la page {credits}. Vous pouvez les utiliser dans la musique que vous créez, aussi à des fins commerciales ; certaines demandent de citer leur auteur.",
              "De instrumenten komen uit klankbibliotheken met een eigen licentie, vermeld op de pagina {credits}. Je mag ze gebruiken in de muziek die je maakt, ook commercieel; sommige vragen om de maker te vermelden."),
            T("Mintbeats is not a backup: export the songs you don't want to lose.",
              "Mintbeats n'est pas une sauvegarde : exportez les morceaux que vous ne voulez pas perdre.",
              "Mintbeats is geen back-up: exporteer de nummers die je niet kwijt wil."));

        if (facts.GalleryOpen)
        {
            w.H2(T("The gallery", "La galerie", "De galerij"));
            w.P(T("When you publish a song, you declare that you have the rights to do so, and you choose the licence under which others may use it. Anyone can report a song. A moderator who removes one tells its author why, and the author can object. Somebody who keeps publishing what they may not publish can lose access.",
                  "En publiant un morceau, vous déclarez en avoir le droit et vous choisissez la licence sous laquelle d'autres peuvent l'utiliser. Chacun peut signaler un morceau. Un modérateur qui en retire un en dit la raison à son auteur, qui peut s'y opposer. Qui continue à publier ce qu'il ne peut pas publier peut perdre l'accès.",
                  "Wanneer je een nummer publiceert, verklaar je dat je daar de rechten voor hebt, en kies je de licentie waaronder anderen het mogen gebruiken. Iedereen kan een nummer melden. Een moderator die er een verwijdert, zegt de auteur waarom, en de auteur kan bezwaar maken. Wie blijft publiceren wat niet mag, kan de toegang verliezen."));
        }

        w.H2(T("Acceptable use", "Utilisation acceptable", "Aanvaardbaar gebruik"));
        w.P(T("Do not attack or overload Mintbeats, do not get around its limits (for example with several accounts), do not invite people who don't want it, and do not put unlawful content in it. To report unlawful content, write to {mail}.",
              "N'attaquez pas et ne surchargez pas Mintbeats, ne contournez pas ses limites (par exemple avec plusieurs comptes), n'invitez pas de personnes qui ne le souhaitent pas et n'y placez pas de contenu illicite. Pour signaler un contenu illicite, écrivez à {mail}.",
              "Val Mintbeats niet aan en overbelast de dienst niet, omzeil de limieten niet (bijvoorbeeld met meerdere accounts), nodig geen mensen uit die dat niet willen en zet er geen onwettige inhoud in. Onwettige inhoud melden: schrijf naar {mail}."));

        w.H2(T("Limits and availability", "Limites et disponibilité", "Limieten en beschikbaarheid"));
        w.P(T("Mintbeats is free. An account may hold up to {songs} songs, {storage} of music and {audio} of recordings. While the server has no room, no recordings can be added. The operator may change these limits. The service may be interrupted for maintenance or otherwise, without notice.",
              "Mintbeats est gratuit. Un compte peut contenir jusqu'à {songs} morceaux, {storage} de musique et {audio} d'enregistrements. Tant que le serveur n'a pas de place, aucun enregistrement ne peut être ajouté. L'exploitant peut modifier ces limites. Le service peut être interrompu pour maintenance ou autrement, sans préavis.",
              "Mintbeats is gratis. Een account kan tot {songs} nummers, {storage} aan muziek en {audio} aan opnames bevatten. Zolang de server geen plaats heeft, kunnen er geen opnames bij. De uitbater kan deze limieten wijzigen. De dienst kan onderbroken worden voor onderhoud of anderszins, zonder aankondiging."));

        w.H2(T("No warranty, and liability", "Absence de garantie, et responsabilité", "Geen garantie, en aansprakelijkheid"));
        w.P(T("Mintbeats is provided as is, without any warranty. To the extent the law allows, the operator is not liable for indirect damage, lost profit or lost data from using the service. Nothing in these terms limits liability for intent or gross negligence, or where the law does not allow it.",
              "Mintbeats est fourni tel quel, sans aucune garantie. Dans la mesure permise par la loi, l'exploitant n'est pas responsable des dommages indirects, du manque à gagner ou de la perte de données résultant de l'utilisation du service. Rien dans ces conditions ne limite la responsabilité pour dol ou faute grave, ni là où la loi ne le permet pas.",
              "Mintbeats wordt aangeboden zoals het is, zonder enige garantie. Voor zover de wet het toelaat, is de uitbater niet aansprakelijk voor onrechtstreekse schade, gederfde winst of verloren gegevens door het gebruik van de dienst. Niets in deze voorwaarden beperkt de aansprakelijkheid voor opzet of grove fout, of waar de wet dat niet toelaat."));

        w.H2(T("Ending", "Fin", "Beëindiging"));
        w.P(T("You can delete your account at any time on {account}; that deletes all your songs too. An account that breaks these terms may be suspended or closed.",
              "Vous pouvez supprimer votre compte à tout moment sur {account} ; cela supprime aussi tous vos morceaux. Un compte qui enfreint ces conditions peut être suspendu ou fermé.",
              "Je kan je account altijd verwijderen op {account}; dat verwijdert ook al je nummers. Een account dat deze voorwaarden schendt, kan geschorst of gesloten worden."));

        w.H2(T("Changes, law and courts", "Modifications, droit et tribunaux", "Wijzigingen, recht en rechtbanken"));
        w.P(T("A change in substance gets a new version and effective date, shown at the top of this page. These terms are governed by Belgian law; disputes go to {court}, without prejudice to the mandatory protection consumers have where they live. How personal data is handled: the {privacy}.",
              "Une modification de fond reçoit une nouvelle version et une nouvelle date d'entrée en vigueur, indiquées en haut de cette page. Ces conditions sont régies par le droit belge ; les litiges relèvent de {court}, sans préjudice de la protection impérative dont bénéficient les consommateurs là où ils résident. Le traitement des données personnelles : la {privacy}.",
              "Een inhoudelijke wijziging krijgt een nieuwe versie en datum van inwerkingtreding, bovenaan deze pagina. Op deze voorwaarden is het Belgisch recht van toepassing; geschillen gaan naar {court}, onverminderd de dwingende bescherming die consumenten hebben waar ze wonen. Hoe persoonsgegevens behandeld worden: de {privacy}."));
        return w.End();
    }

    public static string RenderAbout(string language, SparkLegalOptions legal)
    {
        var w = Page(language, legal, T("About Mintbeats", "À propos de Mintbeats", "Over Mintbeats"))
            .Link("source", "https://github.com/MintPlayer/MintPlayer.Spark/tree/master/apps/Mintbeats", T("GitHub", "GitHub", "GitHub"));
        w.P(T("Mintbeats is a music studio in the browser: write notes on a staff, in a piano roll or as drum steps, choose an instrument for each track, and hear it, alone or together with others.",
              "Mintbeats est un studio de musique dans le navigateur : écrivez des notes sur une portée, dans un piano roll ou en pas de batterie, choisissez un instrument pour chaque piste et écoutez, seul ou avec d'autres.",
              "Mintbeats is een muziekstudio in de browser: schrijf noten op een notenbalk, in een pianorol of als drumstappen, kies per spoor een instrument en beluister het, alleen of samen met anderen."));
        w.P(T("It is operated by {who}; contact: {mail}.",
              "Il est exploité par {who} ; contact : {mail}.",
              "De dienst wordt uitgebaat door {who}; contact: {mail}."));
        w.P(T("The people who recorded the instruments, and the software Mintbeats makes its sound and staves with, are named on the {credits} page. The source code is on {source}.",
              "Les personnes qui ont enregistré les instruments, et les logiciels avec lesquels Mintbeats produit ses sons et ses portées, sont cités sur la page {credits}. Le code source est sur {source}.",
              "De mensen die de instrumenten opnamen, en de software waarmee Mintbeats klank en notenbalken maakt, staan op de pagina {credits}. De broncode staat op {source}."));
        return w.End();
    }
}

/// <summary><c>GET /privacy</c>: the privacy policy. Anonymous, no script.</summary>
internal sealed partial class PrivacyPageEndpoint : IGetEndpoint
{
    public static string Path => "/privacy";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;
    [Inject] private readonly IOptions<MintbeatsQuotas> quotas;
    [Inject] private readonly IConfiguration configuration;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MintbeatsLegalPages.Languages);
        var html = MintbeatsLegalPages.RenderPrivacy(language, legal.Value, MintbeatsLegalPages.FactsOf(quotas.Value, configuration));
        return Task.FromResult(SparkLegalPage.Result(httpContext, html));
    }
}

/// <summary><c>GET /terms</c>: the terms of use. Anonymous, no script.</summary>
internal sealed partial class TermsPageEndpoint : IGetEndpoint
{
    public static string Path => "/terms";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;
    [Inject] private readonly IOptions<MintbeatsQuotas> quotas;
    [Inject] private readonly IConfiguration configuration;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MintbeatsLegalPages.Languages);
        var html = MintbeatsLegalPages.RenderTerms(language, legal.Value, MintbeatsLegalPages.FactsOf(quotas.Value, configuration));
        return Task.FromResult(SparkLegalPage.Result(httpContext, html));
    }
}

/// <summary><c>GET /about</c>: what Mintbeats is, and who runs it. Anonymous, no script.</summary>
internal sealed partial class AboutPageEndpoint : IGetEndpoint
{
    public static string Path => "/about";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MintbeatsLegalPages.Languages);
        return Task.FromResult(SparkLegalPage.Result(httpContext, MintbeatsLegalPages.RenderAbout(language, legal.Value)));
    }
}
