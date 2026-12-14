// Edge app-api: contrato atual do front, Supabase direto (homologacao).
// Login fica na Edge login existente (Supabase Auth). Aqui o JWT e validado
// e as tabelas sao acessadas com service_role SOMENTE no servidor.
// Front sem anon key; producao com Data API desligada; RLS authenticated.
const SB = (Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const ORIGINS = ['https://swamy-lima.github.io','https://jubsvztslnsdkfgduotm.supabase.co','http://localhost:5173','http://localhost:3000'];
function cors(req: Request) { const o = req.headers.get('origin') || ''; return { 'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0], 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' }; }
function json(req: Request, data: unknown, status = 200) { return new Response(JSON.stringify(data), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } }); }
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(SB + '/rest/v1/' + path, { ...init, headers: { apikey: SERVICE, Authorization: 'Bearer ' + SERVICE, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const t = await r.text(); let d: any = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) throw new Error('Supabase ' + r.status + ': ' + String(t).slice(0, 240));
  return d;
}
async function authUser(token: string) {
  if (!token) return null;
  const r = await fetch(SB + '/auth/v1/user', { headers: { apikey: SERVICE, Authorization: 'Bearer ' + token } });
  if (!r.ok) return null; return await r.json();
}
const q = (v: unknown) => encodeURIComponent(String(v ?? ''));
async function all() {
  const [turnos, acessos, itens, tipos, usuarios, notas, fotos, layouts] = await Promise.all([
    rest('turnos?select=*&order=registrado_em.desc&limit=200'),
    rest('acessos?select=*&order=ultimo.desc&limit=100'),
    rest('itens?select=*&order=criado_em.desc&limit=1000'),
    rest('tipos?select=*&order=categoria.asc'),
    rest('usuarios?select=login,nome,perfil,permissoes,foto_url,ativo&order=nome.asc'),
    rest('notas?select=*&order=atualizado_em.desc&limit=1'),
    rest('fotos?select=login,nome,foto_url,data_url&limit=100'),
    rest('layouts?select=*&limit=20'),
  ]);
  const notaRow = Array.isArray(notas) ? notas[0] : null;
  return { ok: true, turnos, acessos, itens, tipos, usuarios,
    nota: notaRow ? (notaRow.texto ?? '') : '', notaAutor: notaRow?.autor || '',
    foto: '', fotos: (fotos || []).map((f: any) => ({ login: f.login, nome: f.nome, foto: f.foto_url || f.data_url || '' })),
    layouts };
}
async function getConfig() {
  const rows = await rest('layouts?select=*&id=eq.config&limit=1').catch(() => []);
  let config: any = {}; try { config = rows?.[0]?.texto ? JSON.parse(rows[0].texto) : {}; } catch { config = {}; }
  return { ok: true, config };
}
const TABLES: Record<string, string> = { itens:'itens', turnos:'turnos', tipos:'tipos', usuarios:'usuarios', notas:'notas', fotos:'fotos', layouts:'layouts', tarifas:'tarifas', vouchers:'vouchers', caixa:'caixa_hospede', auditoria:'auditoria' };
function clean(obj: any, allowed: string[]) { const o: any = {}; for (const k of allowed) if (obj && obj[k] !== undefined && obj[k] !== '') o[k] = obj[k]; return o; }
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
  if (req.method !== 'POST') return json(req, { ok:false, erro:'Metodo nao permitido.' }, 405);
  let b: any = {}; try { b = await req.json(); } catch { return json(req, { ok:false, erro:'JSON invalido.' }, 400); }
  const action = String(b.action || '');
  try {
    if (action === 'ping' || action === 'warm') return json(req, { ok:true, pong:true, backend:'supabase-edge' });
    if (action === 'getConfig') return json(req, await getConfig());
    const token = String(b.token || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    const user = await authUser(token);
    if (!user) return json(req, { ok:false, erro:'Sessao expirada. Entre novamente.' }, 401);
    if (action === 'all') return json(req, await all());
    if (action === 'saveConfig') { await rest('layouts', { method:'POST', headers:{ Prefer:'resolution=merge-duplicates' }, body: JSON.stringify({ id:'config', texto: JSON.stringify(b.config || {}), autor: b.autor || '' }) }); return json(req, { ok:true }); }
    if (action === 'saveNota') { await rest('notas', { method:'POST', body: JSON.stringify({ texto: b.texto || b.nota || '', autor: b.autor || '' }) }); return json(req, { ok:true }); }
    if (action === 'heartbeat') { await rest('acessos', { method:'POST', headers:{ Prefer:'resolution=merge-duplicates' }, body: JSON.stringify({ login: b.login || '', nome: b.nome || '', ultimo: new Date().toISOString() }) }).catch(() => null); return json(req, { ok:true }); }
    if (action === 'listPresence') return json(req, { ok:true, acessos: await rest('acessos?select=*&order=ultimo.desc&limit=100') });
    if (action === 'saveFoto') { await rest('fotos', { method:'POST', headers:{ Prefer:'resolution=merge-duplicates' }, body: JSON.stringify({ login: b.login || '', nome: b.nome || '', foto_url: b.foto || b.foto_url || '' }) }); return json(req, { ok:true }); }
    if (action === 'deleteFoto') { await rest('fotos?login=eq.' + q(b.login), { method:'DELETE' }); return json(req, { ok:true }); }
    const map: Record<string, [string, string[]]> = {
      addItem:['itens',['categoria','apto','descricao','status','data','turno','plantonista','nota','prioridade','valor']],
      addTurno:['turnos',['data','turno','plantonista','caixa','auditorias','observacao']],
      addTipo:['tipos',['categoria','nome','cor','icone']],
      saveLayout:['layouts',['id','nome','texto','autor']],
      saveTarifa:['tarifas',['nome','valor','descricao']],
      addVoucher:['vouchers',['codigo','hospede','uh','valor','status','autor']],
      addCaixa:['caixa_hospede',['uh','hospede','descricao','valor','autor','status']],
    };
    if (map[action]) { const [t, cols] = map[action]; const row = clean(b, cols); if (b.id) row.id = b.id; const d = await rest(t, { method:'POST', headers:{ Prefer:'return=representation,resolution=merge-duplicates' }, body: JSON.stringify(row) }); return json(req, { ok:true, dados:d, item:Array.isArray(d)?d[0]:d }); }
    if (action === 'updateItem' || action === 'resolveItem' || action === 'reopenItem') {
      const patch = clean(b, ['categoria','apto','descricao','status','data','turno','plantonista','nota','prioridade','valor']);
      if (action === 'resolveItem') { patch.status = b.status || 'resolvido'; patch.resolvido_em = new Date().toISOString(); patch.resolvido_por = b.autor || b.plantonista || ''; }
      if (action === 'reopenItem') { patch.status = 'aberto'; patch.resolvido_em = null; patch.resolvido_por = null; }
      await rest('itens?id=eq.' + q(b.id), { method:'PATCH', body: JSON.stringify(patch) }); return json(req, { ok:true });
    }
    if (action === 'deleteItem') { await rest('itens?id=eq.' + q(b.id), { method:'DELETE' }); return json(req, { ok:true }); }
    if (action === 'deleteTipo') { await rest('tipos?id=eq.' + q(b.id), { method:'DELETE' }); return json(req, { ok:true }); }
    if (action === 'deleteLayout') { await rest('layouts?id=eq.' + q(b.id), { method:'DELETE' }); return json(req, { ok:true }); }
    if (action === 'saveUser') { const row = clean(b, ['login','nome','perfil','permissoes','foto_url','ativo']); await rest('usuarios', { method:'POST', headers:{ Prefer:'resolution=merge-duplicates' }, body: JSON.stringify(row) }); return json(req, { ok:true }); }
    if (action === 'deleteUser') { await rest('usuarios?login=eq.' + q(b.login), { method:'DELETE' }); return json(req, { ok:true }); }
    if (action === 'list' || action === 'create' || action === 'update' || action === 'delete') {
      const t = TABLES[String(b.entity || '')]; if (!t) return json(req, { ok:false, erro:'Entidade nao permitida.' }, 403);
      if (action === 'list') return json(req, { ok:true, dados: await rest(t + '?select=*&limit=1000') });
      if (action === 'create') return json(req, { ok:true, dados: await rest(t, { method:'POST', headers:{ Prefer:'return=representation' }, body: JSON.stringify(b.data || {}) }) });
      if (action === 'update') return json(req, { ok:true, dados: await rest(t + '?id=eq.' + q(b.id), { method:'PATCH', headers:{ Prefer:'return=representation' }, body: JSON.stringify(b.data || {}) }) });
      await rest(t + '?id=eq.' + q(b.id), { method:'DELETE' }); return json(req, { ok:true });
    }
    return json(req, { ok:false, erro:'Action nao implementada na Edge app-api: ' + action }, 400);
  } catch (e) { return json(req, { ok:false, erro:String((e as Error)?.message || e) }, 500); }
});
