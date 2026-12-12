# Admin + reader setup (one time)

1. **Create the admin login** – Supabase → Authentication → Users → *Add user* → your admin email + a password, tick *Auto Confirm User*.
2. **Run the database file** – Supabase → SQL Editor → paste `supabase/admin-and-readers.sql`, change `YOUR-ADMIN-EMAIL@example.com` to that email, run. It also moves your existing books, notes and Google Drive link to the admin account.
3. **Vercel → Settings → Environment Variables** – add `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API → `service_role`). Keep it secret. `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` should already be there. Redeploy.
4. **Google Cloud Console → Credentials → your OAuth client** – add this *Authorized redirect URI*: `https://boipori.vercel.app/api/admin/drive/callback`. On the *OAuth consent screen*, set *Publishing status* to **In production** (otherwise the Drive connection expires every 7 days).
5. **Supabase → Authentication → URL Configuration** – add `https://boipori.vercel.app/reset-password` to *Redirect URLs*. Optional: turn off *Confirm email* so new readers can sign in straight away.
6. Open `/admin/login`, sign in, press **Connect Drive** once (only needed if uploads or reading say Drive needs reconnecting).
