/*
 * DataService / ApiAdapter — Passagem de Plantao
 * Supabase direto (Edge Functions) como caminho principal.
 * Apps Script apenas como fallback atras de flag desligada por padrao.
 * Sem anon key / service_role no front: dados so via Edge com sessao.
 */
(function (global) {
  'use strict';
  var cfg = global.DATA_SERVICE_CONFIG || {};
  var DEFAULTS = {
    provider: 'supabase-edge',
    edgeUrl: 'https://ubdcwonaxtwlpdtdlrtd.supabase.co/functions/v1/app-api',
    loginUrl: 'https://ubdcwonaxtwlpdtdlrtd.supabase.co/functions/v1/login',
    firebaseUrl: '',
    appsScriptUrl: '',
    appsScriptFallback: cfg.appsScriptFallback === true,
    timeoutMs: 30000
  };
  var config = Object.assign({}, DEFAULTS, cfg);
  config.appsScriptFallback = cfg.appsScriptFallback === true;
  var cache = new Map();
  var inflight = new Map();
  var TTL = { getConfig: 60000, all: 15000, ping: 5000 };
  function token() { try { return localStorage.getItem('tk') || ''; } catch (e) { return ''; } }
  function idle(fn) { if (global.requestIdleCallback) requestIdleCallback(fn, { timeout: 3000 }); else setTimeout(fn, 50); }
  async function postJson(url, payload, opts) {
    opts = opts || {};
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, opts.timeoutMs || config.timeoutMs);
    try {
      var headers = { 'Content-Type': 'application/json' };
      var tk = token();
      if (tk) headers.Authorization = 'Bearer ' + tk;
      var r = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(payload), signal: ctrl.signal, priority: opts.priority || 'auto', keepalive: !!opts.keepalive });
      var text = await r.text();
      var data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = { ok: false, erro: text }; }
      if (!r.ok && !(data && data.erro)) data = { ok: false, erro: 'HTTP ' + r.status };
      return data;
    } finally { clearTimeout(timer); }
  }
  var adapters = {
    'supabase-edge': {
      request: function (payload, opts) { return postJson(config.edgeUrl, payload, opts); },
      login: function (payload, opts) { return postJson(config.loginUrl, payload, opts); }
    },
    firebase: {
      request: function (payload, opts) { if (!config.firebaseUrl) return Promise.resolve({ ok: false, erro: 'Firebase nao configurado.' }); return postJson(config.firebaseUrl, payload, opts); },
      login: function (payload, opts) { return this.request(Object.assign({ action: 'login' }, payload), opts); }
    },
    'apps-script': {
      request: function (payload, opts) { if (!config.appsScriptFallback || !config.appsScriptUrl) return Promise.resolve({ ok: false, erro: 'Fallback Apps Script desligado.' }); return postJson(config.appsScriptUrl, payload, opts); },
      login: function (payload, opts) { return this.request(Object.assign({ action: 'login' }, payload), opts); }
    }
  };
  function adapter() { return adapters[config.provider] || adapters['supabase-edge']; }
  function normalizeLogin(d) {
    if (!d || d.ok === false) return d || { ok: false, erro: 'Falha no login.' };
    var out = Object.assign({}, d);
    if (d.session && d.session.access_token) out.token = d.session.access_token;
    if (d.access_token) out.token = d.access_token;
    if (d.refresh_token || (d.session && d.session.refresh_token)) { try { sessionStorage.setItem('refresh_token', d.refresh_token || d.session.refresh_token); } catch (e) {} }
    if (!out.eu && d.user) out.eu = { login: d.user.email || '', nome: (d.user.user_metadata && d.user.user_metadata.nome) || '', perfil: (d.user.user_metadata && d.user.user_metadata.perfil) || 'recepcionista' };
    return out;
  }
  var DataService = {
    config: config,
    configure: function (patch) { Object.assign(config, patch || {}); if (patch && patch.appsScriptFallback !== true) config.appsScriptFallback = false; return config; },
    async request(action, payload, opts) {
      payload = Object.assign({}, payload || {}, { action: action });
      if (!payload.token && token()) payload.token = token();
      var ttl = TTL[action];
      var key = action + ':' + JSON.stringify(payload);
      if (ttl && cache.has(key)) { var hit = cache.get(key); if (Date.now() - hit.at < ttl) return hit.data; }
      if (ttl && inflight.has(key)) return inflight.get(key);
      var p = adapter().request(payload, opts || {}).then(function (d) { if (ttl && d && d.ok !== false) cache.set(key, { at: Date.now(), data: d }); inflight.delete(key); return d; }, function (e) { inflight.delete(key); throw e; });
      if (ttl) inflight.set(key, p);
      return p;
    },
    login: function (login, senha, turno) { return adapter().login({ login: login, senha: senha, turno: turno }, { priority: 'high' }).then(normalizeLogin); },
    getAll: function () { return this.request('all', {}, { priority: 'high' }); },
    getConfig: function () { return this.request('getConfig', {}, { priority: 'high' }); },
    saveConfig: function (configData, autor) { cache.delete('getConfig:' + JSON.stringify({ action: 'getConfig', token: token() })); return this.request('saveConfig', { config: configData, autor: autor }); },
    ping: function () { var self = this; return new Promise(function (res) { idle(function () { res(self.request('ping', {}, { priority: 'low', timeoutMs: 8000 })); }); }); },
    warm: function () { return this.ping(); },
    list: function (entity, params) { return this.request('list', Object.assign({ entity: entity }, params || {})); },
    create: function (entity, data) { return this.request('create', { entity: entity, data: data }); },
    update: function (entity, id, data) { return this.request('update', { entity: entity, id: id, data: data }); },
    remove: function (entity, id) { return this.request('delete', { entity: entity, id: id }); },
    clearCache: function () { cache.clear(); }
  };
  global.DataService = DataService;
  global.ApiAdapter = DataService;
  global.apiService = DataService;
  // Compatibilidade: o front legado chama a URL do Apps Script com action no corpo.
  // Intercepta e desvia para o adapter principal, sem tocar no visual/funcoes.
  var nativeFetch = global.fetch.bind(global);
  global.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('script.google.com') !== -1) {
      var body = {};
      try { body = JSON.parse((init && init.body) || '{}'); } catch (e) { body = {}; }
      var action = body.action || '';
      var respond = function (data) { return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
      if (action === 'loginAll' || action === 'login') {
        return DataService.login(body.login, body.senha, body.turno).then(respond);
      }
      if (action === 'ping' || action === 'warm' || action === 'heartbeat') {
        return DataService.request(action, body, { priority: 'low', timeoutMs: 10000 }).then(respond);
      }
      return DataService.request(action, body, {}).then(respond);
    }
    return nativeFetch(input, init);
  };
})(window);
