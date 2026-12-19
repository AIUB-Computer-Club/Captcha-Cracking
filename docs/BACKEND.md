# Backend Architecture — Captcha Cracking Portal

This repository uses the standard AIUBCC competition portal architecture (**React + Vite** frontend in `frontend/` + **PHP 8.2 + MySQL/MariaDB** backend in `backend/`), packaged for cPanel deployment via `scripts/package.mjs`.

## 1. Directory Structure

```text
backend/
  api/
    .htaccess           ← Disables directory listing
    health.php          ← DB health & server timestamp check
    auth.php            ← Organizer login, 1-device Team login, logout, password change
    play.php            ← Team arena state poll, captcha submit, captcha skip
    leaderboard.php     ← Live & final round standings
    admin.php           ← Forminator CSV upsert, random teams, device unlock, dynamic rounds
  private/
    .htaccess           ← Blocks direct HTTP access
    bootstrap.php       ← PDO connection, session setup, device token helpers, error handling
    config.example.php  ← Environment / DB config template (copy to config.php on cPanel)
    captcha.php         ← Progressive PHP GD raster PNG captcha generator (Gregwar/Securimage wave warp)
    glyphs.json         ← Character Bezier outlines used by the GD rasterizer
    game.php            ← Core competition rules, scoring, transactions, and team generator
    migrate.php         ← CLI database migration runner
    create-admin.php    ← CLI organizer account helper
    migrations/
      001-init.sql      ← Idempotent MySQL / MariaDB schema & default 3-round seed
```

## 2. Core Competition Mechanics

1. **Forminator Registration Import (`admin.php?action=participants-import`)**:
   - Directly parses AIUBCC Jarvis Forminator CSV exports (`Submission ID`, `Submission Time`, `Name - First Name`, `Name - Last Name`, `ID`, `Email`, `Phone`, `Contest`), auto-filtering `Contest = Captcha Cracking`, normalizing 8-digit AIUB IDs to `XX-XXXXX-X`, and restoring leading zeros stripped by Excel on BD mobile numbers.
2. **Flexible Random Teams & Credentials (`admin.php?action=teams-random`)**:
   - Configurable team size (default `3`, adjustable `1–15`) with remainder distribution (`distribute` ±1 or `separate` smaller final team).
   - Generates station credentials (`CCP-01`, `CCP-02` + 6-character readable passwords) exportable via `admin.php?action=teams-export-csv`.
3. **Strict 1-Device Session Lock (`auth.php?action=team-login` & `admin.php?action=team-unlock`)**:
   - First login binds a cryptographic `ccp_device_token` cookie hash (`teams.locked_session_hash`) to the team row inside a `FOR UPDATE` transaction.
   - Any second browser/device attempting to log in with the same Team ID + Password receives `423 Locked` until an organizer clicks **Unlock Device** in the Organizer Portal.
4. **Progressive Server-Side Raster Captchas (`backend/private/captcha.php`)**:
   - Renders flattened raster **PNG** data URIs (`image/png`) with 2D sinusoidal pixel wave distortion — zero SVG DOM vectors can be inspected in DevTools.
   - Smoothly interpolates difficulty (`step = 1 → target`) within each round's difficulty band (`easy`, `medium`, `hard`), ensuring Captcha #2 is harder than Captcha #1 up to Captcha #N while giving every team the exact same mathematical difficulty budget at step $k$.
   - Enforces global uniqueness across the entire event via `UNIQUE KEY uq_global_dup (dup_key)`.
5. **Dynamic Multi-Round Lifecycle (`admin.php?action=round-*`)**:
   - Pre-seeded with 3 rounds (`R1: 30 teams, 15 easy, 20m` → `R2: 20 teams, 20 medium, 30m` → `R3: 10 teams, 30 hard, 40m`), with all parameters and round count (`+ Add round` / `Delete`) configurable from the Control Room.

## 3. Photo pack (Photo Grid captcha)

The `photo` captcha type uses real photos from the COCO 2017 dataset. The pack is **not in git** (it lives in `release/photo-pack/` after building, which is git-ignored) and is uploaded once to the server. Without it, `photo` is skipped in Mixed rounds and the Control Room shows a warning.

Build locally (needs network, ~300 MB of downloads, cached in `release/.coco-cache/`):

```bash
npm install --no-save --no-package-lock sharp
node scripts/build-photo-pack.mjs            # --per-category=60 --negatives=250 to tune
```

Upload to the server (the `private/data/` folder is preserved across deploys):

```bash
scp -P <PORT> -r release/photo-pack/* <USER>@<HOST>:~/public_html/captchacracking/private/data/photos/
```

Layout on the server: `private/data/photos/manifest.json`, `images/*.jpg`, `CREDITS.txt`. Only CC BY, CC BY-SA, no-known-restriction and US-gov images are included. Each tile is re-cropped, mirrored and colour-shifted per captcha, and the whole grid is sent as one flattened JPEG; labels and filenames never reach the browser.

CI and tests use a generated placeholder pack (`tests/fixtures/make-photo-pack.php`, via `CAPTCHA_PHOTO_DIR`).
