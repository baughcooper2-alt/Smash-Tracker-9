# Cloud sync setup

Cloud sync keeps every game, fighter pick, KO count, roster name and portrait in a free [Supabase](https://supabase.com) database. The tracker and the phone remote (`remote.html`) read and write it live, so a game logged on your phone shows up on the tracker right away, even if the tracker was closed.

You only do this once, and it takes about 5 minutes.

## 1. Create the database and connect it to Vercel

**Easiest:** in the [Vercel dashboard](https://vercel.com/dashboard), open the **smash-tracker-9** project → **Storage** → **Create Database** → **Supabase**. Follow the prompts, and connect it to this project for all environments. Vercel adds the Supabase URL and key to the project for you.

**Or by hand:** create a project at [supabase.com](https://supabase.com). Then in Vercel go to **Settings → Environment Variables** and add:

| Name | Value (Supabase → Project Settings → API) |
| --- | --- |
| `SUPABASE_URL` | Project URL, like `https://abcd1234.supabase.co` |
| `SUPABASE_ANON_KEY` | the `anon` public key (or the publishable key) |

Sync only needs the public key; never put the `service_role` or secret key in the browser. (The Ranked tab's server function uses it on the server only, see [Ranked doubles data](#ranked-doubles-data).)

## 2. Create the tables

In Supabase open **SQL Editor → New query**. Paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**. It's safe to run again later.

## 3. Turn off email confirmation

In Supabase go to **Authentication → Sign In / Providers → Email** and switch off **Confirm email**, then save. Otherwise you'd have to click a confirmation email before your first sign-in.

## 4. Redeploy

In Vercel go to **Deployments**, open the latest one, and choose **⋯ → Redeploy**. The new keys only reach deployments made after you added them.

## 5. Sign in

1. Open the tracker, go to the **SYNC** tab, type an email and a password, and tap **CREATE ACCOUNT**. The games already on that device upload automatically.
2. On your phone, scan the QR code on the SYNC tab (or open `/remote.html`), then sign in with the same email and password. Then use Share → **Add to Home Screen**.
3. Any other computer or tablet: open the tracker, go to **SYNC**, and tap **SIGN IN**. If that device has games the cloud doesn't, it asks whether to add them or throw them away.

Optional: once everyone who uses it has signed in, you can stop strangers from making accounts. In Supabase, go to **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**. Each account only ever sees its own data either way.

## How it behaves

- **Offline:** every device keeps working and saves locally. Changes upload when it's back online, and the status pill says **OFFLINE** until then.
- **Same thing changed on two devices at once:** the most recent upload wins for that one setting or game. Different games never overwrite each other.
- **Deleting a game** (undo, or delete in the tracker) removes it on every device.
- **Backups:** the tracker's own export and backup files still work as before.

## Troubleshooting

- **SYNC tab says "NOT SET UP YET"** after you redeployed: check the environment variables are on the **Production** environment and named exactly as above. Opening `/api/sync-config` on your site should show a `url` and a `key`.
- **Wrong email or password** on a new device: the account is made once (step 5.1). After that, every device uses **SIGN IN**.
- **Not using Vercel:** on the SYNC tab, tap **ENTER KEYS BY HAND** and paste the Project URL and anon key. This saves on that device only.

## Ranked doubles data

The **RANKED** tab compares your duo with real competitive doubles teams from [start.gg](https://start.gg). The results are collected by a small server function (`api/ranked.js`) so the start.gg key never reaches the browser. One-time setup:

1. **Create the table.** In Supabase open **SQL Editor → New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) again and press **Run**. It adds a `ranked_store` table that only the server can read or write.
2. **Get a start.gg token.** Log in at start.gg, click your profile picture → **Developer Settings** → **Create new token**, and copy it.
3. **Add three environment variables** in Vercel (**Settings → Environment Variables**, Production):

   | Name | Value |
   | --- | --- |
   | `STARTGG_API_KEY` | the start.gg token |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` key (or the secret key). Vercel's Supabase integration may have added it already. It stays on the server; the site never sends it to a browser. |
   | `CRON_SECRET` | optional: any long random text. Vercel sends it with the Monday update so nobody else can trigger that call. |

4. **Redeploy** (Deployments → latest → ⋯ → Redeploy).
5. Open the tracker, go to **RANKED** and press **REFRESH COMPETITIVE DATA**. The first collection covers the last 120 days and takes a while (around half an hour); it carries on by itself in the background and the tab shows how many events are left. After that, Vercel runs the update every Monday at 6:00 AM Eastern ([`vercel.json`](vercel.json)).
6. In **RANKED → SETTINGS**, paste Cooper's and Nathan's start.gg profile links and press **FIND**, so your own tournament sets count as verified.

Optional: `RANKED_LOOKBACK_DAYS` (default 120) sets how far back the first collection goes, and `RANKED_MIN_TEAMS` (default 8) the smallest event collected automatically. Linked events are always collected whatever their size.

**Checking it:** opening `/api/ranked` on your site should show JSON with `"status":"ok"` (or `"collecting"` during the first run). `"missing":["STARTGG_API_KEY"]` means a variable isn't set on the Production environment.
