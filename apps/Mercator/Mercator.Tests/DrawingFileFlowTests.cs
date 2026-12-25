using System.Security.Cryptography;
using System.Text.Json;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A drawing's pictures and PDFs, and an account's fonts and pen tables (annotation PRD D17, D2, D15, D25, D26), as the services
/// and the upload handler answer them: parts, sniffing, refusals, what counts in the storage and is given back, who may ask
/// for what, and the removal with the drawing and the account.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class DrawingFileFlowTests : MercatorTest
{
    internal sealed class User(string? id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    private ServiceProvider Container(string user, Action<MercatorQuotas>? quotas = null)
    {
        var principal = new User(user);
        var services = new ServiceCollection();
        services.AddLogging();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(principal);
        services.AddSingleton<IGroupMembershipProvider>(principal);
        services.AddSingleton<IPermissionService>(new HeldRights());
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => quotas?.Invoke(q));
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        AddTiles(services);
        services.AddScoped<FolderService>();
        services.AddScoped<DrawingFileService>();
        services.AddScoped<DrawingFileUploadHandler>();
        services.AddScoped<MercatorAssetService>();
        return services.BuildServiceProvider();
    }

    internal static async Task<T> In<T>(ServiceProvider sp, Func<IServiceProvider, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider);
    }

    internal static int Status(IResult result) => result switch
    {
        IStatusCodeHttpResult { StatusCode: { } code } => code,
        _ => 200,
    };

    internal static JsonElement Body(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    internal static string Code(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web).GetProperty("code").GetString()!;

    internal static async Task<string> CreateAsync(ServiceProvider sp)
    {
        var result = await In(sp, s => s.GetRequiredService<DrawingService>().CreateAsync(new CreateDrawingRequest("Plan", null, null, null), default));
        Status(result).Should().Be(200);
        return Body(result).GetProperty("key").GetString()!;
    }

    internal static SparkUploadSessionInfo Session(string user, string key, string? state = null)
        => new("t", DrawingFileUploadHandler.FileKind, key, user, state, DateTime.UtcNow);

    /// <summary>The upload as the library drives it: open, the parts, commit. The last answer, and the session.</summary>
    internal static async Task<(SparkUploadResult Result, SparkUploadSessionInfo Session)> UploadAsync(
        ServiceProvider sp, string user, string key, byte[] bytes, string name = "scan.jpg", int partSize = 1 << 20, long? declared = null, string? source = null)
    {
        var request = JsonSerializer.SerializeToElement(new { fileName = name, bytes = declared ?? bytes.Length, source }, JsonSerializerOptions.Web);
        var opened = await In(sp, s => s.GetRequiredService<DrawingFileUploadHandler>().OpenAsync(Session(user, key), request, default));
        if (!opened.Succeeded) return (opened, Session(user, key));
        var session = Session(user, key, opened.State);
        var parts = 0;
        for (var at = 0; at < bytes.Length || parts == 0; at += partSize)
        {
            parts++;
            var chunk = bytes.AsSpan(at, Math.Min(partSize, bytes.Length - at)).ToArray();
            var refused = await In(sp, s => s.GetRequiredService<DrawingFileUploadHandler>().ReceivePartAsync(
                session, new SparkUploadPart(parts.ToString(), chunk.Length, null, new MemoryStream(chunk)), default));
            if (refused is { Succeeded: false }) return (refused, session);
        }
        var commit = await In(sp, s => s.GetRequiredService<DrawingFileUploadHandler>().CommitAsync(
            session, JsonDocument.Parse($$"""{"parts":{{parts}},"bytes":{{bytes.Length}}}""").RootElement.Clone(), default));
        return (commit, session);
    }

    internal static string FileId(SparkUploadResult committed)
        => JsonSerializer.SerializeToElement(committed.Body, JsonSerializerOptions.Web).GetProperty("file").GetProperty("id").GetString()!;

    internal static Task<long> StorageAsync(ServiceProvider sp, string user)
        => In(sp, s => s.GetRequiredService<DrawingService>().StorageBytesAsync(user, default, fresh: true));

    internal static async Task<(int Status, byte[] Bytes, IHeaderDictionary Headers)> RunAsync(IResult result, string? range = null)
    {
        var context = new DefaultHttpContext();
        context.Response.Body = new MemoryStream();
        if (range is not null) context.Request.Headers.Range = range;
        await result.ExecuteAsync(context);
        return (context.Response.StatusCode, ((MemoryStream)context.Response.Body).ToArray(), context.Response.Headers);
    }

    // ---- a drawing's files ----------------------------------------------------------------------------------------

    [Fact]
    public async Task A_picture_sent_in_parts_is_stored_byte_for_byte_and_counts_in_the_storage()
    {
        var sp = Container("users/1");
        var key = await CreateAsync(sp);
        var jpeg = TestPictures.Jpeg(120, 80);
        var before = await StorageAsync(sp, "users/1");

        var (committed, _) = await UploadAsync(sp, "users/1", key, jpeg, partSize: 1000);
        committed.Succeeded.Should().BeTrue(committed.Error);
        var file = JsonSerializer.SerializeToElement(committed.Body, JsonSerializerOptions.Web).GetProperty("file");
        file.GetProperty("contentType").GetString().Should().Be("image/jpeg");
        file.GetProperty("kind").GetString().Should().Be("image");
        file.GetProperty("width").GetInt32().Should().Be(120);
        file.GetProperty("sha256").GetString().Should().Be(Convert.ToHexStringLower(SHA256.HashData(jpeg)));
        (await StorageAsync(sp, "users/1")).Should().Be(before + jpeg.Length);

        var download = await RunAsync(await In(sp, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, FileId(committed), default)));
        download.Status.Should().Be(200);
        download.Bytes.Should().Equal(jpeg);
        // Never a page on the site.
        download.Headers["X-Content-Type-Options"].ToString().Should().Be("nosniff");
        download.Headers["Content-Security-Policy"].ToString().Should().Contain("sandbox");
        download.Headers.AcceptRanges.ToString().Should().Be("bytes");

        var range = await RunAsync(await In(sp, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, FileId(committed), default)), "bytes=10-19");
        range.Status.Should().Be(206);
        range.Bytes.Should().Equal(jpeg.AsSpan(10, 10).ToArray());
    }

    [Fact]
    public async Task A_pdf_is_an_attachment_and_a_page_in_disguise_is_refused_and_leaves_nothing()
    {
        var sp = Container("users/1");
        var key = await CreateAsync(sp);
        var before = await StorageAsync(sp, "users/1");

        var (page, session) = await UploadAsync(sp, "users/1", key, "<html><script>alert(1)</script></html>"u8.ToArray(), name: "scan.jpg");
        page.Succeeded.Should().BeFalse();
        page.Status.Should().Be(415);
        page.Code.Should().Be("file.type");
        // The library aborts a session whose commit failed; what it held is given back.
        await In(sp, s => { s.GetRequiredService<DrawingFileUploadHandler>().AbortAsync(session, default).GetAwaiter().GetResult(); return Task.FromResult(0); });
        (await StorageAsync(sp, "users/1")).Should().Be(before);
        Status(await In(sp, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default))).Should().Be(200);
        Body(await In(sp, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default))).GetProperty("files").GetArrayLength().Should().Be(0);

        var (pdf, _) = await UploadAsync(sp, "users/1", key, TestPictures.PdfOfJpeg(300, 200), name: "plan.html");
        pdf.Succeeded.Should().BeTrue(pdf.Error);
        var served = await RunAsync(await In(sp, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, FileId(pdf), default)));
        served.Headers.ContentType.ToString().Should().Be("application/pdf");
        served.Headers.ContentDisposition.ToString().Should().StartWith("attachment");
    }

    [Fact]
    public async Task Parts_that_do_not_add_up_and_a_header_that_claims_too_much_are_refused()
    {
        var sp = Container("users/1", q => q.MaxFilePixels = 50_000_000);
        var key = await CreateAsync(sp);
        var jpeg = TestPictures.Jpeg(100, 100);
        var before = await StorageAsync(sp, "users/1");

        var wrongBytes = await In(sp, async s =>
        {
            var handler = s.GetRequiredService<DrawingFileUploadHandler>();
            var opened = await handler.OpenAsync(Session("users/1", key), JsonDocument.Parse("""{"fileName":"a.jpg","bytes":10}""").RootElement, default);
            var session = Session("users/1", key, opened.State);
            await handler.ReceivePartAsync(session, new SparkUploadPart("1", jpeg.Length, null, new MemoryStream(jpeg)), default);
            return await handler.CommitAsync(session, JsonDocument.Parse($$"""{"parts":1,"bytes":{{jpeg.Length + 5}}}""").RootElement, default);
        });
        wrongBytes.Code.Should().Be("file.bytes");

        var missingPart = await In(sp, async s =>
        {
            var handler = s.GetRequiredService<DrawingFileUploadHandler>();
            var opened = await handler.OpenAsync(Session("users/1", key), JsonDocument.Parse("""{"fileName":"a.jpg","bytes":10}""").RootElement, default);
            var session = Session("users/1", key, opened.State);
            await handler.ReceivePartAsync(session, new SparkUploadPart("1", jpeg.Length, null, new MemoryStream(jpeg)), default);
            return await handler.CommitAsync(session, JsonDocument.Parse($$"""{"parts":2,"bytes":{{jpeg.Length}}}""").RootElement, default);
        });
        missingPart.Code.Should().Be("file.parts");

        // 30000 x 30000 is 900 megapixels in the header, from a picture of a few KB.
        var (hostile, _) = await UploadAsync(sp, "users/1", key, TestPictures.JpegClaiming(jpeg, 30000, 30000));
        hostile.Code.Should().Be("file.pixels");
        (await StorageAsync(sp, "users/1")).Should().Be(before);
    }

    [Fact]
    public async Task The_storage_decides_and_a_deleted_file_gives_its_room_back()
    {
        var jpeg = TestPictures.Jpeg(200, 150);
        var sp = Container("users/1", q => q.MaxStorageBytes = jpeg.Length + jpeg.Length / 2);
        var key = await CreateAsync(sp);

        var (first, _) = await UploadAsync(sp, "users/1", key, jpeg);
        first.Succeeded.Should().BeTrue(first.Error);
        var (second, _) = await UploadAsync(sp, "users/1", key, jpeg);
        second.Status.Should().Be(413);
        second.Code.Should().Be("quota.storage");

        var delete = await In(sp, s => s.GetRequiredService<DrawingFileService>().DeleteAsync(key, FileId(first), default));
        Status(delete).Should().Be(204);
        var (third, _) = await UploadAsync(sp, "users/1", key, jpeg);
        third.Succeeded.Should().BeTrue(third.Error);
    }

    [Fact]
    public async Task Nobody_but_the_owner_can_add_list_read_copy_or_delete_a_file()
    {
        var owner = Container("users/1");
        var other = Container("users/2");
        var key = await CreateAsync(owner);
        var (committed, _) = await UploadAsync(owner, "users/1", key, TestPictures.Jpeg(80, 60));
        var id = FileId(committed);

        (await UploadAsync(other, "users/2", key, TestPictures.Jpeg(80, 60))).Result.Status.Should().Be(404);
        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default))).Should().Be(404);
        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, id, default))).Should().Be(404);
        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().DeleteAsync(key, id, default))).Should().Be(404);

        var theirs = await CreateAsync(other);
        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().CopyAsync(theirs, new CopyFileRequest(key, id), default))).Should().Be(404);

        // The owner still has it.
        Status(await In(owner, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, id, default))).Should().Be(200);
    }

    [Fact]
    public async Task A_file_is_copied_between_the_owners_drawings_and_goes_with_its_drawing()
    {
        var sp = Container("users/1");
        var from = await CreateAsync(sp);
        var to = await CreateAsync(sp);
        var jpeg = TestPictures.Jpeg(90, 70);
        var (committed, _) = await UploadAsync(sp, "users/1", from, jpeg);

        var copy = await In(sp, s => s.GetRequiredService<DrawingFileService>().CopyAsync(to, new CopyFileRequest(from, FileId(committed)), default));
        Status(copy).Should().Be(200);
        var copyId = Body(copy).GetProperty("file").GetProperty("id").GetString()!;
        (await RunAsync(await In(sp, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(to, copyId, default)))).Bytes.Should().Equal(jpeg);
        (await StorageAsync(sp, "users/1")).Should().BeGreaterThanOrEqualTo(2 * jpeg.Length);

        Status(await In(sp, s => s.GetRequiredService<DrawingService>().DeleteAsync(from, default))).Should().Be(204);
        Status(await In(sp, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(from, FileId(committed), default))).Should().Be(404);
        (await RunAsync(await In(sp, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(to, copyId, default)))).Bytes.Should().Equal(jpeg);
    }

    [Fact]
    public async Task The_account_export_lists_files_and_fonts_as_it_lists_drawings_and_deleting_the_account_removes_them()
    {
        var sp = Container("users/1");
        var key = await CreateAsync(sp);
        await UploadAsync(sp, "users/1", key, TestPictures.Jpeg(80, 60), name: "logo.jpg");
        Status(await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("plan.ttf", new MemoryStream(TestPictures.Font()), default))).Should().Be(200);

        using (var scope = sp.CreateScope())
        {
            var files = ActivatorUtilities.CreateInstance<MercatorFilesPersonalData>(scope.ServiceProvider);
            var fonts = ActivatorUtilities.CreateInstance<MercatorAssetsPersonalData>(scope.ServiceProvider);
            var exportedFiles = JsonSerializer.SerializeToElement(await files.GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web);
            var item = exportedFiles.EnumerateArray().Should().ContainSingle().Which;
            item.GetProperty("name").GetString().Should().Be("logo.jpg");
            item.TryGetProperty("download", out _).Should().BeFalse("the export lists metadata, as it does for drawings");
            JsonSerializer.SerializeToElement(await fonts.GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web)
                .EnumerateArray().Should().ContainSingle();

            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account("users/1"), default);
        }

        Body(await In(sp, s => s.GetRequiredService<MercatorAssetService>().ListAsync(default))).GetProperty("assets").GetArrayLength().Should().Be(0);
        Status(await In(sp, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default))).Should().Be(404);
        (await StorageAsync(sp, "users/1")).Should().Be(0);
    }

    [Fact]
    public async Task A_survey_job_is_kept_without_its_login_counted_exported_for_its_editor_only_and_gone_with_its_drawing()
    {
        var owner = Container("users/1");
        var other = Container("users/2");
        var key = await CreateAsync(owner);
        var job = SurveyJobFileTests.MadeUpJob();
        var before = await StorageAsync(owner, "users/1");

        var (committed, _) = await UploadAsync(owner, "users/1", key, job, name: "site.job", partSize: 64);
        committed.Succeeded.Should().BeTrue(committed.Error);
        var file = JsonSerializer.SerializeToElement(committed.Body, JsonSerializerOptions.Web).GetProperty("file");
        file.GetProperty("kind").GetString().Should().Be("job");
        file.GetProperty("contentType").GetString().Should().Be("application/octet-stream");
        file.GetProperty("bytes").GetInt64().Should().Be(job.Length);
        var kept = SurveyJobFile.Kept(job)!;
        file.GetProperty("sha256").GetString().Should().Be(Convert.ToHexStringLower(SHA256.HashData(kept)));
        (await StorageAsync(owner, "users/1")).Should().Be(before + job.Length);

        // What is stored is the job without the login and the properties, never the bytes that were sent.
        var download = await RunAsync(await In(owner, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, FileId(committed), default)));
        download.Status.Should().Be(200);
        download.Bytes.Should().Equal(kept);
        download.Bytes.AsSpan().IndexOf("made-up-secret"u8).Should().Be(-1);
        download.Headers.ContentDisposition.ToString().Should().StartWith("attachment");
        Body(await In(owner, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default))).GetProperty("files").EnumerateArray()
            .Should().ContainSingle().Which.GetProperty("kind").GetString().Should().Be("job");

        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, FileId(committed), default))).Should().Be(404);
        var theirs = await CreateAsync(other);
        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().CopyAsync(theirs, new CopyFileRequest(key, FileId(committed)), default))).Should().Be(404);

        using (var scope = owner.CreateScope())
        {
            var exported = JsonSerializer.SerializeToElement(await ActivatorUtilities.CreateInstance<MercatorFilesPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web);
            var item = exported.EnumerateArray().Should().ContainSingle().Which;
            item.GetProperty("name").GetString().Should().Be("site.job");
            item.GetProperty("kind").GetString().Should().Be("job");
        }

        Status(await In(owner, s => s.GetRequiredService<DrawingService>().DeleteAsync(key, default))).Should().Be(204);
        Status(await In(owner, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(key, FileId(committed), default))).Should().Be(404);
        (await StorageAsync(owner, "users/1")).Should().Be(before);
    }

    [Fact]
    public async Task A_job_is_kept_as_a_version_of_its_source_and_a_source_that_is_not_one_is_refused()
    {
        // docs/mercator_field_notes_PRD.md D42: the drawing's points name the job by its source, which every version of its file shares.
        var sp = Container("users/1");
        var key = await CreateAsync(sp);
        var source = new string('a', 32);

        var (first, _) = await UploadAsync(sp, "users/1", key, SurveyJobFileTests.MadeUpJob(), name: "site.job", source: source);
        first.Succeeded.Should().BeTrue(first.Error);
        var (later, _) = await UploadAsync(sp, "users/1", key, SurveyJobFileTests.MadeUpJob(), name: "site 2.job", source: source);
        later.Succeeded.Should().BeTrue(later.Error);
        var (none, _) = await UploadAsync(sp, "users/1", key, TestPictures.Jpeg(60, 40), name: "scan.jpg");
        none.Succeeded.Should().BeTrue(none.Error);
        var files = Body(await In(sp, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default))).GetProperty("files").EnumerateArray()
            .ToDictionary(file => file.GetProperty("name").GetString()!, file => file.GetProperty("source"));
        files["site.job"].GetString().Should().Be(source);
        files["site 2.job"].GetString().Should().Be(source);
        files["scan.jpg"].ValueKind.Should().Be(JsonValueKind.Null);

        foreach (var wrong in new[] { new string('A', 32), new string('a', 31), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "" })
        {
            var (refused, _) = await UploadAsync(sp, "users/1", key, SurveyJobFileTests.MadeUpJob(), name: "site.job", source: wrong);
            refused.Succeeded.Should().BeFalse(wrong);
            refused.Status.Should().Be(400);
            refused.Code.Should().Be("file.source");
        }
    }

    [Fact]
    public async Task A_job_whose_records_cannot_be_found_is_not_kept_so_no_login_is_kept_by_mistake()
    {
        var sp = Container("users/1");
        var key = await CreateAsync(sp);
        var before = await StorageAsync(sp, "users/1");

        var (damaged, session) = await UploadAsync(sp, "users/1", key, SurveyJobFileTests.MadeUpJob(damaged: 2), name: "site.job");
        damaged.Succeeded.Should().BeFalse();
        damaged.Status.Should().Be(415);
        damaged.Code.Should().Be("file.job");
        await In(sp, async s => { await s.GetRequiredService<DrawingFileUploadHandler>().AbortAsync(session, default); return 0; });
        var (other, _) = await UploadAsync(sp, "users/1", key, SurveyJobFileTests.MadeUpJob(version: (4, 20, 1)), name: "site.job");
        other.Code.Should().Be("file.job");
        (await StorageAsync(sp, "users/1")).Should().Be(before);
    }

    // ---- the account's fonts and pen tables -----------------------------------------------------------------------

    [Fact]
    public async Task Fonts_and_pen_tables_are_known_by_their_bytes_listed_counted_downloaded_and_deleted()
    {
        var sp = Container("users/1");
        var before = await StorageAsync(sp, "users/1");
        var font = TestPictures.Font();

        var uploaded = await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("../../evil.html", new MemoryStream(font), default));
        Status(uploaded).Should().Be(200);
        var asset = Body(uploaded).GetProperty("asset");
        asset.GetProperty("kind").GetString().Should().Be("font");
        asset.GetProperty("name").GetString().Should().NotContain("/");
        var id = asset.GetProperty("id").GetString()!;
        (await StorageAsync(sp, "users/1")).Should().Be(before + font.Length);

        Status(await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("x.ctb", new MemoryStream(TestPictures.Ctb()), default))).Should().Be(200);
        Status(await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("x.shx", new MemoryStream(TestPictures.Shx()), default))).Should().Be(200);

        // The same name twice, text under a font's name, and a page.
        Code(await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("x.shx", new MemoryStream(TestPictures.Shx()), default))).Should().Be("asset.exists");
        var text = await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("arial.ttf", new MemoryStream("<html>"u8.ToArray()), default));
        Status(text).Should().Be(415);
        Code(text).Should().Be("asset.type");

        Body(await In(sp, s => s.GetRequiredService<MercatorAssetService>().ListAsync(default))).GetProperty("assets").GetArrayLength().Should().Be(3);
        var served = await RunAsync(await In(sp, s => s.GetRequiredService<MercatorAssetService>().DownloadAsync(id, default)));
        served.Bytes.Should().Equal(font);
        served.Headers.ContentDisposition.ToString().Should().StartWith("attachment");

        Status(await In(sp, s => s.GetRequiredService<MercatorAssetService>().DeleteAsync(id, default))).Should().Be(204);
        (await StorageAsync(sp, "users/1")).Should().Be(before + TestPictures.Ctb().Length + TestPictures.Shx().Length);
    }

    [Fact]
    public async Task A_font_is_too_large_over_its_limit_and_a_second_account_cannot_reach_it_by_id()
    {
        var sp = Container("users/1", q => q.MaxPenTableBytes = 20);
        Code(await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("big.ctb", new MemoryStream(TestPictures.Ctb()), default))).Should().Be("asset.size");

        var font = await In(sp, s => s.GetRequiredService<MercatorAssetService>().UploadAsync("a.ttf", new MemoryStream(TestPictures.Font()), default));
        var id = Body(font).GetProperty("asset").GetProperty("id").GetString()!;
        var other = Container("users/2");
        Status(await In(other, s => s.GetRequiredService<MercatorAssetService>().DownloadAsync(id, default))).Should().Be(404);
        Status(await In(other, s => s.GetRequiredService<MercatorAssetService>().DeleteAsync(id, default))).Should().Be(404);
        Body(await In(other, s => s.GetRequiredService<MercatorAssetService>().ListAsync(default))).GetProperty("assets").GetArrayLength().Should().Be(0);
        Status(await In(sp, s => s.GetRequiredService<MercatorAssetService>().DownloadAsync(id, default))).Should().Be(200);
    }

    [Fact]
    public async Task More_than_a_page_of_files_all_show_because_nothing_caps_their_number()
    {
        var sp = Container("users/1");
        var key = await CreateAsync(sp);
        var png = TestPictures.Png(8, 8);
        for (var i = 0; i < 30; i++) (await UploadAsync(sp, "users/1", key, png, name: $"p{i}.png")).Result.Succeeded.Should().BeTrue();
        var list = Body(await In(sp, s => s.GetRequiredService<DrawingFileService>().ListAsync(key, default)));
        list.GetProperty("files").GetArrayLength().Should().Be(30);
        list.TryGetProperty("maxFiles", out _).Should().BeFalse();
    }
}
