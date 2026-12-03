using Qvizz.Quiz;

namespace Qvizz.Game;

/// <summary>
/// Optional departments (quiz.json "departments"): players may pick one after their nickname, their face is ringed
/// in its colour, and after the awards the top departments by AVERAGE points get a podium of their own, so a big
/// department doesn't win just by having more people. The podium only shows when at least 3 departments have players.
/// </summary>
public sealed partial class GameService
{
    private const int MinDepartmentsForPodium = 3;

    private Department? DepartmentOf(PlayerState p) =>
        p.Department is null ? null
        : Quiz.ActiveDepartments.FirstOrDefault(d => string.Equals(d.Name, p.Department, StringComparison.OrdinalIgnoreCase));

    /// <summary>Departments with at least one player, best average first. Tied averages share a place.</summary>
    private List<DepartmentResult> DepartmentResults()
    {
        var groups = _players.Values
            .Select(p => (p, d: DepartmentOf(p)))
            .Where(x => x.d is not null)
            .GroupBy(x => x.d!)
            .Select(g => (d: g.Key, n: g.Count(), avg: Math.Round(g.Average(x => (double)x.p.Score), 2)))
            .OrderByDescending(x => x.avg).ThenBy(x => x.d.Name)
            .ToList();
        return groups.Select(x => new DepartmentResult(x.d.Name, x.d.Color, x.d.Teams, x.n, x.avg,
            1 + groups.Count(o => o.avg > x.avg))).ToList();
    }

    /// <summary>Whether the department podium is shown before the final podium.</summary>
    private bool DepartmentPodium => Quiz.ActiveDepartments.Count > 0 && DepartmentResults().Count >= MinDepartmentsForPodium;

    /// <summary>Sets (or clears, with null / empty) the player's department.</summary>
    public async Task<string?> SetDepartmentAsync(string connectionId, string? department)
    {
        var name = string.IsNullOrWhiteSpace(department) ? null : department.Trim();
        var dept = name is null ? null
            : Quiz.ActiveDepartments.FirstOrDefault(d => string.Equals(d.Name, name, StringComparison.OrdinalIgnoreCase));
        if (name is not null && dept is null) return "Unknown department.";

        await _gate.WaitAsync();
        try
        {
            if (!TryGetPlayer(connectionId, out var player)) return "Not joined.";
            if (_phase is Phase.Departments or Phase.Finished) return "The results are in. Departments can't change now.";
            player.Department = dept?.Name;
            SavePlayer(player);
            await PushAdminAsync();
            await PushPlayerAsync(player);
            return null;
        }
        finally { _gate.Release(); }
    }
}
