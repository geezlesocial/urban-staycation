import { requireStaff, type Caller } from "./access.server";
import { everyPage } from "./pages.server";
import { limitActions } from "./policy.server";
import { summarize, type ReportFilter } from "./reports";

export async function report(caller: Caller, filter: ReportFilter) {
  await requireStaff(caller, "reports");
  limitActions("report", caller.userId, 30);
  const db = caller.supabase;
  const { from, until, property } = filter;
  const places = await everyPage((first, last) =>
    db
      .from("properties")
      .select("id,name,currency,is_demo,timezone", { count: "exact" })
      .eq("is_demo", false)
      .order("id")
      .range(first, last),
  );
  if (property && !places.some((place) => place.id === property))
    throw new Error("Invalid property");
  const sales = await everyPage((first, last) => {
    let query = db
      .from("bookings")
      .select(
        "id,property_id,status,arrival,departure,user_id,total_minor,currency,is_demo,quote,properties!inner(is_demo),booking_units(unit_id)",
        { count: "exact" },
      )
      .eq("is_demo", false)
      .eq("properties.is_demo", false)
      .lt("arrival", until)
      .gt("departure", from);
    if (property) query = query.eq("property_id", property);
    return query.order("id").range(first, last);
  });
  const payments = await everyPage((first, last) => {
    let query = db
      .from("payments")
      .select(
        "id,booking_id,amount_minor,currency,provider,kind,status,bookings!inner(property_id,is_demo,arrival,properties!inner(is_demo))",
        { count: "exact" },
      )
      .eq("bookings.is_demo", false)
      .eq("bookings.properties.is_demo", false)
      .gte("bookings.arrival", from)
      .lt("bookings.arrival", until);
    if (property) query = query.eq("bookings.property_id", property);
    return query.order("id").range(first, last);
  });
  const units = await everyPage((first, last) => {
    let query = db
      .from("units")
      .select("id,property_id,created_at,properties!inner(is_demo,timezone)", { count: "exact" })
      .eq("is_active", true)
      .eq("properties.is_demo", false);
    if (property) query = query.eq("property_id", property);
    return query.order("id").range(first, last);
  });
  const blocks = await everyPage((first, last) =>
    db
      .from("unit_allocations")
      .select("id,unit_id,stay", { count: "exact" })
      .eq("kind", "block")
      .eq("status", "active")
      .overlaps("stay", `[${from},${until})`)
      .order("id")
      .range(first, last),
  );
  const inventory = units.map((unit) => ({
    ...unit,
    availableFrom: new Intl.DateTimeFormat("en-CA", {
      timeZone: unit.properties.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(unit.created_at)),
    blocks: blocks.filter((block) => block.unit_id === unit.id).map((block) => String(block.stay)),
  }));
  return {
    places: places.map(({ id, name }) => ({ id, name })),
    groups: summarize(filter, places, sales, payments, inventory),
  };
}
