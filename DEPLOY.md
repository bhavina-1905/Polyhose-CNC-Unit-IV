# Deploying (AI Studio Manager)

The app is **not a static site**: it has a small Node server (`frontend/server/main.ts`) that serves the UI and the
read-only IOsense data API. Deploy it as a **Node.js** service, not as a static Vite/CSR site.

## Manager settings
| Setting | Value |
|---|---|
| Type | Node.js |
| Repository path | `frontend` |
| Install | `npm install --force` |
| Build | `npm run build` |
| Start | `npm run start` |

The manager passes `PORT`, `HOST=0.0.0.0` and `NODE_ENV=production`. Nothing else, so credentials come from a file.

## One-time setup on the server (secrets are never committed)
Create `frontend/.env` inside the deployed copy of the repo (the manager's `repos/<id>/frontend/`):

```
IOSENSE_USERNAME=...
IOSENSE_PASSWORD=...
APP_ACCESS_CODE=...        # shared sign-in code; choose a long random one
# optional: IOSENSE_DATA_URL=connector.iosense.io   IOSENSE_ORIGIN=https://iosense.io
```
Restart the service after changing it. Without `APP_ACCESS_CODE` the server refuses to show any data (fails closed).

## Behaviour
- Everything is behind the access code: sign-in sets an HttpOnly, SameSite=Strict, 12-hour cookie. 5 wrong codes lock a client out for 15 minutes.
- IOsense is only ever read. Login credentials never reach the browser.
- Cycle-time standards, shifts and rejected parts are saved in `frontend/server/data/` (git-ignored, survives `git pull`).
- Needs Node 22.13 or newer (uses the built-in SQLite). History for fast screens is stored in `frontend/server/data/agg.sqlite`; it fills automatically while the app is used and is safe to delete (it is rebuilt from IOsense).
- Check it: `curl -i https://<domain>/api/meta` must return `401 {"error":"Sign in required"}`.
