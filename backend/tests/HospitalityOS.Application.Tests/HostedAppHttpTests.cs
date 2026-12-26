using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>The app and the API behind one address, as the release image runs them.</summary>
public sealed class HostedAppHttpTests : IDisposable
{
    private readonly string _webRoot = Directory.CreateTempSubdirectory("hosted-app-").FullName;

    public void Dispose() => Directory.Delete(_webRoot, recursive: true);

    private sealed class Factory(string webRoot) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            builder.UseWebRoot(webRoot);
            builder.UseSetting("Supabase:Url", "https://fixture.invalid");
            builder.UseSetting("Supabase:Audience", "authenticated");
            builder.UseSetting("Supabase:JwtSecret", "fixture-only-signing-key-never-use-in-production-123456789");
            builder.UseSetting("Database:AutoMigrate", "false");
            builder.UseSetting("ConnectionStrings:DefaultConnection", "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1");
        }
    }

    private Factory WithBuild()
    {
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), "<app-root></app-root>");
        File.WriteAllText(Path.Combine(_webRoot, "main-ABCD1234.js"), "app();");
        return new Factory(_webRoot);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/q/abcdefghijklmnopqrstuv")]
    [InlineData("/reset-password")]
    public async Task PageLinks_OpenTheAppAndAreCheckedAgainOnEachVisit(string path)
    {
        await using var factory = WithBuild();
        var reply = await factory.CreateClient().GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        Assert.Equal("text/html", reply.Content.Headers.ContentType!.MediaType);
        Assert.Contains("app-root", await reply.Content.ReadAsStringAsync());
        Assert.True(reply.Headers.CacheControl!.NoCache);
    }

    // A phone only installs the app, and only picks up a release, if these are served as what they are and never go stale.
    [Theory]
    [InlineData("manifest.webmanifest", "application/manifest+json")]
    [InlineData("app-sw.js", "text/javascript")]
    [InlineData("ngsw.json", "application/json")]
    public async Task InstalledAppFiles_AreCheckedAgainOnEachVisit(string file, string type)
    {
        File.WriteAllText(Path.Combine(_webRoot, file), "{}");
        await using var factory = WithBuild();
        var reply = await factory.CreateClient().GetAsync("/" + file);
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        Assert.Equal(type, reply.Content.Headers.ContentType!.MediaType);
        Assert.True(reply.Headers.CacheControl!.NoCache);
    }

    [Fact]
    public async Task HashedFiles_AreKeptByTheBrowser()
    {
        await using var factory = WithBuild();
        var reply = await factory.CreateClient().GetAsync("/main-ABCD1234.js");
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        Assert.Equal(TimeSpan.FromDays(365), reply.Headers.CacheControl!.MaxAge);
    }

    [Theory]
    [InlineData("/api/not-a-real-address")]
    [InlineData("/hubs/not-a-real-hub")]
    [InlineData("/main-OLD00000.js")]
    public async Task UnknownApiAddressesAndMissingFiles_AreNotAnsweredWithTheApp(string path)
    {
        await using var factory = WithBuild();
        Assert.Equal(HttpStatusCode.NotFound, (await factory.CreateClient().GetAsync(path)).StatusCode);
    }

    [Fact]
    public async Task Api_StillAsksForSignInBesideTheApp()
    {
        await using var factory = WithBuild();
        Assert.Equal(HttpStatusCode.Unauthorized, (await factory.CreateClient().GetAsync("/api/tenants/current/guest-orders")).StatusCode);
    }

    [Fact]
    public async Task WithoutABuild_OnlyTheApiAnswers()
    {
        await using var factory = new Factory(_webRoot);
        Assert.Equal(HttpStatusCode.NotFound, (await factory.CreateClient().GetAsync("/login")).StatusCode);
    }

    [Fact]
    public async Task Health_AnswersWithoutSignInOrDatabase()
    {
        await using var factory = new Factory(_webRoot);
        var reply = await factory.CreateClient().GetAsync("/health");
        Assert.Equal("ok", await reply.Content.ReadAsStringAsync());
    }
}
