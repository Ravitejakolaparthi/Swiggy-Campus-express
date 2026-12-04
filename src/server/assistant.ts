import { check, one, all, clock, str, type Row, type Env } from "./db";
import { catalog } from "./views";
type Intent = {
  budget: number | null;
  people: number;
  veg: "any" | "veg" | "nonveg";
  minutes: number | null;
  dish: string;
  building: string;
  slot: string;
  pass: boolean;
  before: number | null;
};
function interpret(
  text: string,
  menu: Row[],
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
  const clock = t.match(/before\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  let before = null;
  if (clock) {
    const h = +clock[1];
    before =
      ((h % 12) + (clock[3] === "pm" || (!clock[3] && h < 7) ? 12 : 0)) * 60 +
      Number(clock[2] || 0);
  }
  const selectedSlot =
    slots.find((s) => t.includes(s.label.split(" – ")[0].toLowerCase())) ||
    slots.find((s) => s.id === u.slot_id);
  return {
    budget: budget ? +budget[1] : null,
    people: people
      ? Math.min(30, Math.max(1, words[people[1]] || +people[1]))
      : 1,
    veg: v ? (v[0].startsWith("non") ? "nonveg" : "veg") : "any",
    minutes: Number(last(/(\d+)\s*min(?:ute)?s?/g)?.[1]) || null,
    dish: mention?.name || "",
    building:
      buildings.find((b) => t.includes(b.name.toLowerCase()))?.id ||
      u.building_id,
    slot: selectedSlot?.id || "lunch",
    pass: /pass|balance|wallet/.test(t),
    before,
  };
}
async function modelIntent(
  env: Env,
  query: string,
  defaults: Intent,
  options: Row,
) {
  if (!env.LLM_API_KEY || !env.LLM_MODEL) return null;
  const fields = {
    type: "object",
    properties: {
      budget: { type: ["number", "null"] },
      people: { type: "integer" },
      veg: { enum: ["veg", "nonveg", "any"] },
      minutes: { type: ["number", "null"] },
      dish: { type: "string" },
      building: { type: "string", enum: options.buildings },
      slot: { type: "string", enum: options.slots },
      pass: { type: "boolean" },
      before: {
        type: ["integer", "null"],
        description: "Latest collection time as minutes after midnight",
      },
    },
  };
  try {
    const endpoint = (env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
      /\/$/,
      "",
    );
    const r = await fetch(endpoint + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + env.LLM_API_KEY,
      },
      signal: AbortSignal.timeout(6500),
      body: JSON.stringify({
        model: env.LLM_MODEL,
        messages: [
          {
            role: "system",
            content:
              "Extract food discovery constraints. Use search_campus_menu. Preserve context for follow-ups. Known menu: " +
              options.names.join(", ") +
              ". Defaults: " +
              JSON.stringify(defaults),
          },
          { role: "user", content: query },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "search_campus_menu",
              description: "Query available campus menu entries",
              parameters: fields,
            },
          },
        ],
        tool_choice: {
          type: "function",
          function: { name: "search_campus_menu" },
        },
      }),
    });
    if (!r.ok) return null;
    const j: any = await r.json();
    const fn = j.choices?.[0]?.message?.tool_calls?.[0]?.function;
    if (fn?.name !== "search_campus_menu") return null;
    const x = JSON.parse(fn.arguments);
    return {
      ...defaults,
      budget:
        Number.isFinite(x.budget) && x.budget >= 0 ? x.budget : defaults.budget,
      people:
        Number.isInteger(x.people) && x.people >= 1 && x.people <= 30
          ? x.people
          : defaults.people,
      veg: ["any", "veg", "nonveg"].includes(x.veg) ? x.veg : defaults.veg,
      minutes: Number.isFinite(x.minutes) ? x.minutes : defaults.minutes,
      dish: str(x.dish, 80),
      building: options.buildings.includes(x.building)
        ? x.building
        : defaults.building,
      slot: options.slots.includes(x.slot) ? x.slot : defaults.slot,
      before: Number.isInteger(x.before) ? x.before : defaults.before,
      pass: x.pass === true || defaults.pass,
    } as Intent;
  } catch {
    return null;
  }
}
export async function recommend(env: Env, u: Row, p: Row) {
  const message = str(p.message, 600);
  check(message, "Type a meal request.");
  const query =
    (Array.isArray(p.context)
      ? p.context
          .slice(-3)
          .map((t) => str(t, 600))
          .join("\n") + "\n"
      : "") + message;
  const c = await catalog(env.DB),
    wallet = await one(
      env.DB,
      "SELECT balance FROM passes WHERE user_id=?",
      u.id,
    );
  const initial = interpret(query, c.menu, c.buildings, c.slots, u);
  const llm = await modelIntent(env, query, initial, {
    buildings: c.buildings.map((b) => b.id),
    slots: c.slots.map((s) => s.id),
    names: c.menu.map((m) => m.name),
  });
  const intent = llm || initial;
  const balance = Number(wallet?.balance || 0),
    budget = intent.pass
      ? Math.min(intent.budget ?? balance, balance)
      : intent.budget;
  let slot = c.slots.find((s) => s.id === intent.slot)!;
  if (intent.before && slot.start_min > intent.before) {
    const earlier = c.slots
      .filter((s) => s.start_min <= (intent.before ?? 1440))
      .at(-1);
    if (earlier) slot = earlier;
  }
  const building = c.buildings.find((b) => b.id === intent.building)!;
  const point = c.points.find((p) => p.building_id === building.id)!;
  const assigned = await one(
    env.DB,
    "SELECT coalesce(sum(l.qty),0) n,coalesce(max(b.departed),0) departed FROM batches b LEFT JOIN orders o ON o.batch_id=b.id AND o.status BETWEEN 0 AND 6 LEFT JOIN lines l ON l.order_id=o.id WHERE b.point_id=? AND b.slot_id=? AND b.service_date=?",
    point.id,
    slot.id,
    slot.date,
  );
  const current = clock();
  const quickCollection =
    /collect|pick[ -]?up/i.test(message) && !!intent.minutes;
  const timeFits =
    !quickCollection ||
    (slot.date === current.day &&
      slot.start_min >= current.minute &&
      slot.start_min - current.minute <= intent.minutes!);
  const loads = await all(
    env.DB,
    "SELECT o.vendor_id,sum(l.qty) n FROM orders o JOIN batches b ON o.batch_id=b.id JOIN lines l ON l.order_id=o.id WHERE o.status BETWEEN 0 AND 6 AND b.service_date=? AND b.slot_id=? GROUP BY o.vendor_id",
    slot.date,
    slot.id,
  );
  const allowed =
    timeFits &&
    (!intent.before || slot.start_min <= intent.before) &&
    Number(assigned?.n || 0) + intent.people <= point.capacity;
  const candidates = c.menu
    .filter(
      (m) =>
        allowed &&
        Number(loads.find((v) => v.vendor_id === m.vendor_id)?.n || 0) +
          intent.people <=
          c.vendors.find((v) => v.id === m.vendor_id)!.capacity &&
        m.enabled &&
        m.stock >= intent.people &&
        m.slots.split(",").includes(slot.id) &&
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
        slot.date +
        " at " +
        slot.label +
        "."
      : "No available meals match these settings. Try a different budget, preparation time or lunch slot.";
  return {
    mode: llm ? "Connected language model" : "Local meal assistant",
    message: intro,
    building: building.id,
    point: point.id,
    slot: slot.id,
    collection: building.name + " · " + point.name + " · " + slot.label,
    quantity: intent.people,
    items: chosen,
  };
}
