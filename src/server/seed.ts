import {
  all,
  clock,
  dayOffset,
  nextDate,
  one,
  statement,
  type Row,
} from "./db";
import hashes from "./demo-hashes.json";
const buildingData = [
  ["x", "X Bhavan", "East entrance"],
  ["library", "Library", "Reading hall lobby"],
  ["c", "Block C", "Ground floor foyer"],
  ["main", "Main Block", "Reception desk"],
];
const vendors = [
  [
    "main",
    "Campus Main Canteen",
    "Campus canteen",
    "Student Centre",
    "campus",
    120,
  ],
  ["court", "Food Court", "Campus canteen", "Library Walk", "campus", 80],
  [
    "outside-a",
    "Outside Restaurant A",
    "Outside restaurant",
    "University Road",
    "gate",
    45,
  ],
  [
    "outside-b",
    "Outside Restaurant B",
    "Outside restaurant",
    "Main Gate Road",
    "approved",
    45,
  ],
];
const menu = [
  [
    "biryani",
    "outside-a",
    "Chicken Biryani",
    "Lunch",
    0,
    120,
    32,
    18,
    "chicken-biryani",
    "4.8",
    "Slow-cooked basmati rice, spiced chicken and fresh mint.",
  ],
  [
    "meals",
    "main",
    "Veg Meals",
    "Lunch",
    1,
    85,
    42,
    12,
    "veg-meals",
    "4.7",
    "A campus thali with dal, seasonal sabzi, roti and rice.",
  ],
  [
    "rice",
    "main",
    "Fried Rice",
    "Lunch",
    1,
    75,
    44,
    10,
    "fried-rice",
    "4.6",
    "Wok-tossed rice with crunchy vegetables and spring onion.",
  ],
  [
    "noodles",
    "main",
    "Noodles",
    "Fast Food",
    1,
    70,
    38,
    10,
    "noodles",
    "4.6",
    "Street-style vegetable noodles tossed in a hot wok.",
  ],
  [
    "dosa",
    "court",
    "Masala Dosa",
    "Breakfast",
    1,
    55,
    28,
    8,
    "dosa",
    "4.7",
    "A crisp dosa with spiced potato, coconut chutney and sambar.",
  ],
  [
    "sandwich",
    "outside-b",
    "Grilled Sandwich",
    "Snacks",
    1,
    60,
    24,
    7,
    "sandwich",
    "4.5",
    "Toasted bread filled with vegetables and melted cheese.",
  ],
  [
    "tea",
    "court",
    "Masala Tea",
    "Beverages",
    1,
    15,
    55,
    3,
    "tea",
    "4.5",
    "Freshly brewed chai with warming spices.",
  ],
  [
    "juice",
    "court",
    "Fresh Juice",
    "Beverages",
    1,
    40,
    18,
    5,
    "fresh-juice",
    "4.6",
    "Fresh orange juice served chilled.",
  ],
];
export async function seed(db: D1Database) {
  if (await one(db, "SELECT id FROM seed_versions WHERE id='campus-v1'"))
    return;
  const rows: Record<string, Row[]> = {};
  const add = (t: string, cols: string, values: any[]) => {
    (rows[t] ??= []).push(
      Object.fromEntries(cols.split(" ").map((col, i) => [col, values[i]])),
    );
  };
  add("colleges", "id name", ["aditya", "Aditya University"]);
  for (const [id, name, point] of buildingData) {
    add("buildings", "id college_id name", [id, "aditya", name]);
    add("points", "id building_id name capacity", [id + "-p", id, point, 48]);
  }
  for (const a of [
    ["early", "12:15 PM – 1:00 PM", 735, 780, 710],
    ["lunch", "1:00 PM – 1:45 PM", 780, 825, 755],
    ["late", "2:00 PM – 2:45 PM", 840, 885, 815],
  ])
    add("slots", "id label start_min end_min cutoff", a);
  for (const v of vendors)
    add("vendors", "id name kind location route capacity", v);
  function user(
    id: string,
    name: string,
    role: string,
    vendor: string | null = null,
  ) {
    const email = id + "@campus.demo";
    add("users", "id email pass_hash name role vendor_id building_id slot_id", [
      id,
      email,
      (hashes as Row)[id],
      name,
      role,
      vendor,
      "x",
      "lunch",
    ]);
  }
  user("student", "Aarav Rao", "student");
  user("canteen", "Meera Iyer", "canteen", "main");
  user("court", "Food Court Manager", "canteen", "court");
  user("outside-a", "Restaurant A Manager", "canteen", "outside-a");
  user("outside-b", "Restaurant B Manager", "canteen", "outside-b");
  user("delivery", "Kiran Das", "delivery");
  user("admin", "College Operations", "admin");
  for (let i = 1; i <= 20; i++)
    user(
      "student" + String(i).padStart(2, "0"),
      "Campus Student " + String(i).padStart(2, "0"),
      "student",
    );
  for (const [
    id,
    v,
    name,
    cat,
    veg,
    price,
    stock,
    prep,
    photo,
    rating,
    desc,
  ] of menu)
    add(
      "menu",
      "id vendor_id name category veg price stock prep enabled archived slots image rating description",
      [
        id,
        v,
        name,
        cat,
        veg,
        price,
        stock,
        prep,
        1,
        0,
        "early,lunch,late",
        "/images/" + photo + ".jpg",
        rating,
        desc,
      ],
    );
  const service = nextDate(755),
    timestamp = new Date().toISOString();
  add("passes", "user_id balance", ["student", 500]);
  add("ledger", "id user_id order_id amount balance reason at", [
    "welcome",
    "student",
    null,
    500,
    500,
    "Demo pass credit",
    timestamp,
  ]);
  for (let d = 3; d >= 0; d--) {
    const date = d ? dayOffset(clock().day, -d) : service;
    const buildings = [
      "x",
      "x",
      "x",
      "library",
      "library",
      "c",
      "x",
      "x",
      "x",
      "x",
      "library",
      "c",
      "c",
      "c",
      "x",
      "x",
      "library",
      "library",
      "c",
      "c",
    ];
    const n = d ? 17 + (d % 3) : 20;
    for (const b of ["x", "library", "c"])
      add("batches", "id point_id slot_id service_date partner_id departed", [
        date + "-lunch-" + b + "-p",
        b + "-p",
        "lunch",
        date,
        "delivery",
        d ? 1 : 0,
      ]);
    for (let i = 0; i < n; i++) {
      const num = String(i + 1).padStart(2, "0"),
        s = "student" + num,
        order = "CE-" + date.replaceAll("-", "").slice(2) + "-" + num,
        item = menu[i < 6 ? 2 : i < 14 ? 1 : 3],
        price = Number(item[5]);
      const t = d ? date + "T06:30:00Z" : timestamp;
      add(
        "orders",
        "id student_id vendor_id batch_id status total secret request_key note created_at updated_at",
        [
          order,
          s,
          "main",
          date + "-lunch-" + buildings[i] + "-p",
          d ? 7 : 0,
          price,
          crypto.randomUUID().slice(0, 8).toUpperCase(),
          order,
          "",
          t,
          d ? date + "T07:35:00Z" : t,
        ],
      );
      add("lines", "id order_id menu_id name price qty prep", [
        order + "-L",
        order,
        item[0],
        item[2],
        price,
        1,
        item[7],
      ]);
      add("packets", "code line_id verified_at verified_by", [
        order + "-P1",
        order + "-L",
        d ? date + "T07:12:00Z" : null,
        d ? "delivery" : null,
      ]);
      for (let st = 0; st <= (d ? 7 : 0); st++) {
        const times = [
          "06:30",
          "06:50",
          "07:02",
          "07:12",
          "07:15",
          "07:25",
          "07:27",
          "07:35",
        ];
        add("events", "id order_id status at actor", [
          order + "-E" + st,
          order,
          st,
          d ? date + "T" + times[st] + ":00Z" : t,
          st < 3 ? "canteen" : "delivery",
        ]);
      }
      if (d)
        add("verifications", "order_id actor at", [
          order,
          "delivery",
          date + "T07:35:00Z",
        ]);
    }
  }
  const balances: Record<string, number> = {};
  for (const u of rows.users.filter(
    (u) => u.role === "student" && u.id !== "student",
  )) {
    balances[u.id] = 500;
    add("ledger", "id user_id order_id amount balance reason at", [
      "welcome-" + u.id,
      u.id,
      null,
      500,
      500,
      "Demo pass credit",
      dayOffset(clock().day, -4) + "T05:00:00Z",
    ]);
  }
  for (const o of rows.orders) {
    balances[o.student_id] -= o.total;
    add("ledger", "id user_id order_id amount balance reason at", [
      o.id + "-debit",
      o.student_id,
      o.id,
      -o.total,
      balances[o.student_id],
      "Campus lunch",
      o.created_at,
    ]);
  }
  for (const [u, b] of Object.entries(balances))
    add("passes", "user_id balance", [u, b]);
  const stmts = [
    statement(db, "INSERT INTO seed_versions VALUES ('campus-v1')"),
  ];
  for (const table of [
    "colleges",
    "buildings",
    "points",
    "slots",
    "vendors",
    "users",
    "menu",
    "passes",
    "batches",
    "orders",
    "lines",
    "packets",
    "ledger",
    "events",
    "verifications",
  ]) {
    const records = rows[table];
    const cols = Object.keys(records[0]);
    for (let k = 0; k < records.length; k += 80) {
      const sql =
        "INSERT INTO " +
        table +
        "(" +
        cols.join(",") +
        ") SELECT " +
        cols.map((c) => "json_extract(value,'$." + c + "')").join(",") +
        " FROM json_each(?)";
      stmts.push(statement(db, sql, JSON.stringify(records.slice(k, k + 80))));
    }
  }
  try {
    await db.batch(stmts);
  } catch (e) {
    if (
      !(await all(db, "SELECT id FROM seed_versions WHERE id='campus-v1'"))
        .length
    )
      throw e;
  }
}
