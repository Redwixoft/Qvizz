using Qvizz.Quiz;

namespace Qvizz.Game;

public enum Phase
{
    Lobby,
    Countdown,
    Question,
    Reveal,
    Leaderboard,
    Awards,
    Finished,
    /// <summary>First part of each question: only the question (and picture) are shown, answers come after.</summary>
    Reading,
    /// <summary>After the awards, before the final podium: the top departments by average points.</summary>
    Departments
}

/// <summary>A player's current (still changeable) answer to the running question.</summary>
public sealed class SubmittedAnswer
{
    public int? Choice { get; init; }
    public int[]? Grouping { get; init; }
    public double? Number { get; init; }
    public DateTimeOffset At { get; init; }
    /// <summary>Global submission order, used to rank the speed bonus.</summary>
    public long Seq { get; init; }
    /// <summary>How many times the answer was set or changed during this question.</summary>
    public int Changes { get; init; }
    public int ResponseMs { get; init; }
    public int RemainingMs { get; init; }
}

/// <summary>Points = answer + speed bonus + streak bonus. Streak = questions in a row the player has "kept" (see Scoring).</summary>
public sealed record QuestionResult(bool Correct, int Points, int Bonus, string Detail, int StreakBonus = 0, int Streak = 0);

/// <summary>A scored question for one player; kept for the awards and for restoring after a restart.</summary>
public sealed record AnswerRecord(
    int QuestionIndex,
    bool Answered,
    bool Correct,
    int Points,
    int Bonus,
    int GoodPairs,
    int Changes,
    int? ResponseMs,
    int? RemainingMs,
    int RankAfter,
    int? Choice,
    double? Number,
    string Detail,
    int StreakBonus = 0,
    int Streak = 0,
    /// <summary>Matching / ordering: the player's arrangement in quiz order (pair or item index per row / place).</summary>
    int[]? Arranged = null);

public sealed class PlayerState
{
    public Guid Id { get; init; }
    public string Nickname { get; set; } = "";
    public byte[]? AvatarPng { get; set; }
    public int AvatarVersion { get; set; }
    public int Score { get; set; }
    public int Rank { get; set; }
    /// <summary>Rank before the last scored question, for the up/down arrows.</summary>
    public int PrevRank { get; set; }
    /// <summary>Points from the last scored question (kept while the next question runs, for the ticker).</summary>
    public int LastGain { get; set; }
    /// <summary>Questions in a row the player has kept (correct, or good enough on matching / closest-number).</summary>
    public int Streak { get; set; }
    /// <summary>1-based join order; also picks the player's colour.</summary>
    public int Seat { get; init; }
    /// <summary>The department the player picked (a name from the quiz settings), or null.</summary>
    public string? Department { get; set; }
    public DateTimeOffset JoinedAt { get; init; }
    public string? ConnectionId { get; set; }

    public SubmittedAnswer? CurrentAnswer { get; set; }
    public QuestionResult? LastResult { get; set; }
    public string? Boost { get; set; }
    public Guid? BoostRivalId { get; set; }
    public Dictionary<int, AnswerRecord> History { get; } = [];

    public bool Connected => ConnectionId is not null;
    public string? AvatarUrl => AvatarPng is null ? null : $"/avatar/{Id}?v={AvatarVersion}";
}

// ---------- DTOs sent to clients ----------

public sealed record PlayerSummary(
    Guid Id, string Nickname, string? AvatarUrl, int Score, int Rank, int PrevRank, int Gain, int Bonus, int StreakBonus, int Streak, int Seat,
    bool Connected, bool Answered, string? Department = null, string? DepartmentColor = null);

/// <summary>A department's result: average points of its players (so big departments don't win just by size).</summary>
public sealed record DepartmentResult(string Name, string Color, string? Teams, int Players, double Average, int Rank);

public sealed record PublicQuestion(
    QuestionType Type,
    string Text,
    string? Image,
    IReadOnlyList<string> Options,
    IReadOnlyList<QuizItem> GroupLeft,
    IReadOnlyList<QuizItem> GroupRight,
    string? Unit,
    /// <summary>Ordering: the items shuffled (the starting order on every phone) and the notes for the two ends.</summary>
    IReadOnlyList<QuizItem> OrderItems,
    string? TopLabel,
    string? BottomLabel,
    /// <summary>MultipleChoice: a picture per option, or empty.</summary>
    IReadOnlyList<string?> OptionImages,
    /// <summary>The phones show the question's picture too.</summary>
    bool ImageOnPhones = false);

public sealed record ClosestGuess(string Nickname, string? AvatarUrl, int Seat, double Guess, int Points);

public sealed record RevealInfo(
    int CorrectIndex,
    int[] OptionCounts,
    double? CorrectNumber,
    IReadOnlyList<ClosestGuess> ClosestGuesses,
    IReadOnlyList<double> AllGuesses,
    IReadOnlyList<GroupPair> CorrectPairs,
    /// <summary>Ordering: the items in the right order, and how many players put each one in its right place.</summary>
    IReadOnlyList<QuizItem> CorrectOrder,
    int[] PlacedRight,
    IReadOnlyList<PlayerSummary> FirstCorrect,
    int CorrectPlayers,
    int AnsweredPlayers,
    /// <summary>The question's optional explanation, shown with the correct answer on the big screen only.</summary>
    string? Explanation = null,
    string? ExplanationImage = null,
    /// <summary>Picture-only answers: the name for each picture, now that the answer is out.</summary>
    IReadOnlyList<string>? OptionNames = null);

/// <summary>An end-of-game award, e.g. "Fastest finger".</summary>
public sealed record Award(string Key, string Title, string Blurb, Guid WinnerId, string Stat);

/// <summary>An award with its winner resolved for display.</summary>
public sealed record AwardView(string Key, string Title, string Blurb, PlayerSummary Winner, string Stat);

public sealed record AdminView(
    Phase Phase,
    string QuizTitle,
    int QuestionIndex,
    int QuestionCount,
    int RemainingMs,
    int TotalMs,
    IReadOnlyList<PlayerSummary> Players,
    PublicQuestion? Question,
    int AnsweredCount,
    RevealInfo? Reveal,
    IReadOnlyList<PlayerSummary> Leaderboard,
    IReadOnlyList<AwardView> Awards,
    string? JoinUrl,
    bool Paused,
    bool Persistent,
    /// <summary>Department ranking, during the department podium.</summary>
    IReadOnlyList<DepartmentResult>? DepartmentResults = null,
    /// <summary>Whether the department podium comes before the final podium (enough departments have players).</summary>
    bool DepartmentPodium = false,
    /// <summary>No projector: everything the big screen shows also goes to the players' phones.</summary>
    bool PhoneMode = false,
    /// <summary>Game over: the players' cheers (hidden ones left out), oldest first.</summary>
    IReadOnlyList<CheerView>? Cheers = null,
    /// <summary>Game over: how long the podium stays on its own before the cheers join it (0 = now).</summary>
    int CheersInMs = 0,
    /// <summary>The host's lines for this moment (from quiz.json), for the host remote. Null when there are none.</summary>
    HostCue? Cue = null);

/// <summary>What the host can say right now: a heading, some text (paragraphs split by new lines) and/or one-liners.</summary>
public sealed record HostCue(string Heading, string? Text, string? LinesHeading, IReadOnlyList<string> Lines);

public sealed record PlayerView(
    Phase Phase,
    PlayerSummary Me,
    int PlayerCount,
    int QuestionIndex,
    int QuestionCount,
    int RemainingMs,
    int TotalMs,
    PublicQuestion? Question,
    bool Answered,
    int? MyChoice,
    int[]? MyGrouping,
    double? MyNumber,
    QuestionResult? Result,
    string? CorrectAnswer,
    string? Boost,
    PlayerSummary? BoostRival,
    IReadOnlyList<AwardView> MyAwards,
    bool Paused,
    IReadOnlyList<RecapItem> Recap,
    /// <summary>Everyone's final place, for the phones when the game is over.</summary>
    IReadOnlyList<PlayerSummary>? FinalStandings = null,
    IReadOnlyList<DepartmentResult>? DepartmentResults = null,
    /// <summary>No projector: the big-screen content for this phase, shown on the phone too. Null when switched off.</summary>
    PhoneBoard? Board = null,
    /// <summary>Game over: the cheers this player has sent, and how many they can still send.</summary>
    IReadOnlyList<MyCheer>? MyCheers = null,
    int CheersLeft = 0,
    int CheerLength = 0);

/// <summary>
/// What the big screen shows, sent to every phone when there is no projector ("phone mode").
/// Only the parts that belong to the current phase are filled.
/// </summary>
public sealed record PhoneBoard(
    /// <summary>Lobby: everyone at the table, in join order.</summary>
    IReadOnlyList<PlayerSummary> Players,
    /// <summary>Question: how many have answered, out of the connected players.</summary>
    int AnsweredCount,
    int ConnectedCount,
    /// <summary>Reveal: the question with its options, and the votes / right answer.</summary>
    PublicQuestion? Question,
    RevealInfo? Reveal,
    /// <summary>Standings: everyone, best first.</summary>
    IReadOnlyList<PlayerSummary> Standings,
    /// <summary>Awards: every award and its winner.</summary>
    IReadOnlyList<AwardView> Awards,
    /// <summary>Game over: everyone's cheers (the host's hidden ones left out), oldest first.</summary>
    IReadOnlyList<CheerView>? Cheers = null);

/// <summary>A short message a player sends to the big screen once the game is over.</summary>
public sealed record Cheer(Guid Id, Guid PlayerId, string Text, DateTimeOffset At, bool Hidden = false);

/// <summary>A cheer with its sender, for the screens.</summary>
public sealed record CheerView(Guid Id, string Text, DateTimeOffset At, PlayerSummary Player);

/// <summary>One of the player's own cheers, on their phone.</summary>
public sealed record MyCheer(string Text, bool Hidden);

/// <summary>One line of a player's end-of-game recap: their answer next to the right one.</summary>
public sealed record RecapItem(int Number, string Question, string YourAnswer, string? CorrectAnswer, int Points, bool Correct, bool Answered);
