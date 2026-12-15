import { check, one, all, clock, str, type Row, type Env } from "./db";
import { catalog } from "./views";
import { paymentStatusLabel, statusName } from "../shared";

type Intent = {
  topic: "menu" | "orders" | "pass" | "policy" | "locations";
  budget: number | null;
  people: number;
  veg: "any" | "veg" | "nonveg";
  minutes: number | null;
  dish: string;
  vendor: string;
  category: string;
  building: string;
  slot: string;
  pass: boolean;
  before: number | null;
  reply?: string;
};

function interpret(
  text: string,
  menu: Row[],
  vendors: Row[],
  buildings: Row[],
  slots: Row[],
  u: Row,
): Intent {
  const t = text.toLowerCase();
  const last = (re: RegExp) => [...t.matchAll(re)].at(-1);
  const budget = last(
    /(?:₹|rs\.?\s*|inr\s*|(?:under|below|within|budget(?: of)?|less than|up to)\s*₹?\s*)(\d+(?:\.\d+)?)(?!\d|\s*(?:min|people|person))/g,
  );
  const people = last(/(?:for|serves?)\s+(one|two|three|four|five|six|\d+)/g);
  const words: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
  };
  const v = last(/non[- ]?veg(?:etarian)?|vegetarian|\bveg\b/g);
  const vendorMatch = vendors.find((vn) =>
    t.includes(vn.name.toLowerCase()),
  );
  const categories = [
    "Bakery",
    "Breakfast",
    "Lunch",
    "Snacks",
    "Beverages",
    "Fast Food",
  ];
  const catMatch = categories.find((c) => t.includes(c.toLowerCase()));
  const mention = menu
    .filter(
      (m) =>
        t.includes(m.name.toLowerCase()) ||
        m.name
          .toLowerCase()
          .split(" ")
          .some((w: string) => w.length > 3 && t.includes(w)),
    )
    .sort(
      (a, b) =>
        t.lastIndexOf(b.name.toLowerCase()) -
        t.lastIndexOf(a.name.toLowerCase()),
    )[0];
  const clockMatch = t.match(/before\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  let before = null;
  if (clockMatch) {
    const h = +clockMatch[1];
    before =
      ((h % 12) + (clockMatch[3] === "pm" || (!clockMatch[3] && h < 7) ? 12 : 0)) *
        60 +
      Number(clockMatch[2] || 0);
  }
  const selectedSlot =
    slots.find((s) => t.includes(s.label.split(" – ")[0].toLowerCase())) ||
    (t.includes("morning")
      ? slots.find((s) => s.id === "morning")
      : t.includes("evening")
        ? slots.find((s) => s.id === "evening")
        : slots.find((s) => s.id === u.slot_id));

  let topic: Intent["topic"] = "menu";
  if (
    /\b(my order|order status|where is my|track|collection code|pickup code|active order)\b/.test(
      t,
    )
  ) {
    topic = "orders";
  } else if (
    /\b(pass|wallet|balance|recharge|offer|bonus|cashback)\b/.test(t) &&
    !/\b(suggest|menu|food|meal|eat|biryani|rice|noodles|dosa|puff|cake|under ₹)\b/.test(
      t,
    )
  ) {
    topic = "pass";
  } else if (
    /\b(cancel|cancellation|refund|edit order|change order)\b/.test(t)
  ) {
    topic = "policy";
  } else if (
    /\b(bhavan|hostel|dott|main gate|pickup point|time slot|slots|canteens list|which canteens)\b/.test(
      t,
    ) &&
    !/\b(which canteen has|suggest|under ₹|biryani|rice|noodles|dosa|puff|cake)\b/.test(
      t,
    )
  ) {
    topic = "locations";
  }

  return {
    topic,
    budget: budget ? +budget[1] : null,
    people: people
      ? Math.min(30, Math.max(1, words[people[1]] || +people[1]))
      : 1,
    veg: v ? (v[0].startsWith("non") ? "nonveg" : "veg") : "any",
    minutes: Number(last(/(\d+)\s*min(?:ute)?s?/g)?.[1]) || null,
    dish: mention?.name || "",
    vendor: vendorMatch?.id || "",
    category: catMatch || "",
    building:
      buildings.find((b) => t.includes(b.name.toLowerCase()))?.id ||
      u.building_id,
    slot: selectedSlot?.id || "lunch",
    pass: /pass|balance|wallet/.test(t),
    before,
  };
}

function resolveLlmConfig(env: Env) {
  const apiKey = env.LLM_API_KEY || env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const isGemini = !env.LLM_API_KEY && Boolean(env.GEMINI_API_KEY);
  const baseUrl = (
    env.LLM_BASE_URL ||
    (isGemini
      ? "https://generativelanguage.googleapis.com/v1beta/openai"
      : "https://api.openai.com/v1")
  ).replace(/\/$/, "");
  const model =
    env.LLM_MODEL || (isGemini ? "gemini-2.5-flash" : "gpt-4o-mini");
  return { apiKey, baseUrl, model };
}

async function modelIntent(
  env: Env,
  query: string,
  defaults: Intent,
  options: Row,
) {
  const cfg = resolveLlmConfig(env);
  if (!cfg) return null;
  const fields = {
    type: "object",
    properties: {
      topic: { enum: ["menu", "orders", "pass", "policy", "locations"] },
      budget: { type: ["number", "null"] },
      people: { type: "integer" },
      veg: { enum: ["veg", "nonveg", "any"] },
      minutes: { type: ["number", "null"] },
      dish: { type: "string" },
      vendor: { type: "string" },
      category: { type: "string" },
      building: { type: "string", enum: options.buildings },
      slot: { type: "string", enum: options.slots },
      pass: { type: "boolean" },
      before: {
        type: ["integer", "null"],
        description: "Latest collection time as minutes after midnight",
      },
      reply: {
        type: "string",
        description:
          "Concise, helpful campus assistant reply grounded only in the provided student/campus context (do not invent prices, stock, or order statuses).",
      },
    },
  };
  try {
    const r = await fetch(cfg.baseUrl + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + cfg.apiKey,
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          {
            role: "system",
            content:
              "You are the Swiggy Campus Express AI Assistant for Aditya University. " +
              "Use handle_campus_request for every message. " +
              "Canteens: " +
              options.vendors.map((v: Row) => `${v.id}=${v.name}`).join(", ") +
              ". Menu items: " +
              options.names.join(", ") +
              ". Student pass balance: ₹" +
              options.balance +
              ", First Pass (₹1,000→₹1,200) claimed: " +
              options.firstPassClaimed +
              ". Active orders: " +
              JSON.stringify(options.orders) +
              ". Defaults: " +
              JSON.stringify(defaults),
          },
          { role: "user", content: query },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "handle_campus_request",
              description:
                "Route campus food discovery, order tracking, pass/offers, policies, and location questions",
              parameters: fields,
            },
          },
        ],
        tool_choice: {
          type: "function",
          function: { name: "handle_campus_request" },
        },
      }),
    });
    if (!r.ok) return null;
    const j: any = await r.json();
    const fn = j.choices?.[0]?.message?.tool_calls?.[0]?.function;
    if (fn?.name !== "handle_campus_request") return null;
    const x = JSON.parse(fn.arguments);
    return {
      ...defaults,
      topic: ["menu", "orders", "pass", "policy", "locations"].includes(x.topic)
        ? x.topic
        : defaults.topic,
      budget:
        Number.isFinite(x.budget) && x.budget >= 0 ? x.budget : defaults.budget,
      people:
        Number.isInteger(x.people) && x.people >= 1 && x.people <= 30
          ? x.people
          : defaults.people,
      veg: ["any", "veg", "nonveg"].includes(x.veg) ? x.veg : defaults.veg,
      minutes: Number.isFinite(x.minutes) ? x.minutes : defaults.minutes,
      dish: str(x.dish, 80),
      vendor: options.vendors.some((v: Row) => v.id === x.vendor)
        ? x.vendor
        : defaults.vendor,
      category: str(x.category, 40) || defaults.category,
      building: options.buildings.includes(x.building)
        ? x.building
        : defaults.building,
      slot: options.slots.includes(x.slot) ? x.slot : defaults.slot,
      before: Number.isInteger(x.before) ? x.before : defaults.before,
      pass: x.pass === true || defaults.pass,
      reply: str(x.reply, 500) || undefined,
    } as Intent;
  } catch {
    return null;
  }
}

export async function recommend(env: Env, u: Row, p: Row) {
  const message = str(p.message, 600);
  check(message, "Type a meal or campus question.");
  const query =
    (Array.isArray(p.context)
      ? p.context
          .slice(-3)
          .map((t) => str(t, 600))
          .join("\n") + "\n"
      : "") + message;

  const [c, wallet, firstClaim, recentOrders] = await Promise.all([
    catalog(env.DB),
    one(env.DB, "SELECT balance FROM passes WHERE user_id=?", u.id),
    one(env.DB, "SELECT 1 ok FROM ledger WHERE id=?", "firstpass-" + u.id),
    all(
      env.DB,
      "SELECT o.id,o.status,o.total,o.secret,o.payment_method,o.payment_status,v.name vendor,g.name building,s.label slot FROM orders o JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=o.batch_id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id JOIN slots s ON s.id=b.slot_id WHERE o.student_id=? ORDER BY o.created_at DESC LIMIT 4",
      u.id,
    ),
  ]);

  const balance = Number(wallet?.balance || 0);
  const firstPassClaimed = Boolean(firstClaim);
  const initial = interpret(
    query,
    c.menu,
    c.vendors,
    c.buildings,
    c.slots,
    u,
  );
  const llm = await modelIntent(env, query, initial, {
    buildings: c.buildings.map((b) => b.id),
    slots: c.slots.map((s) => s.id),
    vendors: c.vendors.map((v) => ({ id: v.id, name: v.name })),
    names: c.menu.map((m) => m.name),
    balance,
    firstPassClaimed,
    orders: recentOrders.map((o) => ({
      id: o.id,
      status: statusName(o.status),
      vendor: o.vendor,
      building: o.building,
      slot: o.slot,
      payment: paymentStatusLabel(o.payment_status),
    })),
  });
  const intent = llm || initial;
  const mode = llm ? "Connected AI model" : "Local campus assistant";
  const building = c.buildings.find((b) => b.id === intent.building)!;
  const point = c.points.find((p) => p.building_id === building.id)!;
  const slot = c.slots.find((s) => s.id === intent.slot)!;

  if (intent.topic === "orders") {
    const active = recentOrders.filter((o) => o.status >= 0 && o.status < 7);
    const summary = active.length
      ? active
          .map(
            (o) =>
              `${o.id} (${o.vendor} → ${o.building}, ${o.slot}): ${statusName(o.status)} · Code ${o.secret}`,
          )
          .join(" | ")
      : recentOrders.length
        ? `No active orders right now. Latest: ${recentOrders[0].id} — ${statusName(recentOrders[0].status)} (${paymentStatusLabel(recentOrders[0].payment_status)}).`
        : "You have no orders yet. Browse the menu to place your first order!";
    return {
      mode,
      message: llm?.reply || summary,
      building: building.id,
      point: point.id,
      slot: slot.id,
      collection: building.name + " · " + point.name + " · " + slot.label,
      quantity: 1,
      items: [],
    };
  }

  if (intent.topic === "pass") {
    const passMsg = firstPassClaimed
      ? `Your Campus Food Pass balance is ₹${balance} (First Pass ₹1,000 → ₹1,200 already claimed). Recharge ₹500 to get ₹525 (+₹25 bonus) or ₹1,000 to get ₹1,100 (+₹100 bonus).`
      : `Your Campus Food Pass balance is ₹${balance}. Activate your First Student Pass for ₹1,000 to get ₹1,200 balance (₹200 free bonus), plus ₹5 cashback on every Masala Dosa!`;
    return {
      mode,
      message: llm?.reply || passMsg,
      building: building.id,
      point: point.id,
      slot: slot.id,
      collection: building.name + " · " + point.name + " · " + slot.label,
      quantity: 1,
      items: [],
    };
  }

  if (intent.topic === "policy") {
    return {
      mode,
      message:
        llm?.reply ||
        "You can cancel an order only while it is in 'Order Confirmed' (before the kitchen starts preparing). Campus Pass orders refund immediately; Online payments enter 'Demo refund pending'. Placed orders cannot be edited or cancelled after pickup.",
      building: building.id,
      point: point.id,
      slot: slot.id,
      collection: building.name + " · " + point.name + " · " + slot.label,
      quantity: 1,
      items: [],
    };
  }

  if (intent.topic === "locations") {
    return {
      mode,
      message:
        llm?.reply ||
        `We deliver across ${c.buildings.length} campus points (${c.buildings.map((b) => b.name).join(", ")}) from ${c.vendors.length} canteens across ${c.slots.length} daily slots: ${c.slots.map((s) => s.label).join(", ")}.`,
      building: building.id,
      point: point.id,
      slot: slot.id,
      collection: building.name + " · " + point.name + " · " + slot.label,
      quantity: 1,
      items: [],
    };
  }

  const budget = intent.pass
    ? Math.min(intent.budget ?? balance, balance)
    : intent.budget;
  let chosenSlot = slot;
  if (intent.before && chosenSlot.start_min > intent.before) {
    const earlier = c.slots
      .filter((s) => s.start_min <= (intent.before ?? 1440))
      .at(-1);
    if (earlier) chosenSlot = earlier;
  }
  const chosenPoint = c.points.find((p) => p.building_id === building.id)!;
  const assigned = await one(
    env.DB,
    "SELECT coalesce(sum(l.qty),0) n,coalesce(max(b.departed),0) departed FROM batches b LEFT JOIN orders o ON o.batch_id=b.id AND o.status BETWEEN 0 AND 6 LEFT JOIN lines l ON l.order_id=o.id WHERE b.point_id=? AND b.slot_id=? AND b.service_date=?",
    chosenPoint.id,
    chosenSlot.id,
    chosenSlot.date,
  );
  const current = clock();
  const quickCollection =
    /collect|pick[ -]?up/i.test(message) && !!intent.minutes;
  const timeFits =
    !quickCollection ||
    (chosenSlot.date === current.day &&
      chosenSlot.start_min >= current.minute &&
      chosenSlot.start_min - current.minute <= intent.minutes!);
  const loads = await all(
    env.DB,
    "SELECT o.vendor_id,sum(l.qty) n FROM orders o JOIN batches b ON o.batch_id=b.id JOIN lines l ON l.order_id=o.id WHERE o.status BETWEEN 0 AND 6 AND b.service_date=? AND b.slot_id=? GROUP BY o.vendor_id",
    chosenSlot.date,
    chosenSlot.id,
  );
  const allowed =
    timeFits &&
    (!intent.before || chosenSlot.start_min <= intent.before) &&
    Number(assigned?.n || 0) + intent.people <= chosenPoint.capacity;
  const candidates = c.menu
    .filter(
      (m) =>
        allowed &&
        Number(loads.find((v) => v.vendor_id === m.vendor_id)?.n || 0) +
          intent.people <=
          c.vendors.find((v) => v.id === m.vendor_id)!.capacity &&
        m.enabled &&
        m.stock >= intent.people &&
        m.slots.split(",").includes(chosenSlot.id) &&
        (!intent.vendor || m.vendor_id === intent.vendor) &&
        (!intent.category ||
          m.category.toLowerCase() === intent.category.toLowerCase()) &&
        (intent.veg === "any" || Boolean(m.veg) === (intent.veg === "veg")) &&
        (budget === null || m.price * intent.people <= budget) &&
        (!intent.minutes || m.prep <= intent.minutes),
    )
    .sort((a, b) => a.price - b.price);
  const matches = intent.dish
    ? candidates.filter((m) =>
        m.name.toLowerCase().includes(intent.dish.toLowerCase()),
      )
    : candidates;
  const chosen = (matches.length ? matches : candidates).slice(0, 4);
  const intro = chosen.length
    ? (intent.dish && !matches.length
        ? "That dish is unavailable for these settings. These alternatives fit"
        : "These available options fit") +
      " your request for " +
      intent.people +
      " " +
      (intent.people === 1 ? "person" : "people") +
      (budget !== null ? " within ₹" + budget : "") +
      "."
    : !timeFits
      ? "No scheduled building collection is available within " +
        intent.minutes +
        " minutes. The next collection for this slot is " +
        chosenSlot.date +
        " at " +
        chosenSlot.label +
        "."
      : "No available meals match these settings. Try a different budget, preparation time or lunch slot.";
  return {
    mode,
    message: llm?.reply && chosen.length && matches.length ? llm.reply : intro,
    building: building.id,
    point: chosenPoint.id,
    slot: chosenSlot.id,
    collection:
      building.name + " · " + chosenPoint.name + " · " + chosenSlot.label,
    quantity: intent.people,
    items: chosen,
  };
}
