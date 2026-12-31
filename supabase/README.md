# Supabase setup for the BackTrack Hub

1. Supabase dashboard > your project > **SQL Editor** > New query. Paste all of `supabase/setup.sql` and press **Run**. Running it again is safe.
2. **Project Settings > API Keys**: copy the **Project URL** and the **Secret key** (`sb_secret_...`; the legacy `service_role` key also works).
3. In the BackTrack folder, copy `.env.example` to `.env` and fill in `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. `.env` is ignored by git. **Never put the secret key in the PWA or on GitHub.**
4. `docker compose up --build`. In the admin dashboard, Users shows the cloud status.

How it works
- New accounts get a PWA login automatically: the username plus `@backtrack.local` is the login in Supabase, and the password is the one the admin typed. The person has to change it at their first login (`must_change_password`).
- Accounts that already existed are only linked once an admin opens **Edit account** and sets a password for them.
- Seats, schedules, posture logs, daily totals and snapshot pictures (with keypoints) are uploaded every 20 seconds. If there is no internet they wait on the Hub and upload later.
- Pictures older than `SNAPSHOT_KEEP_DAYS` (90) are removed from Supabase once a day. Totals and logs are kept.
- The free Supabase plan pauses a project after about a week with no activity.
