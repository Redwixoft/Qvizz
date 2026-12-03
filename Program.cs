using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Qvizz.Data;
using Qvizz.Game;
using Qvizz.Hubs;

var builder = WebApplication.CreateBuilder(args);

// Railway (and similar hosts) tell the app which port to listen on.
if (Environment.GetEnvironmentVariable("PORT") is { Length: > 0 } port)
    builder.WebHost.UseUrls($"http://0.0.0.0:{port}");

builder.Services.Configure<GameOptions>(builder.Configuration.GetSection("Game"));

builder.Services.AddDbContext<QvizzDb>(o => o.UseNpgsql(builder.Configuration.GetConnectionString("Qvizz")));
builder.Services.AddSingleton<DbWriter>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<DbWriter>());
builder.Services.AddSingleton<GameService>();

builder.Services
    .AddSignalR(o => o.MaximumReceiveMessageSize = 512 * 1024) // avatar drawings
    .AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter()));

var app = builder.Build();

// Bring the database schema up to date, then load the active game (a restart resumes it).
var writer = app.Services.GetRequiredService<DbWriter>();
if (writer.Enabled)
{
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<QvizzDb>().Database.MigrateAsync();
}
else
{
    app.Logger.LogWarning("ConnectionStrings:Qvizz is not set - the game runs in memory only and is lost on restart.");
}
await app.Services.GetRequiredService<GameService>().InitializeAsync();

// Pages (HTML) are always re-checked with the server, so after a deploy every browser picks up the new script and
// style versions (the ?v= numbers) instead of an old cached page. Scripts, styles and pictures are cached as usual.
app.Use(async (ctx, next) =>
{
    ctx.Response.OnStarting(() =>
    {
        if (ctx.Response.ContentType?.StartsWith("text/html", StringComparison.OrdinalIgnoreCase) == true)
            ctx.Response.Headers.CacheControl = "no-cache";
        return Task.CompletedTask;
    });
    await next();
});
app.UseStaticFiles();

app.MapGet("/", () => Results.Redirect("/game"));
app.MapGet("/admin", (IWebHostEnvironment env) => Results.File(Path.Combine(env.WebRootPath, "admin.html"), "text/html"));
app.MapGet("/game", (IWebHostEnvironment env) => Results.File(Path.Combine(env.WebRootPath, "game.html"), "text/html"));
app.MapGet("/host", (IWebHostEnvironment env) => Results.File(Path.Combine(env.WebRootPath, "host.html"), "text/html"));
// Look switches from quiz.json, read by the presenter and phone pages on load.
app.MapGet("/look.json", (GameService game) => Results.Json(new
{
    festive = game.Quiz.Festive,
    departments = game.Quiz.ActiveDepartments.Select(d => new { d.Name, d.Teams, d.Color })
}));
// Browsers ask for /favicon.ico on their own; answer with the PNG version of the icon.
app.MapGet("/favicon.ico", (IWebHostEnvironment env) => Results.File(Path.Combine(env.WebRootPath, "favicon-32.png"), "image/png"));
app.MapGet("/avatar/{id:guid}", async (Guid id, GameService game) =>
    await game.GetAvatarAsync(id) is { } png ? Results.File(png, "image/png") : Results.NotFound());

app.MapHub<GameHub>("/hub");

app.Run();
