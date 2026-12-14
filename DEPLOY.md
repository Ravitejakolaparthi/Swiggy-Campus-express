# Campus Express • Free-tier demo

## Existing deployment

Render and Vercel both track main for production. Push to main or merge a reviewed pull request there to publish changes. A preview deployment does not update the public site. The live frontend uses /api through the rewrite in vercel.json. Keep the Render hostname in that rule in sync with the service.

Render connects to the Supabase session pooler on port 5432 using a restricted database login. Keep DATABASE_URL, PGPASSWORD and DB_CA in Render. CAMPUS_SCHEMA_MANAGED=true skips startup DDL. Apply database migrations in Supabase before deploying code that needs them. Never commit credentials or a local database.

## Local verification

On Node 24 you can verify locally with npm ci, npm run build, npm run typecheck, npm test and npm run test:pg. The second suite uses embedded PostgreSQL (PGlite). npm start without DATABASE_URL still runs local SQLite.

## 2. Create a dedicated Supabase Free project

Open https://supabase.com/dashboard and choose New project. Use a strong generated database password and save it privately. Choose a region near your backend. Under Connect select Session pooler (port 5432, IPv4). Copy its PostgreSQL URI and replace the password placeholder with the URL-encoded database password. Keep the URI private. Use the session pooler because the app sets a per-connection search path.

The backend initializes the campus schema and seeds fictional accounts on first API use. Leave campus out of the exposed Data API schemas. Existing local SQLite data is not imported. Use a dedicated demo database. For production use separate migration credentials and a restricted runtime role.

## 3. Deploy Render

At https://dashboard.render.com select New → Blueprint and connect the repo on main. Check that the plan says Free and there is no disk. Set DATABASE_URL to the URI from step 2. Temporarily set PUBLIC_ORIGIN to https://pending.invalid until step 4. Apply and open /api/session on the Render URL. Expect JSON with a null user. If certificate validation fails, set DB_CA to the database CA certificate PEM from Supabase and redeploy. Keep TLS verification enabled.

## 4. Deploy Vercel

For a new instance, replace the existing Render origin in vercel.json with the Render service URL without a trailing slash. Keep /api/:path* intact. Commit to main. At https://vercel.com/new import the same repo, root ./, framework Other, Node 24.x, production branch main. The config builds dist/client and proxies API requests. Set Render PUBLIC_ORIGIN to the stable HTTPS Vercel production origin without a path and redeploy. Use this exact domain for login. Preview URLs will fail POST checks.

## 5. Photos and access

The repository intentionally publishes demo credentials for privileged roles. Anyone with access can change orders and consume upload quota. Keep this demo isolated, use fictional data, and restrict access to both endpoints or replace demo authentication before permitting public uploads.

Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET from https://console.cloudinary.com in Render Environment only. Redeploy. New uploaded menu photos use Cloudinary. Without configuration they remain in the database. Built-in photos remain under public/images. Existing uploads are not migrated. Remove obsolete assets manually in Cloudinary.

## 6. Verify

Check /api/session on the Vercel domain. Test student login and ordering, manager updates and live delivery status. Confirm a new menu photo appears in Cloudinary. Push a small change to main, verify both deployments and confirm the order and image persist. Keep automatic deployments enabled. Free Render instances can sleep. Live location and stream connections are in memory and reset on restart. Keep one backend instance. Back up important data before migrations.
