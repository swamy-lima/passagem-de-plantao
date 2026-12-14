/* Passagem de Plantao - DataService / ApiAdapter
   Principal: Supabase Edge. login -> Edge login existente; demais actions -> Edge app-api.
   Producao: Data API desligada, sem anon/service_role no front.
   Apps Script: fallback atras de flag DESLIGADA. Visual/contrato intactos:
   login rapido -> painel cache/skeleton -> all background -> lazy idle. */
(function (global) {
  'use strict';
  var cfg = global.APP_DATA_CONFIG || {};
  var CONFIG = {
    provider: cfg.provider || 'supabase-edge',
        edgeUrl: cfg.edgeUrl || 'https://jubsvztslnsdkfgduotm.supabase.co/functions/v1/app-api',
        loginUrl: cfg.loginUrl || 'https://jubsvztslnsdkfgduotm.supabase.co/functions/v1/login',
    firebaseUrl: cfg.firebaseUrl || '',
    appsScriptFallback: cfg.appsScriptFallback === true,
    timeoutMs: cfg.timeoutMs || 20000,
    cacheTtlMs: { getConfig: 60000, all: 15000, ping: 5000 }
  };
  var inflight = new Map(); var memory = new Map();
  var READ = { all: 1, getConfig: 1, ping: 1, warm: 1, listPresence: 1 };
  var PRIO = { login: 0, all: 1, getConfig: 2, ping: 3, warm: 4, heartbeat: 4 };
  function now() { return Date.now(); }
  function keyOf(a, p) { var x = Object.assign({}, p || {}); delete x.senha; delete x.password; delete x.token; return a + ':' + JSON.stringify(x); }
  function cacheGet(k, ttl) { var h = memory.get(k); if (h && now() - h.at < ttl) return h.value; try { var r = localStorage.getItem('ds_' + k); if (r) { var v = JSON.parse(r); if (now() - v.at < ttl) return v.value; } } catch (e) {} return undefined; }
  function cacheSet(k, v) { memory.set(k, { at: now(), value: v }); try { localStorage.setItem('ds_' + k, JSON.stringify({ at: now(), value: v })); } catch (e) {} }
  function cacheClear() { memory.clear(); try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('ds_') === 0) localStorage.removeItem(k); }); } catch (e) {} }
  function idle(fn) { return global.requestIdleCallback ? global.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 50); }
  function normalize(action, data) {
    if (action === 'login' && data && data.ok) {
      if (!data.token && data.access_token) data.token = data.access_token;
      if (!data.eu && data.usuario) data.eu = data.usuario;
      try { if (data.refresh_token) sessionStorage.setItem('rtk', data.refresh_token); } catch (e) {}
    }
    return data;
  }
  function makeAdapter(name, urlOf) {
    return { name: name, request: function (action, payload) {
      var url = action === 'login' && name === 'supabase-edge' ? CONFIG.loginUrl : urlOf();
      if (!url) return Promise.reject(new Error('Backend nao configurado (' + name + ').'));
      var body = Object.assign({}, payload || {}, { action: action });
      var token = ''; try { token = sessionStorage.getItem('tk') || ''; } catch (e) {}
      if (token && !body.token) body.token = token;
      var ctrl = global.AbortController ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, CONFIG.timeoutMs) : null;
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Authorization': token ? 'Bearer ' + token : '' }, body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { return r.json(); })
        .then(function (d) { return normalize(action, d); })
        .finally(function () { if (timer) clearTimeout(timer); });
    } };
  }
  var Adapters = {
    'supabase-edge': makeAdapter('supabase-edge', function () { return CONFIG.edgeUrl; }),
    firebase: makeAdapter('firebase', function () { return CONFIG.firebaseUrl; }),
    'apps-script': makeAdapter('apps-script', function () { return global.API_URL || ''; })
  };
  function adapter() { return Adapters[CONFIG.provider] || Adapters['supabase-edge']; }
  function request(action, payload, opts) {
    opts = opts || {}; if (action === 'loginAll') action = 'login';
    var k = keyOf(action, payload); var ttl = CONFIG.cacheTtlMs[action] || 0;
    if (!opts.fresh && ttl && READ[action]) { var c = cacheGet(k, ttl); if (c !== undefined) { if (opts.swr) idle(function () { request(action, payload, { fresh: true }).catch(function () {}); }); return Promise.resolve(c); } }
    if (READ[action] && inflight.has(k)) return inflight.get(k);
    var run = function () { return adapter().request(action, payload).catch(function (err) {
      if (CONFIG.appsScriptFallback && CONFIG.provider !== 'apps-script') return Adapters['apps-script'].request(action, payload);
      throw err;
    }).then(function (d) { if (ttl && READ[action] && d && d.ok !== false) cacheSet(k, d); if (!READ[action] && action !== 'login') cacheClear(); return d; }); };
    var p = (PRIO[action] >= 3 && !opts.urgent) ? new Promise(function (res, rej) { idle(function () { run().then(res, rej); }); }) : run();
    if (READ[action]) { inflight.set(k, p); p.then(function () { inflight.delete(k); }, function () { inflight.delete(k); }); }
    return p;
  }
  var DataService = {
    config: CONFIG, adapter: adapter, adapters: Adapters, request: request,
    login: function (login, senha) { return request('login', { login: login, senha: senha }, { urgent: true }); },
    getAll: function (o) { return request('all', {}, Object.assign({ swr: true }, o || {})); },
    getConfig: function (o) { return request('getConfig', {}, Object.assign({ swr: true }, o || {})); },
    saveConfig: function (config) { return request('saveConfig', { config: config }); },
    ping: function () { return request('ping', {}); }, warm: function () { return request('warm', {}); },
    list: function (entity, params) { return request('list', Object.assign({ entity: entity }, params || {})); },
    create: function (entity, data) { return request('create', { entity: entity, data: data }); },
    update: function (entity, id, data) { return request('update', { entity: entity, id: id, data: data }); },
    remove: function (entity, id) { return request('delete', { entity: entity, id: id }); },
    idle: idle, clearCache: cacheClear
  };
  global.DataService = DataService; global.ApiAdapter = adapter(); global.apiService = DataService;
  var nativeFetch = global.fetch.bind(global); global.__nativeFetch = nativeFetch;
  global.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('script.google.com') === -1 || CONFIG.provider === 'apps-script') return nativeFetch(input, init);
    var body = null; try { body = JSON.parse((init && init.body) || '{}'); } catch (e) {}
    if (!body || !body.action) return Promise.resolve(new Response(JSON.stringify({ ok: true, pong: true, backend: 'supabase-edge' }), { headers: { 'Content-Type': 'application/json' } }));
    var action = body.action; delete body.action;
    return request(action, body).then(function (d) { return new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } }); })
      .catch(function (err) { return new Response(JSON.stringify({ ok: false, erro: String(err && err.message || err) }), { headers: { 'Content-Type': 'application/json' } }); });
  };
})(window);
