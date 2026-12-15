# Swiggy Campus Express

**Order Early. Collect Nearby. Eat On Time.**

A working Food for Thought 2.0 competition concept for Aditya University. Campus orders, balances, kitchen preparation, delivery packets and college statistics share a relational database. Payments, campus vendors and student accounts are simulated.

## Run locally

Use Node.js 24 or later. From the `campus-express` directory run:

```sh
npm ci
npm run build
npm start
```

Open [Campus Express on localhost](http://127.0.0.1:4173). For development, `npm run dev` rebuilds the app when source or assets change. Refresh your browser after a rebuild. `PORT` sets the local port. The local database lives in `.data/campus.sqlite` and seeds itself on the first API request. To start an independent demonstration with fresh balances, set `CAMPUS_DB` to a new file path before starting the server. Existing databases retain their records.

## Demo accounts

Choose **Log in** on the landing page. The role selector fills demo credentials. Use **Demo portals** in the footer to switch between signed-in accounts. The password for every fictional account is `Campus2026!`.

| Portal | Email | Access |
|---|---|---|
| Student | student@campus.demo | Aarav Rao, ₹500 opening balance |
| Canteen manager | canteen@campus.demo | Campus Main Canteen |
| Food Court manager | court@campus.demo | Food Court |
| Outside restaurant managers | outside-a@campus.demo, outside-b@campus.demo | Their respective kitchens |
| Delivery partner | delivery@campus.demo | Assigned campus routes |
| College administrator | admin@campus.demo | Aggregate campus operations |

The twenty seeded students use `student01@campus.demo` through `student20@campus.demo`. Their individual histories, pass debits and collection codes are available by signing into the corresponding student account. Demo passwords are intentionally shared for judging.

## Five-minute judge walkthrough

1. Sign into the main canteen and open **Preparation**. The fresh database has 6 Fried Rice, 8 Veg Meals and 6 Noodles. Open a dish to see the individual orders. **Group by → Building** shows the same packets by destination.
2. Sign into the student portal. Add one Fried Rice, open **View bag**, choose **Main Block** and confirm the ₹75 payment. This building starts with no seeded orders, making the new route easy to follow. The pass changes from ₹500 to ₹425. Open **Track & view code** and retain the student collection code for the final handover.
3. Switch to **Canteen Manager**. Fried Rice now totals 7. Filter to Main Block, open the dish, select **Start preparing**, then **Mark ready for pickup**. Open **Packet labels & handoff** and retain the packet code. Each meal unit has its own printable QR label.
4. Switch to **Delivery Partner** and open the Main Block route. Select **Verify packet** and enter the packet label code. Depart, mark the batch arrived, then notify students. The student dashboard now shows the ready notification.
5. Select **Verify student code** and enter the student collection code. A scanner can enter the full QR value. Reusing the code after collection is rejected.
6. Switch to **College Administrator**. Check the Main Block order total, completed orders, active batches and historical graphs. Return to the student’s order history to see the completed timeline and payment.

For a cancellation demonstration, place another order and cancel before the kitchen starts preparing. The refund, stock and grouped counts update together. **Change order** lets a student revise a confirmed order, with the original payment refunded and the replacement charged in one transaction. Use separate browser profiles to watch different roles simultaneously. Ordinary tabs share a session cookie.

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

