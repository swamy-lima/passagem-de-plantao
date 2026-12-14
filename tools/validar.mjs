import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = (p) => readFileSync(p, 'utf8');
const index = read('index.html');
const ds = read('data-service.js');
const edge = read('supabase/functions/app-api/index.ts');
const sql = read('supabase/migrations/20261214120000_rls_edge_only.sql');
let fail = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FALHA ') + msg); if (!cond) fail++; };
try { new vm.Script(ds); ok(true, 'data-service.js sintaxe'); } catch (e) { ok(false, 'data-service.js sintaxe: ' + e.message); }
const scripts = [...index.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim());
let bad = 0;
for (const s of scripts) { try { new vm.Script(s); } catch { bad++; } }
ok(bad === 0, 'scripts inline do index.html sintaxe (' + scripts.length + ' blocos)');
ok(index.includes('data-service.js'), 'index carrega data-service.js');
ok(index.includes("provider:'supabase-edge'"), 'provider principal supabase-edge');
ok(index.includes('appsScriptFallback:false'), 'fallback Apps Script desligado');
ok(index.includes('/functions/v1/app-api') && index.includes('/functions/v1/login'), 'URLs Edge app-api e login');
ok(!/SUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*['"][A-Za-z0-9]/.test(index + ds), 'front sem chave service_role');
ok(!/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\./.test(index + ds), 'front sem JWT/anon key embutida');
ok(ds.includes('loginAll') && ds.includes("'login'"), 'loginAll convertido para login rapido');
ok(ds.includes('DataService') && ds.includes('ApiAdapter'), 'DataService/ApiAdapter expostos');
ok(edge.includes('authUser') && edge.includes('/auth/v1/user'), 'Edge valida JWT Supabase Auth');
ok(sql.includes('enable row level security') && sql.includes('revoke all'), 'SQL RLS + revoke anon/authenticated');
if (fail) { console.error(fail + ' falha(s)'); process.exit(1); }
console.log('Validacao concluida.');
