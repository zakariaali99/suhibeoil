# Suhaib Oil

`backend/`: Django + DRF on SQLite or PostgreSQL (`requirements-postgres.txt`). Tests must pass on both. `legacy/`: the old system, reference only.

- `shop/models.py`: balances, stock and cash are sums of append-only entries.
- `shop/services.py`: the only code that writes documents; each function is one transaction.
- `shop/settlement.py`: which payment covered which invoice; open invoices always add up to the balance.
- `shop/reports.py`: one definition of profit and of what we have/owe.
- `shop/tests/`: tests named `_legacy` reproduce bugs of the old system.

```bash
cd backend && uv venv -p 3.12 .venv && uv pip install -p .venv/bin/python -r requirements-postgres.txt
cp .env.example .env   # then fill it in
.venv/bin/python manage.py test
```

## Frontend

`frontend/`: React + Vite. `npm install`, then `npm run dev` (proxies `/api` to port 8000), `npm test`, `npm run build`.
Django serves `frontend/dist` itself, so production is one site. `src/app-context.tsx` (`useSubmit`) is the
only way to send an operation: a lost reply is retried with the same request id.

First account: `.venv/bin/python manage.py create_owner <username>`.

## Backup

Run weekly by cron; keeps the newest 30 in `BACKUP_DIR` (database + product pictures):
`cd backend && .venv/bin/python manage.py backup`. Copy them off the server too.
Restore SQLite: stop the app, put the `.sqlite3` copy in place of the database file. PostgreSQL, into an empty database: `pg_restore --no-owner -d <database> <file>.dump`, then untar the media file beside `MEDIA_ROOT`.

## Private site

Staff only. Every address needs a login except `login/` (a test fails if another opens); no sign-up, search engines
are refused, login guesses are limited by address and by account. The built frontend holds no data.

## Deploy (Libyan Spider cPanel, through GitHub)

Needs Python 3.10+. `frontend/dist` is committed, so the server needs no Node:
run `npm run build` and commit it with every frontend change.

1. `git clone` to `~/oil-system` first (cPanel's Create makes the folder, and clone refuses an existing one).
2. Setup Python App: root `oil-system/backend`, startup `passenger_wsgi.py`, entry `application`. Never press Save there
   later: cPanel replaces `passenger_wsgi.py` (`deploy.sh` restores ours).
3. `mkdir -p ~/oil-data` (mode 700) for the database, pictures and backups; fill `backend/.env` (mode 600).
4. `./deploy.sh`, then once: `cd backend && python manage.py create_owner <username>`.
5. Cron, weekly (`0 3 * * 5`): `cd ~/oil-system/backend && <virtualenv>/bin/python manage.py backup`.
6. Over https check: login works, http redirects, `/api/products/` without login is refused. Then set `SECURE_HSTS_SECONDS=31536000`.

Every update: `./deploy.sh`. It backs up first, and stops at the first error.
