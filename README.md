# Swiggy Campus Express

**Order Early. Collect Nearby. Eat On Time.**

A working Food for Thought 2.0 competition concept for Aditya University. Campus orders, balances, kitchen preparation, delivery packets and college statistics share a relational database. Payments, campus vendors and student accounts are simulated.

**Live demo (Railway):** https://campus-express-api-production-fadcfbb1.up.railway.app

## Run locally

Use Node.js 24 or later. From the project root run:

```sh
npm ci
npm run build
npm start
```

Open [Campus Express on localhost](http://127.0.0.1:4173). For development, `npm run dev` rebuilds the app when source or assets change. Refresh your browser after a rebuild. `PORT` sets the local port. The local database lives in `.data/campus.sqlite` and seeds itself on the first API request. To start an independent demonstration with fresh balances, set `CAMPUS_DB` to a new file path before starting the server, or run `npm run demo:init` to generate an isolated demo database. Existing databases retain their records.

## Deploy on Railway (Recommended)

Deploying directly on [Railway](https://railway.com) runs both the frontend and backend in one fast Node.js service with no Render-to-Vercel proxy hop or free-tier sleep delays.

1. Push your branch (or merge to `main`) on GitHub.
2. In Railway, choose **New Project → Deploy from GitHub repo** and select this repository.
3. Railway uses [`railway.json`](railway.json) to build (`npm ci --include=dev && npm run build`), start (`npm start`), and health-check (`/api/session`). The server automatically binds to `0.0.0.0` on Railway's `PORT` and respects `X-Forwarded-Proto`.
4. **Database (choose one):**
   - **Railway PostgreSQL (recommended):** Add a **PostgreSQL** service in the same Railway project and set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`.
   - **Persistent SQLite Volume:** Attach a Railway Volume mounted at `/data` and set `CAMPUS_DB=/data/campus.sqlite` (no external database needed).
5. **Optional environment variables:**
   - `PUBLIC_ORIGIN` — your Railway HTTPS URL (e.g. `https://your-app.up.railway.app`, no trailing slash).
   - `GEMINI_API_KEY` — enables Gemini-powered responses in the Campus Meal Assistant (falls back locally if unset).
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` — stores uploaded menu photos in Cloudinary.
6. Click **Generate Domain** under **Settings → Networking** and open `/api/session` to verify `{"user":null}`.

## Demo accounts

Choose **Log in** on the landing page. The role selector fills demo credentials. Use **Demo portals** in the footer to switch between signed-in accounts. The password for every fictional account is `Campus2026!`.

| Portal | Email | Access |
|---|---|---|
| Student | student@campus.demo | Aarav Rao |
| Canteen managers (11 kitchens) | canteen@campus.demo, court@campus.demo, outside-a@campus.demo, outside-b@campus.demo, eat-play-1@campus.demo, eat-play-2@campus.demo, krishna-cafeteria@campus.demo, pencil-1@campus.demo, pencil-2@campus.demo, aparna@campus.demo, kk@campus.demo | Their respective campus canteens |
| Delivery partner | delivery@campus.demo | Assigned campus routes |
| College administrator | admin@campus.demo | Aggregate campus operations |

The twenty seeded students use `student01@campus.demo` through `student20@campus.demo`. Their individual histories, pass debits and collection codes are available by signing into the corresponding student account. Demo passwords are intentionally shared for judging.

## Five-minute judge walkthrough

1. Sign into **Ball Canteen 1** (`canteen@campus.demo`) and open **Preparation**. Open a dish to see individual orders, or use **Group by → Building** to view packets by destination.
2. Sign into the **Student** portal (`student@campus.demo`). Add a dish (or buy/recharge **Campus Food Pass** — Pay ₹1,000 → Get ₹1,200 on first purchase), open **View bag**, choose a Bhavan, lunch slot (or **Order Now** during an active break), and confirm payment. Open **Track & view code** to retain the student collection code.
3. Switch to **Canteen Manager**. Open the dish and click **Prepare & pack** (or pack individual packets under **Labels & checklist**). An order moves to **Pickup & handoff** only once all dishes and packets are packed.
4. Switch to **Delivery Partner** and open the building route. Scan/verify the packet QR codes, confirm pickup, depart, mark the batch arrived, and notify students.
5. Verify the student's collection code to complete handover. Reusing the code after collection is rejected.
6. Switch to **College Administrator**. Check **Needs attention**, 11-canteen monitoring, collection point capacity, active routes, and analytics.

For a cancellation demonstration, place an order and cancel before preparation starts. The refund, stock restoration, and grouped counts update together. **Modify order** lets a student safely revise a confirmed unprepared order in one transaction. Use separate browser profiles to watch different roles simultaneously. Ordinary tabs share a session cookie.

## Operations

- A single order contains one or more items from one kitchen, with a single building, slot and collection point. Each unit has its own packet code. Dish totals preserve the underlying student references.
- Lunch deadlines use India Standard Time. After a slot closes, the checkout offers its next service date. Checkout validates the service date, published price, slot availability, stock, wallet, vendor throughput and building capacity again.
- Kitchen and delivery actions persist status events. Other visible portals poll approximately every 4.5 seconds. A role changing data refreshes immediately.
- An outside order from Restaurant A requires a recorded campus gate handover. Restaurant B uses the approved direct-access workflow. The admin can authorize an exception with a reason to move waiting orders onto a recovery route while verified packets depart.
- Low stock and estimates appear in **Canteen assistant**. Additional demand is computed from completed historical service days and current bookings. A manager explicitly changes stock in **Menu management**.
- The Campus Pass covers listed prices and zero collection fees. Verified Masala Dosa handovers earn ₹5 per unit, recorded in the pass ledger.
- College reporting aggregates orders by placement date and routes by service date. Timing measures use recorded status transitions. The first three days of historical orders are synthetic.

## AI and Swiggy integration

The student assistant uses live menu data. For Gemini, set `GEMINI_API_KEY` in the backend environment and optionally override `LLM_MODEL` (default `gemini-3.5-flash-lite`). Keep keys out of Git and Vercel client code. An existing `LLM_API_KEY` takes precedence for OpenAI-compatible providers with optional `LLM_BASE_URL`. Use one provider configuration at a time.

Gemini interprets meal requests and can ask clarifying questions. Requests can include recent chat text, dish names and campus choices. The server calculates availability and totals, and retrieves account details locally. Do not send sensitive information in chat. The server falls back to local rules if the provider is absent, unavailable, or over the process limit of 12 calls per minute. Set provider quotas separately. Chat history is held in the open assistant view. New chat clears it. Try “vegetarian lunch under ₹180”, “make it for two”, “what else?” and then “my balance”.

The authenticated student's full menu includes **Check Swiggy discovery** after entering a search. Live discovery requires an authorized access token and campus coordinates. Campus checkout always operates on local campus inventory. See [Swiggy integration details](docs/swiggy.md).

Set optional variables in the server environment or a local `.env` file. Use server secret bindings when deploying. No external credentials are required for the judge walkthrough.

## Architecture and checks

React and TypeScript power the client. A TypeScript Fetch API handles authentication, authorization, recommendations and operations. Node's SQLite adapter uses foreign keys, WAL and immediate transactions locally. The hosted Worker uses Cloudflare D1 atomic batches and the same SQL schema. PBKDF2 protects password checks, and HTTP-only cookies carry random session tokens whose hashes are stored in the database.

- `src/ui` — responsive student, kitchen, delivery and admin interfaces
- `src/server` — role-scoped routes, transactional orders, menu management, data projections and seed data
- `src/integrations` — server-side Swiggy discovery adapter
- `drizzle` — relational schema and D1 migration journal
- `tests` — executable competition workflow and regression checks

```sh
npm run typecheck
npm run build
npm test
```

Tests create isolated temporary databases. They exercise the actual Fetch API and SQLite transactions. Locally bundled food pictures are generated illustrations of the sample menu. DM Sans and Instrument Serif are supplied through Fontsource.

