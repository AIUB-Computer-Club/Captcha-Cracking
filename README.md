# AIUBCC Captcha Cracking Portal

Competition portal for the AIUB Computer Club **Jarvis — Captcha Cracking** event, featuring an **Organizer Portal** (participant Forminator CSV import, flexible random team generation, multi-round control room, live leaderboard) and a **Participant Portal** (shared single-device team login & collaborative captcha solving across multiple rounds).

- **Frontend:** React + Vite (`frontend/`).
- **Backend:** Plain PHP + MySQL on cPanel (`backend/`).

## Repo layout

```
frontend/                   React app (Organizer & Participant portals)
backend/api/                Public PHP endpoints
backend/private/            bootstrap, CLI tools (migrate, create-admin), migrations/
tests/                      API end-to-end tests + test fixtures
scripts/                    package.mjs (bundle), deploy.mjs + remote-deploy.sh (deploy)
.github/workflows/          CI / Deploy pipeline
docs/                       Architecture and backend documentation
```

## Commands (repo root, Node 20+)

```bash
npm install --prefix frontend   # once
npm run dev                     # frontend dev server (API proxied to localhost:8000)
npm run lint                    # lint frontend
npm run test:api                # API tests (needs PHP + MySQL)
npm run build                   # → release/captcha-cracking.tar.gz
npm run deploy                  # manual deploy over SSH (normally CI does this)
```

Participant data must never be committed. `*.csv` is git-ignored, and so is `backend/private/config.php`.
