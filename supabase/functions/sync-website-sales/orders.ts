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
/** Same Gut-only rule as the CRM sales: one charged line that is none of these makes the whole order count. */
const NOT_GUT = /skin|snow|ovine|collagen|shipping/i;

const malaysiaDate = (gmt: string) => new Date(Date.parse(gmt + "Z") + 8 * 3600e3).toISOString().slice(0, 10);

/** Website sales per Malaysia day, net of refunds, plus counts for checking. Holds no customer data. */
export function summarise(orders: WooOrder[]) {
  const days: Record<string, { sales: number; orders: number }> = {};
  const statuses: Record<string, number> = {};
  let notGut = 0;
  for (const o of orders) {
    statuses[o.status] = (statuses[o.status] ?? 0) + 1;
    if (!o.date_paid_gmt || VOID.includes(o.status)) continue;
    if (o.currency !== "MYR") throw new Error(`Order in ${o.currency}, expected MYR`);
    if (!o.line_items.some((l) => Number(l.total) > 0 && !NOT_GUT.test(l.name))) { notGut++; continue; }
    const refunded = (o.refunds ?? []).reduce((s, r) => s + Math.abs(Number(r.total)), 0);
    const day = (days[malaysiaDate(o.date_created_gmt)] ??= { sales: 0, orders: 0 });
    day.sales = Math.round((day.sales + Number(o.total) - refunded) * 100) / 100;
    day.orders++;
  }
  return { days, statuses, notGut };
}

/** One line per order for checking the rules in a dry run. No customer details. */
export const detail = (orders: WooOrder[]) => orders.map((o) => ({
  d: malaysiaDate(o.date_created_gmt), status: o.status, paid: !!o.date_paid_gmt, method: o.payment_method, total: o.total,
  refunds: (o.refunds ?? []).length, items: o.line_items.map((l) => `${l.name}: ${l.total}`),
}));
