// Shared booking rules. Opening hours, prices and limits come from the same
// content files Louise edits, so the booking system always matches the site.
import hours from "../content/hours/hours.json";
import settings from "../content/settings/site.json";

export const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DAYS_AHEAD = 60; // how far ahead people can book
export const DISCLAIMER_VERSION = "2026-10";

const num = (t) => {
  const [h, m] = String(t || "0").split(":").map(Number);
  return (h || 0) + (m || 0) / 60;
};
const money = (v) => parseFloat(String(v || "").replace(/[^0-9.]/g, "")) || 0;

export const rules = {
  maxGuests: Number(settings.rules?.maxGuests) || 15,
  maxChildren: settings.rules?.maxChildren === undefined ? 4 : Number(settings.rules.maxChildren),
};

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });

// Current date and time in the UK, whatever server the code runs on.
export function londonNow() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) + Number(p.minute) / 60 };
}

export const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function addDays(date, n) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekday = (date) => new Date(date + "T12:00:00Z").getUTCDay();

// Opening hours, bookable slot start times and entry price for a date.
export function dayRule(date) {
  const wd = weekday(date);
  const r = (hours.days || []).find((d) => d.day === NAMES[wd]);
  const price = wd === 0 ? money(settings.entry?.sunday) : wd === 6 ? money(settings.entry?.saturday) : money(settings.entry?.weekday);
  // Each day can have its own limit (Opening hours > day > Most guests per hour); otherwise the normal one.
  const cap = Number(r?.maxGuests) > 0 ? Math.min(Number(r.maxGuests), 50) : rules.maxGuests;
  if (!r || r.closed) return { open: false, hours: [], price, cap };
  const list = [];
  for (let h = Math.ceil(num(r.open)); h <= Math.floor(num(r.lastBooking)); h++) list.push(h);
  return { open: true, hours: list, price, cap };
}

// A slot can be booked until 30 minutes after it starts.
export const isPast = (date, hour, now = londonNow()) =>
  date < now.date || (date === now.date && hour + 0.5 <= now.hour);

// Places left in every slot for `n` days from `start`, in two database queries.
export async function availabilityRange(db, start, n = 1) {
  const last = addDays(start, n - 1);
  const [b, o] = await db.batch([
    db.prepare(`SELECT date, hour, SUM(adults + children) AS guests, SUM(children) AS kids FROM bookings WHERE date BETWEEN ? AND ? AND ${ACTIVE} GROUP BY date, hour`).bind(start, last),
    db.prepare("SELECT date, hour, max_guests FROM slot_overrides WHERE date BETWEEN ? AND ?").bind(start, last),
  ]);
  const booked = {}, over = {};
  for (const r of b.results) booked[r.date + "|" + r.hour] = r;
  for (const r of o.results) over[r.date + "|" + r.hour] = r.max_guests;
  const now = londonNow();
  const out = [];
  for (let i = 0; i < n; i++) {
    const date = addDays(start, i);
    const rule = dayRule(date);
    if (!rule.open) { out.push({ date, open: false, price: rule.price, roomCap: rule.cap, slots: [] }); continue; }
    const slots = rule.hours.map((h) => {
      const k = date + "|" + h;
      const cap = over[k] ?? rule.cap;
      const guests = booked[k]?.guests || 0;
      const kids = booked[k]?.kids || 0;
      const past = isPast(date, h, now);
      return {
        hour: h,
        cap,
        changed: over[k] !== undefined,
        booked: guests,
        kids,
        left: past ? 0 : Math.max(0, cap - guests),
        childrenLeft: past ? 0 : Math.max(0, rules.maxChildren - kids),
        past,
      };
    });
    out.push({ date, open: slots.some((s) => s.cap > 0), price: rule.price, roomCap: rule.cap, slots });
  }
  return out;
}

export async function availability(db, date) {
  return (await availabilityRange(db, date, 1))[0];
}

// Places are taken by confirmed bookings, and by online bookings still inside their payment hold.
export const HOLD_MINUTES = 15;
export const ACTIVE = "(status = 'confirmed' OR (status = 'pending' AND hold_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))";
// Whether online payment is switched on in the editor (Café details > Booking rules > How people pay).
export const payOnlineChosen = settings.rules?.payment === "Pay online when booking";

export const pad = (h) => String(h).padStart(2, "0") + ":00";
export const people = (a, c) => `${a} adult${a === 1 ? "" : "s"}${c ? `, ${c} child${c === 1 ? "" : "ren"}` : ""}`;

export function makeRef() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return "PC-" + Array.from(bytes, (b) => abc[b % abc.length]).join("");
}
