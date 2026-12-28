// 楽天市場の他店価格を型番で調べる（読むだけ。DBには何も保存しない）。
//   入力  { queries: ["メーカー 型番", ...] }（1回8件まで）
//   出力  { results: { <query>: { used: {price,url,name,count} | null, new: ... } } }
//   中古 … 商品名などに「中古」を含む出品 ／ 新品 … 「中古」を含まない出品（目安）
// Secrets: RAKUTEN_APPLICATION_ID / RAKUTEN_ACCESS_KEY / RAKUTEN_SHOP_CODE（rakuten-product-sync と同じ）
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const ENDPOINT = "https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701";
const SITE = "https://www.8ec.jp";
const INTERVAL_MS = 1200; // 1リクエスト/秒の登録に余裕を持たせる
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const norm = (s: string) => s.normalize("NFKC").toUpperCase().replace(/[\s\-_/]/g, "");

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const appId = Deno.env.get("RAKUTEN_APPLICATION_ID")?.trim();
    const key = Deno.env.get("RAKUTEN_ACCESS_KEY")?.trim();
    const own = Deno.env.get("RAKUTEN_SHOP_CODE")?.trim();
    if (!appId || !key || !own) return json({ error: "楽天のキーまたは店舗コードが未設定です。" }, 500);

    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "ログインが必要です。" }, 401);
    const headers = { apikey: anon, Authorization: `Bearer ${token}` };
    const ures = await fetch(`${url}/auth/v1/user`, { headers });
    const user = await ures.json();
    if (!ures.ok || !user?.email) return json({ error: "ログイン情報を確認できませんでした。" }, 401);
    const members = await (await fetch(
      `${url}/rest/v1/inventory_members?email=eq.${encodeURIComponent(user.email)}&select=role`, { headers })).json();
    if (members?.[0]?.role !== "admin") return json({ error: "この操作は管理者だけができます。" }, 403);

    const body = await req.json().catch(() => ({}));
    const queries: string[] = [...new Set<string>((Array.isArray(body?.queries) ? body.queries : [])
      .map((q: unknown) => String(q).trim()).filter((q: string) => q.length >= 3 && q.length <= 100))].slice(0, 8);
    const results: Record<string, unknown> = {};
    let calls = 0;
    for (const q of queries) {
      const model = norm(q.split(" ").pop() || q);
      const out: Record<string, unknown> = {};
      for (const kind of ["used", "new"]) {
        if (calls++) await sleep(INTERVAL_MS);
        const p = new URLSearchParams({
          format: "json", applicationId: appId, accessKey: key,
          keyword: kind === "used" ? `${q} 中古` : q, sort: "+itemPrice", hits: "30",
        });
        if (kind === "new") p.set("NGKeyword", "中古");
        const res = await fetch(`${ENDPOINT}?${p}`, { headers: { Referer: `${SITE}/`, Origin: SITE } });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.error || data.errors) {
          out[kind] = { error: `楽天API ${res.status}` };
          continue;
        }
        // 自社と、商品名に型番が無いもの（別の商品）は除く
        const items = (data.Items || []).map((x: any) => x.Item || x)
          .filter((i: any) => i.shopCode !== own && norm(String(i.itemName || "")).includes(model));
        out[kind] = items.length
          ? { price: items[0].itemPrice, url: items[0].itemUrl, name: items[0].itemName, count: items.length }
          : null;
      }
      results[q] = out;
    }
    return json({ results });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
