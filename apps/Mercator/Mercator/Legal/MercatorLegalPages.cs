using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Legal;
using Mercator.Services;

namespace Mercator.Legal;

/// <summary>
/// Mercator's privacy policy, terms and About page (docs/mercator_PRD.md D26, §5.27): server pages in English, French and
/// Dutch, on Spark's <see cref="SparkLegalPage"/>. The texts describe what the code does; the operator's identity comes
/// from <c>Spark:Legal</c>.
/// </summary>
/// <remarks>
/// ⚠️ A draft written from the code for the owner to review, not legal advice. Raise <see cref="Version"/> and
/// <see cref="EffectiveDate"/> whenever a text changes in substance (sharing, will). The date must not lie before the
/// day the text goes live: an account made on or after it counts as having read it at sign-up, and gets no notice in the bell
/// (docs/mercator_leftovers_PRD.md D31). A few days ahead is safe; an account made in between only gets a notice it didn't need.
/// Version 3 names Stage 4's pictures, PDFs, fonts and pen tables (docs/mercator_annotation_plotting_PRD.md §11).
/// </remarks>
public static class MercatorLegalPages
{
    public const string Version = "3";
    public const string EffectiveDate = "2026-12-28";

    /// <summary>The pages' languages; the first is the default.</summary>
    public static readonly string[] Languages = ["en", "nl", "fr"];

    /// <summary>The external providers Mercator offers (D15), by configuration key, as the policy names them.</summary>
    private static readonly (string Key, string Name)[] Providers =
        [("MicrosoftAccount", "Microsoft"), ("GitHub", "GitHub"), ("Google", "Google")];

    /// <summary>What the pages state that is configuration: the sign-in providers offered, and the quotas.</summary>
    public sealed record Facts(IReadOnlyList<string> SignInProviders, int MaxDrawings, long MaxStorageBytes);

    /// <summary>
    /// The providers the app registers: as <c>AddExternalProviders</c>, a provider without
    /// <c>Spark:Auth:Providers:{Key}:ClientId</c> is not offered, so the policy does not name it.
    /// </summary>
    public static IReadOnlyList<string> ConfiguredSignInProviders(IConfiguration configuration) =>
        Providers.Where(p => !string.IsNullOrWhiteSpace(configuration[$"Spark:Auth:Providers:{p.Key}:ClientId"]))
                 .Select(p => p.Name).ToArray();

    private static TranslatedString T(string en, string fr, string nl) => TranslatedString.Create(en, fr, nl);

    private static SparkLegalPage Page(string language, SparkLegalOptions legal) => new SparkLegalPage(language, legal)
        .Link("app", "/", T("Mercator", "Mercator", "Mercator"))
        .Link("account", "/account", T("your account page", "la page de votre compte", "je accountpagina"))
        .Link("privacy", "/privacy", T("privacy policy", "politique de confidentialité", "privacyverklaring"))
        .Link("terms", "/terms", T("terms of use", "conditions d'utilisation", "gebruiksvoorwaarden"))
        .Link("about", "/about", T("about Mercator", "à propos de Mercator", "over Mercator"))
        .Link("licenses", "/licenses", T("open-source licences", "licences open source", "open-sourcelicenties"));

    /// <summary>The way back to the app and the four pages. Not named Nav: the writer's own <c>Nav(params …)</c> would win with no items.</summary>
    private static SparkLegalPage PageLinks(this SparkLegalPage page) => page.Nav(
        T("← {app}", "← {app}", "← {app}"),
        T("{privacy}", "{privacy}", "{privacy}"),
        T("{terms}", "{terms}", "{terms}"),
        T("{about}", "{about}", "{about}"),
        T("{licenses}", "{licenses}", "{licenses}"));

    /// <summary>"Microsoft, GitHub or Google"; none reads "an external sign-in provider".</summary>
    private static string ProviderList(IReadOnlyList<string> names, string language) => names.Count switch
    {
        0 => language switch { "nl" => "een externe aanmeldprovider", "fr" => "un fournisseur de connexion externe", _ => "an external sign-in provider" },
        1 => names[0],
        _ => string.Join(", ", names.Take(names.Count - 1)) + language switch { "nl" => " of ", "fr" => " ou ", _ => " or " } + names[^1],
    };

    public static string RenderPrivacy(string language, SparkLegalOptions legal, Facts facts)
    {
        var w = Page(language, legal).Value("providers", ProviderList(facts.SignInProviders, language));
        w.Begin(T("Privacy policy", "Politique de confidentialité", "Privacyverklaring"), "Mercator", Version, EffectiveDate).PageLinks();

        w.H2(T("Who is responsible", "Qui est responsable", "Wie is verantwoordelijk"));
        w.P(T("Mercator (CAD for land surveyors, in the browser) is operated by {who}. The operator is the controller of your account data described below. Questions and requests: {mail}.",
              "Mercator (la DAO pour géomètres, dans le navigateur) est exploité par {who}. L'exploitant est responsable du traitement des données de votre compte décrites ci-dessous. Questions et demandes : {mail}.",
              "Mercator (CAD voor landmeters, in de browser) wordt uitgebaat door {who}. De uitbater is verwerkingsverantwoordelijke voor de gegevens van je account hieronder. Vragen en verzoeken: {mail}."));

        w.H2(T("What is stored, and for how long", "Ce qui est conservé, et combien de temps", "Wat er bewaard wordt, en hoe lang"));
        w.List(
            T("Your account: your user name, your e-mail address, your password as a salted hash (never the password itself), and, when you sign in with {providers}, that provider's identifier for your account. A passkey you add is stored as its public key only. Kept until you delete your account.",
              "Votre compte : votre nom d'utilisateur, votre adresse e-mail, votre mot de passe sous forme d'empreinte salée (jamais le mot de passe lui-même) et, si vous vous connectez avec {providers}, l'identifiant de votre compte chez ce fournisseur. Une clé d'accès (passkey) que vous ajoutez est conservée sous forme de clé publique uniquement. Conservé jusqu'à la suppression de votre compte.",
              "Je account: je gebruikersnaam, je e-mailadres, je wachtwoord als gezouten hash (nooit het wachtwoord zelf) en, wanneer je aanmeldt met {providers}, de identificatie van je account bij die provider. Een passkey die je toevoegt, wordt enkel als publieke sleutel bewaard. Bewaard tot je je account verwijdert."),
            T("Your drawings: the DWG, DXF or Pythagoras files you upload, converted into the drawing's tables, entities and overview images, with each drawing's name, coordinate system and dates. A Pythagoras symbol library you upload becomes drawings of its own, with styles. Of a survey file (.job or JobXML) your browser sends only the points. The snapshots you take of a drawing (named copies you can go back to) are part of it. Kept until you delete the drawing or your account. The drawing file itself (DWG, DXF or Pythagoras) is not kept.",
              "Vos dessins : les fichiers DWG, DXF ou Pythagoras que vous importez, convertis en tables, entités et images d'aperçu du dessin, avec le nom, le système de coordonnées et les dates de chaque dessin. Une bibliothèque de symboles Pythagoras que vous importez devient des dessins à part, avec des styles. D'un fichier de levé (.job ou JobXML), votre navigateur n'envoie que les points. Les instantanés que vous prenez d'un dessin (des copies nommées auxquelles vous pouvez revenir) en font partie. Conservés jusqu'à la suppression du dessin ou de votre compte. Le fichier de dessin lui-même (DWG, DXF ou Pythagoras) n'est pas conservé.",
              "Je tekeningen: de DWG-, DXF- of Pythagoras-bestanden die je uploadt, omgezet in de tabellen, entiteiten en overzichtsbeelden van de tekening, met de naam, het coördinatenstelsel en de datums van elke tekening. Een Pythagoras-symbolenbibliotheek die je uploadt, wordt tekeningen op zich, met stijlen. Van een opmetingsbestand (.job of JobXML) verstuurt je browser alleen de punten. De momentopnames die je van een tekening neemt (benoemde kopieën waarnaar je kan terugkeren) horen erbij. Bewaard tot je de tekening of je account verwijdert. Het tekeningbestand zelf (DWG, DXF of Pythagoras) wordt niet bewaard."),
            T("The pictures and PDFs you place in a drawing: the files exactly as you sent them, with their names. A photo can hold the place and time it was taken; Mercator does not remove or use that. Of a large scan the server also makes small pictures (tiles) to show it quickly; they are deleted when the drawing has not been opened for 30 days, and made again when needed. Kept until you delete the file, the drawing or your account.",
              "Les images et les PDF que vous placez dans un dessin : les fichiers exactement tels que vous les avez envoyés, avec leur nom. Une photo peut contenir le lieu et l'heure de la prise de vue ; Mercator ne les supprime pas et ne les utilise pas. D'un grand scan, le serveur fait aussi de petites images (tuiles) pour l'afficher rapidement ; elles sont supprimées quand le dessin n'a pas été ouvert pendant 30 jours, et refaites au besoin. Conservés jusqu'à la suppression du fichier, du dessin ou de votre compte.",
              "De afbeeldingen en pdf's die je in een tekening plaatst: de bestanden precies zoals je ze verstuurde, met hun naam. Een foto kan de plaats en het tijdstip van de opname bevatten; Mercator verwijdert of gebruikt die niet. Van een grote scan maakt de server ook kleine beelden (tegels) om hem snel te tonen; die worden verwijderd wanneer de tekening 30 dagen niet geopend werd, en opnieuw gemaakt wanneer het nodig is. Bewaard tot je het bestand, de tekening of je account verwijdert."),
            T("Your fonts and pen tables: the font files (TrueType, OpenType, SHX) and pen tables (CTB, STB) you add to your account, with their names. Only you can use them. Kept until you delete them or your account.",
              "Vos polices et tables de plumes : les fichiers de police (TrueType, OpenType, SHX) et les tables de plumes (CTB, STB) que vous ajoutez à votre compte, avec leur nom. Vous seul pouvez les utiliser. Conservés jusqu'à leur suppression ou celle de votre compte.",
              "Je lettertypes en pentabellen: de lettertypebestanden (TrueType, OpenType, SHX) en pentabellen (CTB, STB) die je aan je account toevoegt, met hun naam. Alleen jij kan ze gebruiken. Bewaard tot je ze verwijdert, of je account."),
            T("Your folders: the names of the folders you file your drawings in, and which folder is in which. Kept until you delete the folder or your account.",
              "Vos dossiers : les noms des dossiers dans lesquels vous classez vos dessins, et quel dossier se trouve dans quel autre. Conservés jusqu'à la suppression du dossier ou de votre compte.",
              "Je mappen: de namen van de mappen waarin je je tekeningen ordent, en welke map in welke zit. Bewaard tot je de map of je account verwijdert."),
            T("Your code libraries: the lists of survey codes that you import or copy, with each code's text, colour, line style and symbol, and the words that go with them. Kept until you delete the library or your account.",
              "Vos bibliothèques de codes : les listes de codes de levé que vous importez ou copiez, avec le texte, la couleur, le style de ligne et le symbole de chaque code, et les mots qui les accompagnent. Conservées jusqu'à la suppression de la bibliothèque ou de votre compte.",
              "Je codebibliotheken: de lijsten met opmetingscodes die je importeert of kopieert, met de tekst, kleur, lijnstijl en het symbool van elke code, en de woorden die erbij horen. Bewaard tot je de bibliotheek of je account verwijdert."),
            T("Your settings: your keyboard shortcuts, the tool windows you arranged, the units for lengths and angles, how line weights are shown, and whether lines are linked by default. Kept until you delete your account.",
              "Vos réglages : vos raccourcis clavier, les fenêtres d'outils que vous avez organisées, les unités de longueur et d'angle, la manière dont les épaisseurs de ligne s'affichent et si les lignes sont liées par défaut. Conservés jusqu'à la suppression de votre compte.",
              "Je instellingen: je sneltoetsen, de gereedschapsvensters die je schikte, de eenheden voor lengtes en hoeken, hoe lijndiktes getoond worden en of lijnen standaard gekoppeld zijn. Bewaard tot je je account verwijdert."),
            T("Notices in the bell: when the terms or this policy change, a short message for your account, removed after 90 days, and a note of which version you were told about, kept until you delete your account.",
              "Les notifications de la cloche : quand les conditions ou cette politique changent, un court message pour votre compte, supprimé après 90 jours, et une note de la version dont on vous a informé, conservée jusqu'à la suppression de votre compte.",
              "Meldingen in de bel: wanneer de voorwaarden of deze verklaring wijzigen, een kort bericht voor je account, na 90 dagen verwijderd, en een notitie over welke versie je te zien kreeg, bewaard tot je je account verwijdert."),
            T("An import in progress: the pieces your browser has sent so far. Removed when the import ends, and at the latest a day after it stops.",
              "Une importation en cours : les morceaux déjà envoyés par votre navigateur. Supprimés à la fin de l'importation, et au plus tard un jour après son arrêt.",
              "Een import die bezig is: de stukken die je browser al verstuurde. Verwijderd wanneer de import eindigt, en ten laatste een dag nadat hij stopt."),
            T("A file you report because it didn't open right, only when you tick that you agree: the file itself, its name, what you wrote and what went wrong. Only the administrator sees it, only to find the problem and fix Mercator, and it is deleted 30 days after you sent it (at the latest a day and a half later). The basis is your consent (GDPR art. 6(1)(a)); write to {mail} to withdraw it sooner.",
              "Un fichier que vous signalez parce qu'il ne s'est pas bien ouvert, uniquement si vous cochez votre accord : le fichier lui-même, son nom, ce que vous avez écrit et ce qui n'a pas fonctionné. Seul l'administrateur le voit, uniquement pour trouver le problème et corriger Mercator, et il est supprimé 30 jours après l'envoi (au plus tard un jour et demi plus tard). La base est votre consentement (RGPD art. 6(1)(a)) ; écrivez à {mail} pour le retirer plus tôt.",
              "Een bestand dat je meldt omdat het niet goed opende, enkel wanneer je aanvinkt dat je akkoord gaat: het bestand zelf, de naam, wat je schreef en wat er misliep. Enkel de beheerder ziet het, enkel om het probleem te vinden en Mercator te verbeteren, en het wordt 30 dagen na het versturen verwijderd (ten laatste anderhalve dag later). De grondslag is je toestemming (AVG art. 6(1)(a)); schrijf naar {mail} om ze eerder in te trekken."));
        w.P(T("Why: your account and your drawings are the service you asked for (GDPR art. 6(1)(b)). Nothing is sold, used for advertising or analysed for any other purpose.",
              "Pourquoi : votre compte et vos dessins sont le service que vous avez demandé (RGPD art. 6(1)(b)). Rien n'est vendu, utilisé pour de la publicité ou analysé à d'autres fins.",
              "Waarom: je account en je tekeningen zijn de dienst waar je om vroeg (AVG art. 6(1)(b)). Niets wordt verkocht, voor reclame gebruikt of voor een ander doel geanalyseerd."));

        w.H2(T("Personal data in your drawings", "Données personnelles dans vos dessins", "Persoonsgegevens in je tekeningen"));
        w.P(T("A survey drawing can hold personal data of others, such as the names of parcel owners. You decide what you upload, and you need a lawful basis for it. Mercator stores and shows that data only to you, on your behalf: it is not shared, searched across accounts or used for anything else.",
              "Un plan de géomètre peut contenir des données personnelles de tiers, comme les noms de propriétaires de parcelles. Vous décidez de ce que vous importez, et il vous faut une base légale pour le faire. Mercator conserve et affiche ces données uniquement pour vous, en votre nom : elles ne sont ni partagées, ni recherchées d'un compte à l'autre, ni utilisées à d'autres fins.",
              "Een opmetingsplan kan persoonsgegevens van anderen bevatten, zoals de namen van perceeleigenaars. Jij beslist wat je uploadt, en je hebt er een rechtsgrond voor nodig. Mercator bewaart en toont die gegevens enkel aan jou, in jouw opdracht: ze worden niet gedeeld, niet over accounts heen doorzocht en voor niets anders gebruikt."));

        w.H2(T("Who else receives data", "Qui reçoit encore des données", "Wie nog gegevens ontvangt"));
        w.List(
            T("The sign-in provider you choose ({providers}) learns that you signed in to Mercator.",
              "Le fournisseur de connexion que vous choisissez ({providers}) apprend que vous vous êtes connecté à Mercator.",
              "De aanmeldprovider die je kiest ({providers}) weet dat je aanmeldde bij Mercator."),
            T("The server and the e-mail it sends (to confirm your address or reset your password) are hosted by {host}.",
              "Le serveur et les e-mails qu'il envoie (pour confirmer votre adresse ou réinitialiser votre mot de passe) sont hébergés par {host}.",
              "De server en de e-mails die hij verstuurt (om je adres te bevestigen of je wachtwoord te herstellen) worden gehost door {host}."),
            T("Your IP address is used, in memory only, to limit how many requests one address may send.",
              "Votre adresse IP est utilisée, en mémoire uniquement, pour limiter le nombre de requêtes qu'une adresse peut envoyer.",
              "Je IP-adres wordt, enkel in het geheugen, gebruikt om te beperken hoeveel verzoeken één adres mag sturen."));

        w.H2(T("Cookies and your browser's storage", "Cookies et stockage de votre navigateur", "Cookies en de opslag van je browser"));
        w.P(T("Mercator sets only what it needs to work: the sign-in cookie (.SparkAuth.Mercator), antiforgery cookies that protect your actions against other sites, short-lived cookies during an external sign-in, and preferences (spark-lang for the language, spark-timezone for your time zone). In its local storage, on your device only, your browser also keeps your drafting aids, how the sketches of a drawing are arranged, how symbols are sized, the author and the surveyor's number you fill in on a parcel file, the symbols you used recently, the library updates you put off, each drawing's plot settings and the style drawing you last saved a sheet template in. To open drawings quickly, your browser keeps parts of the drawings you opened (up to 1 GB, the oldest go first) and a hash of the account they belong to, never its name, and it keeps the shapes you copied, so you can paste them in another drawing; when you sign out or another account signs in, these are deleted. No analytics, advertising or tracking cookies, and no third-party scripts.",
              "Mercator ne dépose que ce qu'il lui faut pour fonctionner : le cookie de connexion (.SparkAuth.Mercator), des cookies anti-falsification qui protègent vos actions contre d'autres sites, des cookies de courte durée pendant une connexion externe, et des préférences (spark-lang pour la langue, spark-timezone pour votre fuseau horaire). Dans son stockage local, sur votre appareil uniquement, votre navigateur garde aussi vos aides au dessin, la disposition des croquis d'un dessin, la taille des symboles, l'auteur et le numéro du géomètre que vous indiquez sur un fichier parcellaire, les symboles utilisés récemment, les mises à jour de bibliothèque que vous avez reportées, les réglages d'impression de chaque dessin et le dessin de styles dans lequel vous avez enregistré un modèle de feuille en dernier. Pour ouvrir les dessins rapidement, votre navigateur garde des parties des dessins que vous avez ouverts (jusqu'à 1 Go, les plus anciennes partent en premier) et une empreinte du compte auquel elles appartiennent, jamais son nom, et il garde les formes que vous avez copiées, pour que vous puissiez les coller dans un autre dessin ; tout cela est supprimé quand vous vous déconnectez ou qu'un autre compte se connecte. Aucun cookie d'analyse, de publicité ou de suivi, et aucun script de tiers.",
              "Mercator zet enkel wat nodig is om te werken: de aanmeldcookie (.SparkAuth.Mercator), antiforgerycookies die je acties beschermen tegen andere sites, kortlevende cookies tijdens een externe aanmelding, en voorkeuren (spark-lang voor de taal, spark-timezone voor je tijdzone). In zijn lokale opslag, enkel op je toestel, bewaart je browser ook je tekenhulpen, hoe de schetsen van een tekening geschikt staan, hoe groot symbolen getoond worden, de auteur en het nummer van de landmeter die je op een perceelbestand invult, de symbolen die je onlangs gebruikte, de bibliotheekupdates die je uitstelde, de plotinstellingen van elke tekening en de stijltekening waarin je het laatst een bladsjabloon bewaarde. Om tekeningen snel te openen, bewaart je browser delen van de tekeningen die je opende (tot 1 GB, de oudste gaan eerst) en een hash van het account waartoe ze behoren, nooit de naam, en hij bewaart de vormen die je kopieerde, zodat je ze in een andere tekening kan plakken; dat alles wordt gewist wanneer je afmeldt of een ander account aanmeldt. Geen analyse-, reclame- of trackingcookies, en geen scripts van derden."));

        w.H2(T("Your rights", "Vos droits", "Je rechten"));
        w.P(T("You may ask for access to, correction, erasure, restriction or a copy of your data, and object to its processing. On {account}, \"Download my data\" exports your account, the list of your drawings and folders, the list of the files in your drawings, the list of your fonts and pen tables, your code libraries, your settings and the list of your error reports, and \"Delete account\" erases your account together with all your drawings, their files, and your fonts and pen tables. For anything else, write to {mail}. You may also complain to the Belgian Data Protection Authority (https://www.dataprotectionauthority.be).",
              "Vous pouvez demander l'accès à vos données, leur rectification, leur effacement, la limitation de leur traitement ou une copie, et vous opposer à leur traitement. Sur {account}, « Télécharger mes données » exporte votre compte, la liste de vos dessins et dossiers, la liste des fichiers de vos dessins, la liste de vos polices et tables de plumes, vos bibliothèques de codes, vos réglages et la liste de vos rapports d'erreur, et « Supprimer le compte » efface votre compte avec tous vos dessins, leurs fichiers et vos polices et tables de plumes. Pour toute autre demande, écrivez à {mail}. Vous pouvez aussi introduire une plainte auprès de l'Autorité de protection des données (https://www.autoriteprotectiondonnees.be).",
              "Je kan inzage, verbetering, wissing, beperking of een kopie van je gegevens vragen, en bezwaar maken tegen de verwerking. Op {account} exporteert \"Mijn gegevens downloaden\" je account, de lijst van je tekeningen en mappen, de lijst van de bestanden in je tekeningen, de lijst van je lettertypes en pentabellen, je codebibliotheken, je instellingen en de lijst van je foutmeldingen, en wist \"Account verwijderen\" je account samen met al je tekeningen, hun bestanden, en je lettertypes en pentabellen. Voor al de rest: schrijf naar {mail}. Je kan ook klacht indienen bij de Gegevensbeschermingsautoriteit (https://www.gegevensbeschermingsautoriteit.be)."));

        w.H2(T("Changes", "Modifications", "Wijzigingen"));
        w.P(T("The version and effective date are at the top. A change in substance gets a new version, announced in the notification bell of the app. See also the {terms}.",
              "La version et la date d'entrée en vigueur figurent en haut. Une modification de fond reçoit une nouvelle version, annoncée dans la cloche de notifications de l'application. Voir aussi les {terms}.",
              "De versie en de datum van inwerkingtreding staan bovenaan. Een inhoudelijke wijziging krijgt een nieuwe versie, aangekondigd in de meldingsbel van de app. Zie ook de {terms}."));
        return w.End();
    }

    public static string RenderTerms(string language, SparkLegalOptions legal, Facts facts)
    {
        var w = Page(language, legal)
            .Value("drawings", facts.MaxDrawings.ToString(System.Globalization.CultureInfo.InvariantCulture))
            .Value("storage", $"{facts.MaxStorageBytes / (1024 * 1024)} MB");
        w.Begin(T("Terms of use", "Conditions d'utilisation", "Gebruiksvoorwaarden"), "Mercator", Version, EffectiveDate).PageLinks();

        w.H2(T("The service", "Le service", "De dienst"));
        w.P(T("Mercator opens DWG, DXF and Pythagoras drawings and survey files (.job and JobXML) in the browser, and draws, edits and measures in them, for land surveyors. It is operated by {who}; contact: {mail}. By signing in you accept these terms.",
              "Mercator ouvre dans le navigateur des dessins DWG, DXF et Pythagoras et des fichiers de levé (.job et JobXML), et permet d'y dessiner, de les modifier et d'y mesurer, pour les géomètres. Il est exploité par {who} ; contact : {mail}. En vous connectant, vous acceptez ces conditions.",
              "Mercator opent DWG-, DXF- en Pythagoras-tekeningen en opmetingsbestanden (.job en JobXML) in de browser, en tekent, bewerkt en meet erin, voor landmeters. De dienst wordt uitgebaat door {who}; contact: {mail}. Door aan te melden aanvaard je deze voorwaarden."));

        w.H2(T("Your drawings", "Vos dessins", "Je tekeningen"));
        w.List(
            T("Your drawings stay yours. The operator only stores, converts and shows them to you, which is what the service needs.",
              "Vos dessins restent les vôtres. L'exploitant se limite à les conserver, les convertir et vous les montrer, ce dont le service a besoin.",
              "Je tekeningen blijven van jou. De uitbater bewaart, zet om en toont ze enkel aan jou, wat de dienst nodig heeft."),
            T("Upload only files you are entitled to use. When they hold personal data of others, you need a lawful basis for it (see the {privacy}).",
              "N'importez que des fichiers que vous avez le droit d'utiliser. S'ils contiennent des données personnelles de tiers, il vous faut une base légale (voir la {privacy}).",
              "Upload enkel bestanden die je mag gebruiken. Bevatten ze persoonsgegevens van anderen, dan heb je er een rechtsgrond voor nodig (zie de {privacy})."),
            T("Only add fonts, pictures and PDFs that you may use this way. A font's licence must allow it to be embedded in the PDFs you make.",
              "N'ajoutez que des polices, des images et des PDF que vous pouvez utiliser ainsi. La licence d'une police doit permettre son intégration dans les PDF que vous créez.",
              "Voeg enkel lettertypes, afbeeldingen en pdf's toe die je zo mag gebruiken. De licentie van een lettertype moet toelaten dat het wordt ingesloten in de pdf's die je maakt."),
            T("Mercator is not a backup: keep your original files.",
              "Mercator n'est pas une sauvegarde : gardez vos fichiers d'origine.",
              "Mercator is geen back-up: bewaar je oorspronkelijke bestanden."));

        w.H2(T("Acceptable use", "Utilisation acceptable", "Aanvaardbaar gebruik"));
        w.P(T("Do not attack or overload Mercator, do not try to get around its quotas or limits (for example with several accounts), and do not put unlawful content in it.",
              "N'attaquez pas et ne surchargez pas Mercator, n'essayez pas de contourner ses quotas ou limites (par exemple avec plusieurs comptes) et n'y placez pas de contenu illicite.",
              "Val Mercator niet aan en overbelast de dienst niet, probeer de quota of limieten niet te omzeilen (bijvoorbeeld met meerdere accounts) en zet er geen onwettige inhoud in."));

        w.H2(T("Quotas and availability", "Quotas et disponibilité", "Quota en beschikbaarheid"));
        w.P(T("An account may hold up to {drawings} drawings and {storage} of data (the drawings, their snapshots, their pictures and PDFs, and your fonts and pen tables together), and a limited number of folders, code libraries, snapshots and error reports. The administrator sets these quotas and may change them. The service may be interrupted for maintenance or otherwise, without notice.",
              "Un compte peut contenir jusqu'à {drawings} dessins et {storage} de données (les dessins, leurs instantanés, leurs images et PDF, et vos polices et tables de plumes ensemble), ainsi qu'un nombre limité de dossiers, de bibliothèques de codes, d'instantanés et de rapports d'erreur. L'administrateur fixe ces quotas et peut les modifier. Le service peut être interrompu pour maintenance ou autrement, sans préavis.",
              "Een account kan tot {drawings} tekeningen en {storage} aan gegevens bevatten (de tekeningen, hun momentopnames, hun afbeeldingen en pdf's, en je lettertypes en pentabellen samen), en een beperkt aantal mappen, codebibliotheken, momentopnames en foutmeldingen. De beheerder bepaalt deze quota en kan ze wijzigen. De dienst kan onderbroken worden voor onderhoud of anderszins, zonder aankondiging."));

        w.H2(T("Accuracy", "Exactitude", "Nauwkeurigheid"));
        w.P(T("Mercator computes coordinates, measurements and conversions between coordinate systems automatically, and a drawing may look or measure differently than in the program that wrote it. Results can be wrong or incomplete. Check every value that a plan, a boundary, a deed or another decision rests on against your own measurements and the authoritative sources. Mercator's results are not professional advice and do not replace a surveyor's own verification.",
              "Mercator calcule automatiquement des coordonnées, des mesures et des conversions entre systèmes de coordonnées, et un dessin peut s'afficher ou se mesurer autrement que dans le logiciel qui l'a écrit. Les résultats peuvent être faux ou incomplets. Vérifiez toute valeur sur laquelle repose un plan, une limite, un acte ou une autre décision, à l'aide de vos propres mesures et des sources faisant autorité. Les résultats de Mercator ne constituent pas un avis professionnel et ne remplacent pas la vérification propre du géomètre.",
              "Mercator berekent coördinaten, metingen en omzettingen tussen coördinatenstelsels automatisch, en een tekening kan er anders uitzien of anders meten dan in het programma dat ze schreef. Resultaten kunnen fout of onvolledig zijn. Controleer elke waarde waarop een plan, een grens, een akte of een andere beslissing steunt aan de hand van je eigen metingen en de gezaghebbende bronnen. De resultaten van Mercator zijn geen professioneel advies en vervangen de eigen controle van de landmeter niet."));

        w.H2(T("No warranty, and liability", "Absence de garantie, et responsabilité", "Geen garantie, en aansprakelijkheid"));
        w.P(T("Mercator is provided as is, without any warranty. To the extent the law allows, the operator is not liable for indirect damage, lost profit or lost data from using the service or its results. Nothing in these terms limits liability for intent or gross negligence, or where the law does not allow it.",
              "Mercator est fourni tel quel, sans aucune garantie. Dans la mesure permise par la loi, l'exploitant n'est pas responsable des dommages indirects, du manque à gagner ou de la perte de données résultant de l'utilisation du service ou de ses résultats. Rien dans ces conditions ne limite la responsabilité pour dol ou faute grave, ni là où la loi ne le permet pas.",
              "Mercator wordt aangeboden zoals hij is, zonder enige garantie. Voor zover de wet het toelaat, is de uitbater niet aansprakelijk voor onrechtstreekse schade, gederfde winst of verloren gegevens door het gebruik van de dienst of zijn resultaten. Niets in deze voorwaarden beperkt de aansprakelijkheid voor opzet of grove fout, of waar de wet dat niet toelaat."));

        w.H2(T("Ending", "Fin", "Beëindiging"));
        w.P(T("You can delete your account at any time on {account}; that deletes all your drawings too. An account that breaks these terms may be suspended or closed.",
              "Vous pouvez supprimer votre compte à tout moment sur {account} ; cela supprime aussi tous vos dessins. Un compte qui enfreint ces conditions peut être suspendu ou fermé.",
              "Je kan je account altijd verwijderen op {account}; dat verwijdert ook al je tekeningen. Een account dat deze voorwaarden schendt, kan geschorst of gesloten worden."));

        w.H2(T("Changes, law and courts", "Modifications, droit et tribunaux", "Wijzigingen, recht en rechtbanken"));
        w.P(T("A change in substance gets a new version and effective date, announced in the notification bell of the app. These terms are governed by Belgian law; disputes go to {court}, without prejudice to the mandatory protection consumers have where they live. How personal data is handled: the {privacy}.",
              "Une modification de fond reçoit une nouvelle version et une nouvelle date d'entrée en vigueur, annoncées dans la cloche de notifications de l'application. Ces conditions sont régies par le droit belge ; les litiges relèvent de {court}, sans préjudice de la protection impérative dont bénéficient les consommateurs là où ils résident. Le traitement des données personnelles : la {privacy}.",
              "Een inhoudelijke wijziging krijgt een nieuwe versie en datum van inwerkingtreding, aangekondigd in de meldingsbel van de app. Op deze voorwaarden is het Belgisch recht van toepassing; geschillen gaan naar {court}, onverminderd de dwingende bescherming die consumenten hebben waar ze wonen. Hoe persoonsgegevens behandeld worden: de {privacy}."));
        return w.End();
    }

    public static string RenderAbout(string language, SparkLegalOptions legal)
    {
        var w = Page(language, legal);
        w.Begin(T("About Mercator", "À propos de Mercator", "Over Mercator"), "Mercator", Version, EffectiveDate).PageLinks();

        w.P(T("Mercator is CAD for land surveyors, in the browser. It is operated by {who}; contact: {mail}.",
              "Mercator est la DAO pour géomètres, dans le navigateur. Il est exploité par {who} ; contact : {mail}.",
              "Mercator is CAD voor landmeters, in de browser. De dienst wordt uitgebaat door {who}; contact: {mail}."));

        w.P(T("The data, fonts and open-source software Mercator is built on are credited on the {licenses} page.",
              "Les données, polices et logiciels libres sur lesquels Mercator repose sont mentionnés sur la page {licenses}.",
              "De gegevens, lettertypen en opensourcesoftware waarop Mercator gebouwd is, staan vermeld op de pagina {licenses}."));

        // docs/mercator_pcb_PRD.md D8: KiCad's pack is labelled CC-BY-SA 4.0 "in About and on each part".
        w.P(T("Its built-in PCB parts are converted from KiCad's libraries, under CC-BY-SA 4.0 with the KiCad Libraries Exception, and from LibrePCB's, under CC0 1.0. The {licenses} page credits each library.",
              "Ses composants PCB intégrés sont convertis des bibliothèques de KiCad, sous CC-BY-SA 4.0 avec l'exception des bibliothèques KiCad, et de celles de LibrePCB, sous CC0 1.0. La page {licenses} mentionne chaque bibliothèque.",
              "De ingebouwde PCB-onderdelen zijn omgezet uit de bibliotheken van KiCad, onder CC-BY-SA 4.0 met de KiCad-bibliotheekuitzondering, en uit die van LibrePCB, onder CC0 1.0. De pagina {licenses} vermeldt elke bibliotheek."));
        return w.End();
    }

    /// <summary>
    /// The built-in PCB part libraries, for the licences page (PCB PRD D8, §5.4 L8): one line per upstream repository and version,
    /// since KiCad's 356 libraries come from two repositories and LibrePCB's 39 each from its own.
    /// </summary>
    internal static IEnumerable<SparkLicensedPackage> PcbPackages(IEnumerable<PcbPackIndex.PackFile> files)
    {
        var list = files.ToList();
        var libraries = list
            .GroupBy(f => (f.Source, f.Url, f.Version, f.Licence))
            .OrderBy(g => g.Key.Source, StringComparer.Ordinal)
            .ThenBy(g => g.Key.Url, StringComparer.Ordinal)
            .Select(g =>
            {
                var name = g.Count() == 1 ? g.First().Library : g.Key.Url.TrimEnd('/').Split('/')[^1];
                var source = g.Key.Source switch { "kicad" => "KiCad", "librepcb" => "LibrePCB", var other => other };
                return (g.Key.Source, Package: new SparkLicensedPackage($"{source} · {name}", g.Key.Version, g.Key.Licence, null, null, g.Key.Url, null));
            })
            .ToList();
        // KiCad's 3D models (followups #876) come from a repository of their own, at the tag the footprints are pinned to and under
        // the same licence; LibrePCB's are inside its libraries' archives, credited above.
        var kicad = list.FirstOrDefault(f => f.Source == "kicad");
        var models = kicad is null
            ? []
            : new[] { (Source: "kicad", Package: new SparkLicensedPackage("KiCad · kicad-packages3D", kicad.Version, kicad.Licence, null, null, "https://gitlab.com/kicad/libraries/kicad-packages3D", null)) };
        return libraries.Where(l => l.Source == "kicad")
            .Concat(models)
            .Concat(libraries.Where(l => l.Source != "kicad"))
            .Select(l => l.Package);
    }

    /// <summary>
    /// The open-source licences page (§5.54): the app's own credits (data and fonts), then the server's NuGet packages and
    /// the browser's npm packages. A <c>null</c> list is "none came with this build" (a development build).
    /// </summary>
    public static string RenderLicenses(
        string language,
        SparkLegalOptions legal,
        IReadOnlyList<SparkLicensedPackage>? serverPackages,
        IReadOnlyList<SparkLicensedPackage>? browserPackages,
        IReadOnlyList<PcbPackIndex.PackFile>? pcbPacks = null)
    {
        var w = Page(language, legal)
            .Link("cc-by", "https://creativecommons.org/licenses/by/4.0/", T("CC BY 4.0", "CC BY 4.0", "CC BY 4.0"))
            .Link("proj-data", "https://cdn.proj.org/", T("PROJ-data", "PROJ-data", "PROJ-data"))
            .Link("cc-by-sa", "https://creativecommons.org/licenses/by-sa/4.0/", T("CC BY-SA 4.0", "CC BY-SA 4.0", "CC BY-SA 4.0"))
            .Link("kicad-exception", "https://www.kicad.org/libraries/license/", T("KiCad Libraries Exception", "exception des bibliothèques KiCad", "KiCad-bibliotheekuitzondering"))
            .Link("cc0", "https://creativecommons.org/publicdomain/zero/1.0/", T("CC0 1.0", "CC0 1.0", "CC0 1.0"));
        w.Begin(T("Open-source licences", "Licences open source", "Open-sourcelicenties"), "Mercator", Version, EffectiveDate).PageLinks();

        w.H2(T("Data", "Données", "Gegevens"));
        w.P(T("Conversions between Lambert 72 and ETRS89 (and Lambert 2008) use NGI's grid be_ign_bd72lb72_etrs89lb08: © 2014-2016 Nicolas SIMON, NGI, licensed under {cc-by}, obtained unchanged from {proj-data}.",
              "Les conversions entre Lambert 72 et ETRS89 (et Lambert 2008) utilisent la grille be_ign_bd72lb72_etrs89lb08 de l'IGN : © 2014-2016 Nicolas SIMON, IGN, sous licence {cc-by}, obtenue sans modification de {proj-data}.",
              "Omzettingen tussen Lambert 72 en ETRS89 (en Lambert 2008) gebruiken het grid be_ign_bd72lb72_etrs89lb08 van het NGI: © 2014-2016 Nicolas SIMON, NGI, onder licentie {cc-by}, ongewijzigd verkregen van {proj-data}."));
        w.P(T("Heights above the ellipsoid of a GPS job are converted to Ostend heights with the Belgian hybrid quasi-geoid hBG18 (be_ign_hBG18): C. Slobbe, R. Klees, H.H. Farahani, L. Huisman, B. Alberts, P. Voet, F. De Doncker (2018), GFZ Data Services, doi 10.5880/isg.2018.003, published by NGI, licensed under {cc-by}, obtained unchanged from {proj-data}.",
              "Les hauteurs au-dessus de l'ellipsoïde d'un job GPS sont converties en altitudes d'Ostende avec le quasi-géoïde hybride belge hBG18 (be_ign_hBG18) : C. Slobbe, R. Klees, H.H. Farahani, L. Huisman, B. Alberts, P. Voet, F. De Doncker (2018), GFZ Data Services, doi 10.5880/isg.2018.003, publié par l'IGN, sous licence {cc-by}, obtenu sans modification de {proj-data}.",
              "Hoogten boven de ellipsoïde van een GPS-job worden omgezet naar Oostendse hoogten met de Belgische hybride quasi-geoïde hBG18 (be_ign_hBG18): C. Slobbe, R. Klees, H.H. Farahani, L. Huisman, B. Alberts, P. Voet, F. De Doncker (2018), GFZ Data Services, doi 10.5880/isg.2018.003, uitgegeven door het NGI, onder licentie {cc-by}, ongewijzigd verkregen van {proj-data}."));

        // PCB PRD D8, §5.4 L8: the attribution of the built-in part libraries, read from the server's index of the packs. A build
        // without the packs (development before `Mercator.Pcb.Packs:packs`) has none to credit.
        if (pcbPacks is { Count: > 0 })
        {
            w.H2(T("PCB part libraries", "Bibliothèques de composants PCB", "PCB-onderdelenbibliotheken"), "pcb-libraries");
            w.P(T("Mercator's built-in PCB parts are converted from these libraries. KiCad's are licensed under {cc-by-sa} with the {kicad-exception}: a design made with them is yours, under terms of your choice. Mercator's converted copy of them is offered under CC BY-SA 4.0 too, and a part copied from them keeps that licence. LibrePCB's are dedicated to the public domain under {cc0}.",
                  "Les composants PCB intégrés de Mercator sont convertis de ces bibliothèques. Celles de KiCad sont sous licence {cc-by-sa} avec l'{kicad-exception} : un circuit conçu avec elles vous appartient, sous les conditions de votre choix. La copie convertie qu'en offre Mercator est elle aussi sous CC BY-SA 4.0, et un composant copié d'elles garde cette licence. Celles de LibrePCB sont versées au domaine public sous {cc0}.",
                  "De ingebouwde PCB-onderdelen van Mercator zijn omgezet uit deze bibliotheken. Die van KiCad vallen onder {cc-by-sa} met de {kicad-exception}: een ontwerp dat je ermee maakt, is van jou, onder voorwaarden naar keuze. De omgezette kopie die Mercator ervan aanbiedt, valt eveneens onder CC BY-SA 4.0, en een onderdeel dat je ervan kopieert, houdt die licentie. Die van LibrePCB zijn vrijgegeven in het publieke domein onder {cc0}."));
            w.Packages(PcbPackages(pcbPacks));
        }

        w.H2(T("Fonts and libraries of the editor", "Polices et bibliothèques de l'éditeur", "Lettertypen en bibliotheken van de editor"));
        w.P(T("Mercator serves these fonts and libraries itself. A drawing's text uses a font with the same widths as the one the drawing names, where there is one: Liberation for Arial, Times New Roman and Courier New, Carlito for Calibri, and the Newstroke stroke font when none is loaded.",
              "Mercator fournit lui-même ces polices et bibliothèques. Le texte d'un dessin utilise une police de mêmes largeurs que celle que le dessin nomme, s'il y en a une : Liberation pour Arial, Times New Roman et Courier New, Carlito pour Calibri, et la police à traits Newstroke quand aucune n'est chargée.",
              "Mercator levert deze lettertypen en bibliotheken zelf. De tekst van een tekening gebruikt een lettertype met dezelfde breedtes als dat de tekening noemt, als dat bestaat: Liberation voor Arial, Times New Roman en Courier New, Carlito voor Calibri, en het streeplettertype Newstroke wanneer er geen geladen is."));
        w.Packages(MercatorBundledLicences.All);

        w.H2(T("Server software", "Logiciels du serveur", "Serversoftware"));
        w.P(T("Mercator's server runs on the .NET runtime and ASP.NET Core, and on these packages.",
              "Le serveur de Mercator repose sur le runtime .NET, ASP.NET Core et ces paquets.",
              "De server van Mercator draait op de .NET-runtime, ASP.NET Core en deze pakketten."));
        w.Packages(SparkLicenseList.FrameworkPackages.Concat(serverPackages ?? []));
        if (serverPackages is null)
            w.P(NoList);

        w.H2(T("Browser software", "Logiciels du navigateur", "Browsersoftware"));
        if (browserPackages is null)
            w.P(NoList);
        else
            w.Packages(browserPackages);
        return w.End();
    }

    private static readonly TranslatedString NoList = T(
        "The list of these packages comes with a published build of Mercator.",
        "La liste de ces paquets est fournie avec une version publiée de Mercator.",
        "De lijst van deze pakketten komt met een gepubliceerde build van Mercator.");
}

/// <summary><c>GET /privacy</c>: the privacy policy (§5.27). Anonymous, no script.</summary>
internal sealed partial class PrivacyPageEndpoint : IGetEndpoint
{
    public static string Path => "/privacy";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly IConfiguration configuration;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MercatorLegalPages.Languages);
        var html = MercatorLegalPages.RenderPrivacy(language, legal.Value, Facts(quotas.Value, configuration));
        return Task.FromResult(SparkLegalPage.Result(httpContext, html));
    }

    internal static MercatorLegalPages.Facts Facts(MercatorQuotas quotas, IConfiguration configuration)
        => new(MercatorLegalPages.ConfiguredSignInProviders(configuration), quotas.MaxDrawings, quotas.MaxStorageBytes);
}

/// <summary><c>GET /terms</c>: the terms of use (§5.27). Anonymous, no script.</summary>
internal sealed partial class TermsPageEndpoint : IGetEndpoint
{
    public static string Path => "/terms";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly IConfiguration configuration;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MercatorLegalPages.Languages);
        var html = MercatorLegalPages.RenderTerms(language, legal.Value, PrivacyPageEndpoint.Facts(quotas.Value, configuration));
        return Task.FromResult(SparkLegalPage.Result(httpContext, html));
    }
}

/// <summary>
/// <c>GET /licenses</c>: the open-source licences (§5.54): the app's credits (D20's grid licence), the server's packages and
/// the browser's. Anonymous, no script. The lists are read once: they change only with a deploy.
/// </summary>
internal sealed partial class LicensesPageEndpoint : IGetEndpoint
{
    public static string Path => "/licenses";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;
    [Inject] private readonly IWebHostEnvironment environment;
    [Inject] private readonly PcbPackIndex pcbPacks;

    private static readonly Lazy<IReadOnlyList<SparkLicensedPackage>?> ServerPackages = new(
        () => SparkLicenseList.ReadServerPackages(AppContext.BaseDirectory));

    private static Lazy<IReadOnlyList<SparkLicensedPackage>?>? browserPackages;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        browserPackages ??= new(() => SparkLicenseList.ReadAngularPackages(
            System.IO.Path.Combine(environment.ContentRootPath, "ClientApp", "dist", "ClientApp", "3rdpartylicenses.txt")));
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MercatorLegalPages.Languages);
        var html = MercatorLegalPages.RenderLicenses(language, legal.Value, ServerPackages.Value, browserPackages.Value, pcbPacks.Files);
        return Task.FromResult(SparkLegalPage.Result(httpContext, html));
    }
}

/// <summary><c>GET /about</c>: what Mercator is, with a link to its credits (§5.27, §5.54). Anonymous, no script.</summary>
internal sealed partial class AboutPageEndpoint : IGetEndpoint
{
    public static string Path => "/about";

    [Inject] private readonly IOptions<SparkLegalOptions> legal;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var language = SparkLegalPage.LanguageFor(httpContext.Request, MercatorLegalPages.Languages);
        return Task.FromResult(SparkLegalPage.Result(httpContext, MercatorLegalPages.RenderAbout(language, legal.Value)));
    }
}
