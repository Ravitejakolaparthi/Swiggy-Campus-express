import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  MapPin,
  Sparkles,
  Clock3,
  Ticket,
  UtensilsCrossed,
  Play,
  Star,
  SlidersHorizontal,
  Search,
  Check,
  Wallet,
  Building2,
  ShoppingBag,
  GraduationCap,
  Leaf,
  Flame,
} from "lucide-react";
import { useCampus } from "./context";
import { MealCard, Empty, Modal, niceDate, formatTime } from "./common";
import { mealCategories, type Data } from "../shared";
import { api } from "./api";
export function Benefits() {
  return (
    <div className="benefits">
      {[
        [Clock3, "Pre-order for your break", "Choose a scheduled lunch slot"],
        [MapPin, "Pick up at your building", "Skip the trip to the canteen"],
        [Ticket, "Pay with Campus Pass", "One balance for campus meals"],
      ].map(([I, a, b]) => {
        const Icon = I as typeof Clock3;
        return (
          <div key={a as string}>
            <span className="benefit-icon">
              <Icon size={23} />
            </span>
            <span>
              <b>{a as string}</b>
              <small>{b as string}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}
export function Hero() {
  const c = useCampus();
  return (
    <>
      <section className="hero">
        <img
          className="hero-photo"
          src="/images/hero.jpg"
          alt="Chicken biryani with mint, raita and chutney on an orange table"
        />
        <div className="hero-blend" />
        <div className="hero-copy">
          <span className="hero-kicker">
            <GraduationCap size={16} /> CAMPUS FOOD PRE-ORDER
          </span>
          <h1>
            Campus lunch,
            <br />
            <em>right on time.</em>
          </h1>
          <p>
            Order from your favourite campus kitchens and collect
            <br className="desktop-br" /> your meal right at your building.
          </p>
          <div className="hero-actions">
            <button
              className="btn dark"
              onClick={() =>
                document
                  .getElementById("menu")
                  ?.scrollIntoView({ behavior: "smooth" })
              }
            >
              <UtensilsCrossed size={17} />
              Explore meals
            </button>
            <button className="hero-how" onClick={() => c.go("how")}>
              <span>
                <Play size={11} fill="currentColor" />
              </span>
              How it works
            </button>
          </div>
        </div>
        <div className="photo-caption">
          <span></span> Chicken Biryani
        </div>
      </section>
      <Benefits />
    </>
  );
}
export function Menu({ all = false }: { all?: boolean }) {
  const c = useCampus();
  const [filter, setFilter] = useState("All meals"),
    [search, setSearch] = useState(""),
    [vendor, setVendor] = useState(all ? c.kitchen : ""),
    [price, setPrice] = useState(""),
    [sort, setSort] = useState("popular"),
    [available, setAvailable] = useState(true),
    [filters, setFilters] = useState(false),
    [external, setExternal] = useState<Data | null>(null),
    [looking, setLooking] = useState(false);
  useEffect(() => {
    if (all) setVendor(c.kitchen);
  }, [all, c.kitchen]);
  const activeVendor = all
    ? c.catalog.vendors.find((v: Data) => v.id === vendor)
    : null;
  const budgetPhrase = search.match(
    /\b(under|below|up to)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i,
  );
  const query = search
    .replace(budgetPhrase?.[0] || "", "")
    .trim()
    .toLowerCase();
  let matches = c.catalog.menu.filter(
    (m: Data) =>
      (m.name + " " + m.vendor).toLowerCase().includes(query) &&
      (!budgetPhrase ||
        (budgetPhrase[1].toLowerCase() === "up to"
          ? m.price <= +budgetPhrase[2]
          : m.price < +budgetPhrase[2])) &&
      (!vendor || m.vendor_id === vendor) &&
      (!price || m.price <= +price) &&
      (!available || (m.stock > 0 && m.enabled)) &&
      (filter === "All meals" ||
        filter === m.category ||
        (filter === "Vegetarian" && m.veg) ||
        (filter === "Non-Vegetarian" && !m.veg) ||
        (filter === "Budget Meals" && m.price <= 80)),
  );
  if (sort === "asc") matches.sort((a: Data, b: Data) => a.price - b.price);
  if (sort === "desc") matches.sort((a: Data, b: Data) => b.price - a.price);
  const filtered = !!(
    search ||
    vendor ||
    price ||
    !available ||
    filter !== "All meals" ||
    sort !== "popular"
  );
  return (
    <section id="menu" className="menu-section">
      <div className="section-head">
        <div>
          <div className="eyebrow">
            <span className="eyeline" /> THE CAMPUS MENU
          </div>
          <h2>
            {activeVendor
              ? activeVendor.name
              : all
                ? "Explore meals"
                : "Campus favourites"}
          </h2>
          <p>
            {activeVendor
              ? `${activeVendor.location} · ${activeVendor.kind}`
              : all
                ? "Find a meal that fits your budget and lunch break."
                : "Discover the most-loved meals from kitchens around campus."}
          </p>
        </div>
        {all && activeVendor && (
          <button
            className="btn outline small"
            onClick={() => {
              setVendor("");
              c.openKitchen("");
            }}
          >
            All canteens
          </button>
        )}
        {!all && (
          <button
            className="btn outline small"
            onClick={() => {
              c.openKitchen("");
              c.go("menu");
            }}
          >
            View full menu
          </button>
        )}
      </div>
      {all && (
        <div className="searchbox">
          <Search size={19} />
          <input
            aria-label="Search food or canteen"
            placeholder="Search dishes or canteens"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}
      <div className="filter-bar">
        <div className="chips">
          {(all
            ? ["All meals", ...mealCategories]
            : [
                "All meals",
                "Vegetarian",
                "Non-Vegetarian",
                "Budget Meals",
                "Snacks",
                "Beverages",
              ]
          ).map((f) => (
            <button
              className={"chip " + (f === filter ? "on" : "")}
              onClick={() => setFilter(f)}
              key={f}
            >
              {f === "All meals" ? (
                <UtensilsCrossed size={14} />
              ) : f === "Vegetarian" ? (
                <Leaf size={14} />
              ) : null}
              {f}
            </button>
          ))}
        </div>
        <button
          className={"chip filter-button " + (filters ? "on" : "")}
          onClick={() => setFilters(!filters)}
        >
          <SlidersHorizontal size={15} /> Filters
        </button>
      </div>
      {filters && (
        <div className="filter-panel">
          <label>
            Canteen
            <select value={vendor} onChange={(e) => setVendor(e.target.value)}>
              <option value="">All kitchens</option>
              {c.catalog.vendors.map((v: Data) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Maximum price (₹)
            <input
              type="number"
              min="0"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <label>
            Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="popular">Featured</option>
              <option value="asc">Price, low to high</option>
              <option value="desc">Price, high to low</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={available}
              onChange={(e) => setAvailable(e.target.checked)}
            />
            Available only
          </label>
        </div>
      )}
      <div className="meal-grid">
        {(all || filtered ? matches : matches.slice(0, 4)).map((m: Data) => (
          <MealCard key={m.id} m={m} />
        ))}
      </div>
      {!matches.length && <Empty>No meals match these filters.</Empty>}
      <small className="fine">
        Ratings and menu photography are illustrative demo data.
      </small>
      {all && c.user?.role === "student" && (
        <div className="external-search">
          <button
            disabled={looking || !search.trim()}
            className="btn outline"
            onClick={async () => {
              setLooking(true);
              try {
                setExternal(await api("student/discover", { query: search }));
              } catch (e) {
                c.toast((e as Error).message);
              } finally {
                setLooking(false);
              }
            }}
          >
            {looking ? "Checking…" : "Check Swiggy discovery"}
          </button>
        </div>
      )}
      {external && (
        <Modal title="Restaurant discovery" close={() => setExternal(null)}>
          <p>{external.message}</p>
          {external.items.map((i: Data, k: number) => (
            <p key={k}>
              {i.name} · {i.vendor} ·{" "}
              {i.price === null ? "Price unavailable" : "₹" + i.price} ·{" "}
              {i.available === null
                ? "Availability unknown"
                : i.available
                  ? "Available"
                  : "Sold out"}
            </p>
          ))}
          {!external.items.length && <Empty>No matching listings.</Empty>}
        </Modal>
      )}
    </section>
  );
}
export function How() {
  const c = useCampus();
  return (
    <section className="how-section">
      <div className="eyebrow">
        <span className="eyeline" /> HOW IT WORKS
      </div>
      <h2>Order Early. Collect Nearby. Eat On Time.</h2>
      <div className="three-grid">
        {[
          [
            ShoppingBag,
            "Choose your lunch",
            "Browse campus kitchens or ask the Meal Assistant for food within your budget.",
          ],
          [
            Clock3,
            "Reserve your break",
            "Pick your building and slot. Confirm the total to pay with your Campus Food Pass.",
          ],
          [
            MapPin,
            "Collect nearby",
            "Track your packet to your building. Show your collection code to receive your meal.",
          ],
        ].map(([I, h, p]) => {
          const Icon = I as typeof Clock3;
          return (
            <article className="panel" key={h as string}>
              <Icon className="accent" />
              <h3>{h as string}</h3>
              <p>{p as string}</p>
            </article>
          );
        })}
      </div>
      <div className="promo-grid">
        <div className="promo pass-promo">
          <Ticket />
          <h3>Campus Food Pass</h3>
          <p>
            Keep your lunch budget in one place. Check your balance, eligible
            meals and every deduction.
          </p>
          <button className="btn light" onClick={() => c.go("pass")}>
            Explore Campus Pass
          </button>
        </div>
        <div className="promo ai-promo">
          <Sparkles />
          <h3>AI Meal Assistant</h3>
          <p>
            Ask for a quick veg lunch under ₹80. Get suggestions from the
            available campus menu.
          </p>
          <button className="btn light" onClick={() => c.go("assistant")}>
            Ask the assistant
          </button>
        </div>
      </div>
    </section>
  );
}
export function Recommendations() {
  const c = useCampus();
  const use: Record<string, number> = {};
  for (const order of c.overview.orders || []) {
    if (order.status < 0) continue;
    for (const line of order.lines)
      use[line.menu_id] = (use[line.menu_id] || 0) + line.qty;
  }
  const items = c.catalog.menu
    .filter(
      (dish: Data) =>
        dish.stock > 0 &&
        dish.enabled &&
        dish.price <= c.overview.pass.balance &&
        dish.slots.split(",").includes(c.user?.slot_id),
    )
    .sort(
      (a: Data, b: Data) =>
        (use[b.id] || 0) - (use[a.id] || 0) || b.rating.localeCompare(a.rating),
    )
    .slice(0, 4);
  return (
    <section className="kitchen-list">
      <div className="section-head">
        <div>
          <h2>Recommended for your break</h2>
          <p>Available for your lunch slot and within your pass balance.</p>
        </div>
      </div>
      {items.length ? (
        <div className="meal-grid">
          {items.map((m: Data) => (
            <MealCard key={m.id} m={m} />
          ))}
        </div>
      ) : (
        <Empty>No eligible meals for your current balance and slot.</Empty>
      )}
    </section>
  );
}
export function Kitchens() {
  const c = useCampus();
  return (
    <section className="kitchen-list">
      <h2>Campus kitchens</h2>
      <div className="four-grid">
        {c.catalog.vendors.map((v: Data) => {
          const count = c.catalog.menu.filter(
            (m: Data) => m.vendor_id === v.id && m.stock > 0 && m.enabled,
          ).length;
          return (
            <button
              type="button"
              className="kitchen-place"
              key={v.id}
              onClick={() => c.openKitchen(v.id)}
            >
              <Building2 size={21} />
              <b>{v.name}</b>
              <small>
                {v.location} · {count} {count === 1 ? "item" : "items"}
              </small>
            </button>
          );
        })}
      </div>
    </section>
  );
}
