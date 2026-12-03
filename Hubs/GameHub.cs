using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.SignalR;
using Qvizz.Game;

namespace Qvizz.Hubs;

public sealed class GameHub(GameService game, IConfiguration config) : Hub
{
    private const string AdminFlag = "isAdmin";

    // ---------- Admin ----------

    public async Task<bool> AdminLogin(string password)
    {
        var expected = config["Admin:Password"];
        if (string.IsNullOrEmpty(expected) || password is null) return false;
        var ok = CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(password), Encoding.UTF8.GetBytes(expected));
        if (!ok) return false;

        Context.Items[AdminFlag] = true;
        await Groups.AddToGroupAsync(Context.ConnectionId, GameService.AdminsGroup);
        await game.SendAdminStateToAsync(Context.ConnectionId);
        return true;
    }

    public Task StartQuiz() => RequireAdmin() ? game.StartAsync() : Task.CompletedTask;
    public Task Next() => RequireAdmin() ? game.NextAsync() : Task.CompletedTask;
    public Task ResetGame() => RequireAdmin() ? game.NewGameAsync() : Task.CompletedTask;
    public Task NewGame() => RequireAdmin() ? game.NewGameAsync() : Task.CompletedTask;
    public Task KickPlayer(Guid playerId) => RequireAdmin() ? game.KickAsync(playerId) : Task.CompletedTask;
    public Task Pause() => RequireAdmin() ? game.PauseAsync() : Task.CompletedTask;
    public Task Resume() => RequireAdmin() ? game.ResumeAsync() : Task.CompletedTask;
    public Task EndQuestion() => RequireAdmin() ? game.EndQuestionNowAsync() : Task.CompletedTask;

    // Old games: the list, and everything about one of them (standings, every answer, awards).
    public Task<IReadOnlyList<HistoryGameSummary>> ListGames() =>
        RequireAdmin() ? game.ListGamesAsync() : Task.FromResult<IReadOnlyList<HistoryGameSummary>>([]);
    public Task<string?> DeleteGame(Guid id) => RequireAdmin() ? game.DeleteGameAsync(id) : Task.FromResult<string?>(null);
    public Task<HistoryGame?> GetGame(Guid id) => RequireAdmin() ? game.GetGameAsync(id) : Task.FromResult<HistoryGame?>(null);

    private bool RequireAdmin() =>
        Context.Items.TryGetValue(AdminFlag, out var v) && v is true
            ? true
            : throw new HubException("Not authorised.");

    // ---------- Players ----------

    public async Task<JoinResponse> Join(string nickname)
    {
        var (id, error) = await game.JoinAsync(Context.ConnectionId, nickname);
        return new JoinResponse(id, error);
    }

    public Task<bool> Rejoin(Guid playerId) => game.RejoinAsync(Context.ConnectionId, playerId);
    public Task<string?> SetAvatar(string dataUrl) => game.SetAvatarAsync(Context.ConnectionId, dataUrl);
    /// <summary>Optional: the player's department (a name from the quiz settings); null or empty clears it.</summary>
    public Task<string?> SetDepartment(string? department) => game.SetDepartmentAsync(Context.ConnectionId, department);
    /// <summary>After the game: this player's answers and ladder next to another player's.</summary>
    public Task<CompareView?> Compare(Guid otherId) => game.CompareAsync(Context.ConnectionId, otherId);
    public Task<string?> AnswerChoice(int choice) => game.AnswerChoiceAsync(Context.ConnectionId, choice);
    public Task<string?> AnswerGrouping(int[] order) => game.AnswerGroupingAsync(Context.ConnectionId, order);
    public Task<string?> AnswerNumber(double? number) => game.AnswerNumberAsync(Context.ConnectionId, number);

    public override Task OnDisconnectedAsync(Exception? exception) => game.DisconnectedAsync(Context.ConnectionId);

    public sealed record JoinResponse(Guid? PlayerId, string? Error);
}
