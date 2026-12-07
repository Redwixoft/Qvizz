# Qvizz

A Kahoot-style quiz for friends. ASP.NET Core (.NET 10) + SignalR + EF Core / PostgreSQL.

- `/admin`: presenter screen (password protected), shown on the big screen.
- `/game`: player screen for phones.
- `/host`: host remote for your phone (same password as `/admin`): start, pause / resume, next, remove players, new game. Use it while the big screen shows `/admin`.

**No projector?** Tick "No projector" in the lobby (presenter screen or host remote; off by default). Every phone then
also shows what the big screen would: who's at the table, the question picture, how many have answered, the votes /
right answer / explanation, the full standings and every award. The host remote shows the answer options during
each question (to read them out) and the votes / right answer after it. It applies at once on all screens and stays on for
the next games until you untick it (it is saved with the game, so a restart keeps it).

**Cheers.** Once the final podium is up, every phone gets a "Cheer the table" box: up to 3 messages per player,
100 characters each. The podium has the big screen to itself for 1 minute (`Game:CheersDelaySeconds`); after that,
as soon as there is a cheer, the podium shrinks into the middle and the cheers lie around it as paper slips. At most
20 are shown at once: a new cheer replaces the one that has been up longest, and every 10 seconds another one rotates
in, so everyone's gets seen. Hover a slip on the presenter screen (or use the list on the host remote) to take one
down; it disappears from every screen. Without a projector, the phones list all cheers under the composer.

## Run

```bash
dotnet run
```

The app listens on `http://0.0.0.0:5080`, so phones on the same Wi-Fi can open `http://<your-PC-IP>:5080/game`.

## Configuration

| Setting | Where | Default |
|---|---|---|
| `Admin:Password` | appsettings.json / env `Admin__Password` | `qvizz-admin` |
| `ConnectionStrings:Qvizz` | user-secrets / env `ConnectionStrings__Qvizz` | empty = in memory only (lost on restart) |
| `Game:CountdownSeconds` / `QuestionSeconds` / `GroupingSeconds` | appsettings.json | 5 / 30 / 45 |
| `Game:CheersDelaySeconds` | appsettings.json | 60 (how long the podium stays on its own before cheers appear) |
| `Game:PublicUrl` | appsettings.json / env `Game__PublicUrl` | empty = the address the presenter page is opened on, + `/game` |

Neon connection string for local runs (kept out of source control). Use the ".NET" format Neon shows
(`Host=...;Database=...;Username=...;Password=...;SSL Mode=Require`), not the `postgresql://` URL:

```bash
dotnet user-secrets set "ConnectionStrings:Qvizz" "Host=<host>.neon.tech;Database=<db>;Username=<user>;Password=<pw>;SSL Mode=Require"
```

## Database and game state

The database is the source of truth. Every change (joins, drawings, every answer change, scores,
the current phase and timer deadline) is saved to PostgreSQL within a fraction of a second, and on
startup the active game is loaded back, so a restart or redeploy resumes where it was. The engine keeps
a live copy in memory so phones get instant responses.

- Tables: `games` (one per session; `Status` = `Active` or `Archived`), `players`, `avatars`, `answers`
  (one row per player per question, including how often they changed it and how fast they answered).
- "New game" (on the podium, or the corner button) archives the current session and opens a new lobby.
- The schema is managed with EF Core migrations (`Data/Migrations`) and applied automatically on startup.
  After changing the entities: `dotnet tool run dotnet-ef migrations add <Name> --output-dir Data/Migrations`.

## Deploying to Railway

- Railway sets `PORT`; the app listens on it automatically.
- Set variables: `ConnectionStrings__Qvizz` (Neon, .NET format), `Admin__Password`, and
  `Game__PublicUrl` = `https://<your-app>.up.railway.app/game` so the lobby QR code points at the public address.
- Run a single instance (the live game lives in one process).
- The "keep phone screen on" feature needs HTTPS, which Railway provides.

## Quiz content

Edit `Quiz/quiz.json` and restart. Put images in `wwwroot/images/` and reference them as `/images/file.jpg`.

Host notes (shown on the host remote only, never on the big screen or phones): `"host": { "intro": "...", "lobby": ["..."] }`
at the top of the quiz for your welcome speech (a new line `\n` starts a paragraph) and lobby one-liners, and
`"host": { "before": "...", "after": "..." }` on any question. "Before" shows while the question is up (and as
"Coming up" on the standings before it), "after" once the answer is shown.
Question types: `MultipleChoice` (4 options + `correctIndex`, optional `optionImages`: 4 pictures shown with the options;
with empty option texts (`""`) the answers are only the pictures, shown large; optional `optionNames`: a name for each
picture, shown only once the answer is revealed), `TrueFalse` (`correctBool`),
`Grouping` (`pairs` of `left`/`right`, each with `text` and/or `image`), `ClosestNumber` (`correctNumber`, optional `unit`),
`Ordering` (3-6 `items`, each with `text` and/or `image`, listed in the RIGHT order top to bottom; players get them
shuffled; optional `topLabel` / `bottomLabel` notes beside the two ends, e.g. "Longest in the company" / "Newest").
On the phones, matching and ordering answers are swapped by dragging one onto another, or by tapping two.
Any question can override its time with `timeLimitSeconds`.
Any question can have an explanation, shown with the correct answer on the big screen (not on the phones):
`"explanation": "Why the answer is right"` and/or `"explanationImage": "/images/file.jpg"` (the picture takes the place of the
question's picture on the answer screen). Both are optional.
Any question can have a picture: `"image": "/images/file.jpg"`. It shows large on the presenter screen only
(landscape pictures between the question and the answers, portrait ones beside them). Add `"imageOnPhones": true` to show it on the
phones too (players can tap it to see it full screen). Use JPG/PNG/WebP around 1600px wide.

## Departments

Optional, set in `Quiz/quiz.json` under `"departments"` (a list of `name`, `teams` and `color`; `"enabled": false` switches it
all off). After their nickname, players may pick their department (or skip it, and change it later in the lobby). Their face is
then ringed in the department colour everywhere. After the awards, when at least 3 departments have players, the big screen
shows a department podium: the top 3 by **average** points per player (two decimals), so big departments don't win by size.

## Old games

The final screen shows the podium and places 4-10 (with a small button for everyone else); each phone shows the full
final standings. **Old games** (corner toolbar) lists every played game, newest first,
with its full standings, a grid of every player's answer to every question, each question with everyone's answers
(matching and ordering show the whole arrangement), and the awards. Games are kept in the database; without one,
old games are kept in memory until the server restarts. Each old game has a small **Delete** link (e.g. for test runs): it removes the game
with its players, drawings and answers for good, after a confirmation. The game being played can't be deleted. Games played before this feature show the current quiz's
questions, and matching / ordering answers only as "3 of 5 right".

## Look and feel

"Game Night × Trading Floor": a board-game table (cobalt board, white cards, plastic answer pieces,
players' drawn faces as pawns) with answers laid out like trading positions and scores as a ticker.

- The presenter screen is a fixed 1440×900 stage scaled to fit any laptop, TV or projector. Use the
  "Full screen" button in the bottom-right corner.
- The lobby shows faces for up to 30 players and switches to name tags above that.
- Fonts (Bricolage Grotesque, JetBrains Mono) and the SignalR client load from CDNs, so the
  presenter and phones need internet access.
- Approved design mockups: `.impeccable/mocks/screens/board.html`.
- After changing CSS/JS, bump the `?v=` number in `admin.html` / `game.html` so browsers reload them.

## Scoring

- Multiple choice: 100, true/false: 80, grouping: 20 per correct pair, ordering: 20 per item in its right place.
- Speed bonus for correct answers, in order of answering: 20, 18, 16, 15, 14 … 1, then 0. For grouping and ordering, anyone with at least one correct piece qualifies.
- Closest number: 100, 90, 80, 70, 65, 60 … 5 by distance, then 0. Equal distances share the better place.
- Streak: a question is "kept" with a correct answer; on matching / ordering with at least half the pieces right (2 of 4, 3 of 5);
  on closest number by being in the better half of all players (at least the closest). From the 3rd kept question in a
  row, each kept question earns +5 and the player gets a 🔥 on the standings. A miss or no answer resets the streak.
- Answers can be changed until the time runs out; the time of the last change counts for the speed bonus.
- Multiple choice / true-false end 3 seconds after every connected player has answered (`Game:EarlyEndSeconds`); any answer change
  in those 3 seconds starts them again, but a question never runs longer than its own time. The host can end any
  question at once with **End question** (presenter corner, or the host remote). Grouping, ordering and closest-number
  always run the full time, and whatever is on the player's phone at that moment is scored.
