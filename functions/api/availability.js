// GET /api/availability?days=61  ->  places left in each slot, starting today (UK time)
import { availabilityRange, londonNow, json, rules, DAYS_AHEAD } from "../../lib-api/booking.js";

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: "Booking database isn't connected yet." }, 503);
  const days = Math.min(DAYS_AHEAD + 1, Math.max(1, Number(new URL(request.url).searchParams.get("days")) || 7));
  const start = londonNow().date;
  const out = await availabilityRange(env.DB, start, days);
  return json({ today: start, maxGuests: rules.maxGuests, maxChildren: rules.maxChildren, days: out });
}
