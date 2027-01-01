export type WooOrder = {
  id: number;
  status: string;
  currency: string;
  date_created_gmt: string;
  date_paid_gmt: string | null;
  payment_method: string;
  total: string;
  refunds?: { total: string }[];
  line_items: { name: string; total: string }[];
};

/** An order counts once it has a payment date, whatever its status: the courier plugin adds its own, such as jnt-pending. */
const VOID = ["cancelled", "refunded", "failed"];
/** Same rule as the CRM sales: an order with a charged product outside this list is Gut, otherwise one with a skin product is Skin. */
const SKIN = /skin|snow|ovine|collagen/i, SHIPPING = /shipping/i;

function projectOf(o: WooOrder): "gut" | "skin" | null {
  const charged = o.line_items.filter((l) => Number(l.total) > 0);
  if (charged.some((l) => !SKIN.test(l.name) && !SHIPPING.test(l.name))) return "gut";
  return charged.some((l) => SKIN.test(l.name)) ? "skin" : null;
}

const malaysiaDate = (gmt: string) => new Date(Date.parse(gmt + "Z") + 8 * 3600e3).toISOString().slice(0, 10);

type Days = Record<string, { sales: number; orders: number }>;

/** Website sales per project and Malaysia day, net of refunds, plus counts for checking. Holds no customer data. */
export function summarise(orders: WooOrder[]) {
  const days: { gut: Days; skin: Days } = { gut: {}, skin: {} };
  const statuses: Record<string, number> = {};
  let unassigned = 0;
  for (const o of orders) {
    statuses[o.status] = (statuses[o.status] ?? 0) + 1;
    if (!o.date_paid_gmt || VOID.includes(o.status)) continue;
    if (o.currency !== "MYR") throw new Error(`Order in ${o.currency}, expected MYR`);
    const project = projectOf(o);
    if (!project) { unassigned++; continue; }
    const refunded = (o.refunds ?? []).reduce((s, r) => s + Math.abs(Number(r.total)), 0);
    const day = (days[project][malaysiaDate(o.date_created_gmt)] ??= { sales: 0, orders: 0 });
    day.sales = Math.round((day.sales + Number(o.total) - refunded) * 100) / 100;
    day.orders++;
  }
  return { days, statuses, unassigned };
}

/** One line per order for checking the rules in a dry run. No customer details. */
export const detail = (orders: WooOrder[]) => orders.map((o) => ({
  d: malaysiaDate(o.date_created_gmt), status: o.status, paid: !!o.date_paid_gmt, method: o.payment_method, total: o.total,
  refunds: (o.refunds ?? []).length, items: o.line_items.map((l) => `${l.name}: ${l.total}`),
}));
