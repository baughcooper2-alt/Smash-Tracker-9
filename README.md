# Smash Tracker

A win/loss tracker for solo and doubles matches, built as an installable Progressive Web App (PWA).

## Files

- [index.html](index.html) — the app itself (self-contained, no build step required)
- [manifest.webmanifest](manifest.webmanifest) — PWA manifest (name, icons, theme colors)
- [service-worker.js](service-worker.js) — network first: every open loads the newest version, and the saved copy is used offline
- [support.js](support.js) — generated runtime support code; do not edit by hand (see the file header for the rebuild command). One small speed fix is hand-applied to it and to the copy bundled inside index.html: list items inherit the page's values instead of copying them all, which made big tabs render several times faster. Re-apply it if the file is regenerated.
- [roster-seed.json](roster-seed.json) — seed/exported match and roster data
- [icon-192.png](icon-192.png) — app icon
- [remote.html](remote.html) — phone remote: a simplified controller that logs games straight into the synced data
- [sounds/](sounds/) — recorded sound effects (CC0 / CC BY / CC BY-SA, see [sounds/CREDITS.txt](sounds/CREDITS.txt))
- [photolog.js](photolog.js) — reads a photo of the results screen for photo logging, shared by the tracker and the phone remote
- [fx.js](fx.js) — win / loss / six-stock animations and the snow, shared by the tracker and the phone remote
- [sync.js](sync.js) — cloud sync engine shared by the tracker and the phone remote
- [ranked-core.js](ranked-core.js) — the ranked maths (divisions, Glicko-2, the estimated rating, seasons), shared by the Ranked tab and the server; tests in [tests/ranked-core.test.js](tests/ranked-core.test.js) (`node tests/ranked-core.test.js`)
- [ranked.js](ranked.js) — draws the Ranked tab, the placement reveal, promotions, weekly recaps and the after-game rank card
- [api/ranked.js](api/ranked.js) — Vercel function that collects real doubles results from start.gg, rates every duo and serves the leaderboard (the start.gg key stays on the server)
- [vercel.json](vercel.json) — the Monday 6:00 AM ET update schedule for the ranked data
- [api/sync-config.js](api/sync-config.js) — Vercel function that hands the browser the Supabase URL and public key
- [supabase/schema.sql](supabase/schema.sql) — database tables and access rules for cloud sync
- [fonts/](fonts/) — M PLUS 1p, a free lookalike of the square, heavy type in Smash Ultimate's menus, used for every tab, screen, pop-up and the phone remote, with headings and buttons slanted like the game's (SIL Open Font License, see [fonts/OFL.txt](fonts/OFL.txt))
- [vendor/](vendor/) — third-party libraries (supabase-js for sync, qrcode-generator for the phone QR code)

## Running locally

This is a static site with no build step. Serve the folder with any static file server and open it in a browser, for example:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Installing as a PWA

Once served over `http`/`https`, most browsers will offer an "Install" or "Add to Home Screen" option, using the icon and metadata from [manifest.webmanifest](manifest.webmanifest).

- **iPhone / iPad:** open the site in Safari → Share → **Add to Home Screen**.
- **Mac (Safari):** File → **Add to Dock**.
- **Mac (Chrome):** the install icon at the right of the address bar, or ⋮ → Cast, save, and share → **Install page as app**.

An installed app keeps its own storage, separate from the browser tab. Open the app once, go to **SYNC** and sign in; after that it loads your data from the cloud every time, with no restoring from backups.

## Cloud sync and phone remote

Sign in on the tracker's **SYNC** tab and your games, fighters, KOs, roster and portraits live in a Supabase database that every signed-in device reads and writes live. The phone remote (`remote.html`, linked by QR code on the SYNC tab) has two screens. **LOG GAME**: pick fighters, count KOs, tap WIN/LOSS, pick stocks. **SESSION**: today’s record, win rate, stock diff, streaks, KOs, six-stocks, momentum, your picks, toughest opponents and every game. It works even when the tracker is closed. Every device keeps a local copy, so it still works offline and catches up when it reconnects.

One-time setup (Supabase + Vercel): see [SYNC-SETUP.md](SYNC-SETUP.md). Without it the tracker works exactly as before, saving on the device only.


The phone remote has three tabs: **LOG** (with its own game timer), **SESSION** (tonight) and **STATS**: all-time record and win rate, 1v1 / 2v2, streaks, stock diff, average game length, the last 20 games, the last 7 / 30 / 90 days, Cooper's and Nathan's top 5, best duos, rivals and stages, updating live as games sync.
## Phones

- **Swipe** left or right on the page to move to the next or previous tab (charts, the tab bar, buttons and inputs don't trigger it).
- **Tab bar:** shows the four tabs you use most plus **⋯ MORE**, which opens the rest as big menu tiles. When you're on one of those, the MORE button shows its name. The bar is worked out once per visit so it never reshuffles under your thumb.
- **Haptics:** wins, losses and six-stocks each have their own vibration pattern, and the remote ticks on taps (with its own patterns for rematch and undo). Switch it off in the MORE sheet on the tracker or the remote's footer. Vibration works on Android; iPhones don't let web pages vibrate.

## Look

The tracker and the phone remote are styled after the Smash Ultimate menus: a rounded heavy typeface, a black header with a red edge, tabs as slanted colour tiles (Home red, Session orange, Stats blue, Random green, Tiers pink, Roster gold, Sync purple) with a yellow frame on the one you're on, black slanted plates for section titles, slanted tiles for the big buttons (Resume Session, WIN, LOSS) that light up with a yellow frame, striped backgrounds, and a black info bar along the bottom on computers that describes the current tab and shows the time. The character select matches too. On a computer it has a yellow slanted banner with a red round back button, a yellow frame on the hovered fighter, and striped player cards in each player's colour (P1 red, P2 blue, CPUs grey) with white name plates. On phones the fighter picker is a dark select screen with portrait tiles, name strips and a yellow frame on the current pick. Switching tabs is a quick two-step: the tab you tapped lights up immediately, the current page fades and slides out (about 0.15s), the page jumps back to the top while it's invisible, and the new page fades and slides in from the side you're heading toward (about 0.35s). It only animates opacity and position, so it stays smooth on phones and works in every browser; reduced-motion settings turn it off. On phones the tab bar scrolls itself to keep the current tab in view. It's an inspired look built from scratch, with no Nintendo logos or artwork.

**Dark mode:** the theme button in the header cycles **🌗 AUTO** (follows your phone or computer's light/dark setting and switches with it), **🌙 DARK** and **☀️ LIGHT**. Dark keeps the same look on charcoal: the colour tiles, yellow frames, stripes, slanted plates and charts all carry over, and the Prime Time heatmap uses darker fills. The phone remote follows the same setting on that device and has its own **THEME** switch in the footer. The choice is saved per device, and the page starts in the right mode so it never flashes white.

## Home page

Home shows a **Top 10 for each player** — Cooper (his own fighter in every game) and Nathan (his doubles picks plus any 1v1 where he's tagged as the rival), ranked by wins. The **ALL / 1V1 / 2V2** switch filters both boards, and tapping a fighter opens its breakdown.

## Character select (computer)

On a computer (any window 900px or wider), tapping a fighter slot on **SESSION** opens a full-screen character select modeled on Smash Ultimate's: portrait squares in the game's roster order (DLC before the Miis, with a **?** Random square at the end), and a player card for each slot along the bottom. Picks go in order: **P1 Cooper → P2 Nathan → CPU → CPU** (1v1 is P1 Cooper → the opponent, labeled with the tagged rival if there is one). Each pick moves on to the next card; click any card to jump back to it. Hovering a square previews it on the active card, and P1 / P2 / CPU badges mark who's on which fighter. Type to search, **Enter** picks the highlighted match (or closes when the search box is empty), **Tab** switches cards, **Esc** closes. Phones keep the original pop-up picker.

## Shortcuts and effects

- Keys **1**–**9** switch tabs (Home, Session, Stats, Rivals, Awards, Random, Tiers, Roster, Sync) and **0** opens Ranked. **W** or **L** starts logging a win or loss. Then a number picks the stocks (**0** skips) and **Esc** cancels. **R** sets up a rematch of the last game, **Y** opens the year in review.
- Logging a game plays a Smash-style results screen: a **GAME!** slash, then both teams' portraits with the winners lit up in gold and the losers greyed out. Confetti for a win, a shake for a loss, and a bigger gold celebration for a flawless win (a six-stock in 3-stock 2v2, a three-stock in 1v1). Flawless games are gold in the match log and counted as **SIX-STOCKS** on Home and Stats. The phone remote shows the same results screen.
- Each result has a recorded sound, never the same one twice in a row. Wins: one of eight victory jingles and fanfares (orchestral, chiptune, sax), the short ones with a crowd, applause or fireworks under them. Six-stocks: a big fanfare (Hyper-Ultra-Fanfare or a title-bout fanfare) with a stadium crowd going wild. Losses: one of eight (game-show buzzer, arcade lose, wah-wah, sad trombone, life lost, game-over trumpet, a lost-bout sting, a fail sound).
- A **commentator** reacts to each game with a quick line, with the music ducking under it. What it says depends on how the game went: a six-stock ("Six stock! Somebody call the police!"), a blowout win ("Cooper, you're cooking!"), a close win ("Ugly, but it counts."), a close loss ("So close! Run it back."), a bad loss ("Come on Cooper, what was that?"), and streaks of 3, 5, 7, 10 or 15 ("He's on fire!" / "Three straight losses. Take a breather."). Doubles games add lines for Nathan. A game handed off to Nathan gets no commentary. The **🎙** button in the header opens the **Commentator** sheet. Pick **Classic · Her**, **Classic · Him**, **Hype** (loses it over everything), **Salty** (roasts you, win or lose), **British** ("jolly good show, chaps"), **My Lines** or **Off**, with a ▶ sample on each. Under **My Lines** you can write your own lines for each situation (six-stock, big win, close win, close loss, bad loss, plain win/loss, win and losing streaks), one per row with a ▶ test. They're spoken by your device's built-in voice and synced with the rest of your data. Switch **Mix in** on to have your lines turn up now and then whatever pack is picked. The 60+ lines were generated with the open-source Kokoro text-to-speech model and live in [sounds/voice/](sounds/voice/). Result and interface sounds only play on the tracker: a game logged on the phone remote plays its sound on the computer, and the phone stays silent. Tabs, buttons, KO counters, the fighter picker and random rolls have short, quiet interface sounds too. The **🔊 SOUND** button in the header turns all of it off. On iPhone, the ring/silent switch also mutes them. Sound credits and licenses are in [sounds/CREDITS.txt](sounds/CREDITS.txt).
- Achievements pop up at the top of the screen when you unlock one (after the results screen).
- The snow can be turned off with the **SNOW** button in the header (or **SNOW OFF** at the bottom of the phone remote).

## Session extras

- **Auto rivals:** when you play the same opposing characters twice in a row (no more than 3 hours apart) and no rival is set, the tracker (and the phone remote) asks who's playing them. Pick an existing rival, type a new name, or tap **JUST CPUs** so it won't ask about those opponents again. Naming them sets that person as the rival and tags those games, so they count in the Rivalry Ledger. If the same characters come back later, the question suggests the same name ("Jake AGAIN?").
- **Same name, same rival:** typing a name you've used before (in that question, under PLAYING AGAINST, on the Rivals tab or when editing a game) picks that existing rival instead of making a new one, whatever the capitals or extra spaces ("jake", "JAKE " and "Jake" are all Jake). A **SAME RIVAL: JAKE** toast confirms it. Rivals already split that way are merged automatically when the tracker opens (or when such data arrives from another device): tagged games, hand-set W–L and the auto-rival memory all move to the spelling with the most games, and a **MERGED DUPLICATE RIVALS** toast says which.
- **Rivals switch off with the opponents:** any rival, whether named from that question, picked by hand under PLAYING AGAINST, or restored by a rematch, is tied to the opposing characters it was set with. It switches off as soon as either opposing fighter changes (or you switch 1v1/2v2), with a short message saying so. Pick your fighters first, then the rival.
- **Momentum** bar under today's record: a marker that slides toward **ON FIRE** or **ICE COLD** based on today's last 8 games, with newer games and bigger stock margins counting more.
- **📷 PHOTO LOG** (first button under WIN / LOSS on the tracker, **LOG FROM A PHOTO** on the phone remote): take a photo of the results screen, or pick one, and the app reads it on your device. Nothing is logged until you check it on the confirm sheet.
  - **Only Cooper and Nathan's panels are read.** They're always the two far-left panels and always the same team colour. The reader finds the far-left block of one strong team colour (blue, red, green or yellow) on the whole photo, crops just that block from the original photo at full detail, and does everything else inside the crop. The other team's panels never get read, whatever stats page they're showing. In 1v1 it's the single far-left panel. If the crop turns up no stats at all, it falls back to reading the whole photo.
  - **Inside the crop.** The block splits into two equal columns: left Cooper, right Nathan. A readable P1 tag pins Cooper's column start and the name row; the tilt comes from the block's top edge (or the tags). For each of them it reads the **KOs**, **Falls** and **SDs** rows (Falls show as negatives like "-2", which counts as 2). A row label hidden by the art is placed from the other rows, or copied from the teammate's panel. Each row is read as one tall strip, keeping only digit-sized marks centred on that row.
  - **Both stats pages.** If Cooper's or Nathan's panel shows the other stats page (KOs and Falls as rows of little character faces, plus Self-Destructs and Damage Given / Taken), the faces are counted instead: anything on the row that stands out from the row's own background and is about a face in size, in an unbroken run from the label, with "x2" after a face counting it twice. Thin row lines are wiped first so they don't glue onto the faces, and the faces may sit on the label's line or just under it. Self-Destructs is read as a number like SDs.
  - **Photos at an angle.** When the same row's label is read in both panels, the tilt is taken from that pair (perspective makes the panels' top edge lean more than the stats rows). Number strips run right up to the next panel, since the numbers sit at the far right, ignore marks cut off by either end (bits of panel border), and keep only the one line of digits nearest the row's middle.
  - **Fighter names** tolerate the letters OCR mixes up in the game's italic font ("CLOUP" for CLOUD) and match on the end of a name as well as the start ("VNETTA" for Bayonetta).
  - **Who won** comes from the placement number at the top right of Cooper's panel (1 = win), found by colour (gold for 1st, white for 2nd) and shape. If that isn't in the shot, the Falls row decides: if your team fell as many times as it had stocks, it's a loss.
  - **Stocks left**: a win is your stocks minus your falls **and SDs** (on the results screen a self-destruct isn't counted in Falls: the other side's KOs add up to your Falls alone), and a loss is their stocks minus your KOs (an estimate). The Falls rule for who won counts SDs the same way.
  - **Fighters: Cooper's and Nathan's.** Each panel's name row is cut out and read letters-only; a name, or the start of one ("BOWS" for Bowser), is a sure match (**READ**). Names that wrap onto two lines ("ZERO SUIT" / "SAMUS") are joined, and the match that explains more of the text wins, so Zero Suit Samus isn't mistaken for Samus. Otherwise the colours of the character art are compared with the portraits, nudged toward the fighters each of you plays (**GUESS**), with runner-up faces to tap (**PICKED**). The opponents' fighters come from the Session picks. The app remembers what confirmed fighters looked like in your photos (on that device), so the same TV reads better next time.
  - **Built for real TV photos.** It smooths out the TV's pixel grid (moiré), compares brightness locally so glare and dark corners don't hide text, retries a zoomed-in crop when the TV is small, and reads each number on its own with a shape check. A number it isn't sure of shows as a yellow **?** rather than a guess.
  - **🔍 HOW IT READ IT** swaps the photo for a diagram drawn on your phone: the area that was read, the Cooper / Nathan columns, every KOs / Falls / SDs row with the number it read, the name rows and the placement box, plus the result and the reader's version. **⤓ SAVE PHOTO** saves or shares the original photo (on iPhone: the share sheet). If a photo reads wrong, screenshot the diagram and send it with the saved photo so the reader can be tuned.
  - **Built for iPhone.** Big photos are shrunk in halving steps (shrinking in one go skips pixels and turns the TV's pixel grid into moiré), and the reader keeps its canvas memory low and frees it as soon as it's done, because Safari has a tight limit on canvas memory.
  - **The sheet** shows the photo, how it decided, WIN / LOSS, fighters, the stock count, and Cooper / Nathan steppers for KOs, Falls and SDs. Changing Falls or KOs updates the stock count unless you've tapped a stock. **WHAT THE CAMERA READ** shows the raw text. Then **✓ LOG IT** (or **↺ RETAKE**). Falls and SDs are saved on the game too.
  - The OCR engine (open-source Tesseract) downloads about 7 MB from jsDelivr on first use. For the best read, fill the frame with the TV and get the stats rows in.
- **Fighter roulette** (top of the **RANDOM** tab): a slot machine with one reel for Cooper, plus one for Nathan in 2v2, filled from the fighter mix below it. Pull the lever (or **PULL!**) and the reels spin, tick and slow down, landing one after the other. The names stay hidden until each reel stops. **USE THESE** sends the fighters to Session. Each player gets one **VETO** a night: it re-spins just their reel and won't land on the same fighter again. When the fighter mix is a duos preset (like Favorite Duos) and you're in 2v2, it lands on one of those duos, with Cooper and Nathan in a random order, and a veto re-spins to a different duo. The line under the title says what it draws from, and the footer shows whose veto is still ready tonight. The reels scale to the screen (one size on phones, bigger on a computer).
- **NEW RECORD!** alerts: when a game breaks a Record Book record, a popup with the commentator's hype line shows the new mark and the old one. It covers longest win streak, most games, six-stocks and stock haul in a day, Cooper's and Nathan's most KOs in a game, most days in a row and most fighters in a day. Each record alerts at most once a day, and only once you have a few games logged (no popups for a brand-new history).
- **↻ REMATCH** strip (tracker and phone remote): shows the last game, and its **WIN** / **LOSS** buttons put that game's exact setup back (mode, all four fighters, stage, items, stocks, rival) and go straight to the stock prompt.

## Graphics and swipes

- **Night card:** **🖼 NIGHT CARD** on the match log draws a picture of tonight (or the last night you played) to save or share: the record, win rate and stock diff, every game as a square, Cooper's MVP fighter with its portrait, the best moment (a six-stock, the longest run, or the biggest win), the duo of the night, KOs and the all-time record.
- **Streak flame:** a flame next to the current win streak on Session and on the Home career record. It grows at 4, 6 and 10 wins (10+ burns blue).
- **Hot fighters:** a fighter that has won its last 3+ games for a player gets a glowing ring, on the Session fighter slots ("🔥 4 STRAIGHT") and in the Home Top 10 (🔥).
- **Record ticker:** the Home career record rolls up from what it was the last time you looked, with a "+5W · +2L since you last looked" tag. Tonight's W–L on Session flips when a game is logged.
- **Stock icons pop off** one by one at the bottom of the screen when a loss is logged.
- **VS clash:** once both sides are picked on Session, the two teams slide in with a big VS (after the picker closes).
- **Podium:** the Home Top 10 boards show their top 3 fighters on a gold, silver and bronze podium.
- **Quick log (phones):** a **⚡ LOG** button on every tab except Session opens one sheet with tonight's matchup and big buttons: tap WIN BY or LOSS BY with the stock count and it's logged. **–** logs without stocks. Session keeps its own WIN / LOSS buttons.
- **Favorites:** long-press any fighter (or right-click on a computer) in the pickers, on the Roster tab or in the Home Top 10 to ★ it. Favorites get a ★ FAVORITES row at the top of the phone picker (and sort first in its grid), and a strip above the computer character select.
- **Bulk edit:** **☑ SELECT** on the match log, tap games to pick them (or ALL), then set the stage, items, rival or stock count for all of them at once, or delete them (tap twice). **◀ / ▶** browses earlier nights in the match log, **TONIGHT** jumps back, and the night card follows the night you're looking at.
- **Game timer:** ⏱ START GAME TIMER above WIN / LOSS (tracker and phone remote). During a session it runs by itself: logging a game starts the timer for the next one (**AUTO ✓**; tap AUTO to turn that off), and **↻** restarts it when the match actually begins. An auto-started timer that runs past 15 minutes (a break) isn't saved. Each timed game gets a **⏱ 3:42** pill on its match-log row (tap it to edit), the "logged" message shows the time, and Stats gets an ⏱ AVG GAME tile.
- **Edit a game's length:** the edit window has a ⏱ GAME LENGTH box: type 3:45 (or just 4 for 4:00), nudge it −1m / −15s / +15s / +1m, or CLEAR it.
- **Picker sorting:** RECENT / MOST PLAYED / WIN RATE / A–Z on the phone picker, and GAME ORDER / MOST PLAYED / WIN RATE / A–Z on the computer character select. Remembered on the device.
- **🎲 Random favorite:** picks one of your ★ favorites for the slot (phone picker and computer character select).
- **Recent duos:** in 2v2, picking Cooper's or Nathan's fighter shows your last 8 duos; one tap sets both of you.
- **Typo-proof search:** "bowsr" finds Bowser, "dk" Donkey Kong, "kkr" King K. Rool, "zss" Zero Suit Samus, "game watch" Mr. Game & Watch.
- **Breathing portraits:** the picked fighters on Session breathe slowly (hot fighters pulse instead).
- **Profile ribbons:** fighter profiles carry ribbons like MAIN, IRON MAN, SIX-STOCK KING, CLUTCH, MOST IMPROVED, GIANT SLAYER, KO MACHINE, NATHAN'S MAIN, HOT HAND, ★ FAVORITE, ROOKIE and VETERAN. Hover one to see why.
- **Form weather:** the Session scoreboard shows a forecast from your last 5 games: heatwave (5 wins), sunny, partly sunny, cloudy, rain (1 or 0 wins) or a storm on a 4+ loss skid.
- **Floating +N:** after the WIN / LOSS splash, a +2 (or −2) floats up off tonight's score.
- **Trophy drop:** trophies earned since you last opened Awards drop onto the shelf with a NEW tag.
- **Shooting stars** streak across the screen on a six-stock.
- **MVP orb:** a glowing orb and MVP tag next to tonight's best fighter (2+ wins) in TODAY BY FIGHTER.
- **Rival lightning:** games tagged to a rival get a flickering lightning border in the match log.
- **Match log calendar:** 📅 next to the night picker opens a month calendar; days you played are colored by how they went. Tap one to open that night.
- **Mini scoreboard:** while a session is going (a game in the last 3 hours), every other tab shows a small TONIGHT 5–2 pill with the streak and your fighter. Tap it to jump back to Session.
- **Reorder favorites:** drag the ★ FAVORITES chips (phone picker) or tiles (computer character select) into the order you want.
- **Split view (computer, 1200px+):** turn it on in 🎨 and Session gets a live column of your pinned Stats cards (or Win rate goal, Decision points and Last win clock if nothing's pinned).
- **Swipe to edit:** on a phone, swipe a game in the match log to the left for big **EDIT** and **DELETE** buttons (tap the row to close it).
- **Play calendar** (Tiers tab): a **GAMES / RECORD** switch. RECORD colors each day by how it went, red for a losing day, green for a winning one, deeper the more lopsided.

## Tab changes

Switching tabs crossfades: the old tab slides a little and fades out while the new one slides in from the side you're heading, and the header, tab bar and info bar stay perfectly still. Browsers without that feature swap the tab at once with a short slide-in. Pages open at the top, and nothing animates if your device asks for reduced motion.

## Style & theme (🎨 in the header)

Switches saved on this device (light / dark stays on the AUTO button):
- **Tab patterns:** each tab has its own faint background: grid paper on Stats, dots on Rivals, sunburst on Awards, confetti on Random, chevrons on Tiers and more.
- **Speed lines:** animated speed lines behind Session (they stop if your device asks for reduced motion).
- **Broadcast mode** (off by default): an esports-style score bug (LIVE · tonight's record · all-time win rate · streak · rival) and a lower-third that slides in after every game ("GAME 7 · WIN · 3 STOCKS — Bowser def. Terry").
- **Rival night look:** when a rival is tagged under PLAYING AGAINST the header turns red and black, the background gets a red glow and a RIVAL NIGHT · VS JAKE strip appears.
- **Champion trim:** during a 5+ win streak every card gets a gold edge, with a gold CHAMPION TRIM strip under the header.
- **Breathing portraits** and **Split view** on/off.

## Year in review

**★ YEAR IN REVIEW** on Home (or **Y**) opens story-style cards for the year: games and record, Cooper's and Nathan's mains, best duo, best month, longest win streak, six-stocks, your nemesis and favorite victim, biggest night, prime time, clutch factor and achievements, ending with a summary you can copy. Cards advance on their own every 6 seconds. Tap the right side (or **→**) to go forward, the left side (or **←**) to go back, **Esc** to close. If you've played across more than one year, year chips at the bottom switch between them.

## Ranked tab

**RANKED** (key **0**) is a simulated ranked doubles mode for Cooper & Nathan, measured against real competitive doubles teams. It's fan-made and never presented as an official Nintendo ranking. Setup: see [SYNC-SETUP.md](SYNC-SETUP.md#ranked-doubles-data).

- **Your rank:** an animated emblem for each division (Bronze I to Elite), rating, division progress bar, confidence meter, estimated global percentile, weekly change, season win %, highest rank and a season countdown, with banners showing each player's most-played fighter.
- **What counts toward the rank:** by default only real tournament results: your start.gg sets and placings, plus sets played in **TOURNAMENT** mode (a set with a tournament name) or marked as tournament sets on the Overview tab. You start unranked at 1000, like every start.gg team. Ranked games and casual sets still count toward rival records. Settings → WHAT COUNTS TOWARD YOUR RANK switches back to rating every ranked game and set.
- **RANKED / QUICK PLAY / SET / TOURNAMENT** switch at the top of the Session tab (and followed by the phone remote). **Quick Play** games are tracked in every stat but never change your rank. **Ranked** games are rated like Elo against an average Quick Play team (the baseline), so the more you win the less each win is worth, and the stock margin scales the swing the way World Football Elo uses goal difference (×1 for 1 stock, ×1.5 for 2, up to ×2.1 for a six-stock). **Set** plays a best of 3, 5 or 7 against a named opponent: it's rated once when decided, against that opponent's own rating, which moves the other way. Opponents start at your rating, or at their start.gg duo's rating once linked from the **Set ladder** card. Ranked games tagged to a rival (PLAYING AGAINST) are rated against that rival the same way, so a rival who keeps beating you climbs, and beating them next time pays more. Every rival gets a rating from your games against them and is ranked on its own **Rival rankings** board (Leaderboard tab, switch at the top) by their win–loss record against you (win rate smoothed so one lucky win doesn't top the board; rivals above your row have beaten you more often than you've beaten them), kept separate from the **start.gg rankings** of real tournament duos; the **Rival ladder** card shows where each would land among start.gg teams. A set auto-closes when someone wins it and the switch goes back to the mode you were in. Games logged before the switch existed count as ranked (changeable in Settings), and a game handed off to Nathan is never rated.
- **Tournament sets** from start.gg are rated against the opposing duo's current Glicko-2 rating (more for a sweep), and each event adds a finish bonus or penalty (up to ±15) for placing above or below where the field's ratings say you should. Every real duo on the leaderboard is rated with Glicko-2 over all collected sets, matched by both start.gg player IDs so a new partner is a new duo. Everything is replayed from the match log, so editing or deleting a game recalculates the ladder. Until you have enough tournament sets the rank shows as a range (e.g. *Platinum II – Diamond I*) with its confidence.
- **Placements:** the first 10 rated results of each season (ranked games, sets, tournament sets) swing twice as hard, with a pip after each one and an animated reveal after the 10th.
- **After every doubles game** a rank card shows the rating change and division progress; crossing a division plays a promotion celebration or a demotion animation with its own sound (a 15-point buffer stops one loss from flipping you back).
- **All-time rank** by default: one continuous rating from your first ranked game, with placements once. Seasons are optional in Settings: 3 months starting December 1 (Season 1 = Dec 2026 – Feb 2027), each starting from the last rating moved 40% back toward the baseline, with an archive of starting, final and peak rank, record, rating change, achievements and weekly reports.
- **Weekly recap** every Monday at 6:00 AM ET (games, W–L, rating change, previous → current rank, best character combo, longest streak, percentile change, comparison with tracked teams, progress to the next rank). It pops up once on the first open after Monday 6 AM, and every past week can be replayed.
- **Global leaderboard:** every rated duo with position, weekly movement, emblem, rating, W–L, win %, sets, recent form, events and last activity. Filter by all-time, season, 30 or 90 days, North America, online or offline and minimum sets, search by player or team, tap a team for its tournaments and sets, and pin your estimated position (shown dashed as *ESTIMATED*, never mixed up with verified entries).
- **Compare** any real duo with yours side by side (rating, win %, games, events, last 30 days, consistency, highest rank, weekly change), with a rating distribution chart and insights that only state what the data supports.
- **Calendar:** upcoming Smash Ultimate doubles on start.gg with date, registration deadline, online/offline, entry fee, registered teams and a registration link. Mark them interested, registered or completed, and **CONNECT RESULTS** (or paste any start.gg event link) to pull your sets in as verified.
- **Achievements:** First Rank, Welcome to Gold, Diamond Duo, Road to Elite, Ten Straight Wins, Fifty / Hundred Ranked Victories, Competitive Debut, Tournament Champions, Giant Slayers, Comeback Kings, Top 25% / 10% / 1% (the tournament and percentile ones only unlock from verified results).
- **How it works** explains every calculation with the live numbers, and **Settings** sets your start.gg players, rank thresholds (provisional, calibrated to the benchmark's distribution, or custom), season length, minimum verified sets, minimum sets for benchmark teams, refresh frequency, the Quickplay offset, the after-game card and rank sounds. Ranked settings sync like everything else.
- **All-time history:** after the first 120 days are in, the server keeps walking back a month at a time to Smash Ultimate's launch (Dec 2018), newest first, in the background. Ratings and each duo's all-time record use everything; the leaderboard's 30/90-day, region and online/offline filters use the last year of sets. The tab shows how far back it has got.
- **Data updates:** a Vercel cron collects new results every Monday at 6:00 AM ET; if it hasn't run, opening the app after that time starts it. **REFRESH COMPETITIVE DATA** runs it by hand (at most every 15 minutes). The tab shows the last update, API status, tournaments tracked and ranked teams. If start.gg is down, the last results stay and the error is shown; nothing is ever made up.

## Rivals tab

**RIVALS** collects everyone you've played for real (games tagged under PLAYING AGAINST, or named when the app asks after the same opponents twice):
- Overview tiles: rivals tracked, games against rivals (and their share of all games), your record against rivals, your toughest rival, and the rival you lead by the most. Tap the toughest rival or the biggest lead to open them.
- **Every rival at a glance:** one row per rival with a line from 50% to your win rate against them (green if you're ahead, red if behind) and a dot sized by games played. Tap a row to open that head to head.
- **Every number comes from one calculation**, so the overview, head to head and ledger always agree. Games count in the order they were played, a name counts the same whatever the capitals or stray spaces ("Jake", "jake ", "JAKE"), and a game with no stocks logged counts as 0 in the stock diff instead of breaking it. A W–L set by hand on a ledger card is added to the record and lead (with a note saying how much was hand-set); streaks, stock diff and the rest count logged games only.
- **Filters:** ALL TIME / 90 DAYS / 30 DAYS / 7 DAYS / TODAY and BOTH / 1V1 / 2V2 narrow the head to head.
- **▶ PLAY THEM NOW** sets the rival under PLAYING AGAINST and jumps to Session.
- **Tap any recent-form square** to edit that game. The **game list** shows every game against them (newest first): **✎** edits one, **✕** untags a game that wasn't really against them.
- **BEST PICK** (Cooper's best fighter against them, 2+ games) and **THEIR MAIN** (the fighter they bring most, with your record against it). Best picks are ranked so one lucky win doesn't outrank 10–2.
- **Head to head:** tap a rival for a VS banner with the record, win rate and who holds the belt, then win rate, lead, current streak, best run and worst skid, stock differential (and per game), close-game record, six-stocks by you and by them, and when you first and last played. Below that: a recent-form strip, a running-lead chart (wins minus losses, game by game), the fighters they bring with your record against each, your best picks against them, and splits by 1v1/2v2, stage and items.
- **All rivals · ledger:** the rivalry cards (with hand-edited W–L) moved here from Stats. Tap a name to open its head to head. **✎ RENAME** renames a rival everywhere (tagged games, hand edits, the auto-rival memory); renaming to another rival's name merges the two, which fixes a record split by a typo.

## Awards tab

**AWARDS** holds the achievements and the milestones (moved from Stats and Tiers), with a summary of achievements, milestones and challenge stars at the top.

- **Trophy shelf:** every achievement as a trophy on four shelves (platinum, gold, silver, bronze). Earned trophies come first; locked ones are grey. Hover a trophy (or tap it on a phone) for a card with how it's earned and, if you have it, the date and time you unlocked it plus the game that did it (game number, result, matchup). Locked trophies show your progress and how many to go.
- **Sticker book:** a round sticker for every month you've played, gold for 70%+, silver 60%+, bronze 50%+ and red for a losing month, with ★ for a six-stock month, 🔥 for a 10-win run and 💯 for 100 games.
- **171 achievements** in bronze, silver, gold and platinum, across ten categories: wins, streaks, six-stocks, fighters, duos, KOs, sessions, stages and items, challenges, and fun. 71 were added in this update, including 1,000 wins, 65% over 200 games, rubber matches, revenge wins, stay-or-switch wins, winning nights, 25-win streaks, Friday the 13th, Valentine's Day, leap day and New Year's Eve. Anything you'd already earned is marked as seen, with one "new achievements" note.
- **Milestones:** 84 rungs in 15 tracks, each with a progress ring showing how close the next rung is: wins (100–2,000), win streaks (5–40), games played (50–3,000), six-stocks (1–100), best fighter win rate (55–90%), team KOs (100–5,000), roster explored (10–85), duos tried (10–150), stock differential (+25 to +1,000), sessions (10–365), days in a row (3–30), rival wins (5–250), challenges (1–100), close games won (10–100) and winning nights (10–100).
- **Career milestone banners:** logging your 100th, 250th, 500th… game, or your 50th, 100th, 250th… win, brings up a banner with confetti after the WIN splash.

## Challenges

**Challenges** on Home is a weekly board of six, built around fighters and duos you never touch:
- two fighters for Cooper and two for Nathan that they've never (or hardly ever) played, each needing one win (★)
- a duo you've never run together, needing two wins (★★)
- one bonus (★★★): both of you on the same fighter, three wins with a fighter Cooper rarely uses, a blowout win with one, or beating your nemesis opponent twice

**PLAY IT** loads that challenge's fighters (switching to 2v2 when it needs Nathan) and opens **SESSION**. Cards light up green when a win with your current setup would count, and the Session tab has a short list of open challenges. Finishing one shows **CHALLENGE COMPLETE** with a commentator line. Completed challenges and stars are saved and synced, and they count toward the challenge achievements.

A new board arrives every Monday, announced with "A NEW CHALLENGER APPROACHES!". It's the same on every device, since it's built from the week and the games played before it started. **⟳ SHUFFLE** (tap twice) swaps in a new set; progress on unfinished challenges restarts from that moment, and completed ones stay completed.

## Fighter profiles

Every fighter has a full profile page: a big portrait, record and win rate on your side, first and last time played, the last 20 games as a form strip, Cooper / Nathan / 1v1 / 2v2 splits, best teammate, best stage, nemesis (worst losing matchup), favorite victim, its record when it's on the other side, close-game record, six-stocks and Cooper's KOs per game. Open one from **FULL FIGHTER PROFILE** in a Top 10 fighter's breakdown, **PROFILE ▸** on the Roster tab, or a clutch fighter. **◀ / ▶** (or the arrow keys) step through every fighter you've played.

## Stats additions

- **Top of the page:** **Doubles Synergy** (your best Cooper + Nathan pairings) and the **Streak Board** (current streak, best win run, worst skid) sit side by side right under the range bar, on phones too. The old Fighter Breakdown table is gone; the Roster tab and fighter profiles cover per-fighter records.
- **Range:** a bar at the top of STATS picks **ALL TIME / 90 DAYS / 30 DAYS / 7 DAYS**. It applies to the charts, the 1v1/2v2, stage and item splits, the KO tiles, Prime Time and Clutch (the record book, report card and fighter tables stay all-time).
- **Expand any chart:** the **⤢** button next to a card's title (stock margin, win rate, Prime Time, Clutch, KOs, history scrubber, record book, report card) opens it full screen with taller charts and the range bar on top. **Esc**, **✕ CLOSE** or tapping outside closes it.
- **Sections:** the Stats cards are grouped under headings: OVERVIEW, FIGHTERS & DUOS, FORM & TRENDS, RECORDS, STAGES & ITEMS and HISTORY, with **JUMP TO** chips under the range picker. (If you reorder cards yourself with ⇅ ARRANGE the headings step aside; RESET brings them back.)
- **? on every card:** tap the little ? in a card's corner for what it shows and how it's worked out.
- **Win rate goal:** pick an all-time win rate (slider, − / +, or a quick 50–90% chip; it's remembered) and switch between **BOTH**, **1V1** and **2V2** (also remembered) to count every game or just one mode. It tells you what it takes from your current record: how many wins in a row get you there, how much each loss adds to the climb, how many games at your recent pace (your last 50) and about how many nights that is, and what record over the next 20 / 50 / 100 games would do it. If you're already above the goal, it shows how many losses in a row you can afford before dropping under it. A bar shows where you are against the goal. Once you've picked a goal, crossing it with a win in the chosen mode sets off confetti and a **GOAL REACHED** banner (after the WIN splash).
- **Compare:** put two fighters (Cooper's or Nathan's) or two months side by side: games, win rate, stock diff per game, best streak, six-stocks, close games won, KOs per game, 1v1 / 2v2 win rate (or nights played and top fighter for months), most-faced opponent and last played. The better number on each row is highlighted, with a verdict at the bottom.
- **Picks & duos** (follows the range): best duos ranked as if every duo started with 5 games at your usual doubles rate, so a lucky 1–0 can't outrank a proven duo (raw record shown too); a **hidden gem** for Cooper and for Nathan, a rarely-picked fighter that's beating your usual win rate; and **pick variety**, different fighters per 10 games with a bar for each block of 10.
- **Fighter usage over time** (follows the range): a stacked chart of each player's top 6 fighters' share of picks per night, week or month (whichever fits the range), hover a column for that period's split.
- **Decision points** (follows the range, Cooper or Nathan): after a loss, and after a win, does staying on the same fighter or switching win more often in the next game that night? A verdict needs 5+ games each way. Also your record in **rubber matches** (game 3 after going 1–1 with the same opponents on the same night).
- **Last win clock:** days since each fighter (3+ games) last won, coldest first: green this week, gold this month, red 30+ days, NEVER if it hasn't won yet. Tap one for its profile.
- **Six-stock rate by fighter** (follows the range): bars for fighters with 5+ games, with a red line at the overall rate.
- **Season barcode** (follows the range): every night as a stripe, wider for more games, colored by win rate, with a gold top for a six-stock night. Hover a stripe for the night's record.
- **Record timeline:** one lane per Record Book record, with a dot every time it was set or broken (the big gold dot is the current record), plus the latest records broken.
- **Fire trail:** stretches of the win-rate trend chart at 70% or better (2+ games a point) glow and flicker.
- **⇅ ARRANGE** (next to the range chips): reorder the Stats cards by dragging ⠿ or with the arrows, hide cards you don't use, and 📌 pin cards to Home (they show under the career record, in the same order, with ⇅ EDIT PINS to change them). Remembered on this device.
- **Record book:** longest win and losing streaks (with dates), most games in a day, best and roughest day (5+ games), most six-stocks in a day, biggest stock haul in a day, Cooper's and Nathan's most KOs in a game, longest session, most days in a row, longest break, most fighters in a day, best month (10+ games) and your first game.
- **Monthly report card:** pick a month for its letter grade (same S–F scale as the tier list), record, win rate, days played, six-stocks, stocks per game and team KOs per game, each with ▲/▼ against the month before, plus Cooper's and Nathan's mains, best fighter, best duo, most improved fighter and best day.
- **Count-ups:** big numbers (career record, stat tiles, rival and award totals, records) roll up from zero when a tab opens.
- **Chart periods:** the three over-time charts each have their own switch. **Stock Margin** and **KOs** can show **GAME** (every game), **DAY**, **WEEK** (starting Monday) or **MONTH**. **Win Rate** can show **DAY**, **WEEK** or **MONTH**. Grouped views show the average stock margin per game, the win rate, or KOs per game for each period, and hovering a point shows its record and game count. Each device remembers your choice.
- **Prime time:** a heatmap of win rate by day of the week and time of day (3-hour blocks), with day and time totals and a line naming your best and worst slots. Red means losing, grey is 50%, green is winning. Every cell shows its number, and hovering a cell shows the record and stock diff. Cells with fewer than 3 games are faded.
- **Clutch factor:** your record in close games (decided by about a third of the stocks or less: 1 stock in 3-stock 1v1, 1–2 in 2v2), solid wins and blowouts (two thirds or more), a verdict (**CLUTCH**, **STEADY** or **SHAKY**) comparing close games with your overall rate, and your most clutch fighters.
