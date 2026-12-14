// Supabase Edge Function: app-api (homologacao primeiro)
// Contrato compativel com o front atual: POST {action, ...payload} -> JSON.
// Seguranca: service_role SOMENTE aqui (env do servidor); front sem anon key;
// producao com Data API desligada; tabelas com RLS negando anon/authenticated.
// Secrets necessarios: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SESSION_SECRET.
// Opcionais: APP_USERS_TABLE=app_usuarios, APP_CONFIG_TABLE=app_config,
// APP_TABLES=itens,turnos,usuarios (allowlist p/ all/list/create/update/delete),
// ALLOWED_ORIGIN=https://swamy-lima.github.io
const env = (k: string, d = "") => Deno.env.get(k) || d;
const SB_URL = env("SUPABASE_URL").replace(/\/$/, "");
const SERVICE = env("SUPABASE_SERVICE_ROLE_KEY");
const SECRET = env("SESSION_SECRET");
const USERS = env("APP_USERS_TABLE", "app_usuarios");
const CONFIG_T = env("APP_CONFIG_TABLE", "app_config");
const TABLES = env("APP_TABLES", "").split(",").map((s) => s.trim()).filter(Boolean);
const ORIGIN = env("ALLOWED_ORIGIN", "https://swamy-lima.github.io");
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "content-type, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function hmac(data: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
async function sha256(s: string) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(SB_URL + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await r.text();
  let data: unknown = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new Error("Supabase " + r.status + ": " + String(text).slice(0, 200));
  return data;
}
async function makeToken(user: Record<string, unknown>) {
  const payload = b64u(enc.encode(JSON.stringify({
    sub: user.usuario || user.email || user.id, role: user.role || user.perfil || "recepcao",
    nome: user.nome || user.usuario || "", exp: Math.floor(Date.now() / 1000) + 12 * 3600,
  })));
  return payload + "." + (await hmac(payload));
}
async function verifyToken(token: string) {
  if (!token || !SECRET) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEq(sig, await hmac(payload))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(unb64u(payload)));
    return data.exp > Math.floor(Date.now() / 1000) ? data : null;
  } catch { return null; }
}
async function login(body: Record<string, unknown>) {
  const usuario = String(body.usuario || body.user || "").trim().toLowerCase();
  const senha = String(body.senha || body.password || "");
  if (!usuario || !senha) return json({ ok: false, erro: "Informe usuario e senha." }, 400);
  const rows = await rest(USERS + "?select=*&usuario=eq." + encodeURIComponent(usuario) + "&limit=1") as Record<string, unknown>[];
  const user = Array.isArray(rows) ? rows[0] : null;
  const stored = String(user?.senha_hash || user?.senha || "");
  const ok = !!user && user.ativo !== false && (safeEq(stored, await sha256(senha)) || safeEq(stored, senha));
  if (!ok) return json({ ok: false, erro: "Usuario ou senha invalidos." }, 401);
  const token = await makeToken(user);
  const { senha: _s, senha_hash: _h, ...safe } = user;
  return json({ ok: true, token, usuario: safe, nome: safe.nome || safe.usuario, role: safe.role || safe.perfil || "recepcao" });
}
async function getConfig() {
  const rows = await rest(CONFIG_T + "?select=chave,valor") as { chave: string; valor: unknown }[];
  const config: Record<string, unknown> = {};
  if (Array.isArray(rows)) for (const r of rows) config[r.chave] = r.valor;
  return json({ ok: true, config });
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ ok: false, erro: "Metodo nao permitido." }, 405);
  if (!SB_URL || !SERVICE || !SECRET) return json({ ok: false, erro: "Edge nao configurada." }, 500);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ ok: false, erro: "JSON invalido." }, 400); }
  const action = String(body.action || "");
  try {
    if (action === "ping" || action === "warm") return json({ ok: true, pong: true, backend: "supabase-edge" });
    if (action === "login") return await login(body); // rapido: sem payload completo
    if (action === "getConfig") return await getConfig();
    const session = await verifyToken(String(body.token || ""));
    if (!session) return json({ ok: false, erro: "Sessao expirada. Entre novamente." }, 401);
    if (action === "all") {
      const dados: Record<string, unknown> = {};
      await Promise.all(TABLES.map(async (t) => { dados[t] = await rest(t + "?select=*"); }));
      return json({ ok: true, dados });
    }
    if (action === "saveConfig") {
      if (!/admin|developer/i.test(String(session.role))) return json({ ok: false, erro: "Sem permissao." }, 403);
      const config = (body.config || {}) as Record<string, unknown>;
      await rest(CONFIG_T, { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(Object.entries(config).map(([chave, valor]) => ({ chave, valor }))) });
      return json({ ok: true });
    }
    const entity = String(body.entity || "");
    if (!TABLES.includes(entity)) return json({ ok: false, erro: "Entidade nao permitida: " + entity }, 403);
    if (action === "list") return json({ ok: true, dados: await rest(entity + "?select=*") });
    if (action === "create") return json({ ok: true, dados: await rest(entity, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(body.data || {}) }) });
    if (action === "update") return json({ ok: true, dados: await rest(entity + "?id=eq." + encodeURIComponent(String(body.id)), { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body.data || {}) }) });
    if (action === "delete") { await rest(entity + "?id=eq." + encodeURIComponent(String(body.id)), { method: "DELETE" }); return json({ ok: true }); }
    return json({ ok: false, erro: "Action desconhecida: " + action }, 400);
  } catch (e) {
    return json({ ok: false, erro: String((e as Error)?.message || e) }, 500);
  }
});
