# Audit: UI Anomalies, Fundamental Issues & Design Questions

Scope: static read-through of `backend/private/{game,captcha,bootstrap}.php`, `backend/api/*.php`, `frontend/src/pages/{Play,Login}.jsx`, `frontend/src/pages/admin/Rounds.jsx`, `frontend/src/lib.js`, `frontend/src/api.js`, `frontend/src/index.css` (media queries), and the SQL migrations.

**Method / limits (read this first)**
- Findings come from reading code. I did **not** run the app in a browser and PHP is not installed on this machine, so nothing here is a measured result. Items marked *(verify)* are inferences that need a quick manual check.
- I did not review `Teams.jsx`, `Participants.jsx`, `Organizers.jsx`, `Settings.jsx`, the CSV importer, the PDF export, or `frontend/src/local/*` (the in-browser demo backend) in depth.
- Severity: **High** = can change who wins or break the event; **Medium** = visible bug or real risk under load; **Low** = polish.

---

## 1. Two questions from the request

### 1.1 Number cap or time cap?

**Short answer: keep a time cap on every round (it is already mandatory), and treat the number cap as an optional finish line, not a replacement.**

What the code does today:
- `duration_min` is required (`>= 1`) and enforced server-side (`tick_rounds`). So a time cap always exists.
- `target` is optional. `target = 0` means "unlimited"; `target > 0` ends a team's round when it reaches the number (`finished_at`).
- Ranking is `solved DESC`, then `effective_ms ASC`, where `effective_ms = (time of last solve − round start) + skip/lockout penalties`.

Why a pure number cap is not viable: one slow team would hold the lab for the whole slot, and the round length becomes unpredictable. The time cap is what makes the schedule safe.

Why a pure time cap (target = 0) has a hidden weakness: **penalties barely matter.** Teams are ranked by solved count first, and the penalty only adds to the tie-break time. With 30 teams, ties are possible but not the norm, so a skip costs the team almost nothing (see issue F-2). With a number cap, penalties become real time added to a race, so they work as designed.

Recommendation:
| Round type | Setting | Why |
|---|---|---|
| Qualifier (many teams, fixed lab slot) | Time cap, plus a **high** number cap as a ceiling (e.g. ~1.5× what the best team should reach) | Predictable schedule; the cap keeps skip/lockout penalties meaningful and gives `finish_order` |
| Semifinal / Finale (race) | Time cap + number cap | Classic "first to N" with the clock as the safety net |
| Pure "most solved in X minutes" | Time cap only, **and** make skips cost real time (see F-2) | Otherwise skip is free |

If you choose time-only, also fix F-2 and F-6 below first.

### 1.2 Will all captchas be unique across 30 teams?

**Partly. Every issued captcha is a distinct *instance*, but only text captchas are unique by *content*.**

How it works:
- `captchas.dup_key` has a `UNIQUE` index (`uq_global_dup`, migration 001), global across all teams and rounds. `issue_unique_captcha` retries up to 50 times on a collision.
- **Text captchas:** `dup_key` = the normalized answer. Charset/length make a collision practically impossible (easy: 32 chars, 6–7 long), so every text answer is unique across the event. ✔
- **The other 8 types (math, grid, photo, odd, dial, slider, sequence, sum):** `dup_key` = `type:` + 8 random bytes. This can never collide, so the uniqueness check is effectively a no-op for them. Two teams can receive captchas with the **same answer** (a dial of 90°, an odd-one-out at tile 4, a math result of 57). The rendered images differ (random noise, crops, photos), so nobody sees an identical image, but the claim "all captchas are unique" is only literally true for text.
- Nothing is shared between teams, and answers never reach the browser, which is good. The practical effect of duplicates is small: teams sit at different steps with different random draws.

Related fairness notes:
- In `mixed` mode the *type* is deterministic by step (`cycle[(step-1) % N]`), so all teams face the same type sequence. That is fair in aggregate. Within a type, difficulty varies by luck (a hard slider vs an easy one). If you want strict fairness, seed each step from `(round, step)` and give every team the same instance, but then neighbours can share answers. Trade-off: **unique-per-team (current) = anti-collusion; same-for-all = fairness.** Current choice is reasonable for a shared lab.
- If the photo pack is not installed, `photo` is removed from the cycle and the cycle length changes, so step→type mapping shifts. Check `photo_pack` status on the server before the event (the admin panel warns about this).

---

## 2. Fundamental / logic issues

### F-1 (High) Low-entropy captchas can be brute-forced with skip
`wrong_streak` is stored **per captcha** and resets on skip (a new captcha row). A team can try `max_wrong − 1` guesses (default 3), then skip (+25 s tie-break penalty only), repeat. On types with small answer spaces (odd-one-out about 1 in 6–8, small grid subsets, dial with ±tolerance, slider with tolerance), this gives a decent chance per captcha at almost no cost. Combined with F-2 this is exploitable.
Fix: count wrong answers per **team per round** (rolling window), not per captcha; and/or make the lockout carry over a skip.

### F-2 (High) Penalties are nearly meaningless with unlimited rounds
Ranking is `solved DESC` first. In unlimited (time-cap) rounds, a skip adds `skip_penalty_s` to `effective_ms`, which only matters on equal solved counts. So skipping a hard captcha to re-roll the same type costs almost nothing, and the Rules card ("Skipping adds 25 s to your effective time") overstates the cost.
Fix: make a skip cost real time (e.g. reuse the lockout mechanism: lock the team for `skip_penalty_s` after a skip), or rank unlimited rounds by `solved − penalties`.

### F-3 (High) Out-of-order poll responses can show a stale captcha *(verify)*
`usePoll.load()` (`frontend/src/lib.js`) has no request sequencing. A regular 3 s poll that started before a submit can resolve **after** the post-submit `reload()`, overwriting newer state with the older captcha. Result: the player briefly sees the solved captcha again; submitting it returns `409 "no longer active — reloading"`.
Fix: keep a monotonically increasing request id and drop any response older than the last applied one.

### F-4 (Medium) New rounds default to `max_teams = 20`, but you have 30 teams
`create_round` defaults `max_teams` to 20 and `qualify_top` to 10 (the seeded Round 1 uses 30/20). If an organizer adds a round and clicks *Auto-enroll* or *Start*, only the first 20 teams (by id) are enrolled, with no warning in the UI beyond the count in the confirm text.
Fix: default `max_teams` to 0 (all) or to the current team count; show a warning when `teams > max_teams`.

### F-5 (Medium) Round 1 auto-enroll silently drops teams with no members
`qualify_teams_for_round(1)` and `start_round` enroll only teams that have participants when **any** team has members. A manually created empty team is excluded. Also `start_round` auto-enrolls only when the enrolled count is **0**; if an organizer ticked a single team earlier, only that team plays.
Fix: show "N teams excluded (no members)" before starting; confirm text should list enrolled vs total teams.

### F-6 (Medium) Progressive difficulty stops at step 26 in unlimited rounds
With `target = 0`, `captcha_spec` uses `den = 25`, so difficulty reaches its maximum at captcha #26 and stays flat. The UI still says "progressive difficulty". Probably fine, but it should be a conscious choice (and documented).

### F-7 (Medium) Captcha images are never purged
Every captcha row stores a base64 image (`image_data MEDIUMTEXT`, plus slider/dial `meta_json` images) and rows are kept after solve/skip/void. Rough, unmeasured estimate: 30 teams × ~100 captchas × tens of KB = **hundreds of MB per unlimited round**. This can hit shared-hosting DB quotas and slows `captchas` queries.
Fix: `UPDATE captchas SET image_data = '', meta_json = NULL` when a captcha is resolved/voided, or purge after the round ends.

### F-8 (Medium) Image generation runs inside the request that the player waits on
`issue_unique_captcha` renders with GD (wave warp, glyph rasterizing) during the poll/submit request, inside an open transaction. On cPanel shared hosting with 30 teams on hard/extreme this may take noticeable time per captcha and the player waits with the old captcha greyed out. I could not benchmark it (no PHP here). Please time `generate_captcha` for each type at `extreme` on the real server.
Fix options: pre-generate the next captcha right after a solve (background), or cache a small pool per round.

### F-9 (Medium) Every submit/skip serializes on one row lock
`submit_team_answer` and `skip_team_captcha` start with `SELECT ... FROM rounds WHERE status='live' FOR UPDATE`. All 30 teams contend on that single row. Each critical section is short, so this is probably fine at 30 teams, but it is the first thing to look at if submits feel slow.

### F-10 (Medium) Reset is allowed on a live round
The UI shows *Reset* for any non-pending round, including `live`. It deletes all captchas and zeroes progress while teams are playing, with only a native confirm. Also resetting round N does not invalidate qualifiers already enrolled into round N+1.
Fix: disable reset while live (require *End now* first); warn when later rounds are enrolled.

### F-11 (Medium) Hard/extreme text captchas may be ambiguous for humans *(verify)*
`hard`, `very_hard`, `extreme` use the "confusing" charset (`I l 1 O 0 o …`), are case-sensitive, 8–12 chars, with similar-colour palette and heavy occlusion. If the glyph set renders `I`/`l`/`1` or `O`/`0` identically, rounds become luck-based. Please eyeball a batch from `CaptchaPreview` on the three hardest levels.

### F-12 (Medium) Photo captchas depend on COCO label quality *(verify)*
"Hard negatives" are photos that merely look similar, but COCO images often contain several objects, so a "negative" can legitimately contain the target. Disputes are likely at `very_hard`/`extreme`. Consider filtering the pack to images where the category is the dominant object.

### F-13 (Low) Silent config fallback
`bootstrap.php` falls back to `config.example.php` (root user, empty password) if `config.php` is missing. A missing file on deploy produces a confusing DB error or, worse, connects with defaults. Fail loudly instead.

### F-14 (Low) Seeded default admin
Migration 001 seeds `admin / admin123`. It is documented, but make deploy fail (or force a password change) if that account still has the default hash.

### F-15 (Low) `API_MODE` defaults to `local`
If someone builds the frontend without `VITE_API_MODE=server` (only `scripts/package.mjs` sets it), the app silently runs a browser-only demo with answers in localStorage. Consider defaulting to `server` for production builds and making `local` opt-in.

### F-16 (Low) Misc backend
- Rate-limit files in `private/data/ratelimit` and `private/data/sessions` are never cleaned up.
- Team logout does not release the device lock (intentional?). A team that logs out and switches PC needs an organizer.
- Math answers use exact string match after trim, so "+57" or "57.0" is wrong.

---

## 3. UI anomalies

All from code reading; please confirm visually.

### Player (Arena / Leaderboard)

| # | Sev | Where | Problem | Suggested fix |
|---|---|---|---|---|
| U-1 | Medium | `Play.jsx` timer | When `ends_at` passes, the timer shows `00:00` while the captcha stays interactive until the next poll (up to ~3 s + jitter). A submit in that window returns the raw error "No round is live right now." | Disable inputs at `now >= ends_at`; show "Time's up — syncing…". |
| U-2 | Medium | `Play.jsx` RulesCard | Always says "Progressive difficulty — each solved captcha advances…" even when the round is flat (`progressive=false`). Also says "unique captchas" while the cap may be unlimited. | Render conditionally from `r.progressive`. |
| U-3 | Medium | `Play.jsx` / `PublicBoard` | Leaderboard header always says "● Live (5s)" in green, even when the poll is failing. `usePoll` errors are ignored here, so a failed first load shows a spinner forever. | Show stale/offline state and the error. |
| U-4 | Medium | `Play.jsx` Arena | `live && !finished && !s.captcha` falls through to the "Round has ended" card. If the state response is momentarily without a captcha (e.g. right after a lockout expires), the team is told the round ended. | Add an explicit "Loading next captcha…" branch for live rounds. |
| U-5 | Medium | `Leaderboard.jsx` | "Finished" column is always "—" in unlimited rounds, wasting a column on mobile cards. "Effective" does not tick for a stalled team (it freezes at last solve), which looks like a frozen board. | Hide Finished when `target = 0`; rename column to "Time to last solve (+penalty)". |
| U-6 | Low | `Play.jsx` CaptchaBox | Tries indicator, error message and "Skip" are separated by the form; the lockout overlay replaces the image but the "wrong tries" dots remain, and the Skip button is disabled without explanation. | Show a single lockout banner with countdown and a reason for disabled controls. |
| U-7 | Low | `Play.jsx` | Grid/odd/photo/sum selection uses inline styles (not themeable) and a 1px tile border at 12 % white; on bright photos, unselected tile boundaries are nearly invisible. Tile tap targets on a 4×4 grid on a phone are small. | Move to CSS classes; add hover/focus rings and larger hit areas. |
| U-8 | Low | `Play.jsx` dial/slider | The dial `max=359`, rotation animates with a transition on every drag step, and keyboard arrows move 1 unit only. No visible target marker for the slider other than the prompt. | Add fine-step buttons (already present) plus keyboard focus styling; verify touch dragging on mobile. |
| U-9 | Low | Topbar | Logout is an icon-only button with no confirmation; one stray click ends the session (the device lock stays, so only the same browser can log back in). | Add a confirm or a labelled button. |
| U-10 | Low | `Play.jsx` | `Captcha #N of M` and "Skipped" counters reuse `p.solved/p.skipped` from the player block while the progress card reads `s.progress`; they can disagree for a poll cycle. | Single source of truth. |

### Organizer (Control room)

| # | Sev | Where | Problem | Suggested fix |
|---|---|---|---|---|
| U-11 | Medium | `Rounds.jsx` | Heavy use of `window.confirm` for start/end/reset/delete. It blocks the UI thread (live timers freeze) and cannot show details such as "28 of 30 teams enrolled". | Replace with an in-app modal that shows counts. |
| U-12 | Medium | `Rounds.jsx` | Moderators (non-super) can add time (+1/+5 min) but cannot start a round or reset one. Confirm this is intended; if a moderator runs the lab, a super admin must be present to start. | Decide the role matrix and document it. |
| U-13 | Medium | `Rounds.jsx` | No visible warning when enrolled teams ≠ total teams or exceed `max_teams` (see F-4/F-5). | Warning banner on the pending round. |
| U-14 | Low | `Rounds.jsx` | Control-room polls overview (3 s) and round (5 s) separately; the leaderboard and header can disagree by a few seconds. | Poll one endpoint or sync intervals. |
| U-15 | Low | `Rounds.jsx` | "+1 min / +5 min" only; no way to subtract time or add a custom value from the UI (the API supports negative minutes). | Add a custom-minutes input. |
| U-16 | Low | Admin nav | `current = NAV.find(n => route.startsWith(n.id))` — a route like `#/teams-x` highlights Teams, and an unknown route silently falls back to Control room. | Exact match on the first path segment. |

### Responsive / accessibility *(verify on real devices)*
- Breakpoints exist at 1100/1000/760/380 px. The topbar uses `display: contents` for `.topbar__right` on ≤760 px, which can reorder the logout button and tabs; test on a phone.
- The player UI hides the user/team code on small screens (`.topbar__user`, `.brand__sub`), so a phone user cannot see which team they are logged in as.
- Interactive tiles and sliders are `button`/`range` elements with `aria-label`s, which is good; the colour-only "selected" state on tiles has a ✓ glyph, which helps. Contrast of `muted tiny` text on the dark theme should be checked.

---

## 4. What looks solid
- Answers never leave the server; verification is server-side for every type.
- Device lock (one browser per team) with cookie token + hashed token in DB.
- Login rate limiting keyed by IP + identifier.
- Round timer is server-authoritative (`ends_at`), with a client offset for display.
- Transactions with `FOR UPDATE` around submit/skip prevent double-counting.
- Leaderboard has a short server cache, and the player poll uses a `known_captcha_id` shortcut to avoid resending images.

## 5. Suggested order of work
1. F-1 / F-2 (rule integrity) and decide the cap policy (section 1.1).
2. F-3 (poll race), U-1, U-4 (things players will notice on the day).
3. F-4, F-5, U-13 (enrollment surprises for 30 teams).
4. F-7, F-8 (benchmark on the real host; purge images).
5. F-10, F-13–F-15, then the polish items.
