namespace Qvizz.Game;

/// <summary>One player's side of a comparison: every answer, and their place and score after each question.</summary>
public sealed record CompareSide(PlayerSummary Player, IReadOnlyList<RecapItem> Answers, IReadOnlyList<int?> Ranks, IReadOnlyList<int> Scores);

/// <summary>Two players side by side, for the phones once the game is over.</summary>
public sealed record CompareView(CompareSide Me, CompareSide Other, int PlayerCount);

public sealed partial class GameService
{
    /// <summary>
    /// Compares the asking player with another one (only when the game is over): both players' answers, and how
    /// their place and score moved question by question. Fetched on demand, so the end-of-game push stays small.
    /// </summary>
    public async Task<CompareView?> CompareAsync(string connectionId, Guid otherId)
    {
        await _gate.WaitAsync();
        try
        {
            if (_phase != Phase.Finished) return null;
            if (!TryGetPlayer(connectionId, out var me) || !_players.TryGetValue(otherId, out var other)) return null;
            return new CompareView(Side(me), Side(other), _players.Count);
        }
        finally { _gate.Release(); }
    }

    private CompareSide Side(PlayerState p)
    {
        var played = Quiz.Questions.Count;
        var ranks = new List<int?>();
        var scores = new List<int>();
        var total = 0;
        for (var i = 0; i < played; i++)
        {
            p.History.TryGetValue(i, out var r);
            total += r?.Points ?? 0;
            ranks.Add(r?.RankAfter);   // null: they weren't in the game yet
            scores.Add(total);
        }
        return new CompareSide(Summary(p), Recap(p), ranks, scores);
    }
}
