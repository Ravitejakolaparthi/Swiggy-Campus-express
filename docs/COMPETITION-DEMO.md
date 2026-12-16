# Swiggy Campus Express — Competition Demonstration Guide

Prepared for **Swiggy Food for Thought 2.0**.

## 1. Isolated Demo Environment Setup

Run the isolated demo initializer (creates `.data/demo-campus.sqlite` without touching `.data/campus.sqlite` or any shared/production database):

```powershell
npm run build
npm run demo:init
$env:CAMPUS_DB = ".data/demo-campus.sqlite"
npm start
```

Open `http://127.0.0.1:4173` in four separate browser profiles/windows for live multi-role demonstration:

| Role | Demo Email | Password |
| :--- | :--- | :--- |
| Student | `student@campus.demo` | `Campus2026!` |
| Canteen Manager (Ball Canteen 1) | `canteen@campus.demo` | `Campus2026!` |
| Delivery Partner | `delivery@campus.demo` | `Campus2026!` |
| College Administrator | `admin@campus.demo` | `Campus2026!` |

*(All 11 canteens also have individual accounts such as `court@campus.demo`, `outside-a@campus.demo`, `outside-b@campus.demo`, `eat-play-1@campus.demo`, `eat-play-2@campus.demo`, `krishna-cafeteria@campus.demo`, `pencil-1@campus.demo`, `pencil-2@campus.demo`, `aparna@campus.demo`, `kk@campus.demo`.)*

---

## 2. 11-Step Demonstration Sequence & Script

1. **The Campus Food Problem (Student Landing / Discover)**
   - *Show:* 14 campus buildings/collection points and 11 canteens across scheduled lunch slots.
   - *Narration:* "At Aditya University, students have short lunch breaks across 14 buildings and 11 canteens, causing queues and missed classes."

2. **Smart Meal Discovery (Student Search & Combined Filters)**
   - *Show:* Select `Veg` + `Budget (≤₹80)` + canteen filter simultaneously; open a dish detail modal showing prep time vs. estimated collection time.

3. **AI-Based Budget Recommendations (AI Assistant)**
   - *Show:* Ask `"Suggest lunch for two under ₹200"`, then follow up with `"Only vegetarian"` and `"Make it under ₹150"`. Also show `"What can I order with my Campus Pass balance?"` and `"Lunch near Library"` (prompts for supported campus collection points).

4. **Preordering or Lunch-Time Ordering (Checkout)**
   - *Show:* Select building, lunch slot (expired slots disabled), and collection point; switch between `Preorder for lunch slot` and `Order Now (during lunch break)`.

5. **Campus Pass Payment**
   - *Show:* Pay using **Campus Pass** (First Pass ₹1,000 → ₹1,200 balance + recharge bonuses + ₹5 Masala Dosa cashback after collection).

6. **Canteen Dish-Wise Preparation (Canteen Manager)**
   - *Show:* Open the mixed-dish order (`2 × Dish A`, `1 × Dish B`). Mark only `Dish A` prepared/packed — confirm the order remains incomplete until `Dish B` and all packet QR labels are packed.

7. **Multiple Orders Grouped Together (Building Batch)**
   - *Show:* Orders for the same `(service_date, slot, building, collection_point)` are grouped together across canteens.

8. **Delivery Partner Packet Verification**
   - *Show:* Open **Ready for pickup** and **Building runs**, open the verification modal showing `Expected`, `Verified`, and `Remaining` packets, and verify packets (camera QR scanner + manual fallback).

9. **Building-Wise Delivery**
   - *Show:* Depart for the building (`Start delivery`), report/resolve an optional delay, mark arrived, and notify students.

10. **Student Collection**
    - *Show:* Student displays the 8-character collection code / QR; delivery partner verifies handover (`Verify student code & deliver`), marking the order `Collected by Student`.

11. **College Administration Monitoring**
    - *Show:* **Needs Attention** queue, **11-Canteen Monitoring**, **Collection Point Capacity**, **Route Splitting**, **Student Complaint Management**, and **Privacy-Conscious CSV Report**.

---

## 3. Screen Recording Checklist

- [ ] Browser zoom 100%, 4 separate windows/profiles ready (`Student`, `Canteen`, `Delivery`, `Admin`)
- [ ] `npm run demo:init` executed right before recording so service date is current
- [ ] Connection status bar shows **Connected** across portals
- [ ] Phone-width (`390px`) responsive preview recorded for Student Bottom Navigation + Checkout
- [ ] Audio/captions clearly note which integrations are simulated for the prototype

---

## 4. Clearly Labelled Simulated Features

- **Online Payments & Refunds**: Prototype simulation (`Success`, `Pending`, `Failed` test outcomes and `Demo refund pending` state; no real bank/UPI gateway).
- **Campus Pass Wallet**: Simulated student prepaid ledger (no real money processed).
- **Delivery GPS Fallback / Demo Tracking**: Real device GPS (`navigator.geolocation`) is used when permitted; denied/unavailable GPS is reported honestly rather than faked, and simulated demo coordinates are explicitly labelled.
- **External Swiggy Discovery**: Falls back gracefully to stored campus menu data when external API credentials are absent.
