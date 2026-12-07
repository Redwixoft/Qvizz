// Qvizz bots: fake players that join a running Qvizz server and play the quiz,
// so the game can be tested with many players without many phones.
//
//   dotnet run                                   -> asks for the address and how many bots
//   dotnet run -- https://my-app.up.railway.app 40
//
// While it runs:  D = drop 5 bots (like phones losing Wi-Fi, they come back)
//                 A = add 5 more bots      C = 5 bots send a cheer now (game over)
//                 Q = quit (all bots leave)
// After the game most bots also send a few cheers by themselves, spread over the first minutes of the podium.

using System.Collections.Concurrent;
using System.IO.Compression;
using System.Text.Json;
using Microsoft.AspNetCore.SignalR.Client;

var lastServerFile = Path.Combine(AppContext.BaseDirectory, "last-server.txt");
var lastServer = File.Exists(lastServerFile) ? File.ReadAllText(lastServerFile).Trim() : "";

string server = args.Length > 0 ? args[0] : Ask("Server address", lastServer == "" ? "http://localhost:5080" : lastServer);
int count = args.Length > 1 && int.TryParse(args[1], out var n) ? n : int.TryParse(Ask("How many bots", "40"), out var m) ? m : 40;

server = server.Trim().TrimEnd('/');
if (!server.StartsWith("http")) server = (server.StartsWith("localhost") ? "http://" : "https://") + server;
if (server.EndsWith("/hub")) server = server[..^4];
foreach (var page in new[] { "/game", "/host", "/admin" })
    if (server.EndsWith(page)) server = server[..^page.Length];
File.WriteAllText(lastServerFile, server);
var hubUrl = server + "/hub";

var stats = new Stats();
var bots = new List<Bot>();
var cts = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };

stats.Log($"Starting {count} bots against {server}");
_ = AddBots(count);   // the dashboard shows them joining

// ---------- live dashboard ----------
var interactive = !Console.IsOutputRedirected && !Console.IsInputRedirected;
if (interactive) { Console.Clear(); Console.CursorVisible = false; }
var lastPrint = DateTime.MinValue;
while (!cts.IsCancellationRequested)
{
    if (interactive && Console.KeyAvailable)
    {
        var key = char.ToUpperInvariant(Console.ReadKey(true).KeyChar);
        if (key == 'Q') break;
        if (key == 'D') DropSome(5);
        if (key == 'A') _ = AddBots(5);
        if (key == 'C') CheerSome(5);
    }
    if (interactive) Draw();
    else if (DateTime.Now - lastPrint > TimeSpan.FromSeconds(3)) { lastPrint = DateTime.Now; Console.WriteLine(StatusLine()); while (stats.NewEvents.TryDequeue(out var ev)) Console.WriteLine("  " + ev); }
    try { await Task.Delay(250, cts.Token); } catch (TaskCanceledException) { }
}

if (interactive) { Console.Clear(); Console.CursorVisible = true; }
Console.WriteLine("Bots are leaving...");
await Task.WhenAll(All().Select(b => b.StopAsync()));
Console.WriteLine(StatusLine());
Console.WriteLine("Done.");
return;

// ---------- helpers ----------
Bot[] All() { lock (bots) return bots.ToArray(); }

async Task AddBots(int howMany)
{
    int start; lock (bots) start = bots.Count;
    var added = new List<Task>();
    for (int i = 0; i < howMany; i++)
    {
        var bot = new Bot(hubUrl, $"Bot {start + i + 1:00}", stats, cts.Token);
        lock (bots) bots.Add(bot);
        added.Add(bot.StartAsync());
        await Task.Delay(Random.Shared.Next(50, 250));   // people join over a few seconds, not all in the same millisecond
    }
    await Task.WhenAll(added);
}

void DropSome(int howMany)
{
    var victims = All().Where(b => b.Joined).OrderBy(_ => Random.Shared.Next()).Take(howMany).ToList();
    stats.Log($"Dropping {victims.Count} bots: {string.Join(", ", victims.Select(v => v.Name))}");
    foreach (var b in victims) _ = b.DropAndComeBackAsync();
}

void CheerSome(int howMany)
{
    var cheerers = All().Where(b => b.Joined && b.Latest is { Phase: "Finished", CheersLeft: > 0 })
        .OrderBy(_ => Random.Shared.Next()).Take(howMany).ToList();
    if (cheerers.Count == 0) { stats.Log("Nobody can cheer right now (cheers open on the final podium, 3 per bot)"); return; }
    stats.Log($"{cheerers.Count} bots cheer now: {string.Join(", ", cheerers.Select(b => b.Name))}");
    foreach (var b in cheerers) _ = b.CheerAsync();
}

string StatusLine()
{
    var s = All().Select(b => b.Latest).Where(x => x is not null).GroupBy(x => x!.Value.QuestionIndex).OrderByDescending(g => g.Count()).FirstOrDefault()?.First();
    var phase = s?.Phase ?? "-";
    var q = s is { } st && st.QuestionIndex >= 0 ? $"{st.QuestionIndex + 1}/{st.QuestionCount}" : "-";
    return $"connected {All().Count(b => b.Connected)}/{All().Length} | joined {All().Count(b => b.Joined)} | phase {phase} | question {q} | " +
           $"answers sent {stats.Answers} | answer errors {stats.AnswerErrors} | cheers sent {stats.Cheers} | cheer errors {stats.CheerErrors} | " +
           $"reconnects {stats.Reconnects} | errors {stats.Errors} | " +
           $"files {stats.Files} ({stats.Bytes / 1048576.0:0.0} MB) | slowest {stats.SlowestMs} ms | download errors {stats.DownloadErrors}";
}

void Draw()
{
    var w = Math.Max(60, Console.WindowWidth - 1);
    var lines = new List<string>();
    var first = All().Select(b => b.Latest).FirstOrDefault(x => x is not null);
    var answeredNow = All().Count(b => b.Latest is { Phase: "Question", Answered: true });

    lines.Add($"QVIZZ BOTS  ->  {server}");
    lines.Add(new string('=', Math.Min(w, 70)));
    lines.Add($"  Bots connected : {All().Count(b => b.Connected)} / {All().Length}");
    lines.Add($"  Bots joined    : {All().Count(b => b.Joined)}");
    lines.Add($"  Game phase     : {first?.Phase ?? "(waiting)"}{(first?.Paused == true ? "  (PAUSED)" : "")}");
    lines.Add($"  Question       : {(first is { QuestionIndex: >= 0 } f ? $"{f.QuestionIndex + 1} of {f.QuestionCount}" : "-")}");
    lines.Add($"  Answered now   : {(first?.Phase == "Question" ? $"{answeredNow} / {All().Count(b => b.Joined)}" : "-")}");
    lines.Add("");
    lines.Add($"  Answers sent   : {stats.Answers}");
    lines.Add($"  Answer errors  : {stats.AnswerErrors}   (server refused an answer: should stay 0, except 'Time is up!' right at the end)");
    lines.Add($"  Cheers sent    : {stats.Cheers}   errors: {stats.CheerErrors}   (after the game; should stay 0)");
    lines.Add($"  Reconnects     : {stats.Reconnects}");
    lines.Add($"  Errors         : {stats.Errors}   (should stay 0)");
    lines.Add("");
    lines.Add($"  Files loaded   : {stats.Files}  ({stats.Bytes / 1048576.0:0.0} MB: page, pictures, faces)");
    lines.Add($"  Slowest file   : {stats.SlowestMs / 1000.0:0.0} s   slower than 3 s: {stats.SlowFiles}   (pictures should appear quickly)");
    lines.Add($"  Download errors: {stats.DownloadErrors}   (should stay 0)");
    lines.Add("");
    lines.Add("  Top bots       : " + string.Join("   ", All().Where(b => b.Latest is not null).OrderBy(b => b.Latest!.Value.Rank).Take(3)
                                                   .Select(b => $"#{b.Latest!.Value.Rank} {b.Name} ({b.Latest!.Value.Score})")));
    lines.Add("");
    lines.Add("  Recent events:");
    foreach (var e in stats.Recent()) lines.Add("    " + e);
    lines.Add("");
    lines.Add("  [D] drop 5 bots (they come back)   [A] add 5 bots   [C] 5 bots cheer now   [Q] quit");

    Console.SetCursorPosition(0, 0);
    var h = Console.WindowHeight - 1;
    foreach (var l in lines.Take(h)) Console.WriteLine((l.Length > w ? l[..w] : l).PadRight(w));
    for (int i = lines.Count; i < h; i++) Console.WriteLine(new string(' ', w));
}

static string Ask(string question, string fallback)
{
    Console.Write($"{question} [{fallback}]: ");
    var answer = Console.ReadLine();
    return string.IsNullOrWhiteSpace(answer) ? fallback : answer.Trim();
}

// ======================================================================

/// <summary>The bits of the server's "playerState" message a bot cares about.</summary>
readonly record struct View(string Phase, int QuestionIndex, int QuestionCount, int RemainingMs, bool Answered, bool Paused,
                            int Score, int Rank, string? QuestionType, int Options, int Pieces, string[] Images, int CheersLeft)
{
    /// <summary>Every picture the phone page would show for this state: option pictures, grouping/ordering
    /// pictures, the player's own face and the rival's face.</summary>
    private static string[] FindImages(JsonElement s, JsonElement? q)
    {
        var found = new List<string>();
        void Add(JsonElement e, string prop)
        {
            if (e.ValueKind == JsonValueKind.Object && e.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String && v.GetString() is { Length: > 0 } url)
                found.Add(url);
        }
        if (q is { } x)
        {
            if (x.TryGetProperty("optionImages", out var oi) && oi.ValueKind == JsonValueKind.Array)
                foreach (var i in oi.EnumerateArray()) if (i.ValueKind == JsonValueKind.String && i.GetString() is { Length: > 0 } url) found.Add(url);
            foreach (var list in new[] { "groupLeft", "groupRight", "orderItems" })
                if (x.TryGetProperty(list, out var items) && items.ValueKind == JsonValueKind.Array)
                    foreach (var it in items.EnumerateArray()) Add(it, "image");
        }
        Add(s.GetProperty("me"), "avatarUrl");
        if (s.TryGetProperty("boostRival", out var rival)) Add(rival, "avatarUrl");
        return found.ToArray();
    }

    public static View From(JsonElement s)
    {
        var me = s.GetProperty("me");
        var q = s.TryGetProperty("question", out var qq) && qq.ValueKind == JsonValueKind.Object ? qq : (JsonElement?)null;
        int Len(string prop) => q is { } x && x.TryGetProperty(prop, out var a) && a.ValueKind == JsonValueKind.Array ? a.GetArrayLength() : 0;
        var type = q?.GetProperty("type").GetString();
        return new View(
            s.GetProperty("phase").GetString() ?? "?",
            s.GetProperty("questionIndex").GetInt32(),
            s.GetProperty("questionCount").GetInt32(),
            s.GetProperty("remainingMs").GetInt32(),
            s.GetProperty("answered").GetBoolean(),
            s.GetProperty("paused").GetBoolean(),
            me.GetProperty("score").GetInt32(),
            me.GetProperty("rank").GetInt32(),
            type,
            Len("options"),
            type == "Ordering" ? Len("orderItems") : Len("groupLeft"),
            FindImages(s, q),
            // an older server without cheers simply has none left
            s.TryGetProperty("cheersLeft", out var cl) && cl.ValueKind == JsonValueKind.Number ? cl.GetInt32() : 0);
    }
}

sealed class Bot(string hubUrl, string name, Stats stats, CancellationToken stop)
{
    public string Name { get; private set; } = name;
    public bool Connected => _conn?.State == HubConnectionState.Connected;
    public bool Joined => Connected && _playerId is not null;
    public View? Latest { get; private set; }

    private HubConnection? _conn;
    private Guid? _playerId;
    private int _answeredQuestion = -1;
    private bool _cheering;   // this game's after-party cheers have been planned
    private bool _kicked;
    private readonly object _lock = new();
    private readonly Uri _site = new(hubUrl[..^"/hub".Length] + "/");
    private readonly HashSet<string> _cached = [];   // like a browser cache: each file is downloaded once per phone

    public async Task StartAsync()
    {
        await OpenPageAsync();
        await ConnectAsync();
        if (Connected) await JoinAsync();
    }

    /// <summary>Like opening the game link on a phone: the page, then its CSS, scripts and icons from our server.
    /// (Fonts and the SignalR script come from public CDNs, not from the Qvizz server, so they are skipped.)</summary>
    private async Task OpenPageAsync()
    {
        var html = await DownloadAsync("game", text: true);
        if (html is null) return;
        var files = System.Text.RegularExpressions.Regex.Matches(html, "(?:src|href)=\"(/[^/\"][^\"]*)\"").Select(m => m.Groups[1].Value);
        await Task.WhenAll(files.Append("/look.json").Distinct().Select(f => DownloadAsync(f)));
    }

    private void DownloadImages(View v)
    {
        string[] fresh;
        lock (_cached) fresh = v.Images.Where(_cached.Add).ToArray();
        foreach (var url in fresh) _ = DownloadAsync(url);
    }

    private async Task<string?> DownloadAsync(string url, bool text = false)
    {
        var started = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            using var res = await Downloads.Http.GetAsync(new Uri(_site, url.TrimStart('/')), stop);
            var body = await res.Content.ReadAsByteArrayAsync(stop);
            stats.Downloaded(body.Length, started.ElapsedMilliseconds);
            if (!res.IsSuccessStatusCode) { stats.DownloadError($"{Name}: {url} -> HTTP {(int)res.StatusCode}"); return null; }
            return text ? System.Text.Encoding.UTF8.GetString(body) : null;
        }
        catch (Exception ex) when (!stop.IsCancellationRequested)
        {
            stats.DownloadError($"{Name}: {url} -> {ex.GetBaseException().Message}");
            return null;
        }
    }

    public async Task StopAsync()
    {
        var conn = _conn;
        _conn = null;   // so the Closed handler knows this was on purpose
        try { if (conn is not null) await conn.DisposeAsync(); } catch { }
    }

    /// <summary>Like a phone losing Wi-Fi: the connection goes away, then comes back and rejoins as the same player.</summary>
    public async Task DropAndComeBackAsync()
    {
        await StopAsync();
        await Task.Delay(Random.Shared.Next(2000, 8000), stop).ContinueWith(_ => { });
        if (stop.IsCancellationRequested) return;
        await ConnectAsync();
        await RejoinOrJoinAsync();
    }

    private async Task ConnectAsync()
    {
        var conn = new HubConnectionBuilder()
            .WithUrl(hubUrl)
            .WithAutomaticReconnect([TimeSpan.Zero, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10)])
            .Build();

        conn.On<JsonElement>("playerState", OnState);
        conn.On("reset", () =>
        {
            stats.Log($"{Name}: game was reset, joining the new game");
            _playerId = null; _answeredQuestion = -1; _cheering = false; Latest = null;
            _ = Task.Delay(Random.Shared.Next(1000, 5000), stop).ContinueWith(_ => JoinAsync());
        });
        conn.On("kicked", () =>
        {
            stats.Log($"{Name}: was kicked by the host");
            _kicked = true; _playerId = null; Latest = null;
        });
        conn.Reconnecting += _ => { stats.Log($"{Name}: connection lost, reconnecting..."); return Task.CompletedTask; };
        conn.Reconnected += async _ => { Interlocked.Increment(ref stats.Reconnects); await RejoinOrJoinAsync(); };
        conn.Closed += async err =>
        {
            if (stop.IsCancellationRequested || conn != _conn) return;
            if (err is not null) { stats.Error($"{Name}: connection closed: {err.Message}"); }
            await Task.Delay(3000, stop).ContinueWith(_ => { });
            if (stop.IsCancellationRequested || conn != _conn) return;
            await ConnectAsync();
            await RejoinOrJoinAsync();
        };
        _conn = conn;

        for (int attempt = 1; attempt <= 5 && !stop.IsCancellationRequested; attempt++)
        {
            try { await conn.StartAsync(stop); return; }
            catch (Exception ex) when (!stop.IsCancellationRequested)
            {
                stats.Error($"{Name}: could not connect (try {attempt}/5): {ex.GetBaseException().Message}");
                await Task.Delay(2000 * attempt, stop).ContinueWith(_ => { });
            }
        }
    }

    private async Task RejoinOrJoinAsync()
    {
        if (_kicked || _conn is null) return;
        try
        {
            if (_playerId is { } id && await _conn.InvokeAsync<bool>("Rejoin", id, stop))
            {
                stats.Log($"{Name}: back in the game");
                return;
            }
            _playerId = null;
            await JoinAsync();
        }
        catch (Exception ex) when (!stop.IsCancellationRequested) { stats.Error($"{Name}: rejoin failed: {ex.GetBaseException().Message}"); }
    }

    private async Task JoinAsync()
    {
        if (_conn is null || stop.IsCancellationRequested) return;
        var baseName = Name;
        for (int attempt = 0; attempt < 5; attempt++)
        {
            var nick = attempt == 0 ? baseName : $"{baseName}{(char)('a' + attempt)}";
            try
            {
                var res = await _conn.InvokeAsync<JsonElement>("Join", nick, stop);
                var error = res.TryGetProperty("error", out var e) && e.ValueKind == JsonValueKind.String ? e.GetString() : null;
                if (error is null)
                {
                    Name = nick;
                    _playerId = res.GetProperty("playerId").GetGuid();
                    _kicked = false;
                    await _conn.InvokeAsync<string?>("SetAvatar", Avatar.DataUrl(), stop);
                    // like people: most pick their department, some skip it (it's optional)
                    if (await Departments.PickAsync(_site) is { } dept)
                        await _conn.InvokeAsync<string?>("SetDepartment", dept, stop);
                    return;
                }
                if (error.Contains("taken", StringComparison.OrdinalIgnoreCase)) continue;
                stats.Log($"{nick}: could not join: {error}");
                return;
            }
            catch (Exception ex) when (!stop.IsCancellationRequested) { stats.Error($"{nick}: join failed: {ex.GetBaseException().Message}"); return; }
        }
    }

    private void OnState(JsonElement s)
    {
        View v;
        try { v = View.From(s); }
        catch (Exception ex) { stats.Error($"{Name}: could not read the game state: {ex.Message}"); return; }
        Latest = v;
        DownloadImages(v);

        lock (_lock)
        {
            if (v.Phase == "Finished" && !_cheering)
            {
                _cheering = true;
                _ = PlanCheersAsync();
                return;
            }
            if (v.Phase != "Question" || v.QuestionIndex == _answeredQuestion || v.QuestionType is null) return;
            _answeredQuestion = v.QuestionIndex;
        }
        _ = PlayQuestionAsync(v);
    }

    /// <summary>
    /// After the game, like people at the party: about 3 in 10 don't cheer at all, the rest send 1 to 3 cheers
    /// at random moments over the first 3 minutes (so some arrive before the big screen shows them, some after,
    /// and with many bots there are more than fit on the screen at once).
    /// </summary>
    private async Task PlanCheersAsync()
    {
        if (Random.Shared.NextDouble() < 0.3) return;
        var times = Enumerable.Range(0, Random.Shared.Next(1, 4)).Select(_ => Random.Shared.Next(2_000, 180_000)).Order().ToList();
        var waited = 0;
        foreach (var at in times)
        {
            try { await Task.Delay(at - waited, stop); } catch (TaskCanceledException) { return; }
            waited = at;
            if (Latest is not { Phase: "Finished" }) return;   // a new game started meanwhile
            await CheerAsync();
        }
    }

    /// <summary>Sends one cheer, if the bot has any left.</summary>
    public async Task CheerAsync()
    {
        if (_conn is null || !Joined || Latest is not { Phase: "Finished", CheersLeft: > 0 }) return;
        try
        {
            var err = await _conn.InvokeAsync<string?>("SendCheer", CheerTexts.Pick(), stop);
            Interlocked.Increment(ref stats.Cheers);
            // two sends crossing (a planned one and a [C] press) can hit the limit of 3: that's the server doing its job
            if (err is not null && err.Contains("all", StringComparison.OrdinalIgnoreCase)) return;
            if (err is not null)
            {
                Interlocked.Increment(ref stats.CheerErrors);
                stats.Log($"{Name}: cheer refused: {err}");
            }
        }
        catch (Exception ex) when (!stop.IsCancellationRequested) { stats.Error($"{Name}: cheer failed: {ex.GetBaseException().Message}"); }
    }

    /// <summary>Thinks for a while like a person, answers, and sometimes changes its mind.</summary>
    private async Task PlayQuestionAsync(View v)
    {
        if (Random.Shared.NextDouble() < 0.05) return;   // now and then someone just doesn't answer

        var time = Math.Max(1500, v.RemainingMs);
        try
        {
            await Task.Delay(Random.Shared.Next(time / 10, time * 7 / 10), stop);
            await AnswerAsync(v);
            if (Random.Shared.NextDouble() < 0.2)       // changes their mind
            {
                await Task.Delay(Random.Shared.Next(300, Math.Max(400, time / 5)), stop);
                await AnswerAsync(v);
            }
        }
        catch (TaskCanceledException) { }
    }

    private async Task AnswerAsync(View v)
    {
        if (_conn is null || !Joined || Latest?.Phase != "Question" || Latest?.QuestionIndex != v.QuestionIndex) return;
        try
        {
            string? err = v.QuestionType switch
            {
                "MultipleChoice" or "TrueFalse" =>
                    await _conn.InvokeAsync<string?>("AnswerChoice", Random.Shared.Next(Math.Max(2, v.Options)), stop),
                "Grouping" or "Ordering" =>
                    await _conn.InvokeAsync<string?>("AnswerGrouping", Enumerable.Range(0, v.Pieces).OrderBy(_ => Random.Shared.Next()).ToArray(), stop),
                "ClosestNumber" =>
                    await _conn.InvokeAsync<string?>("AnswerNumber", (double?)Math.Round(Math.Pow(10, Random.Shared.NextDouble() * 5)), stop),
                _ => $"unknown question type {v.QuestionType}"
            };
            Interlocked.Increment(ref stats.Answers);
            if (err is not null)
            {
                Interlocked.Increment(ref stats.AnswerErrors);
                stats.Log($"{Name}: answer refused: {err}");
            }
        }
        catch (Exception ex) when (!stop.IsCancellationRequested) { stats.Error($"{Name}: answer failed: {ex.GetBaseException().Message}"); }
    }
}

sealed class Stats
{
    public int Answers, AnswerErrors, Cheers, CheerErrors, Reconnects, Errors;
    private readonly ConcurrentQueue<string> _recent = new();
    public readonly ConcurrentQueue<string> NewEvents = new();

    public void Log(string message)
    {
        var line = $"{DateTime.Now:HH:mm:ss}  {message}";
        _recent.Enqueue(line);
        NewEvents.Enqueue(line);
        while (_recent.Count > 10) _recent.TryDequeue(out _);
        while (NewEvents.Count > 200) NewEvents.TryDequeue(out _);
    }

    public void Error(string message) { Interlocked.Increment(ref Errors); Log("ERROR " + message); }

    // ----- downloads (page files and pictures) -----
    public int Files, DownloadErrors, SlowFiles;
    public long Bytes, SlowestMs;
    public void Downloaded(int bytes, long ms)
    {
        Interlocked.Increment(ref Files);
        Interlocked.Add(ref Bytes, bytes);
        if (ms > 3000) Interlocked.Increment(ref SlowFiles);
        long seen;
        while (ms > (seen = Interlocked.Read(ref SlowestMs)) && Interlocked.CompareExchange(ref SlowestMs, ms, seen) != seen) { }
    }
    public void DownloadError(string message) { Interlocked.Increment(ref DownloadErrors); Log("DOWNLOAD ERROR " + message); }
    public IEnumerable<string> Recent() => _recent.ToArray();
}

/// <summary>
/// What bots shout after the game: friendly and office-safe, from a two-letter "GG!" up to the full 100 characters,
/// with the odd emoji, so the big screen gets every size of slip to fit.
/// </summary>
static class CheerTexts
{
    private static readonly string[] All =
    [
        "GG!",
        "Well played, everyone!",
        "Rematch next year?",
        "Who wrote these questions? Brilliant.",
        "Merry Christmas! 🎄",
        "I was robbed on the matching one.",
        "Cheers to the organisers 🥂",
        "Next time I'm reading the questions twice before I tap.",
        "That dog question got me. Never again.",
        "Speed bonus, my old friend, where were you tonight?",
        "Top three or bust. Bust it is. See you next year!",
        "Huge thanks to everyone who came, and to whoever made this quiz: the best part of the whole party!",
    ];

    /// <summary>A random cheer, trimmed to the 100-character limit just in case.</summary>
    public static string Pick()
    {
        var text = All[Random.Shared.Next(All.Length)];
        return text.Length <= 100 ? text : text[..100];
    }
}

/// <summary>The departments from the server's quiz settings (/look.json), read once; empty when switched off.</summary>
static class Departments
{
    private static Task<string[]>? _names;

    /// <summary>A random department for a bot, or null for the ~15% who skip it (or when there are none).</summary>
    public static async Task<string?> PickAsync(Uri site)
    {
        var names = await (_names ??= LoadAsync(site));
        return names.Length == 0 || Random.Shared.NextDouble() < 0.15 ? null : names[Random.Shared.Next(names.Length)];
    }

    private static async Task<string[]> LoadAsync(Uri site)
    {
        try
        {
            using var doc = JsonDocument.Parse(await Downloads.Http.GetStringAsync(new Uri(site, "look.json")));
            return doc.RootElement.TryGetProperty("departments", out var list) && list.ValueKind == JsonValueKind.Array
                ? list.EnumerateArray().Select(d => d.GetProperty("name").GetString() ?? "").Where(n => n != "").ToArray()
                : [];
        }
        catch { return []; }   // an older server without departments
    }
}

/// <summary>One shared HTTP client for all bots, allowed to open many connections at once like many phones.</summary>
static class Downloads
{
    public static readonly HttpClient Http = new(new SocketsHttpHandler { MaxConnectionsPerServer = 500, AutomaticDecompression = System.Net.DecompressionMethods.All })
    {
        Timeout = TimeSpan.FromSeconds(30)
    };
}

/// <summary>Draws a tiny random smiley as a PNG, so bots show up with an avatar like real players.</summary>
static class Avatar
{
    public static string DataUrl()
    {
        const int size = 64;
        var bg = Hsl(Random.Shared.NextDouble(), 0.55, 0.6);
        var face = Hsl(Random.Shared.NextDouble(), 0.7, 0.75);
        var raw = new byte[size * (size * 3 + 1)];
        for (int y = 0; y < size; y++)
        {
            raw[y * (size * 3 + 1)] = 0;
            for (int x = 0; x < size; x++)
            {
                double dx = x - 31.5, dy = y - 31.5, d = Math.Sqrt(dx * dx + dy * dy);
                bool eye = (Math.Pow(x - 23, 2) + Math.Pow(y - 25, 2) < 12) || (Math.Pow(x - 41, 2) + Math.Pow(y - 25, 2) < 12);
                bool mouth = d is > 13 and < 16 && dy > 4;
                var c = d < 24 ? (eye || mouth ? (30, 30, 30) : face) : bg;
                var i = y * (size * 3 + 1) + 1 + x * 3;
                raw[i] = (byte)c.Item1; raw[i + 1] = (byte)c.Item2; raw[i + 2] = (byte)c.Item3;
            }
        }

        using var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        var ihdr = new byte[13];
        WriteBE(ihdr, 0, size); WriteBE(ihdr, 4, size);
        ihdr[8] = 8; ihdr[9] = 2;   // 8-bit RGB
        Chunk(ms, "IHDR", ihdr);
        using (var z = new MemoryStream())
        {
            using (var zs = new ZLibStream(z, CompressionLevel.Optimal, leaveOpen: true)) zs.Write(raw);
            Chunk(ms, "IDAT", z.ToArray());
        }
        Chunk(ms, "IEND", []);
        return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
    }

    private static (int, int, int) Hsl(double h, double s, double l)
    {
        double q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
        double F(double t) { t = (t + 1) % 1; return t < 1.0 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2.0 / 3 ? p + (q - p) * (2.0 / 3 - t) * 6 : p; }
        return ((int)(F(h + 1.0 / 3) * 255), (int)(F(h) * 255), (int)(F(h - 1.0 / 3) * 255));
    }

    private static void Chunk(Stream s, string type, byte[] data)
    {
        var len = new byte[4]; WriteBE(len, 0, data.Length); s.Write(len);
        var td = new byte[4 + data.Length];
        System.Text.Encoding.ASCII.GetBytes(type).CopyTo(td, 0); data.CopyTo(td, 4);
        s.Write(td);
        var crc = new byte[4]; WriteBE(crc, 0, (int)Crc32(td)); s.Write(crc);
    }

    private static void WriteBE(byte[] b, int at, int v) { b[at] = (byte)(v >> 24); b[at + 1] = (byte)(v >> 16); b[at + 2] = (byte)(v >> 8); b[at + 3] = (byte)v; }

    private static uint Crc32(byte[] data)
    {
        uint c = 0xFFFFFFFF;
        foreach (var b in data)
        {
            c ^= b;
            for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1;
        }
        return ~c;
    }
}
