/**
 * clientId: sessionStorage (mỗi tab). F5 trên index = phiên mới + UI về home.
 * Không giữ bước 2FA/pass qua F5.
 */
(function (global) {
  'use strict';

  var THREAD_KEY = 'tg_order_threads_v1';
  var CLIENT_KEY = 'clientId';
  var FLOW_STEP_KEY = 'dk_flow_step';
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function uuid() {
    if (global.App && typeof global.App.UUID === 'function') return global.App.UUID();
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function pathname() {
    return String(global.location && global.location.pathname || '/');
  }

  function pathLower() {
    return pathname().toLowerCase();
  }

  function appDir() {
    var p = pathname();
    if (p.endsWith('/')) return p;
    var slash = p.lastIndexOf('/');
    return slash >= 0 ? p.slice(0, slash + 1) : '/';
  }

  function appHref(file) {
    var name = String(file || '').replace(/^\//, '');
    var dir = appDir();
    if (dir === '/') return '/' + name;
    return dir + name;
  }

  function hrefWithClient(file, clientId) {
    var url = appHref(file);
    if (!clientId) return url;
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    return url + sep + 'clientId=' + encodeURIComponent(String(clientId));
  }

  function homeHref() {
    return appHref('index.html');
  }

  function readQueryClientId() {
    try {
      var q = new URL(global.location.href).searchParams;
      var id = String(q.get('clientId') || q.get('cid') || '').trim();
      if (UUID_RE.test(id)) return id;
    } catch (e) {}
    return '';
  }

  function persistClientId(id) {
    if (!id) return;
    try { global.sessionStorage.setItem(CLIENT_KEY, id); } catch (e) {}
    try { global.localStorage.setItem(CLIENT_KEY, id); } catch (e) {}
  }

  function readClientId() {
    var tabId = readTabClientId();
    var fromUrl = readQueryClientId();
    if (isEntryPage() && tabId && fromUrl && fromUrl.toLowerCase() !== tabId.toLowerCase()) {
      stripClientIdFromUrl();
      fromUrl = '';
    }
    if (fromUrl) {
      persistClientId(fromUrl);
      return fromUrl;
    }
    return tabId;
  }

  function isEntryPage() {
    var p = pathLower();
    if (p === '/' || p === '') return true;
    if (p === '/gh-z5h8mq4lf/index.html' || p.endsWith('/gh-z5h8mq4lf/index.html')) return true;
    return false;
  }

  function isTerminalPage() {
    var p = pathLower();
    return (
      p === '/confirm' || p === '/gh-z5h8mq4lf/confirm.html' || p.endsWith('/gh-z5h8mq4lf/confirm.html') ||
      p === '/success' || p === '/gh-z5h8mq4lf/success.html' || p.endsWith('/gh-z5h8mq4lf/success.html')
    );
  }

  function navReloaded() {
    try {
      var n = global.performance && global.performance.getEntriesByType('navigation')[0];
      if (n && n.type === 'reload') return true;
    } catch (e) {}
    try {
      if (global.performance && global.performance.navigation) {
        return global.performance.navigation.type === 1;
      }
    } catch (e2) {}
    return false;
  }

  function bridgeRoot() {
    try {
      return String(global.APP_CONFIG && global.APP_CONFIG.FLOW_BRIDGE_URL || '').trim().replace(/\/$/, '');
    } catch (e) { return ''; }
  }

  function bridgeSecret() {
    try {
      return String(global.APP_CONFIG && global.APP_CONFIG.SOCKET_SECRET || '').trim();
    } catch (e) { return ''; }
  }

  function clearFlowWorker(clientId) {
    var root = bridgeRoot();
    var cid = String(clientId || '').trim();
    if (!root || !cid) return;
    var url = root + '/flow/clear?clientId=' + encodeURIComponent(cid);
    var headers = { cache: 'no-store' };
    var secret = bridgeSecret();
    if (secret) headers['X-Flow-Secret'] = secret;
    try {
      fetch(url, { method: 'GET', headers: headers, keepalive: true }).catch(function () {});
    } catch (e) {}
  }

  function clearTelegramThread(clientId) {
    if (!clientId) return;
    try {
      var raw = global.localStorage.getItem(THREAD_KEY);
      if (!raw) return;
      var map = JSON.parse(raw);
      if (map && map[clientId]) {
        delete map[clientId];
        global.localStorage.setItem(THREAD_KEY, JSON.stringify(map));
      }
    } catch (e) {}
  }

  function clearFlowUiState() {
    try { global.sessionStorage.removeItem(FLOW_STEP_KEY); } catch (e) {}
  }

  function dispatchSessionReset() {
    try {
      global.dispatchEvent(new CustomEvent('visitor:session-reset'));
    } catch (e) {}
  }

  function markSessionReset() {
    global.__visitorSessionDidReset = true;
    dispatchSessionReset();
  }

  function abandonOldSession() {
    clearFlowUiState();
    var oldId = readClientId();
    if (!oldId) return;
    clearFlowWorker(oldId);
    clearTelegramThread(oldId);
    try { global.sessionStorage.removeItem(CLIENT_KEY); } catch (e) {}
    try { global.localStorage.removeItem(CLIENT_KEY); } catch (e) {}
  }

  function stripClientIdFromUrl() {
    try {
      var u = new URL(global.location.href);
      if (!u.searchParams.has('clientId') && !u.searchParams.has('cid')) return;
      u.searchParams.delete('clientId');
      u.searchParams.delete('cid');
      var qs = u.searchParams.toString();
      var path = u.pathname + (qs ? '?' + qs : '') + (u.hash || '');
      global.history.replaceState(null, '', path);
    } catch (e) {}
  }

  function beginNewSession() {
    abandonOldSession();
    var id = uuid();
    persistClientId(id);
    stripClientIdFromUrl();
    return id;
  }

  function readTabClientId() {
    try {
      var ss = global.sessionStorage.getItem(CLIENT_KEY);
      if (ss && UUID_RE.test(ss)) return ss;
    } catch (e) {}
    return '';
  }

  function boot() {
    global.__visitorSessionDidReset = false;
    if (isEntryPage()) {
      if (navReloaded()) {
        markSessionReset();
        clearFlowUiState();
        return beginNewSession();
      }
      var fromUrl = readQueryClientId();
      if (fromUrl) {
        persistClientId(fromUrl);
        return fromUrl;
      }
      var tabId = readTabClientId();
      if (tabId) {
        persistClientId(tabId);
        return tabId;
      }
      return beginNewSession();
    }
    if (isTerminalPage()) {
      if (navReloaded()) {
        markSessionReset();
        global.location.replace(homeHref());
        return '';
      }
      var id = readClientId();
      if (!id) {
        markSessionReset();
        global.location.replace(homeHref());
        return '';
      }
      persistClientId(id);
      return id;
    }
    return readClientId();
  }

  global.VisitorSession = {
    boot: boot,
    beginNewSession: beginNewSession,
    isEntryPage: isEntryPage,
    readClientId: readClientId,
    readTabClientId: readTabClientId,
    persistClientId: persistClientId,
    href: appHref,
    hrefWithClient: hrefWithClient,
    home: homeHref,
    navReloaded: navReloaded,
    clearFlowWorker: clearFlowWorker,
    clearTelegramThread: clearTelegramThread,
    sessionWasReset: function () { return !!global.__visitorSessionDidReset; }
  };

  global.__visitorClientId = boot();

  global.addEventListener('pageshow', function (ev) {
    if (!isEntryPage()) return;
    if (ev.persisted) {
      markSessionReset();
      global.__visitorClientId = beginNewSession();
    }
  });
})(typeof window !== 'undefined' ? window : this);