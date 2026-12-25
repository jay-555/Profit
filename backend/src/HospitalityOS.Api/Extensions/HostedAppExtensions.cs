using System.Text.RegularExpressions;

namespace HospitalityOS.Api.Extensions;

/// <summary>
/// Serves the built Angular app from wwwroot, so the app and the API share one web address.
/// Does nothing when wwwroot holds no build, as in local development.
/// </summary>
public static partial class HostedAppExtensions
{
    /// <summary>Compresses the app's own files only. API replies stay uncompressed because they can hold private data next to user input.</summary>
    public static IServiceCollection AddHostedApp(this IServiceCollection services) =>
        services.AddResponseCompression(options =>
        {
            options.EnableForHttps = true;
            options.MimeTypes = ["text/html", "text/css", "text/javascript", "application/javascript", "image/svg+xml"];
        });

    public static WebApplication UseHostedAppFiles(this WebApplication app)
    {
        if (!HasBuild(app)) return app;
        app.UseResponseCompression();
        app.UseDefaultFiles();
        app.UseStaticFiles(Files());
        return app;
    }

    /// <summary>Opens the app for its own page links, such as a table's QR code. Unknown API addresses stay a plain 404.</summary>
    public static WebApplication MapHostedApp(this WebApplication app)
    {
        app.MapGet("/health", () => Results.Text("ok"));
        if (!HasBuild(app)) return app;
        app.MapFallback("/api/{**path}", () => Results.NotFound());
        app.MapFallback("/hubs/{**path}", () => Results.NotFound());
        app.MapFallbackToFile("index.html", Files());
        return app;
    }

    private static bool HasBuild(WebApplication app) => app.Environment.WebRootFileProvider.GetFileInfo("index.html").Exists;

    // A hashed file never changes. Every other file is checked again on each visit, so a release reaches staff on their next page load.
    private static StaticFileOptions Files() => new()
    {
        OnPrepareResponse = context => context.Context.Response.Headers.CacheControl =
            HashedName().IsMatch(context.File.Name) ? "public,max-age=31536000,immutable" : "no-cache"
    };

    [GeneratedRegex(@"-[A-Z0-9]{8}\.(js|css)$")]
    private static partial Regex HashedName();
}
