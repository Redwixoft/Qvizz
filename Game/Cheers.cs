using System.Globalization;
using System.Text.RegularExpressions;

namespace Qvizz.Game;

/// <summary>
/// Cheers: once the game is over, players can send a few short messages that go up on the big screen around the
/// final podium (and onto every phone without a projector). The host can hide any of them.
/// </summary>
public sealed partial class GameService
{
    /// <summary>Per player, hidden ones included (so hiding one doesn't hand out another try).</summary>
    public const int MaxCheersPerPlayer = 3;
    public const int MaxCheerLength = 100;

    private List<Cheer> _cheers = [];

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    public async Task<string?> SendCheerAsync(string connectionId, string text)
    {
        // one line, no runs of spaces; the length counts what people see (an emoji is one)
        text = Whitespace().Replace(text ?? "", " ").Trim();
        if (text.Length == 0) return "Write something first.";
        if (new StringInfo(text).LengthInTextElements > MaxCheerLength) return $"Keep it under {MaxCheerLength} characters.";

        await _gate.WaitAsync();
        try
        {
            if (!TryGetPlayer(connectionId, out var player)) return "Not joined.";
            if (_phase != Phase.Finished) return "Cheers open when the game is over.";
            if (_cheers.Count(c => c.PlayerId == player.Id) >= MaxCheersPerPlayer)
                return $"You've sent all {MaxCheersPerPlayer} cheers. Thanks!";

            _cheers.Add(new Cheer(Guid.NewGuid(), player.Id, text, DateTimeOffset.UtcNow));
            SaveGame();
            await PushChangeAsync(player);
            return null;
        }
        finally { _gate.Release(); }
    }

    public async Task HideCheerAsync(Guid id)
    {
        await _gate.WaitAsync();
        try
        {
            var i = _cheers.FindIndex(c => c.Id == id);
            if (i < 0 || _cheers[i].Hidden) return;
            _cheers[i] = _cheers[i] with { Hidden = true };
            SaveGame();
            await PushAllAsync();   // the sender's phone says it was taken down; without a projector every phone drops it
        }
        finally { _gate.Release(); }
    }

    /// <summary>Visible cheers from players still in the game, oldest first.</summary>
    private IReadOnlyList<CheerView> CheerViews() =>
        _cheers.Where(c => !c.Hidden && _players.ContainsKey(c.PlayerId))
            .OrderBy(c => c.At)
            .Select(c => new CheerView(c.Id, c.Text, c.At, Summary(_players[c.PlayerId])))
            .ToList();

    /// <summary>The podium has the big screen to itself for a while before the cheers join it.</summary>
    private int CheersInMs => _finishedAt is { } done
        ? Math.Max(0, (int)(done + TimeSpan.FromSeconds(_options.CheersDelaySeconds) - DateTimeOffset.UtcNow).TotalMilliseconds)
        : 0;

    private IReadOnlyList<MyCheer> MyCheers(PlayerState p) =>
        _cheers.Where(c => c.PlayerId == p.Id).OrderBy(c => c.At).Select(c => new MyCheer(c.Text, c.Hidden)).ToList();
}
