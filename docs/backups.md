# Database backups

The Supabase project is on the Free plan, which keeps no backups we can download. The
[`db-backup` workflow](../.github/workflows/db-backup.yml) makes our own

| Copy | Where |
|---|---|
| 1 | The live Supabase database |
| 2 | Cloudflare R2 bucket, `daily/` and `monthly/` |
| 3 | Google Drive folder, `daily/` and `monthly/` |

Two offsite copies at two separate companies, so neither one failing loses the backups.

## What a run does

Every day at 07:17 UTC (or by hand: **Actions → db-backup → Run workflow**):

1. `pg_dump` of the `public` schema (the bot's tables) and `reporting` (the Grafana views), over the Session
   pooler with certificate checking on.
2. Restores the dump into an empty Postgres and checks that `users`, `job_runs` and `el_events` exist and `users`
   is not empty. A dump that doesn't restore fails the run.
3. Encrypts it with gpg (AES-256, symmetric) using `BACKUP_PASSPHRASE`. Only the encrypted file leaves the runner.
4. Uploads `el-<UTC date and time>.dump.gpg` and its `.sha256` to `daily/` on R2 and on Drive, and on the 1st of the
   month to `monthly/` as well.
5. Deletes `daily/` files older than 30 days and `monthly/` files older than 365 days, on each provider only after
   that day's upload to it succeeded. Drive puts them in its trash, which empties itself after 30 days.
6. Writes a `job_runs` row with `job = 'db-backup'`, so the Grafana alerts on failed jobs cover backups. A failed run's
   `error` names the failed steps and links the run. GitHub also emails you when a scheduled run fails.

The repo being private is fine: a run takes about 2 minutes, roughly 60 of the 2,000 free Actions minutes a month.

## One-time setup

### 1. Cloudflare R2
1. Cloudflare dashboard → **R2** → **Create bucket**, for example `el-db-backups`.
2. **R2 → Manage API tokens → Create API token**: permission **Object Read & Write**, applied to that bucket only.
3. Note the **Access Key ID**, **Secret Access Key** and your **Account ID** (shown on the R2 overview page).

### 2. Google Drive
1. Create a folder such as `EL Backups` in your Drive. Its ID is the last part of its URL
   (`https://drive.google.com/drive/folders/<this part>`).
2. Make your own Google OAuth client (rclone's shared one is often rate-limited, `Error 403: rate_limit_exceeded`):
   1. <https://console.cloud.google.com> → create a project, for example `el-backups`.
   2. **APIs & Services → Library** → enable **Google Drive API**.
   3. **Google Auth Platform → Branding/Audience** (the OAuth consent screen): user type **External**, fill in the app
      name and your email, then on **Audience** click **Publish app** to move it to **In production**. Left in
      *Testing*, its tokens expire after 7 days and the backups stop. You don't need Google's verification: you'll
      just see a "Google hasn't verified this app" warning when you sign in.
   4. **Clients → Create client** → type **Desktop app**. Copy the **Client ID** and **Client secret**.
3. On any computer with a browser (it doesn't have to be the one running the bot), install rclone
   (`winget install Rclone.Rclone` on Windows) and run
   `rclone authorize "drive" "<client id>" "<client secret>"`. Sign in to the Google account that owns the folder
   (on the unverified-app warning: **Advanced → Go to el-backups**), allow access, and copy the whole
   `{"access_token":...}` JSON it prints.

A personal Drive must use this sign-in: Google service accounts have no storage of their own and can't upload there.
The token belongs to that client ID, so `GDRIVE_CLIENT_ID`/`GDRIVE_CLIENT_SECRET` must be the same pair. It keeps
working until you revoke it, change the Google password, or it goes unused for 6 months (the daily run keeps it in
use). If Drive uploads start failing with an auth error, run the `rclone authorize` command again and replace the
`GDRIVE_TOKEN` secret.

### 3. Passphrase
Generate a long random passphrase and save it in your password manager **as well as** in GitHub. Without it, no
backup can be opened, so a passphrase that exists only as a GitHub secret (which can't be read back) is no good.

### 4. GitHub secrets
Repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Value |
|---|---|
| `DATABASE_URL` | Same Session pooler string as the bot's `.env` |
| `DATABASE_CA_CERT` | The full text of `prod-ca-2021.crt`, including the `BEGIN`/`END CERTIFICATE` lines |
| `BACKUP_PASSPHRASE` | The passphrase from step 3 |
| `R2_ACCOUNT_ID` | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | From the R2 API token |
| `R2_SECRET_ACCESS_KEY` | From the R2 API token |
| `R2_BUCKET` | The bucket name, for example `el-db-backups` |
| `GDRIVE_CLIENT_ID` | Client ID of your Google OAuth client |
| `GDRIVE_CLIENT_SECRET` | Client secret of your Google OAuth client |
| `GDRIVE_TOKEN` | The JSON from `rclone authorize` |
| `GDRIVE_FOLDER_ID` | The Drive folder ID |

Then run the workflow by hand once and check that both providers got the file and `job_runs` got an `ok = true` row.

If Supabase moves to a new Postgres major version, update `PG_MAJOR` and the `postgres:` service image in the workflow
to match (`SHOW server_version;` in the SQL editor).

## Restoring

You need the backup file, the passphrase, `gpg` (comes with Git for Windows, so it works in Git Bash) and `pg_restore`
17 or newer. If Postgres isn't installed here, Docker's `postgres:17` image has it.

### Get and decrypt a backup
1. Download the newest `el-*.dump.gpg` (and its `.sha256`) from the R2 bucket or the Drive folder.
2. In Git Bash, in the download folder:
   ```bash
   sha256sum -c el-2026-12-13T0717Z.dump.gpg.sha256
   gpg --output el.dump --decrypt el-2026-12-13T0717Z.dump.gpg   # asks for the passphrase
   pg_restore --list el.dump | head                               # sanity check
   ```
`el.dump` is the unencrypted member data: delete it when you're done.

### Restore the whole database
1. **Stop the bot first** (`pm2 stop 0`, or close `Startup.bat`) so it doesn't write while you restore.
2. Restore, either into the existing project (this replaces every bot table with the backup's contents) or into a
   fresh Supabase project (then point `DATABASE_URL` in `.env` at the new project afterwards):
   ```bash
   pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction \
     --dbname="postgresql://postgres.<ref>:<password>@<pooler-host>:5432/postgres?sslmode=require" el.dump
   ```
   `--single-transaction` means a failed restore changes nothing.
3. In the Supabase SQL editor, re-run [`sql/reporting.sql`](../sql/reporting.sql) to put back Grafana's grants (the
   dump leaves out privileges).
4. Start the bot. On start it re-enables Row Level Security on every table.

### Get back one table or a few rows
Restore into a throwaway local database and copy out what you need:
```bash
docker run -d --name el-restore -e POSTGRES_PASSWORD=postgres -p 5433:5432 postgres:17
docker cp el.dump el-restore:/el.dump
docker exec el-restore pg_restore -U postgres -d postgres --no-owner /el.dump
docker exec -it el-restore psql -U postgres   # query it, e.g. SELECT * FROM users WHERE "userId" = '...';
docker rm -f el-restore                       # when done
```
To put one whole table back into Supabase: `pg_restore --data-only --table=<name> --dbname="<supabase url>" el.dump`
(after emptying that table, and with the bot stopped).
