import { test } from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, mergeAds, mergeSales, missingSpend, viewFilter, previousPeriod, series, targetProgress, weekStart, type AdAccount, type Channel, type SalesRow, type AdRow } from "./metrics.ts";

const channels: Channel[] = [
  { id: 1, project: "gut", name: "Facebook", kind: "chat", owned: true, ad_account_id: 10, active: true, sort_order: 1 },
  { id: 2, project: "gut", name: "WhatsApp", kind: "chat", owned: true, ad_account_id: 10, active: true, sort_order: 2 },
  { id: 3, project: "gut", name: "Lee Ping", kind: "chat", owned: false, ad_account_id: 20, active: true, sort_order: 3 },
  { id: 5, project: "gut", name: "Shopee", kind: "marketplace", owned: true, ad_account_id: null, active: true, sort_order: 5 },
];
const row = (p: Partial<SalesRow>): SalesRow => ({
  entry_date: "2026-11-01", channel_id: 1, user_id: "u1",
  new_sales: 0, repeat_sales: 0, new_orders: 0, repeat_orders: 0, new_enquiries: 0, existing_enquiries: 0, ...p,
});

// Day 1 of the Nov 26 sheet
const sales1: SalesRow[] = [
  row({ channel_id: 1, repeat_sales: 4167.2, repeat_orders: 4, new_enquiries: 16, existing_enquiries: 4 }),
  row({ channel_id: 2, repeat_sales: 988, repeat_orders: 1, new_enquiries: 8 }),
  row({ channel_id: 3, new_enquiries: 2 }),
];
const ads1: AdRow[] = [
  { entry_date: "2026-11-01", ad_account_id: 10, spend: 1549.64, platform_leads: 46 },
  { entry_date: "2026-11-01", ad_account_id: 20, spend: 56.78, platform_leads: null },
];

test("matches the Excel sheet for 1 Nov", () => {
  const m = computeMetrics(sales1, ads1, channels);
  assert.equal(m.chatSales, 5155.2);
  assert.equal(m.enquiries, 30);
  assert.equal(m.newEnquiries, 26);
  assert.ok(Math.abs(m.cplAllMessages! - 53.547) < 0.01); // sheet Z14 53.55
  assert.ok(Math.abs(m.cplManual! - 61.785) < 0.01); // sheet AL14 61.79
  assert.ok(Math.abs(m.chatRoas! - 3.209) < 0.01); // sheet AS14 3.21
  assert.ok(Math.abs(m.cpa! - 321.28) < 0.01); // sheet AT14
  assert.ok(Math.abs(m.aov! - 1031.04) < 0.01); // sheet AU14
  assert.equal(m.newConversion, 0);
  assert.equal(m.repeatConversion, 5 / 4); // fixed: repeat orders / existing enquiries
  // Ads Manager CPL only uses spend on days with leads entered (NuSpring account)
  assert.ok(Math.abs(m.cplAdsManager! - 1549.64 / 46) < 1e-9); // sheet AN14 33.69
  assert.ok(Math.abs(m.adsManagerGap! - (46 / 24 - 1)) < 1e-9);
});

test("per ad account filter", () => {
  const m = computeMetrics(sales1, ads1, channels, { adAccountIds: new Set([20]), channelIds: new Set([3]) });
  assert.equal(m.spend, 56.78);
  assert.ok(Math.abs(m.cplManual! - 28.39) < 0.01); // sheet AK14
});

test("marketplace sales count in overall ROAS only", () => {
  const m = computeMetrics([...sales1, row({ channel_id: 5, new_sales: 1000 })], ads1, channels);
  assert.equal(m.totalSales, 6155.2);
  assert.equal(m.orders, 5);
});

test("empty period returns nulls, not errors", () => {
  const m = computeMetrics([], [], channels);
  assert.equal(m.cpa, null);
  assert.equal(m.newRoas, null);
  assert.equal(m.aovAfterAdCost, null);
});

test("dates", () => {
  assert.deepEqual(previousPeriod("2026-11-01", "2026-11-30"), { from: "2026-10-02", to: "2026-10-31" });
  assert.equal(weekStart("2026-11-25"), "2026-11-23");
  const p = targetProgress(300000, 142236.78, "2026-11-01", "2026-11-25");
  assert.equal(p.daysLeft, 6);
  assert.ok(Math.abs(p.dailyNeeded! - 26293.87) < 0.01);
});

test("weekly series fills buckets", () => {
  const s = series(sales1, ads1, channels, "2026-11-01", "2026-11-14", "week");
  assert.deepEqual(s.map((x) => x.key), ["2026-10-26", "2026-11-02", "2026-11-09"]);
  assert.equal(s[0].chatSales, 5155.2);
  assert.equal(s[1].spend, 0);
});

test("automatic figures replace keyed ones per day and channel, never double count", () => {
  const auto = { entry_date: "2026-11-01", new_sales: 0, repeat_sales: 0, new_orders: 0, repeat_orders: 0 };
  const merged = mergeSales(
    [...sales1, row({ channel_id: 5, new_sales: 1848 }), row({ entry_date: "2026-11-02", repeat_sales: 500, repeat_orders: 1 })],
    [{ ...auto, channel_id: 1, sales_person: "" }, { ...auto, channel_id: 1, sales_person: "A", new_sales: 1087, new_orders: 1 }, { ...auto, channel_id: 2, sales_person: "" }],
    [{ entry_date: "2026-11-01", channel_id: 2, new_enquiries: 11 }],
  );
  const m = computeMetrics(merged, [], channels);
  assert.equal(m.chatSales, 1087 + 500); // 1 Nov keyed FB/WA sales replaced, 2 Nov kept
  assert.equal(m.orders, 2);
  assert.equal(m.newEnquiries, 16 + 11 + 2); // FB and LP keyed counts kept, WA replaced
  assert.equal(m.marketplaceSales, 1848);
});

test("automatic ad spend replaces keyed spend and keeps keyed leads when missing", () => {
  const merged = mergeAds(ads1, [{ entry_date: "2026-11-01", ad_account_id: 10, spend: 1600, platform_leads: null }]);
  const m = computeMetrics([], merged, channels);
  assert.ok(Math.abs(m.spend - 1656.78) < 1e-9);
  assert.equal(m.platformLeads, 46);
});

const withSkin: Channel[] = [...channels, { id: 8, project: "skin", name: "Facebook (Skin)", kind: "chat", owned: true, ad_account_id: 30, active: true, sort_order: 11 }];
const accounts: AdAccount[] = [[10, "gut"], [20, "gut"], [30, "skin"]].map(([id, project]) => ({ id: id as number, project: project as string, name: String(id), active: true, sort_order: 0 }));
const skinSales = row({ channel_id: 8, new_sales: 500, new_orders: 1, new_enquiries: 10 });
const skinAds: AdRow = { entry_date: "2026-11-01", ad_account_id: 30, spend: 100, platform_leads: 12 };

test("projects: Gut is unchanged by Skin figures, and Gut + Skin = All", () => {
  const view = (p: string | null) => computeMetrics([...sales1, skinSales], [...ads1, skinAds], withSkin, viewFilter(withSkin, accounts, p, null));
  const [gut, skin, all] = [view("gut"), view("skin"), view(null)];
  assert.deepEqual(gut, computeMetrics(sales1, ads1, channels));
  assert.equal(skin.chatRoas, 5);
  assert.equal(computeMetrics([skinSales], [], withSkin).cplManual, null); // no spend yet: a dash, not RM 0
  assert.equal(skin.cplManual, 10);
  for (const k of ["totalSales", "spend", "newEnquiries", "orders", "platformLeads"] as const) assert.ok(Math.abs(gut[k] + skin[k] - all[k]) < 1e-9, k);
});

test("missing ad spend is flagged only for accounts with activity; an entered 0 is not missing", () => {
  const miss = (ads: AdRow[]) => missingSpend([...sales1, skinSales], ads, withSkin, accounts, "2026-11-01", "2026-11-02").map((m) => [m.account.id, m.days]);
  assert.deepEqual(miss(ads1), [[10, 1], [20, 1], [30, 2]]);
  assert.deepEqual(miss([...ads1, skinAds, ...[10, 20, 30].map((id) => ({ entry_date: "2026-11-02", ad_account_id: id, spend: 0, platform_leads: null }))]), []);
  assert.deepEqual(missingSpend([], [], withSkin, accounts, "2026-11-01", "2026-11-02"), []);
});
