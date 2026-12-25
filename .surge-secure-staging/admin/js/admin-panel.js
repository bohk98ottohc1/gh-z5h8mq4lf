/**
 * Admin đơn hàng — long-poll Worker /flow/order-feed, Yes/No qua /flow/decision.
 * Mỗi site GitHub Pages: chỉ đơn site_key của site (trừ khi bật "Tất cả web").
 */
(function (global) {
  'use strict';

  var AUTH_KEY = 'flow_admin_session_v1';
  var ADMIN_ACCOUNT_KEY = 'flow_admin_account_v1';
  var cursor = 0;
  var polling = false;
  var stopPoll = false;
  var seen = Object.create(null);
  var orders = [];
  var maxOrders = 200;
  var decidedMap = Object.create(null);
  var DECIDED_STORE_KEY = 'flow_admin_decided_v2';
  var BELL_MUTE_KEY = 'flow_admin_bell_mute';
  var EMP_SESSION_KEY = 'flow_admin_emp_session_v1';
  var ROW_CLAIMS_KEY = 'flow_admin_row_claims_v1';
  var EMP_THEMES = [
    { bg: 'rgba(59, 130, 246, 0.14)', border: '#3b82f6' },
    { bg: 'rgba(22, 163, 74, 0.14)', border: '#16a34a' },
    { bg: 'rgba(217, 119, 6, 0.14)', border: '#d97706' },
    { bg: 'rgba(168, 85, 247, 0.14)', border: '#a855f7' },
    { bg: 'rgba(236, 72, 153, 0.14)', border: '#ec4899' },
    { bg: 'rgba(8, 145, 178, 0.14)', border: '#0891b2' },
    { bg: 'rgba(220, 38, 38, 0.12)', border: '#dc2626' },
    { bg: 'rgba(132, 204, 22, 0.14)', border: '#84cc16' }
  ];
  var rowClaims = Object.create(null);
  var audioCtx = null;

  function empThemeIndex(seed) {
    var s = String(seed || '');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h) % EMP_THEMES.length;
  }

  function loadRowClaimsStore() {
    try {
      var raw = global.sessionStorage.getItem(ROW_CLAIMS_KEY);
      if (!raw) return;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      for (var k in obj) {
        if (obj[k] && obj[k].name) rowClaims[String(k).toLowerCase()] = obj[k];
      }
    } catch (e) {}
  }

  function saveRowClaimsStore() {
    try {
      global.sessionStorage.setItem(ROW_CLAIMS_KEY, JSON.stringify(rowClaims));
    } catch (e) {}
  }

  loadRowClaimsStore();

  function currentEmployee() {
    try {
      var raw = global.sessionStorage.getItem(EMP_SESSION_KEY);
      if (!raw) return null;
      var emp = JSON.parse(raw);
      if (!emp || !emp.id || !emp.name) return null;
      return emp;
    } catch (e) {
      return null;
    }
  }

  function saveEmployee(emp) {
    try {
      global.sessionStorage.setItem(EMP_SESSION_KEY, JSON.stringify(emp));
    } catch (e) {}
    syncEmployeeBadge();
  }

  function createEmployeeFromName(name) {
    name = String(name || '').trim().slice(0, 24);
    if (!name) return null;
    var id = 'nv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    var th = EMP_THEMES[empThemeIndex(id)];
    return { id: id, name: name, bg: th.bg, border: th.border };
  }

  function syncEmployeeBadge() {
    var badge = global.document.getElementById('adminEmpBadge');
    var emp = currentEmployee();
    if (!badge) return;
    if (!emp) {
      badge.hidden = true;
      badge.textContent = '';
      return;
    }
    badge.hidden = false;
    badge.innerHTML =
      '<span class="dot" style="background:' + esc(emp.border) + '"></span><span>NV: ' + esc(emp.name) + '</span>';
  }

  function showEmpPanel(show) {
    var p = global.document.getElementById('adminEmpPanel');
    if (p) p.hidden = !show;
    if (show) {
      var inp = global.document.getElementById('adminEmpName');
      var cur = currentEmployee();
      if (inp && cur) inp.value = cur.name;
    }
  }

  function ensureEmployeePrompt() {
    if (!currentEmployee()) showEmpPanel(true);
  }

  function claimRowByCid(cid) {
    cid = String(cid || '').trim().toLowerCase();
    var emp = currentEmployee();
    if (!emp || !cid) return;
    rowClaims[cid] = {
      id: emp.id,
      name: emp.name,
      bg: emp.bg,
      border: emp.border,
      ts: Date.now()
    };
    saveRowClaimsStore();
    pushClaimToServer(cid);
  }

  function mergeServerClaims(serverClaims) {
    if (!serverClaims || typeof serverClaims !== 'object') return false;
    var changed = false;
    for (var cid in serverClaims) {
      if (!Object.prototype.hasOwnProperty.call(serverClaims, cid)) continue;
      var c = serverClaims[cid];
      if (!c || !c.name) continue;
      var key = String(cid).trim().toLowerCase();
      var prev = rowClaims[key];
      var nts = Number(c.ts || 0);
      var pts = prev ? Number(prev.ts || 0) : 0;
      if (prev && pts > nts) continue;
      if (!prev || prev.id !== c.id || prev.name !== c.name || nts > pts) {
        rowClaims[key] = {
          id: c.id,
          name: c.name,
          bg: c.bg,
          border: c.border,
          ts: nts || Date.now()
        };
        changed = true;
      }
    }
    if (changed) saveRowClaimsStore();
    return changed;
  }

  function mergeServerDecisions(serverDec) {
    if (!serverDec || typeof serverDec !== 'object') return false;
    var changed = false;
    for (var dk in serverDec) {
      if (!Object.prototype.hasOwnProperty.call(serverDec, dk)) continue;
      var ent = serverDec[dk];
      var v = typeof ent === 'string' ? ent : ent && ent.v;
      if (v !== 'yes' && v !== 'no') continue;
      if (decidedMap[dk] !== v) {
        decidedMap[dk] = v;
        changed = true;
      }
    }
    if (changed) saveDecidedStore();
    return changed;
  }

  function adminSyncUrl(waitSec) {
    var root = bridgeRoot();
    var sk = siteKey();
    if (!root || !hasFlowAuth() || !sk) return '';
    var url = root + '/flow/admin-sync?site_key=' + encodeURIComponent(sk);
    var q = flowSecretQuery();
    if (q) url += '&' + q;
    var w = Math.min(20, Math.max(0, Number(waitSec) || 0));
    if (w > 0) {
      url += '&wait=' + w;
      if (typeof _adminSyncVer === 'number' && _adminSyncVer >= 0) url += '&ver=' + _adminSyncVer;
    }
    return url;
  }

  function pushClaimToServer(cid) {
    var claim = rowClaims[String(cid || '').trim().toLowerCase()];
    var root = bridgeRoot();
    var sk = siteKey();
    if (!root || !hasFlowAuth() || !sk || !claim) return Promise.resolve();
    var url = withFlowSecretQuery(root + '/flow/admin-claim');
    var init = jsonPostInit();
    init.method = 'POST';
    init.body = JSON.stringify({ site_key: sk, clientId: cid, claim: claim });
    return fetch(url, init)
      .then(function () {
        pollClaimsFast();
        scheduleClaimsSync();
      })
      .catch(function () {});
  }

  var _claimsSyncTimer = null;
  var _adminSyncInFlight = false;
  var _adminSyncQueued = false;
  var _adminSyncVer = -1;
  var _adminSyncAbort = null;

  /** Long-poll: giữ request tối đa waitSec giây, server trả ngay khi có Yes/No/claim/STT mới (giảm mạnh Requests so với hỏi mỗi 100ms). */
  function pollAdminSync(waitSec) {
    var w = Math.min(20, Math.max(0, Number(waitSec) || 0));
    if (stopPoll || !isLoggedIn()) return Promise.resolve();
    var url = adminSyncUrl(w);
    if (!url) return Promise.resolve();
    if (_adminSyncInFlight) {
      if (w > 0) return Promise.resolve();
      // Lấy ngay (sau Yes/No, copy…) thì hủy long-poll đang treo để fetch lượt tức thì.
      if (_adminSyncAbort) {
        try {
          _adminSyncAbort.abort();
        } catch (e) {}
      }
      _adminSyncQueued = true;
      return Promise.resolve();
    }
    _adminSyncInFlight = true;
    var init = feedGetInit();
    var ctrl = null;
    if (w > 0 && typeof AbortController !== 'undefined') {
      ctrl = new AbortController();
      _adminSyncAbort = ctrl;
      init.signal = ctrl.signal;
    }
    return fetch(url, init)
      .then(function (r) {
        if (!r.ok) throw new Error('admin-sync HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (data && typeof data.ver === 'number' && Number.isFinite(data.ver)) _adminSyncVer = data.ver;
        var claimsChanged = mergeServerClaims(data && data.claims);
        var decChanged = mergeServerDecisions(data && data.decisions);
        var sttChanged = mergeServerStt(data && data.stt, data && data.sttNext);
        if (claimsChanged || decChanged || sttChanged) {
          render({ claimsRefresh: claimsChanged, force: !!(decChanged || sttChanged) });
        }
      })
      .catch(function () {})
      .finally(function () {
        _adminSyncInFlight = false;
        if (_adminSyncAbort === ctrl) _adminSyncAbort = null;
        if (_adminSyncQueued) {
          _adminSyncQueued = false;
          pollAdminSync();
        }
      });
  }

  function pollClaimsFast() {
    return pollAdminSync(0);
  }

  function scheduleClaimsSync() {
    if (_claimsSyncTimer) clearTimeout(_claimsSyncTimer);
    _claimsSyncTimer = setTimeout(function () {
      _claimsSyncTimer = null;
      pollAdminSync();
    }, 20);
  }

  function claimsPollLoop() {
    if (stopPoll || !isLoggedIn()) return;
    var wasInFlight = _adminSyncInFlight;
    var startedAt = Date.now();
    pollAdminSync(20).finally(function () {
      if (stopPoll || !isLoggedIn()) return;
      // Long-poll đã giữ ~20s thì gọi lại ngay; nếu trả về quá nhanh (lỗi/fallback) thì chừa ~2s để không spam Requests.
      var delay = wasInFlight ? 300 : Math.max(10, 2000 - (Date.now() - startedAt));
      setTimeout(claimsPollLoop, delay);
    });
  }

  function clearClaimOnServer(cid) {
    var root = bridgeRoot();
    var sk = siteKey();
    if (!root || !hasFlowAuth() || !sk || !cid) return Promise.resolve();
    var url = withFlowSecretQuery(root + '/flow/admin-claim');
    var init = jsonPostInit();
    init.method = 'POST';
    init.body = JSON.stringify({ site_key: sk, clientId: cid, clear: true });
    return fetch(url, init).catch(function () {});
  }

  function applyClaimToTr(tr) {
    if (!tr) return;
    var cid = String(tr.getAttribute('data-cid') || '').trim().toLowerCase();
    var claim = cid ? rowClaims[cid] : null;
    var ipCell = tr.querySelector('.col-ip .cell-stack');
    var oldTag = tr.querySelector('.nv-claim-tag');
    if (oldTag) oldTag.parentNode.removeChild(oldTag);
    if (!claim) {
      tr.classList.remove('row-claimed');
      tr.style.backgroundColor = '';
      tr.style.boxShadow = '';
      tr.removeAttribute('data-claim-nv');
      return;
    }
    tr.classList.add('row-claimed');
    tr.style.backgroundColor = claim.bg;
    tr.style.boxShadow = 'inset 4px 0 0 ' + claim.border;
    tr.setAttribute('data-claim-nv', claim.name);
    if (ipCell) {
      var tag = global.document.createElement('span');
      tag.className = 'nv-claim-tag';
      tag.textContent = 'NV: ' + claim.name;
      tag.style.color = claim.border;
      tag.style.border = '1px solid ' + claim.border;
      tag.style.background = claim.bg;
      ipCell.insertBefore(tag, ipCell.firstChild);
    }
  }

  function applyAllRowClaims() {
    var tbody = global.document.querySelector('#adminOrderList tbody');
    if (!tbody) return;
    var trs = tbody.querySelectorAll('tr[data-cid]');
    for (var i = 0; i < trs.length; i++) applyClaimToTr(trs[i]);
  }

  function claimFromCopyEl(el) {
    if (!currentEmployee()) {
      if (adminUsersList().length) {
        var acc = currentAdminAccount();
        if (acc && acc.label) saveEmployee(createEmployeeFromName(acc.label));
        else return true;
      } else {
        setStatus('Bấm Nhân viên → đặt tên trước; copy sẽ tô màu cả dòng', true);
        showEmpPanel(true);
        return false;
      }
    }
    var tr = el && el.closest ? el.closest('tr[data-cid]') : null;
    if (!tr) return false;
    var cid = tr.getAttribute('data-cid');
    claimRowByCid(cid);
    applyClaimToTr(tr);
    return true;
  }

  function loadDecidedStore() {
    try {
      var raw = global.sessionStorage.getItem(DECIDED_STORE_KEY);
      if (!raw) return;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      for (var k in obj) {
        if (obj[k] === 'yes' || obj[k] === 'no') decidedMap[k] = obj[k];
      }
    } catch (e) {}
  }

  function saveDecidedStore() {
    try {
      global.sessionStorage.setItem(DECIDED_STORE_KEY, JSON.stringify(decidedMap));
    } catch (e) {}
  }

  function setDecided(dk, val) {
    if (!dk || (val !== 'yes' && val !== 'no')) return;
    decidedMap[dk] = val;
    saveDecidedStore();
  }

  function clearDecided(dk) {
    if (!dk || !decidedMap[dk]) return;
    delete decidedMap[dk];
    saveDecidedStore();
  }

  loadDecidedStore();

  function rowTs(row) {
    return Number(row && row.ts || 0);
  }

  /** Sắp toàn bộ đơn theo STT cố định giảm dần (mới nhất trên cùng, không bị nhảy lộn khi khách gửi thêm pass/2FA). */
  function sortOrders() {
    orders.sort(function (a, b) {
      var sb = Number(b && b.displayStt || 0);
      var sa = Number(a && a.displayStt || 0);
      if (sb !== sa) return sb - sa;
      var tb = rowTs(b);
      var ta = rowTs(a);
      if (tb !== ta) return tb - ta;
      return Number(b.seq || 0) - Number(a.seq || 0);
    });
  }

  var STT_STORE_PREFIX = 'flow_admin_display_stt_v3:';
  var sttByClient = Object.create(null);
  var sttNext = 1;
  var _sttStoreLoadedFor = '';
  var _sttAssignInFlight = false;

  function sttStorage() {
    try {
      return global.localStorage;
    } catch (e) {
      return null;
    }
  }

  function sttStoreKey() {
    return STT_STORE_PREFIX + (siteKey() || 'default');
  }

  function loadSttStore() {
    var key = sttStoreKey();
    if (_sttStoreLoadedFor === key) return;
    _sttStoreLoadedFor = key;
    var ls = sttStorage();
    if (!ls) return;
    try {
      var raw = ls.getItem(key);
      if (!raw) return;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      sttNext = Math.max(sttNext, Number(obj.next) || 1);
      var map = obj.map;
      if (map && typeof map === 'object') {
        for (var k in map) {
          var n = Number(map[k]);
          var kk = String(k).toLowerCase();
          if (kk && Number.isFinite(n) && n >= 1 && !sttByClient[kk]) sttByClient[kk] = n;
        }
      }
    } catch (e) {}
  }

  function saveSttStore() {
    var ls = sttStorage();
    if (!ls) return;
    try {
      ls.setItem(sttStoreKey(), JSON.stringify({ next: sttNext, map: sttByClient }));
    } catch (e) {}
  }

  /** Gộp STT từ server (Cloudflare DO) — số dùng CHUNG mọi máy. */
  function mergeServerStt(serverStt, serverNext) {
    var changed = false;
    if (serverStt && typeof serverStt === 'object') {
      for (var cid in serverStt) {
        if (!Object.prototype.hasOwnProperty.call(serverStt, cid)) continue;
        var n = Number(serverStt[cid]);
        var key = String(cid).trim().toLowerCase();
        if (!key || !Number.isFinite(n) || n < 1) continue;
        if (sttByClient[key] !== n) {
          sttByClient[key] = n;
          changed = true;
        }
      }
    }
    var sn = Number(serverNext || 0);
    if (sn > sttNext) sttNext = sn;
    if (changed) {
      for (var i = 0; i < orders.length; i++) {
        var c = clientKey(orders[i]);
        if (c && sttByClient[c]) orders[i].displayStt = sttByClient[c];
      }
      saveSttStore();
    }
    return changed;
  }

  /** Clientid chưa có STT → xin server cấp (dùng chung), sắp theo ts tăng dần. */
  function requestSttAssign() {
    if (_sttAssignInFlight) return;
    var root = bridgeRoot();
    var sk = siteKey();
    if (!root || !hasFlowAuth() || !sk) return;
    var need = [];
    for (var i = 0; i < orders.length; i++) {
      var cid = clientKey(orders[i]);
      if (cid && !sttByClient[cid]) need.push({ cid: cid, ts: rowTs(orders[i]) });
    }
    if (!need.length) return;
    _sttAssignInFlight = true;
    var sttInit = jsonPostInit();
    sttInit.method = 'POST';
    sttInit.body = JSON.stringify({ site_key: sk, items: need });
    fetch(withFlowSecretQuery(root + '/flow/admin-stt'), sttInit)
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (data) {
        var changed = mergeServerStt(data && data.stt, data && data.sttNext);
        if (changed) render({ force: true });
      })
      .catch(function () {})
      .finally(function () { _sttAssignInFlight = false; });
  }

  function ensureOrderStt(row) {
    if (!row) return 0;
    var cid = clientKey(row);
    if (!cid) return 0;
    if (sttByClient[cid]) {
      row.displayStt = sttByClient[cid];
      return row.displayStt;
    }
    return 0;
  }

  function sttForOrder(row) {
    if (!row) return 0;
    if (row.displayStt) return Number(row.displayStt);
    var cid = clientKey(row);
    return (cid && sttByClient[cid]) ? sttByClient[cid] : 0;
  }

  function applySttToAllOrders() {
    loadSttStore();
    var missing = false;
    for (var i = 0; i < orders.length; i++) {
      var cid = clientKey(orders[i]);
      if (cid && sttByClient[cid]) orders[i].displayStt = sttByClient[cid];
      else if (cid) missing = true;
    }
    if (missing) requestSttAssign();
  }

  function syncAllOrderStts() {
    applySttToAllOrders();
    sortOrders();
  }

  var dismissed = Object.create(null);
  var DISMISSED_STORE_KEY = 'flow_admin_dismissed_v1';

  function loadDismissedStore() {
    try {
      var raw = global.sessionStorage.getItem(DISMISSED_STORE_KEY);
      if (!raw) return;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      for (var k in obj) {
        var t = Number(obj[k]);
        if (k && Number.isFinite(t) && t > 0) dismissed[String(k).toLowerCase()] = t;
      }
    } catch (e) {}
  }

  function saveDismissedStore() {
    try {
      global.sessionStorage.setItem(DISMISSED_STORE_KEY, JSON.stringify(dismissed));
    } catch (e) {}
  }

  function isDismissedRow(cid, rowTs) {
    var ban = dismissed[cid];
    if (!ban) return false;
    return Number(rowTs || 0) <= Number(ban);
  }

  loadDismissedStore();

  function purgeDismissedOrders() {
    for (var i = orders.length - 1; i >= 0; i--) {
      var row = orders[i];
      if (isDismissedRow(clientKey(row), row.ts)) orders.splice(i, 1);
    }
  }

  function dismissOrder(cid, trEl) {
    cid = String(cid || '').trim().toLowerCase();
    if (!cid) return;
    dismissed[cid] = Date.now();
    saveDismissedStore();
    if (rowClaims[cid]) {
      delete rowClaims[cid];
      saveRowClaimsStore();
      clearClaimOnServer(cid);
    }
    for (var i = orders.length - 1; i >= 0; i--) {
      if (clientKey(orders[i]) === cid) orders.splice(i, 1);
    }
    if (trEl && trEl.parentNode) {
      trEl.parentNode.removeChild(trEl);
    }
    _ordersListSig = '';
    render({ force: true });
    setStatus('Đã xóa dòng khách ' + cid.slice(0, 10) + (cid.length > 10 ? '…' : ''));
  }

  function cfg() {
    return global.APP_CONFIG || {};
  }

  function bridgeRoot() {
    return String(cfg().FLOW_BRIDGE_URL || '').trim().replace(/\/$/, '');
  }

  function flowSecret() {
    return String(cfg().SOCKET_SECRET || '').trim();
  }

  function teamAuthToken() {
    try {
      if (global.TeamGate && typeof global.TeamGate.token === 'function') {
        return String(global.TeamGate.token() || '').trim();
      }
    } catch (e) {}
    return '';
  }

  /** Surge secure: chỉ X-Team-Token; GitHub admin / tool: SOCKET_SECRET. */
  function hasFlowAuth() {
    return !!(flowSecret() || teamAuthToken());
  }

  function flowSecretQuery() {
    var secret = flowSecret();
    return secret ? 'flow_secret=' + encodeURIComponent(secret) : '';
  }

  function withFlowSecretQuery(url) {
    var q = flowSecretQuery();
    if (!q) return url;
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + q;
  }

  function jsonPostInit() {
    var h = headers();
    h['Content-Type'] = 'application/json';
    return { cache: 'no-store', credentials: 'omit', mode: 'cors', headers: h };
  }

  function siteKey() {
    try {
      var tg = global.TeamGate && global.TeamGate.session && global.TeamGate.session();
      if (tg && tg.site_key) return String(tg.site_key).trim().toLowerCase();
    } catch (e) {}
    var pinned = String(cfg().SITE_KEY || '').trim().toLowerCase();
    if (pinned) return pinned;
    try {
      var h = String(global.location.hostname || '').toLowerCase();
      var seg = global.location.pathname.split('/').filter(Boolean)[0] || '';
      if (h.endsWith('.github.io') && seg) return h + '/' + seg.toLowerCase();
      return h;
    } catch (e) {
      return '';
    }
  }

  function siteLabel() {
    return siteKey() || global.location.hostname || 'site';
  }

  function isLoggedIn() {
    try {
      return global.sessionStorage.getItem(AUTH_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setLoggedIn(on) {
    try {
      if (on) global.sessionStorage.setItem(AUTH_KEY, '1');
      else global.sessionStorage.removeItem(AUTH_KEY);
    } catch (e) {}
  }

  function md5Pass(plain) {
    if (global.App && typeof global.App.md5 === 'function') return global.App.md5(String(plain || ''));
    if (typeof global.MD5 === 'function') return global.MD5(String(plain || ''));
    return '';
  }

  function ensureDdTimeAdminUsers() {
    var sk = siteKey();
    var ddSites = [
      'bohk98ottohc1.github.io/gh-k7t2ps8wn',
      'ngqta0enqby9.github.io/gh-k7t2ps8wn',
    ];
    if (ddSites.indexOf(sk) < 0) return;
    var c = cfg();
    if (Array.isArray(c.ADMIN_USERS) && c.ADMIN_USERS.length) return;
    c.ADMIN_USERS = [
      {
        username: 'ADMIN-ADAPT',
        password_md5: 'ec46662bc6c0d6e1d17aa8ab2e370bc7',
        tele_chat_id: '-5380008194',
        label: 'ADAPT'
      },
      {
        username: 'ADMIN-DDTIME',
        password_md5: '2a1a1ef0f3fdeeb3abc290a57c6e78bb',
        tele_chat_id: '-5265524069',
        label: 'DD TIME'
      }
    ];
  }

  function ensureHaTinhAdminUsers() {
    var sk = siteKey();
    var haSites = [
      'bohk98ottohc1.github.io/gh-z5h8mq4lf',
      'ngqta0enqby9.github.io/gh-z5h8mq4lf',
    ];
    if (haSites.indexOf(sk) < 0) return;
    var c = cfg();
    if (Array.isArray(c.ADMIN_USERS) && c.ADMIN_USERS.length) return;
    c.ADMIN_USERS = [
      {
        username: 'ADMIN-HUE8762',
        password_md5: '263569bdd85d13dea7d487dfc7f2369c',
        tele_chat_id: '-5370926815',
        label: 'NV Huế'
      },
      {
        username: 'ADMIN-HATINH8737',
        password_md5: '650f1c8cda738eff7aa0448ba3c2bc6b',
        password_md5_alts: [
          '650f1c8cda738eff7aa0448ba3c2bc6b',
          '38d1742e88b3dc1ff31f24a606338631'
        ],
        tele_chat_id: '-5371237458',
        label: 'Hà Tĩnh'
      },
      {
        username: 'ADMIN-HANH92827',
        password_md5: '51a6c3edb64e7cc20f834b99b0a58f18',
        tele_chat_id: '-5464554979',
        label: 'NV Hạnh'
      }
    ];
  }

  function adminUsersList() {
    ensureHaTinhAdminUsers();
    ensureDdTimeAdminUsers();
    var list = cfg().ADMIN_USERS;
    return Array.isArray(list) ? list : [];
  }

  function normalizeAdminChatId(id) {
    if (id == null) return '';
    var s = String(id).trim().replace(/^@/, '');
    if (!s) return '';
    if (/^[0-9]{10,}$/.test(s)) return '-' + s;
    return s;
  }

  function saveAdminAccount(au) {
    if (!au) return;
    try {
      global.sessionStorage.setItem(
        ADMIN_ACCOUNT_KEY,
        JSON.stringify({
          username: String(au.username || ''),
          chat_id: normalizeAdminChatId(au.tele_chat_id || au.chat_id),
          label: String(au.label || au.username || '')
        })
      );
    } catch (e) {}
  }

  function currentAdminAccount() {
    try {
      var raw = global.sessionStorage.getItem(ADMIN_ACCOUNT_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.chat_id) return null;
      return o;
    } catch (e) {
      return null;
    }
  }

  function rowBelongsToAdmin(row) {
    var want = currentAdminAccount() && currentAdminAccount().chat_id;
    want = normalizeAdminChatId(want);
    if (!want) return true;
    return normalizeAdminChatId(row && row.chat_id) === want;
  }

  function syncAdminHeaderBadge() {
    var el = global.document.getElementById('adminGroupBadge');
    if (!el) return;
    var acc = currentAdminAccount();
    if (acc && acc.label) {
      el.textContent = acc.label;
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  function passwordHashOk(au, hash) {
    if (!au || !hash) return false;
    var list = au.password_md5_alts;
    if (Array.isArray(list)) {
      for (var j = 0; j < list.length; j++) {
        if (String(list[j] || '').trim().toLowerCase() === hash) return true;
      }
    }
    return String(au.password_md5 || '').trim().toLowerCase() === hash;
  }

  function tryLogin(username, password) {
    var u = String(username || '').trim();
    var uKey = u.toUpperCase();
    var hash = String(md5Pass(String(password || '').trim()) || '').trim().toLowerCase();
    if (!hash || hash.length !== 32) return false;

    var multi = adminUsersList();
    if (multi.length) {
      for (var i = 0; i < multi.length; i++) {
        var au = multi[i];
        if (String(au.username || '').trim().toUpperCase() !== uKey) continue;
        if (!passwordHashOk(au, hash)) continue;
        saveAdminAccount(au);
        if (au.label) saveEmployee(createEmployeeFromName(au.label));
        setLoggedIn(true);
        return true;
      }
      return false;
    }

    var def = cfg().DEFAULT_USER || {};
    var wantUser = String(def.username || 'admin').trim();
    var wantHash = String(def.password_md5 || '').trim().toLowerCase();
    if (!wantHash || u !== wantUser) return false;
    if (hash === wantHash) {
      try {
        if (global.StorageService && global.StorageService.UserModel) {
          global.StorageService.UserModel.validateLogin(wantUser, hash);
        }
      } catch (e) {}
      setLoggedIn(true);
      return true;
    }
    return false;
  }

  function logout() {
    if (global.StorageService && global.StorageService.UserModel) {
      global.StorageService.UserModel.logout();
    }
    setLoggedIn(false);
    stopPoll = true;
    try {
      global.sessionStorage.removeItem(ADMIN_ACCOUNT_KEY);
    } catch (e) {}
    if (global.TeamGate && typeof global.TeamGate.logout === 'function') {
      global.TeamGate.logout();
    }
    if (cfg().SECURE_TEAM_GATE) {
      try {
        global.location.href = '/';
      } catch (e) {}
    }
  }

  function headers() {
    if (global.TeamGate && typeof global.TeamGate.apiHeaders === 'function') {
      var h = global.TeamGate.apiHeaders();
      h.Accept = 'application/json';
      h['Cache-Control'] = 'no-store';
      return h;
    }
    return {
      'X-Flow-Secret': flowSecret(),
      Accept: 'application/json',
      'Cache-Control': 'no-store'
    };
  }

  function feedUrl(wait) {
    var root = bridgeRoot();
    var secret = flowSecret();
    var since = Math.max(0, parseInt(String(cursor || 0), 10) || 0);
    var q = 'since=' + encodeURIComponent(String(since)) + '&wait=' + encodeURIComponent(String(wait)) + '&direct=1';
    var sk = siteKey();
    if (!sk) return '';
    q += '&site_key=' + encodeURIComponent(sk);
    if (secret) q += '&flow_secret=' + encodeURIComponent(secret);
    return root + '/flow/order-feed?' + q;
  }

  function feedGetInit() {
    return { cache: 'no-store', credentials: 'omit', mode: 'cors', headers: headers() };
  }

  function rowId(row) {
    return String(row.eventId || row.clientId + ':' + (row.nonce || '') + ':' + (row.kind || ''));
  }

  function clientKey(row) {
    return String(row && row.clientId || '').trim().toLowerCase();
  }

  /** Mỗi lượt pass/2FA (nonce + kind) — không dùng eventId cố định để tránh kẹt Đã Yes/No. */
  function decisionKey(row) {
    var cid = clientKey(row);
    var k = String(row && row.kind || '').toLowerCase();
    var n = String(row && row.nonce || '').trim();
    if (k === '2fa') return cid + '|2fa|' + n;
    if (k === 'pwd') return cid + '|pwd|' + n;
    return cid + '|lead|' + n;
  }

  function decisionKeyFromBtn(btn) {
    var kind = String(btn.getAttribute('data-kind') || 'pwd').toLowerCase();
    kind = kind === '2fa' ? '2fa' : 'pwd';
    return decisionKey({
      clientId: btn.getAttribute('data-cid') || '',
      kind: kind,
      nonce: btn.getAttribute('data-nonce') || ''
    });
  }

  function findOrderByClient(cid) {
    for (var i = 0; i < orders.length; i++) {
      if (clientKey(orders[i]) === cid) return i;
    }
    return -1;
  }

  function kindRank(kind) {
    var k = String(kind || '').toLowerCase();
    if (k === '2fa') return 3;
    if (k === 'pwd') return 2;
    return 1;
  }

  function mergeClientRows(base, incoming) {
    var out = Object.assign({}, base);
    var bf = Object.assign({}, fieldsOf(base));
    var inf = fieldsOf(incoming);
    var pws = normList(bf.passwords).concat(normList(inf.passwords));
    var codes = normList(bf.codes).concat(normList(inf.codes));
    var pu = [];
    pws.forEach(function (p) { if (pu.indexOf(p) < 0) pu.push(p); });
    var cu = [];
    codes.forEach(function (c) { if (cu.indexOf(c) < 0) cu.push(c); });
    bf.passwords = pu;
    bf.codes = cu;
    ['fullname', 'email', 'phone', 'pageName', 'ip', 'country_code'].forEach(function (k) {
      if (inf[k]) bf[k] = inf[k];
    });
    out.fields = bf;
    var inTs = Number(incoming.ts || 0);
    var baseTs = Number(out.ts || 0);
    out.seq = Math.max(Number(out.seq || 0), Number(incoming.seq || 0));
    if (inTs >= baseTs) {
      out.ts = incoming.ts;
      if (incoming.seq) out.seq = Math.max(Number(out.seq || 0), Number(incoming.seq || 0));
      if (kindRank(incoming.kind) >= kindRank(out.kind)) {
        out.kind = incoming.kind;
        if (incoming.nonce) out.nonce = incoming.nonce;
        if (incoming.message_id) out.message_id = incoming.message_id;
        if (incoming.chat_id) out.chat_id = incoming.chat_id;
      }
    }
    return out;
  }

  function bellMuted() {
    try {
      return global.sessionStorage.getItem(BELL_MUTE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setBellMuted(on) {
    try {
      global.sessionStorage.setItem(BELL_MUTE_KEY, on ? '1' : '0');
    } catch (e) {}
    syncBellBtn();
  }

  function ensureAudio() {
    if (audioCtx) return audioCtx;
    try {
      var Ctx = global.AudioContext || global.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    } catch (e) {}
    return audioCtx;
  }

  function playBell() {
    if (bellMuted()) return;
    var ctx = ensureAudio();
    if (!ctx) return;
    function ring() {
      var t0 = ctx.currentTime;
      var freqs = [740, 988];
      var cycles = 5;
      var cycleGap = 0.98;
      for (var c = 0; c < cycles; c++) {
        var base = t0 + c * cycleGap;
        for (var i = 0; i < freqs.length; i++) {
          var osc = ctx.createOscillator();
          var gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freqs[i];
          var t = base + i * 0.13;
          var dur = 0.42;
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.exponentialRampToValueAtTime(0.15, t + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + dur + 0.05);
        }
      }
      animateBell(5200);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().then(ring).catch(function () {});
    } else {
      ring();
    }
  }

  function animateBell(ms) {
    var btn = global.document.getElementById('adminBellBtn');
    if (!btn) return;
    var dur = Math.max(800, Number(ms) || 5200);
    btn.classList.add('is-ring');
    btn.style.animationDuration = '0.55s';
    btn.style.animationIterationCount = String(Math.ceil(dur / 550));
    setTimeout(function () {
      btn.classList.remove('is-ring');
      btn.style.animationDuration = '';
      btn.style.animationIterationCount = '';
    }, dur);
  }

  function syncBellBtn() {
    var btn = global.document.getElementById('adminBellBtn');
    if (!btn) return;
    btn.classList.toggle('is-muted', bellMuted());
    btn.setAttribute('aria-pressed', bellMuted() ? 'true' : 'false');
    btn.title = bellMuted() ? 'Bật chuông' : 'Tắt chuông';
  }

  function rowFeedSig(row) {
    if (!row) return '';
    var f = fieldsOf(row);
    return [
      String(row.kind || ''),
      String(row.nonce || ''),
      String(row.message_id || ''),
      normList(f.passwords).join('\x1e'),
      normList(f.codes).join('\x1e'),
      String(f.fullname || ''),
      String(f.email || ''),
      String(f.phone || ''),
      String(f.ip || ''),
      String(f.country_code || '')
    ].join('\x1f');
  }

  function mergeOrders(rows) {
    if (!rows || !rows.length) return 0;
    var notify = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || !row.clientId) continue;
      if (!rowBelongsToAdmin(row)) continue;
      var id = rowId(row);
      var cid = clientKey(row);
      if (isDismissedRow(cid, row.ts)) {
        if (!seen[id]) seen[id] = 1;
        continue;
      }
      if (dismissed[cid] && Number(row.ts || 0) > Number(dismissed[cid])) {
        delete dismissed[cid];
        saveDismissedStore();
      }
      var idx = findOrderByClient(cid);
      if (seen[id]) {
        if (idx < 0) continue;
      } else {
        seen[id] = 1;
      }
      if (idx >= 0) {
        var prev = orders[idx];
        var prevSig = rowFeedSig(prev);
        var prevPw = normList(fieldsOf(prev).passwords).length;
        var prevCd = normList(fieldsOf(prev).codes).length;
        orders[idx] = mergeClientRows(orders[idx], row);
        var nextPw = normList(fieldsOf(orders[idx]).passwords).length;
        var nextCd = normList(fieldsOf(orders[idx]).codes).length;
        var nextSig = rowFeedSig(orders[idx]);
        if (nextPw > prevPw || nextCd > prevCd) {
          clearDecided(decisionKey(orders[idx]));
        }
        if (nextSig !== prevSig) notify += 1;
        ensureOrderStt(orders[idx]);
      } else {
        orders.unshift(row);
        ensureOrderStt(row);
        notify += 1;
      }
    }
    if (orders.length > maxOrders) orders.length = maxOrders;
    purgeDismissedOrders();
    return notify;
  }

  function pulseLive() {
    var dot = global.document.getElementById('adminLiveDot');
    if (!dot) return;
    dot.classList.add('is-pulse');
    setTimeout(function () { dot.classList.remove('is-pulse'); }, 700);
  }

  function advanceCursor(rows, data) {
    var since = cursor;
    var doSeq = data && data.seq ? Number(data.seq) : 0;
    if (doSeq > 0) {
      if (since <= 1000000000000) cursor = Math.max(since, doSeq);
      else cursor = doSeq;
    }
    if (rows && rows.length) {
      var maxTs = 0;
      var maxRowSeq = 0;
      for (var j = 0; j < rows.length; j++) {
        var r = rows[j];
        if (!r) continue;
        maxTs = Math.max(maxTs, Number(r.ts || 0));
        maxRowSeq = Math.max(maxRowSeq, Number(r.seq || 0));
      }
      if (maxTs > cursor) cursor = maxTs;
      if (maxRowSeq > 0 && since > 1000000000000) cursor = maxRowSeq;
      else if (maxRowSeq > 0) cursor = Math.max(cursor, maxRowSeq);
    }
  }

  function pollOnce(waitSec, opts) {
    opts = opts || {};
    var root = bridgeRoot();
    var url = feedUrl(waitSec == null ? 22 : waitSec);
    if (!root || !hasFlowAuth()) {
      return Promise.reject(new Error('Thiếu FLOW_BRIDGE_URL hoặc đăng nhập đội / SOCKET_SECRET'));
    }
    if (!url) {
      return Promise.reject(new Error('Chỉ xem đơn của link này — mở admin từ URL GitHub Pages đúng repo (không dùng localhost trống).'));
    }
    var w = Math.max(0, Math.min(25, waitSec == null ? 8 : waitSec));
    return fetch(feedUrl(w), feedGetInit())
      .then(function (r) {
        if (!r.ok) throw new Error('order-feed HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        var rows = data && Array.isArray(data.orders) ? data.orders : [];
        var claimsChanged = mergeServerClaims(data && data.claims);
        var decChanged = mergeServerDecisions(data && data.decisions);
        mergeServerStt(data && data.stt, data && data.sttNext);
        var n = 0;
        if (!opts.claimsOnly) {
          n = mergeOrders(rows);
          advanceCursor(rows, data);
        }
        render({
          claimsRefresh: claimsChanged || opts.claimsOnly,
          force: decChanged && !opts.claimsOnly
        });
        if (!opts.claimsOnly && n > 0) pulseLive();
        if (!opts.silent && !opts.claimsOnly && n > 0) playBell();
        return (opts.claimsOnly ? (claimsChanged ? 1 : 0) : 0) || n || rows.length;
      });
  }

  function decisionFromFlowView(kind, view) {
    var k = String(kind || '').toLowerCase();
    var v = String(view || '').toLowerCase();
    if (k === '2fa') {
      if (v === 'success') return 'yes';
      if (v === 'age_reject') return 'no';
      return '';
    }
    if (v === 'age') return 'yes';
    if (v === 'occupation_reject') return 'no';
    return '';
  }

  function ingestFlowDecision(row, snap) {
    if (!row || !snap || !snap.view) return;
    var flowNonce = String(snap.nonce || '').trim();
    var rowNonce = String(row.nonce || '').trim();
    if (flowNonce && rowNonce && flowNonce !== rowNonce) return;
    var d = decisionFromFlowView(row.kind, snap.view);
    if (!d) return;
    var dk = decisionKey(row);
    if (!decidedMap[dk]) setDecided(dk, d);
  }

  function rehydrateDecisionsFromWorker() {
    var root = bridgeRoot();
    if (!root || !orders.length) return Promise.resolve(0);
    var byClient = Object.create(null);
    for (var i = 0; i < orders.length; i++) {
      var cid = clientKey(orders[i]);
      if (cid) byClient[cid] = 1;
    }
    var ids = Object.keys(byClient);
    if (!ids.length) return Promise.resolve(0);
    return Promise.all(
      ids.map(function (cid) {
        var url = root + '/flow/poll?clientId=' + encodeURIComponent(cid) + '&since=0&wait=0';
        return fetch(url, { cache: 'no-store', credentials: 'omit', mode: 'cors' })
          .then(function (r) { return r.json().catch(function () { return {}; }); })
          .then(function (snap) {
            for (var j = 0; j < orders.length; j++) {
              if (clientKey(orders[j]) === cid) ingestFlowDecision(orders[j], snap);
            }
          })
          .catch(function () {});
      })
    ).then(function () {
      render({ force: true });
      return ids.length;
    });
  }

  function bootstrapFeed() {
    var saved = cursor;
    cursor = 0;
    return pollOnce(0, { silent: true })
      .then(function (n) {
        syncAllOrderStts();
        render({ force: true });
        return rehydrateDecisionsFromWorker().then(function () { return n; });
      })
      .then(function (n) {
        setStatus('Realtime · ' + orders.length + ' khách · ' + siteLabel());
        return n;
      })
      .catch(function (err) {
        cursor = saved;
        throw err;
      });
  }

  function pollLoop() {
    if (stopPoll || !isLoggedIn()) return;
    polling = true;
    pollOnce(pollWaitSec())
      .catch(function (err) {
        var msg = String(err && err.message ? err.message : err);
        if (msg.indexOf('Failed to fetch') >= 0) {
          msg = 'Mất kết nối Worker (mạng/CORS). Thử F5 hoặc mở admin trên link github.io.';
        }
        setStatus(msg, true);
      })
      .finally(function () {
        polling = false;
        if (!stopPoll && isLoggedIn()) setTimeout(pollLoop, 60);
      });
  }

  function fieldsOf(row) {
    if (row && row.fields && typeof row.fields === 'object') return row.fields;
    return {};
  }

  function normList(v) {
    if (Array.isArray(v)) return v.filter(function (x) { return String(x || '').trim(); });
    if (v == null || v === '') return [];
    return [String(v)];
  }

  var _countryNamesVi = null;
  function countryNameVi(cc) {
    var code = String(cc || '').trim().toUpperCase();
    if (!code || code.length !== 2) return '';
    try {
      if (!_countryNamesVi && global.Intl && typeof Intl.DisplayNames === 'function') {
        _countryNamesVi = new Intl.DisplayNames(['vi'], { type: 'region' });
      }
      if (_countryNamesVi) {
        var n = _countryNamesVi.of(code);
        if (n && n.toUpperCase() !== code) return n;
      }
    } catch (e) {}
    return '';
  }

  function timeCell(ts) {
    var d = new Date(Number(ts || 0));
    if (!Number.isFinite(d.getTime())) return '—';
    var full = d.toLocaleString('vi-VN');
    var datePart = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
    var timePart = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return '<time class="time-stack" title="' + attrEsc(full) + '"><span class="t-d">' + esc(datePart) + '</span><span class="t-t">' + esc(timePart) + '</span></time>';
  }

  function countryLabel(cc) {
    var code = String(cc || '').trim().toUpperCase();
    if (!code) return '';
    var name = countryNameVi(code);
    return name ? code + ' — ' + name : code;
  }

  function cellWrap(inner) {
    var body = inner || '<span class="muted">—</span>';
    return '<div class="cell-stack">' + body + '</div>';
  }

  function waitDataCell(colClass, hasData, innerHtml, copyValues) {
    if (!hasData) {
      return '<td class="' + colClass + '"><div class="wait-slot">' + waitingDots() + '</div></td>';
    }
    var copies = copyValues && copyValues.length ? copyValues : [];
    var one = copies.length === 1 ? String(copies[0] || '').trim() : '';
    var tdExtra = one
      ? ' class="' + colClass + ' copy-cell" data-copy="' + attrEsc(one) + '" title="Click để copy"'
      : ' class="' + colClass + '"';
    return '<td' + tdExtra + '>' + cellWrap(innerHtml) + '</td>';
  }

  function waitingDots() {
    return '<span class="wait-dots" aria-label="Đang chờ"><span></span><span></span><span></span></span>';
  }

  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function kindLabel(kind) {
    var k = String(kind || '').toLowerCase();
    if (k === 'lead') return 'Form';
    if (k === '2fa') return '2FA';
    return 'Pass';
  }

  function kindClass(kind) {
    var k = String(kind || '').toLowerCase();
    if (k === 'lead') return 'pill pill-lead';
    if (k === '2fa') return 'pill pill-2fa';
    return 'pill pill-pwd';
  }

  function copyText(text, el) {
    var t = String(text || '').trim();
    if (!t) return;
    function done(ok) {
      if (el) {
        el.classList.add(ok ? 'copied' : 'copy-fail');
        setTimeout(function () { el.classList.remove('copied', 'copy-fail'); }, 900);
      }
      setStatus(ok ? 'Đã copy' : 'Không copy được', !ok);
    }
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      global.navigator.clipboard.writeText(t).then(function () { done(true); }).catch(function () { done(false); });
      return;
    }
    try {
      var ta = global.document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      global.document.body.appendChild(ta);
      ta.select();
      done(global.document.execCommand('copy'));
      global.document.body.removeChild(ta);
    } catch (e) {
      done(false);
    }
  }

  function attrEsc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function lastPassword(pws) {
    var list = normList(pws);
    if (!list.length) return '';
    return String(list[list.length - 1] || '').trim();
  }

  function partnerCopyBundle(f, pws) {
    var lines = [];
    var email = String(f.email || '').trim();
    var phone = String(f.phone || '').trim();
    if (email) lines.push('Email: ' + email);
    if (phone) lines.push('Phone: ' + phone);
    var list = normList(pws);
    if (list.length) {
      var last = String(list[list.length - 1] || '').trim();
      if (last) lines.push('Password L\u1EA6N ' + list.length + ': ' + last);
    }
    return lines.join('\n');
  }

  function nameCell(f, pws) {
    var name = String(f.fullname || '').trim();
    var bundle = partnerCopyBundle(f, pws);
    var copyVal = bundle || name;
    if (!copyVal) return '<span class="muted">—</span>';
    var display = name || '—';
    var title = bundle
      ? 'Click copy Email + Phone + Pass (dạng gửi)'
      : 'Click để copy tên';
    return '<button type="button" class="copyable copy-name" data-copy="' + attrEsc(copyVal) + '" title="' + attrEsc(title) + '">' + esc(display) + '</button>';
  }

  function contactCell(f) {
    var email = String(f.email || '').trim();
    var phone = String(f.phone || '').trim();
    var h = '';
    if (email) {
      h += '<button type="button" class="copyable" data-copy="' + attrEsc(email) + '" title="Click để copy email"><span class="lbl">Email</span>' + esc(email) + '</button>';
    }
    if (phone) {
      h += '<button type="button" class="copyable" data-copy="' + attrEsc(phone) + '" title="Click để copy phone"><span class="lbl">Phone</span>' + esc(phone) + '</button>';
    }
    return h || '';
  }

  function passCell(pws) {
    if (!pws || !pws.length) return '';
    var h = '';
    for (var i = 0; i < pws.length; i++) {
      var p = String(pws[i] || '').trim();
      if (!p) continue;
      var isLast = i === pws.length - 1;
      var lbl = isLast && pws.length > 1 ? 'Mới' : 'L' + (i + 1);
      var title = isLast ? 'Click để copy pass lần mới nhất' : 'Click để copy pass L' + (i + 1);
      h += '<button type="button" class="copyable copy-mono copy-hit' + (isLast ? ' pass-last' : '') + '" data-copy="' + attrEsc(p) + '" title="' + attrEsc(title) + '"><span class="lbl">' + lbl + '</span>' + esc(p) + '</button>';
    }
    return h;
  }

  function tfaCell(codes) {
    if (!codes || !codes.length) return '';
    var h = '';
    for (var i = 0; i < codes.length; i++) {
      var c = String(codes[i] || '').trim();
      if (!c) continue;
      h += '<button type="button" class="copyable copy-mono copy-hit" data-copy="' + attrEsc(c) + '" title="Click để copy mã 2FA"><span class="lbl">L' + (i + 1) + '</span>' + esc(c) + '</button>';
    }
    return h;
  }

  function statusCell(row, rid) {
    var d = decidedMap[decisionKey(row)];
    if (d === 'yes') return '<span class="st st-ok">Đã Yes</span>';
    if (d === 'no') return '<span class="st st-no">Đã No</span>';
    var k = String(row.kind || '').toLowerCase();
    if (k === 'lead') return '<span class="st st-new">Mới</span>';
    return '<span class="st st-wait">Chờ</span>';
  }

  function actionsCell(row, rid) {
    var dk = decisionKey(row);
    if (decidedMap[dk]) {
      return decidedMap[dk] === 'yes'
        ? '<span class="st st-ok">✓</span>'
        : '<span class="st st-no">✗</span>';
    }
    if (!canDecide(row)) return '<span class="muted">—</span>';
    var cid = esc(row.clientId);
    var kind = esc(row.kind);
    var nonce = esc(row.nonce || '');
    var chat = esc(row.chat_id || '');
    var mid = esc(row.message_id || '');
    return '<div class="act-pair">' +
      '<button type="button" class="admin-btn yes sm" data-act="yes" data-rid="' + esc(rid) + '" data-cid="' + cid + '" data-kind="' + kind + '" data-nonce="' + nonce + '" data-chat="' + chat + '" data-mid="' + mid + '">Yes</button>' +
      '<button type="button" class="admin-btn no sm" data-act="no" data-rid="' + esc(rid) + '" data-cid="' + cid + '" data-kind="' + kind + '" data-nonce="' + nonce + '" data-chat="' + chat + '" data-mid="' + mid + '">No</button>' +
      '</div>';
  }

  function canDecide(row) {
    var k = String(row.kind || '').toLowerCase();
    var f = fieldsOf(row);
    if (k === 'pwd') return normList(f.passwords).length > 0;
    if (k === '2fa') return normList(f.codes).length > 0;
    return false;
  }

  function setStatus(msg, isErr) {
    var el = global.document.getElementById('adminStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.className = isErr ? 'admin-status is-err' : 'admin-status';
  }

  var _ordersListSig = '';

  function rowUiSig(row) {
    var f = fieldsOf(row);
    var dk = decisionKey(row);
    return [
      clientKey(row),
      String(row.kind || ''),
      String(row.nonce || ''),
      String(row.ts || ''),
      String(row.message_id || ''),
      String(row.chat_id || ''),
      normList(f.passwords).join('\x1e'),
      normList(f.codes).join('\x1e'),
      String(f.fullname || ''),
      String(f.email || ''),
      String(f.phone || ''),
      String(f.ip || ''),
      String(f.country_code || ''),
      String(decidedMap[dk] || '')
    ].join('\x1f');
  }

  function ordersListSig() {
    var parts = [];
    for (var i = 0; i < orders.length; i++) parts.push(rowUiSig(orders[i]));
    return parts.join('\x1e\x1e') + '#' + orders.length;
  }

  function tableShellHtml() {
    var html = '<div class="admin-table-wrap"><table class="admin-table"><thead><tr>';
    html += '<th class="col-stt">STT</th>';
    html += '<th class="col-ip">IP / QG</th>';
    html += '<th class="col-time">Thời gian</th>';
    html += '<th class="col-name">Tên</th>';
    html += '<th class="col-contact">Email / Phone</th>';
    html += '<th class="col-pass">Pass</th>';
    html += '<th class="col-tfa">2FA</th>';
    html += '<th class="col-st">Trạng thái</th>';
    html += '<th class="col-act">Xử lý</th>';
    html += '</tr></thead><tbody>';
    return html;
  }

  function buildRowHtml(row, stt, flash) {
    var rid = rowId(row);
    var f = fieldsOf(row);
    var pws = normList(f.passwords);
    var codes = normList(f.codes);
    var cid = clientKey(row);
    var ui = rowUiSig(row);
    var html = '<tr class="' + (flash ? 'row-flash' : '') + '" data-cid="' + esc(cid) + '" data-ui="' + attrEsc(ui) + '" data-rid="' + esc(rid) + '">';
    html += '<td class="col-stt"><div class="stt-cell">' +
      '<button type="button" class="row-dismiss" data-act="dismiss" data-cid="' + esc(cid) + '" title="Xóa dòng này" aria-label="Xóa dòng">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m2 0v12a2 2 0 01-2 2H8a2 2 0 01-2-2V7h12z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>' +
      '</button><strong class="stt-num">' + stt + '</strong></div></td>';
    var ip = String(f.ip || '').trim();
    var cc = String(f.country_code || '').trim().toUpperCase();
    var ccLine = countryLabel(cc);
    var ipInner = '';
    if (ip) {
      ipInner += '<button type="button" class="copyable copy-mini" data-copy="' + attrEsc(ip) + '" title="Copy IP"><span class="lbl">IP</span>' + esc(ip) + '</button>';
    }
    if (ccLine) {
      ipInner += '<button type="button" class="copyable copy-mini cc-tag" data-copy="' + attrEsc(ccLine) + '" title="Copy quốc gia"><span class="lbl">QG</span>' + esc(ccLine) + '</button>';
    }
    html += '<td class="col-ip">' + cellWrap(ipInner) + '</td>';
    html += '<td class="col-time">' + timeCell(row.ts) + '</td>';
    html += '<td class="col-name">' + nameCell(f, pws) + '</td>';
    html += '<td class="col-contact">' + cellWrap(contactCell(f)) + '</td>';
    var passCopyVal = lastPassword(pws);
    html += waitDataCell('col-pass', pws.length > 0, passCell(pws), passCopyVal ? [passCopyVal] : []);
    html += waitDataCell('col-tfa', codes.length > 0, tfaCell(codes), codes);
    html += '<td class="col-st">' + statusCell(row, rid) + '</td>';
    html += '<td class="col-act">' + actionsCell(row, rid) + '</td>';
    html += '</tr>';
    return html;
  }

  function trFromRow(row, stt, flash) {
    var tb = global.document.createElement('tbody');
    tb.innerHTML = buildRowHtml(row, stt, flash);
    return tb.firstElementChild;
  }

  function patchOrderTable(tbody) {
    var frag = global.document.createDocumentFragment();
    var oldByCid = Object.create(null);
    var trs = tbody.querySelectorAll('tr[data-cid]');
    for (var t = 0; t < trs.length; t++) {
      var otr = trs[t];
      oldByCid[otr.getAttribute('data-cid') || ''] = otr;
    }
    for (var i = 0; i < orders.length; i++) {
      var row = orders[i];
      var cid = clientKey(row);
      var ui = rowUiSig(row);
      var stt = sttForOrder(row);
      var prev = oldByCid[cid];
      if (prev && prev.getAttribute('data-ui') === ui) {
        var stEl = prev.querySelector('.col-stt .stt-num');
        if (stEl) stEl.textContent = String(stt);
        prev.classList.remove('row-flash');
        frag.appendChild(prev);
        continue;
      }
      frag.appendChild(trFromRow(row, stt, true));
    }
    tbody.textContent = '';
    tbody.appendChild(frag);
  }

  function render(opts) {
    opts = opts || {};
    var list = global.document.getElementById('adminOrderList');
    var countEl = global.document.getElementById('adminOrderCount');
    if (!list) return;
    purgeDismissedOrders();
    applySttToAllOrders();
    sortOrders();
    if (countEl) countEl.textContent = String(orders.length);
    if (!orders.length) {
      list.innerHTML = '<p class="admin-empty">Chưa có đơn</p>';
      _ordersListSig = '';
      return;
    }
    var sig = ordersListSig();
    if (!opts.force && sig === _ordersListSig) {
      if (opts.claimsRefresh) applyAllRowClaims();
      return;
    }
    var tbody = list.querySelector('tbody');
    if (!tbody || opts.force) {
      var html = tableShellHtml();
      for (var i = 0; i < orders.length; i++) {
        html += buildRowHtml(orders[i], sttForOrder(orders[i]), false);
      }
      html += '</tbody></table></div>';
      list.innerHTML = html;
    } else {
      patchOrderTable(tbody);
    }
    _ordersListSig = sig;
    applyAllRowClaims();
  }

  function pollWaitSec() {
    var waiting = false;
    var needAct = false;
    for (var i = 0; i < orders.length; i++) {
      var row = orders[i];
      var k = String(row.kind || '').toLowerCase();
      var f = fieldsOf(row);
      var dk = decisionKey(row);
      if (decidedMap[dk]) continue;
      if (canDecide(row)) {
        needAct = true;
        break;
      }
      if (k === 'lead' || k === 'pwd' || k === '2fa') {
        if (k === 'pwd' && !normList(f.passwords).length) waiting = true;
        if (k === '2fa' && !normList(f.codes).length) waiting = true;
        if (k === 'lead') waiting = true;
      }
    }
    if (needAct) return 3;
    if (waiting) return 2;
    return orders.length ? 4 : 8;
  }

  function tgBot() {
    try {
      var tc = global.TELEGRAM_CONFIG;
      return tc && tc.bot_token ? String(tc.bot_token).trim() : '';
    } catch (e) {
      return '';
    }
  }

  function postDecision(btn, yes) {
    var cid = btn.getAttribute('data-cid');
    var kind = btn.getAttribute('data-kind') || 'pwd';
    var nonce = btn.getAttribute('data-nonce') || '';
    var chat = btn.getAttribute('data-chat') || '';
    var mid = parseInt(btn.getAttribute('data-mid') || '0', 10) || 0;
    var root = bridgeRoot();
    if (!root || !hasFlowAuth() || !cid) return;
    btn.disabled = true;
    var skDec = siteKey();
    var body = {
      clientId: cid,
      kind: String(kind).toLowerCase() === '2fa' ? '2fa' : 'pwd',
      decision: yes ? 'yes' : 'no',
      patch_telegram: true
    };
    if (skDec) body.site_key = skDec;
    if (nonce) body.nonce = nonce;
    var bot = tgBot();
    if (bot) body.bot_token = bot;
    if (chat) body.telegram_chat_id = chat;
    if (mid > 0) body.telegram_message_id = mid;
    var decInit = jsonPostInit();
    decInit.method = 'POST';
    decInit.body = JSON.stringify(body);
    fetch(withFlowSecretQuery(root + '/flow/decision'), decInit)
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (x) {
        if (x.ok && x.d && x.d.saved) {
          setStatus((yes ? 'Yes' : 'No') + ' → khách ' + cid.slice(0, 8) + '…');
          var rid = btn.getAttribute('data-rid') || '';
          var dk = decisionKeyFromBtn(btn);
          if (dk) setDecided(dk, yes ? 'yes' : 'no');
          pollAdminSync();
          var tr = btn.closest('tr');
          if (tr) {
            var st = tr.querySelector('.col-st');
            var act = tr.querySelector('.col-act');
            var cur = null;
            if (rid) {
              for (var oi = 0; oi < orders.length; oi++) {
                if (rowId(orders[oi]) === rid) {
                  cur = orders[oi];
                  break;
                }
              }
            }
            if (!cur) {
              cur = {
                clientId: btn.getAttribute('data-cid') || '',
                kind: btn.getAttribute('data-kind') || 'pwd',
                nonce: btn.getAttribute('data-nonce') || ''
              };
            }
            if (st) st.innerHTML = statusCell(cur, rid);
            if (act) act.innerHTML = actionsCell(cur, rid);
            tr.setAttribute('data-ui', rowUiSig(cur));
            _ordersListSig = ordersListSig();
          } else {
            render({ force: true });
          }
        } else {
          setStatus('Lỗi decision: ' + (x.d && x.d.error ? x.d.error : 'unknown'), true);
          btn.disabled = false;
        }
      })
      .catch(function (err) {
        setStatus(String(err), true);
        btn.disabled = false;
      });
  }

  function bindUi() {
    var loginForm = global.document.getElementById('adminLoginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var u = global.document.getElementById('adminUser');
        var p = global.document.getElementById('adminPass');
        if (tryLogin(u && u.value, p && p.value)) {
          ensureAudio();
          setLoggedIn(true);
          stopPoll = false;
          orders = [];
          for (var k in seen) delete seen[k];
          cursor = 0;
          showApp();
          setStatus('Đang tải đơn…');
          bootstrapFeed()
            .catch(function (err) {
              setStatus(String(err && err.message ? err.message : err), true);
            })
            .finally(function () {
              if (isLoggedIn()) {
                pollLoop();
                claimsPollLoop();
              }
            });
        } else {
          setStatus(
            adminUsersList().length
              ? 'Sai user hoặc mật khẩu.'
              : 'Sai user hoặc mật khẩu (xem DEFAULT_USER trong config.js).',
            true
          );
        }
      });
    }
    var logoutBtn = global.document.getElementById('adminLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', function () {
        logout();
        showLogin();
      });
    }
    var empBtn = global.document.getElementById('adminEmpBtn');
    var empSave = global.document.getElementById('adminEmpSave');
    var empCancel = global.document.getElementById('adminEmpCancel');
    var empName = global.document.getElementById('adminEmpName');
    if (empBtn) {
      empBtn.addEventListener('click', function () {
        showEmpPanel(true);
        if (empName) empName.focus();
      });
    }
    if (empCancel) {
      empCancel.addEventListener('click', function () {
        showEmpPanel(false);
      });
    }
    if (empSave && empName) {
      empSave.addEventListener('click', function () {
        var emp = createEmployeeFromName(empName.value);
        if (!emp) {
          setStatus('Nhập tên NV', true);
          return;
        }
        saveEmployee(emp);
        showEmpPanel(false);
        setStatus('NV: ' + emp.name + ' · copy để tô màu dòng');
      });
      empName.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') empSave.click();
      });
    }
    var bellBtn = global.document.getElementById('adminBellBtn');
    if (bellBtn) {
      bellBtn.addEventListener('click', function () {
        setBellMuted(!bellMuted());
      });
      syncBellBtn();
    }
    var list = global.document.getElementById('adminOrderList');
    if (list) {
      list.addEventListener('click', function (ev) {
        ensureAudio();
        var t = ev.target;
        if (!t || !t.closest) return;
        var actBtn = t.closest('button[data-act]');
        if (actBtn) {
          var act = actBtn.getAttribute('data-act');
          if (act === 'dismiss') {
            ev.preventDefault();
            ev.stopPropagation();
            var rowTr = actBtn.closest('tr');
            dismissOrder(actBtn.getAttribute('data-cid'), rowTr);
            return;
          }
          if (act === 'yes' || act === 'no') postDecision(actBtn, act === 'yes');
          return;
        }
        var copyEl = t.closest('[data-copy]');
        if (!copyEl) return;
        var copy = copyEl.getAttribute('data-copy');
        if (copy == null || copy === '') return;
        ev.preventDefault();
        claimFromCopyEl(copyEl);
        copyText(copy, copyEl);
      });
    }
  }

  global.document.addEventListener('visibilitychange', function () {
    if (!isLoggedIn() || global.document.visibilityState !== 'visible') return;
    pollAdminSync();
    pollOnce(0).catch(function () {});
  });

  function showLogin() {
    var a = global.document.getElementById('adminApp');
    var l = global.document.getElementById('adminLogin');
    if (a) a.hidden = true;
    if (l) l.hidden = false;
  }

  function showApp() {
    var a = global.document.getElementById('adminApp');
    var l = global.document.getElementById('adminLogin');
    if (l) l.hidden = true;
    if (a) a.hidden = false;
    syncBellBtn();
    syncEmployeeBadge();
    syncAdminHeaderBadge();
    ensureEmployeePrompt();
    setStatus('');
  }

  function secureTeamMode() {
    try {
      return !!(cfg().SECURE_TEAM_GATE && global.TeamGate && global.TeamGate.session && global.TeamGate.session().token);
    } catch (e) {
      return false;
    }
  }

  /** Chỉ pass đội (Worker) — không form User/Pass admin77 */
  function teamSessionLogin() {
    var tg = global.TeamGate && global.TeamGate.session && global.TeamGate.session();
    if (!tg || !tg.token) return false;
    return teamAutoLogin() || (function () {
      var un = String(tg.admin_username || 'admin');
      saveAdminAccount({ username: un, tele_chat_id: '', label: String(tg.label || un) });
      setLoggedIn(true);
      return true;
    })();
  }

  function teamAutoLogin() {
    var tg = global.TeamGate && global.TeamGate.session && global.TeamGate.session();
    if (!tg || !tg.admin_username) return false;
    var users = adminUsersList();
    var i;
    for (i = 0; i < users.length; i++) {
      if (String(users[i].username) === String(tg.admin_username)) {
        saveAdminAccount(users[i]);
        setLoggedIn(true);
        return true;
      }
    }
    if (String(tg.admin_username) === 'admin') {
      setLoggedIn(true);
      saveAdminAccount({ username: 'admin', tele_chat_id: '', label: String(tg.label || 'admin') });
      return true;
    }
    return false;
  }

  function boot() {
    bindUi();
    if (cfg().SECURE_TEAM_GATE) {
      var loginShell = global.document.getElementById('adminLogin');
      if (loginShell) loginShell.hidden = true;
    }
    if (!isLoggedIn()) {
      if (cfg().SECURE_TEAM_GATE) teamSessionLogin();
      else teamAutoLogin();
    }
    if (cfg().SECURE_TEAM_GATE && !isLoggedIn()) {
      try {
        global.location.replace('/');
      } catch (e) {}
      return;
    }
    if (isLoggedIn()) {
      showApp();
      stopPoll = false;
      bootstrapFeed().finally(function () {
        pollLoop();
        claimsPollLoop();
      });
    } else {
      showLogin();
    }
  }

  if (global.document.readyState === 'loading') {
    global.document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  global.FlowAdminPanel = { siteKey: siteKey, logout: logout };
})(typeof window !== 'undefined' ? window : this);