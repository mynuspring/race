import type { SupabaseClient } from "@supabase/supabase-js";
import { mergeAds, mergeSales, type AdAccount, type AdRow, type AutoEnquiryRow, type AutoSalesRow, type Channel, type Project, type SalesRow } from "./metrics";

export type Role = "pending" | "sales" | "ads" | "admin";
export type Profile = { id: string; full_name: string; email: string | null; role: Role };
export type LastSync = { sales: string | null; enquiries: string | null; ads: string | null };
export type Target = { month: string; project: string; sales_target: number; ad_spend_target: number };

/** Supabase returns at most 1000 rows per request, so page through. */
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const out: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return out;
}

export async function loadSetup(sb: SupabaseClient) {
  const [ch, ac, pr, pj] = await Promise.all([
    sb.from("channels").select("*").order("sort_order").order("id"),
    sb.from("ad_accounts").select("*").order("sort_order").order("id"),
    sb.from("profiles").select("id, full_name, email, role").order("full_name"),
    sb.from("projects").select("*").order("sort_order"),
  ]);
  return {
    channels: (ch.data ?? []) as Channel[],
    adAccounts: (ac.data ?? []) as AdAccount[],
    profiles: (pr.data ?? []) as Profile[],
    projects: (pj.data ?? []) as Project[],
  };
}

export async function loadRange(sb: SupabaseClient, from: string, to: string) {
  const [sales, ads, autoSales, autoEnquiries, autoAds] = await Promise.all([
    fetchAll<SalesRow>((a, b) =>
      sb.from("sales_entries")
        .select("entry_date, channel_id, user_id, new_sales, repeat_sales, new_orders, repeat_orders, new_enquiries, existing_enquiries")
        .gte("entry_date", from).lte("entry_date", to).order("id").range(a, b),
    ),
    fetchAll<AdRow>((a, b) =>
      sb.from("ad_entries").select("entry_date, ad_account_id, spend, platform_leads")
        .gte("entry_date", from).lte("entry_date", to).order("id").range(a, b),
    ),
    fetchAll<AutoSalesRow>((a, b) =>
      sb.from("auto_sales_daily").select("entry_date, channel_id, sales_person, new_sales, repeat_sales, new_orders, repeat_orders")
        .gte("entry_date", from).lte("entry_date", to).order("entry_date").order("channel_id").order("sales_person").range(a, b),
    ),
    fetchAll<AutoEnquiryRow>((a, b) =>
      sb.from("auto_enquiries_daily").select("entry_date, channel_id, new_enquiries")
        .gte("entry_date", from).lte("entry_date", to).order("entry_date").order("channel_id").range(a, b),
    ),
    fetchAll<AdRow>((a, b) =>
      sb.from("auto_ads_daily").select("entry_date, ad_account_id, spend, platform_leads")
        .gte("entry_date", from).lte("entry_date", to).order("entry_date").order("ad_account_id").range(a, b),
    ),
  ]);
  const num = <T extends object>(r: T) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" && k !== "entry_date" && k !== "user_id" && k !== "sales_person" ? Number(v) : v])) as T;
  return {
    sales: mergeSales(sales.map(num), autoSales.map(num), autoEnquiries.map(num)),
    ads: mergeAds(ads.map(num), autoAds.map(num)),
  };
}

/** When each kind of automatic figure was last refreshed, for the dashboard note. */
export async function loadLastSync(sb: SupabaseClient) {
  const last = async (table: string) =>
    (await sb.from(table).select("synced_at").order("synced_at", { ascending: false }).limit(1).maybeSingle()).data?.synced_at as string | undefined;
  const [sales, enquiries, ads] = await Promise.all([last("auto_sales_daily"), last("auto_enquiries_daily"), last("auto_ads_daily")]);
  return { sales: sales ?? null, enquiries: enquiries ?? null, ads: ads ?? null };
}

export async function currentProfile(sb: SupabaseClient) {
  const { data: claims } = await sb.auth.getClaims();
  const uid = claims?.claims?.sub;
  if (!uid) return null;
  const { data } = await sb.from("profiles").select("id, full_name, email, role").eq("id", uid).single();
  return (data as Profile) ?? null;
}
