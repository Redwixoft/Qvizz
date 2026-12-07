# Qvizz bots

Fake players for testing Qvizz with many people, without needing many phones.

## Use it

1. Double-click **`Start-Bots.cmd`** in the Qvizz folder.
2. Type your server address (e.g. `my-app.up.railway.app`) and press Enter.
   Next time just press Enter, it remembers the last one.
3. Press Enter for 40 bots (or type another number).
4. Open `/admin` and `/host` in your browser and run the quiz as usual.
   Join with your own phone too, to see the real player screen.

Each bot first opens the game page like a phone does (the page, its CSS and scripts), then joins, draws a little smiley avatar,
picks a random department from the quiz settings (about 1 in 7 skips it, as it's optional),
downloads every picture a phone would show (answer pictures, grouping pictures, faces), and answer every question with random answers
after a random "thinking" time. Sometimes they change their mind, and now and then one skips a question.
When you start a new game from the admin page, they join the new game by themselves.

After the game, on the final podium, about 7 in 10 bots send 1 to 3 cheers at random moments over the first 3 minutes,
from a short "GG!" up to a full 100-character message. With 40 bots that is more than the 20 the big screen shows at once,
so you also see the hold (the podium alone for 2 minutes), new cheers arriving, and the rotation every 10 seconds.

## Keys while it runs

| Key | What it does |
|-----|--------------|
| `D` | Drop 5 random bots, like phones losing Wi-Fi. They come back after 2-8 seconds as the same player. |
| `A` | Add 5 more bots. |
| `C` | 5 random bots send a cheer right now (only on the final podium, while they have cheers left). |
| `Q` | Quit. All bots leave. |

## What to look for

- **Errors** and **Answer errors** should stay at 0. An occasional `Time is up!` right at the end of a question is normal.
- **Download errors** should stay at 0, and **Slowest file** should stay low (a few seconds at most).
  All bots download from your one PC, so this is a little harsher than real phones.
- **Answered now** climbs to about 40 during each question.
- After pressing `D`, the dropped bots say "back in the game" and keep their score.
- **Cheers sent** climbs after the game; **cheer errors** should stay at 0.
- On the host screen: 40 players, the leaderboard, and the speed of moving to the next question.
- In Railway: CPU and memory on the service while the bots play.

Bot games are saved in the game history like real ones, so start a new game afterwards,
before the real event.

Without the questions: `Start-Bots.cmd https://my-app.up.railway.app 40`
