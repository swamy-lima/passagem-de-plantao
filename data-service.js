/* Passagem de Plantao - DataService / ApiAdapter
   Caminho principal: Supabase Edge Function (homologacao existente).
   Producao: Data API desligada, sem anon key no front, sem service_role no front.
   Apps Script: apenas fallback atras de flag DESLIGADA por padrao.
   Visual e contrato de actions do index.html permanecem intactos:
   login (rapido) -> painel com cache/skeleton -> all em background -> lazy idle. */
(function (global) {
  'use strict';
  var cfg = global.APP_DATA_CONFIG || {};
  var CONFIG = {
    provider: cfg.provider || 'supabase-edge', // 'supabase-edge' | 'firebase' | 'apps-script'
    edgeUrl: cfg.edgeUrl || '', // preencher com a Edge de homologacao; nao versionar segredo
    firebaseUrl: cfg.firebaseUrl || '',
    appsScriptFallback: cfg.appsScriptFallback === true, // padrao: false
    timeoutMs: cfg.timeoutMs || 20000,
    cacheTtlMs: { getConfig: 60000, all: 15000, ping: 5000 }
  };
  var inflight = new Map();
  var memory = new Map();
  var READ_ACTIONS = { all: 1, getConfig: 1, ping: 1, warm: 1, loginAll: 0 };
  var PRIORITY = { login: 0, all: 1, getConfig: 2, ping: 3, warm: 4 };
  function now() { return Date.now(); }
  function keyOf(action, payload) {
    var p = Object.assign({}, payload || {});
    delete p.senha; delete p.password; delete p.token;
    return action + ':' + JSON.stringify(p);
  }
  function cacheGet(k, ttl) {
    var hit = memory.get(k);
    if (hit && now() - hit.at < ttl) return hit.value;
    try {
      var raw = localStorage.getItem('ds_' + k);
      if (raw) { var v = JSON.parse(raw); if (now() - v.at < ttl) return v.value; }
    } catch (e) {}
    return undefined;
  }
  function cacheSet(k, value) {
    memory.set(k, { at: now(), value: value });
    try { localStorage.setItem('ds_' + k, JSON.stringify({ at: now(), value: value })); } catch (e) {}
  }
  function cacheClear(prefix) {
    memory.forEach(function (_, k) { if (!prefix || k.indexOf(prefix) === 0) memory.delete(k); });
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf('ds_' + (prefix || '')) === 0) localStorage.removeItem(k);
      });
    } catch (e) {}
  }
  function idle(fn) {
    if (global.requestIdleCallback) return global.requestIdleCallback(fn, { timeout: 2000 });
    return setTimeout(fn, 50);
  }
  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise(function (_, rej) {
      setTimeout(function () { rej(new Error('Tempo esgotado. Tente novamente.')); }, ms);
    })]);
  }
  /* Adapter padrao: mesmo contrato {action, ...payload} -> JSON.
     Supabase: Edge valida credencial/sessao e usa service_role SO no servidor,
     com RLS negando anon/authenticated nas tabelas (ver supabase/migrations). */
  function makeHttpAdapter(name, urlOf) {
    return {
      name: name,
      request: function (action, payload) {
        var url = urlOf();
        if (!url) return Promise.reject(new Error('Backend nao configurado (' + name + ').'));
        var body = Object.assign({}, payload || {}, { action: action });
        var token = '';
        try { token = sessionStorage.getItem('tk') || ''; } catch (e) {}
        if (token && !body.token) body.token = token;
        return withTimeout(fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body)
        }), CONFIG.timeoutMs).then(function (r) { return r.json(); });
      }
    };
  }
  var Adapters = {
    'supabase-edge': makeHttpAdapter('supabase-edge', function () { return CONFIG.edgeUrl; }),
    firebase: makeHttpAdapter('firebase', function () { return CONFIG.firebaseUrl; }),
    'apps-script': makeHttpAdapter('apps-script', function () { return global.API_URL || ''; })
  };
  function adapter() { return Adapters[CONFIG.provider] || Adapters['supabase-edge']; }
  function request(action, payload, opts) {
    opts = opts || {};
    if (action === 'loginAll') action = 'login'; // nunca bloquear a entrada com o payload completo
    var k = keyOf(action, payload);
    var ttl = CONFIG.cacheTtlMs[action] || 0;
    if (!opts.fresh && ttl && READ_ACTIONS[action]) {
      var cached = cacheGet(k, ttl);
      if (cached !== undefined) {
        if (opts.swr) idle(function () { request(action, payload, { fresh: true }).catch(function () {}); });
        return Promise.resolve(cached);
      }
    }
    if (READ_ACTIONS[action] && inflight.has(k)) return inflight.get(k);
    var run = function () {
      return adapter().request(action, payload).catch(function (err) {
        if (CONFIG.appsScriptFallback && CONFIG.provider !== 'apps-script') {
          return Adapters['apps-script'].request(action, payload);
        }
        throw err;
      }).then(function (data) {
        if (ttl && READ_ACTIONS[action] && data && data.ok !== false) cacheSet(k, data);
        if (/^(save|set|add|update|delete|remove)/i.test(action)) cacheClear('');
        return data;
      });
    };
    var p = (PRIORITY[action] >= 3 && !opts.urgent)
      ? new Promise(function (res, rej) { idle(function () { run().then(res, rej); }); })
      : run();
    if (READ_ACTIONS[action]) {
      inflight.set(k, p);
      p.then(function () { inflight.delete(k); }, function () { inflight.delete(k); });
    }
    return p;
  }
  var DataService = {
    config: CONFIG,
    adapter: adapter,
    adapters: Adapters,
    request: request,
    login: function (usuario, senha, turno) { return request('login', { usuario: usuario, senha: senha, turno: turno }, { urgent: true }); },
    getAll: function (opts) { return request('all', {}, Object.assign({ swr: true }, opts || {})); },
    getConfig: function (opts) { return request('getConfig', {}, Object.assign({ swr: true }, opts || {})); },
    saveConfig: function (config) { return request('saveConfig', { config: config }); },
    ping: function () { return request('ping', {}); },
    warm: function () { return request('warm', {}); },
    list: function (entity, params) { return request('list', Object.assign({ entity: entity }, params || {})); },
    create: function (entity, data) { return request('create', { entity: entity, data: data }); },
    update: function (entity, id, data) { return request('update', { entity: entity, id: id, data: data }); },
    remove: function (entity, id) { return request('delete', { entity: entity, id: id }); },
    idle: idle,
    clearCache: cacheClear
  };
  global.DataService = DataService;
  global.ApiAdapter = adapter();
  global.apiService = DataService; // alias compativel
  /* Ponte com o index.html atual, sem mudar visual/funcoes:
     intercepta SOMENTE as chamadas ao Apps Script e as desvia para o adapter
     principal. loginAll vira login; leituras repetidas sao deduplicadas/cacheadas.
     Se a Edge nao estiver configurada e o fallback estiver desligado, falha
     explicitamente em vez de voltar silenciosamente ao Apps Script. */
  var nativeFetch = global.fetch.bind(global);
  global.__nativeFetch = nativeFetch;
  global.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var isAppsScript = url.indexOf('script.google.com') !== -1;
    if (!isAppsScript || CONFIG.provider === 'apps-script') return nativeFetch(input, init);
    var body = null;
    try { body = JSON.parse((init && init.body) || '{}'); } catch (e) {}
    if (!body || !body.action) {
      if (!CONFIG.edgeUrl && !CONFIG.appsScriptFallback) {
        return Promise.resolve(new Response(JSON.stringify({ ok: false, erro: 'Backend Supabase nao configurado.' }), { headers: { 'Content-Type': 'application/json' } }));
      }
      return nativeFetch(CONFIG.edgeUrl || url, init);
    }
    var action = body.action; delete body.action;
    return request(action, body).then(function (data) {
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    }).catch(function (err) {
      return new Response(JSON.stringify({ ok: false, erro: String(err && err.message || err) }), { headers: { 'Content-Type': 'application/json' } });
    });
  };
})(window);
