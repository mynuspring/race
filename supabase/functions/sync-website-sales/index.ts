// Reads WooCommerce orders (GET only) and writes daily website sales totals. Started by public.run_website_sync().
// Secrets: WOO_URL, WOO_KEY, WOO_SECRET (a WooCommerce REST API key with Read permission).
import { detail, summarise, type WooOrder } from "./orders.ts";

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function rpc(name: string, args: unknown) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${name} failed: ${(await res.json().catch(() => ({}))).message ?? res.status}`);
  return res.json();
}

Deno.serve(async (req: Request) => {
  try {
    const token = req.headers.get("x-sync-token");
    if (!token || (await rpc("check_website_sync_token", { p_token: token })) !== true) return reply(401, { error: "Not allowed" });

    const url = Deno.env.get("WOO_URL")?.trim(), key = Deno.env.get("WOO_KEY")?.trim(), secret = Deno.env.get("WOO_SECRET")?.trim();
    const missing = Object.entries({ WOO_URL: url, WOO_KEY: key, WOO_SECRET: secret }).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) return reply(503, { error: "Not set up yet", missing });

    const { from, to, dry_run } = await req.json();
    const start = Date.parse(`${from}T00:00:00+08:00`), end = Date.parse(`${to}T00:00:00+08:00`) + 86400e3;
    if (!(start < end) || end - start > 63 * 86400e3) return reply(400, { error: "Bad date range" });
    const gmt = (ms: number) => new Date(ms).toISOString().slice(0, 19);

    const site = new URL(/^https?:\/\//i.test(url!) ? url! : `https://${url}`);
    site.protocol = "https:"; // never send the key unencrypted
    const orders: WooOrder[] = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const q = new URLSearchParams({
        after: gmt(start - 1000), before: gmt(end), dates_are_gmt: "true", status: "any", per_page: "100", page: String(page),
        orderby: "id", order: "asc", _fields: "id,status,currency,date_created_gmt,date_paid_gmt,payment_method,total,refunds,line_items",
      });
      const res = await fetch(`${site.origin}${site.pathname.replace(/\/+$/, "")}/wp-json/wc/v3/orders?${q}`, {
        headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}`, Accept: "application/json" },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(body)) return reply(502, { error: "WooCommerce refused or sent no order list", status: res.status, code: body?.code ?? null });
      orders.push(...body);
      pages = Number(res.headers.get("x-wp-totalpages") ?? 1);
    }

    const { days, statuses, unassigned } = summarise(orders);
    if (!dry_run) {
      await rpc("sync_sales", {
        p_from: from, p_to: to, p_channels: ["Website", "Website (Skin)"],
        p_rows: ([["Website", days.gut], ["Website (Skin)", days.skin]] as const).flatMap(([channel, byDay]) => Object.entries(byDay).map(([d, v]) => ({
          d, channel, person: "Website", new_sales: v.sales, repeat_sales: 0, new_orders: v.orders, repeat_orders: 0,
        }))),
      });
    }
    return reply(200, { written: !dry_run, from, to, days, statuses, unassigned, ...(dry_run ? { orders: detail(orders) } : {}) });
  } catch (e) {
    return reply(500, { error: e instanceof Error ? e.message : "Failed" });
  }
});
