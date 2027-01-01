export type WooOrder = {
  id: number;
  status: string;
  currency: string;
  date_created_gmt: string;
  total: string;
  refunds?: { total: string }[];
  line_items: { name: string; total: string }[];
};

/** Paid in WooCommerce terms. Refunded, cancelled, failed, pending and on-hold orders do not count. */
const PAID = ["processing", "completed"];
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
    if (!PAID.includes(o.status)) continue;
    if (o.currency !== "MYR") throw new Error(`Order in ${o.currency}, expected MYR`);
    if (!o.line_items.some((l) => Number(l.total) > 0 && !NOT_GUT.test(l.name))) { notGut++; continue; }
    const refunded = (o.refunds ?? []).reduce((s, r) => s + Math.abs(Number(r.total)), 0);
    const day = (days[malaysiaDate(o.date_created_gmt)] ??= { sales: 0, orders: 0 });
    day.sales = Math.round((day.sales + Number(o.total) - refunded) * 100) / 100;
    day.orders++;
  }
  return { days, statuses, notGut };
}
