This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Google Places destination autocomplete

The Host a Ride destination search calls Places API (New) through the authenticated server endpoint. It uses the existing server-only `GOOGLE_MAPS_API_KEY`; do not give it a `NEXT_PUBLIC_` prefix. Enable Places API (New) for the Google Cloud project behind that key and keep the key restricted to the required server APIs, including Places API and Routes API.

The implementation sends autocomplete requests only after three characters, debounces typing, and reuses a session token through Place Details verification. Place Details requests only the place ID, formatted address, and country component. Google Maps Platform quotas and prices can change; confirm current free usage limits and project eligibility before enabling the feature. This code does not enable billing or configure a billing account.

Before deploying, apply the Supabase migrations in timestamp order. In particular, `supabase/migrations/20261210130000_route_based_fare_consents.sql` creates the `get_ride_fare_quote` RPC used by `/my-rides`; if it is missing, the page logs “Failed to load ride fare quote” and cannot show fare consent details. Apply the migration in the Supabase SQL Editor (or with your normal migration workflow). For the legacy fare-consents-only state or an interrupted deployment, use the transactional `supabase/recovery/20261210_fare_consent_rpc_recovery.sql`; it creates missing quote tables, preserves existing consent rows, and refuses unknown `start_ride` definitions.

The destination and drop-off place ID columns added by `supabase/migrations/20261209141000_add_destination_place_id.sql` and `supabase/migrations/20261209142000_add_join_request_dropoff_place_id.sql` are nullable and are not backfilled, so historical rides keep using destination text and historical join requests keep using their saved drop-off addresses for routing.

## Local demo student accounts

Put your development Supabase project URL, its publishable (or anon) key, and its service-role key in the ignored `.env.local` file. Explicitly repeat the project URL in `ALLOWED_SUPABASE_PROJECT_URL` as an allowlist:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-development-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-development-publishable-or-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-development-service-role-key
ALLOW_REMOTE_DEMO_SEED=true
ALLOWED_SUPABASE_PROJECT_URL=https://your-development-project-ref.supabase.co
```

The two project URLs must match exactly by origin. Keep the service-role key only in `.env.local`; never add a `NEXT_PUBLIC_` prefix to it. Run from the project directory, explicitly setting development mode:

```bash
# PowerShell
$env:NODE_ENV = "development"
npm run demo:students

# macOS/Linux
NODE_ENV=development npm run demo:students
```

The script requires `NODE_ENV=development`, refuses production execution, and requires `ALLOW_REMOTE_DEMO_SEED=true` plus an exact match with `ALLOWED_SUPABASE_PROJECT_URL`. It creates only the three predefined, email-confirmed Auth users with the same `full_name`, `roll_number`, and `phone` metadata used by signup. It then signs in as each student with the publishable key and verifies that the `handle_new_user` trigger created a readable profile under the existing RLS rules. Random temporary testing passwords are printed once to the terminal; keep them private. Re-running the script will fail if its demo email addresses already exist in Auth.

Use only a development Supabase project URL in this allowlist; do not run the script against production. `.env.local` is ignored by Git; do not commit it or put the service-role key in browser code.

### Reset demo student passwords

To reset the three existing demo accounts, run from the project directory:

```powershell
$env:NODE_ENV = "development"
npm run demo:reset-passwords
```

The script uses the same development and project-URL safeguards as the demo-account script. It only targets the three exact demo email addresses listed in `scripts/reset-demo-passwords.mjs`, generates a new random temporary password for each account, and prints each password after its reset succeeds. No fixed passwords are stored in the repository. Keep the output private. This operation changes only those Auth passwords; it does not create or delete users or modify profiles, rides, or policies.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
