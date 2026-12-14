import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = (p) => readFileSync(p, 'utf8');
const index = read('index.html'); const ds = read('data-service.js');
const edge = read('supabase/functions/app-api/index.ts');
const sql = read('supabase/migrations/20261214120000_rls_edge_only.sql');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'FALHA ') + m); if (!c) fail++; };
try { new vm.Script(ds); ok(true, 'data-service.js sintaxe'); } catch (e) { ok(false, 'data-service.js: ' + e.message); }
const scripts = [...index.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim());
scripts.forEach((s, i) => { try { new vm.Script(s); } catch (e) { console.log('AVISO bloco ' + i + ' (' + s.slice(0, 60).replace(/\s+/g, ' ') + '): ' + e.message); } });
const config = scripts.find((s) => s.includes('APP_DATA_CONFIG')) || '';
try { new vm.Script(config); ok(true, 'bloco APP_DATA_CONFIG sintaxe'); } catch (e) { ok(false, 'APP_DATA_CONFIG: ' + e.message); }
ok(index.includes('data-service.js'), 'index carrega data-service.js');
ok(index.includes("provider:'supabase-edge'"), 'provider supabase-edge');
ok(index.includes('appsScriptFallback:false'), 'fallback Apps Script desligado');
ok(index.includes('/functions/v1/app-api') && index.includes('/functions/v1/login'), 'URLs Edge');
ok(!/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\./.test(index + ds), 'front sem JWT/anon');
ok(ds.includes('DataService') && ds.includes('ApiAdapter'), 'DataService/ApiAdapter');
ok(edge.includes('authUser'), 'Edge valida JWT');
ok(sql.includes('enable row level security'), 'SQL RLS');
if (fail) process.exit(1);
console.log('Validacao concluida.');
