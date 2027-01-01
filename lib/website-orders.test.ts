import { test } from "node:test";
import assert from "node:assert/strict";
import { summarise } from "../supabase/functions/sync-website-sales/orders.ts";

const order = (o: object) => ({
  id: 1, status: "completed", currency: "MYR", date_created_gmt: "2026-12-01T10:00:00", date_paid_gmt: "2026-12-01T10:01:00", payment_method: "stripe", total: "100.00",
  refunds: [], line_items: [{ name: "Gutwell", total: "90.00" }], ...o,
});

test("website sales: Malaysia day, paid Gut orders only, net of refunds", () => {
  const r = summarise([
    order({}),
    order({ date_created_gmt: "2026-12-01T16:30:00", total: "50.10" }), // 00:30 on 2 Dec in Malaysia
    order({ status: "jnt-pending", total: "80.00", refunds: [{ total: "-30.00" }] }),
    order({ status: "cancelled" }),
    order({ status: "pending", date_paid_gmt: null }),
    order({ line_items: [{ name: "Ovine Collagen", total: "90.00" }, { name: "Gutwell sample", total: "0.00" }] }),
  ]);
  assert.deepEqual(r.days, { "2026-12-01": { sales: 150, orders: 2 }, "2026-12-02": { sales: 50.1, orders: 1 } });
  assert.deepEqual(r.statuses, { completed: 3, "jnt-pending": 1, cancelled: 1, pending: 1 });
  assert.equal(r.notGut, 1);
});
