using System.Text.Json;
using System.Text.Json.Serialization;

namespace Qvizz.Quiz;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum QuestionType
{
    MultipleChoice,
    TrueFalse,
    Grouping,
    ClosestNumber,
    /// <summary>Put the items in the right order, top to bottom.</summary>
    Ordering
}

/// <summary>Text and/or image. Used for grouping items.</summary>
public sealed class QuizItem
{
    public string? Text { get; set; }
    /// <summary>Path relative to wwwroot, e.g. "/images/cat.jpg".</summary>
    public string? Image { get; set; }
}

/// <summary>A department players can say they belong to. Their face ring takes its colour.</summary>
public sealed class Department
{
    public string Name { get; set; } = "";
    /// <summary>Which teams and functions it includes, shown under the name when players pick.</summary>
    public string? Teams { get; set; }
    /// <summary>CSS colour, e.g. "#0f78b5".</summary>
    public string Color { get; set; } = "#5b6478";
}

/// <summary>
/// Optional departments: after their nickname, players may pick one; faces are ringed in its colour, and before the
/// final podium the top 3 departments by average points get their own podium (when at least 3 have players).
/// "enabled": false switches all of it off.
/// </summary>
public sealed class DepartmentSettings
{
    public bool Enabled { get; set; } = true;
    public List<Department> List { get; set; } = [];
}

/// <summary>What the host says around a question: shown on the host remote only, never on the big screen or phones.</summary>
public sealed class HostNote
{
    /// <summary>To say while the question is up (read it out, tease it).</summary>
    public string? Before { get; set; }
    /// <summary>To say once the answer is shown.</summary>
    public string? After { get; set; }
}

/// <summary>The host's script for the start of the evening, on the host remote in the lobby.</summary>
public sealed class HostScript
{
    /// <summary>The welcome speech. A new line starts a new paragraph.</summary>
    public string? Intro { get; set; }
    /// <summary>One-liners for while people join.</summary>
    public List<string> Lobby { get; set; } = [];
}

public sealed class GroupPair
{
    public QuizItem Left { get; set; } = new();
    public QuizItem Right { get; set; } = new();
}

public sealed class Question
{
    public QuestionType Type { get; set; }
    public string Text { get; set; } = "";
    public string? Image { get; set; }
    /// <summary>Also show the question's picture on the phones (tap to enlarge), e.g. a photo people should look at closely.</summary>
    public bool ImageOnPhones { get; set; }

    /// <summary>Optional: a few words on why the answer is right, shown with the correct answer on the big screen.</summary>
    public string? Explanation { get; set; }
    /// <summary>Optional: a picture shown with the correct answer, in place of the question's picture.</summary>
    public string? ExplanationImage { get; set; }

    /// <summary>Optional: the host's lines for this question (host remote only).</summary>
    public HostNote? Host { get; set; }

    /// <summary>Optional override of the default time limit.</summary>
    public int? TimeLimitSeconds { get; set; }

    // MultipleChoice: exactly 4 options. TrueFalse: ignored (always True/False).
    public List<string> Options { get; set; } = [];

    /// <summary>MultipleChoice: optional picture for each option (same order as options), e.g. a colleague's face.</summary>
    public List<string?> OptionImages { get; set; } = [];

    /// <summary>MultipleChoice with picture-only answers: a name for each picture, shown once the answer is revealed.</summary>
    public List<string> OptionNames { get; set; } = [];

    // MultipleChoice: 0..3. TrueFalse: use CorrectBool.
    public int? CorrectIndex { get; set; }
    public bool? CorrectBool { get; set; }

    // Grouping: 4 or 5 pairs, each Left belongs with its Right.
    public List<GroupPair> Pairs { get; set; } = [];

    // Ordering: 3-6 items listed in the RIGHT order, top to bottom (players get them shuffled).
    public List<QuizItem> Items { get; set; } = [];
    /// <summary>Ordering: notes shown beside the list's two ends, e.g. "Longest in the company" / "Newest".</summary>
    public string? TopLabel { get; set; }
    public string? BottomLabel { get; set; }

    // ClosestNumber
    public double? CorrectNumber { get; set; }
    public string? Unit { get; set; }

    /// <summary>Options as shown to players (TrueFalse gets fixed True/False).</summary>
    [JsonIgnore]
    public IReadOnlyList<string> EffectiveOptions =>
        Type == QuestionType.TrueFalse ? ["True", "False"] : Options;

    /// <summary>How many pieces players move around: grouping pairs or ordering items.</summary>
    [JsonIgnore]
    public int Pieces => Type switch { QuestionType.Grouping => Pairs.Count, QuestionType.Ordering => Items.Count, _ => 0 };

    /// <summary>"B: Noël"; an option that is only a picture (empty text) is "B (picture)".</summary>
    public string OptionLabel(int i)
    {
        if (i < 0 || i >= EffectiveOptions.Count) return "?";
        var letter = (char)('A' + i);
        if (!string.IsNullOrWhiteSpace(EffectiveOptions[i])) return $"{letter}: {EffectiveOptions[i]}";
        return i < OptionNames.Count && !string.IsNullOrWhiteSpace(OptionNames[i]) ? $"{letter}: {OptionNames[i]}" : $"{letter} (picture)";
    }

    [JsonIgnore]
    public int EffectiveCorrectIndex =>
        Type == QuestionType.TrueFalse ? (CorrectBool == true ? 0 : 1) : CorrectIndex ?? -1;
}

public sealed class QuizDefinition
{
    /// <summary>The quiz name shown in the lobby, e.g. "Christmas Party Quiz 2026". ("title" is accepted too.)</summary>
    public string? Name { get; set; }
    public string? Title { get; set; }

    [JsonIgnore]
    public string DisplayName => !string.IsNullOrWhiteSpace(Name) ? Name.Trim()
        : !string.IsNullOrWhiteSpace(Title) ? Title.Trim() : "Qvizz";
    public List<Question> Questions { get; set; } = [];

    /// <summary>Christmas look on the big screen and phones: snow, Santa hats, garland, gifts, holiday ticker.</summary>
    public bool Festive { get; set; }

    public DepartmentSettings? Departments { get; set; }

    /// <summary>Optional: the host's intro and lobby one-liners (host remote only).</summary>
    public HostScript? Host { get; set; }

    /// <summary>The departments players can pick from, or none when switched off.</summary>
    [JsonIgnore]
    public IReadOnlyList<Department> ActiveDepartments => Departments is { Enabled: true } d ? d.List : [];

    public static QuizDefinition Load(string path)
    {
        var json = File.ReadAllText(path);
        var quiz = JsonSerializer.Deserialize<QuizDefinition>(json, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true,
            ReadCommentHandling = JsonCommentHandling.Skip,
            AllowTrailingCommas = true
        }) ?? throw new InvalidOperationException("quiz.json is empty");
        quiz.Validate();
        return quiz;
    }

    private void Validate()
    {
        if (Departments?.List is { } depts)
        {
            if (depts.Any(d => string.IsNullOrWhiteSpace(d.Name))) throw new InvalidOperationException("Every department needs a name");
            if (depts.Select(d => d.Name.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != depts.Count)
                throw new InvalidOperationException("Department names must be unique");
            foreach (var d in depts) d.Name = d.Name.Trim();
        }
        for (var i = 0; i < Questions.Count; i++)
        {
            var q = Questions[i];
            var where = $"Question #{i + 1} ({q.Type})";
            switch (q.Type)
            {
                case QuestionType.MultipleChoice:
                    if (q.Options.Count != 4) throw new InvalidOperationException($"{where}: needs exactly 4 options");
                    if (q.CorrectIndex is not (>= 0 and <= 3)) throw new InvalidOperationException($"{where}: correctIndex must be 0-3");
                    if (q.OptionImages.Count is not (0 or 4)) throw new InvalidOperationException($"{where}: optionImages needs 4 pictures (or none)");
                    if (q.OptionNames.Count is not (0 or 4)) throw new InvalidOperationException($"{where}: optionNames needs 4 names (or none)");
                    break;
                case QuestionType.TrueFalse:
                    if (q.CorrectBool is null) throw new InvalidOperationException($"{where}: correctBool is required");
                    break;
                case QuestionType.Grouping:
                    if (q.Pairs.Count is < 2 or > 6) throw new InvalidOperationException($"{where}: needs 2-6 pairs");
                    break;
                case QuestionType.Ordering:
                    if (q.Items.Count is < 3 or > 6) throw new InvalidOperationException($"{where}: needs 3-6 items");
                    break;
                case QuestionType.ClosestNumber:
                    if (q.CorrectNumber is null) throw new InvalidOperationException($"{where}: correctNumber is required");
                    break;
            }
        }
    }
}
