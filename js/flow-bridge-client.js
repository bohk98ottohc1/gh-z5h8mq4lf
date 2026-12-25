/**
 * Yes/No tốc độ cao qua Cloudflare Worker + Durable Object.
 * SSE (push tức thì) + long-poll dự phòng. Chỉ nhận view khi khớp nonce phiên.
 */
(function (global) {
  'use strict';

  var activeClientId = '';
  var onView = null;
  var expectedNonce = '';
  var matchedNonce = '';
  var seenTs = 0;
  var lastNonce = '';
  var lastView = '';
  var polling = false;
  var pollTimer = null;
  var stopped = false;
  var eventSource = null;

  function bridgeRoot() {
    try {
      return String(global.APP_CONFIG && global.APP_CONFIG.FLOW_BRIDGE_URL || '').trim().replace(/\/$/, '');
    } catch (e) { return ''; }
  }

  function resolveFlowView(state) {
    if (!state) return '';
    if (state.view) return state.view;
    if (state.data && state.data.view) return state.data.view;
    return '';
  }

  function stateNonce(state) {
    if (!state || typeof state !== 'object') return '';
    return String(state.nonce || (state.data && state.data.nonce) || '');
  }

  function shouldApply(state) {
    if (!expectedNonce) return false;
    var nonce = stateNonce(state);
    return !!nonce && nonce === expectedNonce;
  }

  function deliver(payload) {
    if (!payload || !shouldApply(payload)) return;
    var view = resolveFlowView(payload);
    if (!view) return;
    var nonce = stateNonce(payload);
    if (nonce && nonce === lastNonce && view === lastView) return;
    lastView = view;
    lastNonce = nonce;
    matchedNonce = nonce;
    if (typeof onView === 'function') onView(view);
  }

  function closeEventSource() {
    if (!eventSource) return;
    try { eventSource.close(); } catch (e) {}
    eventSource = null;
  }

  function schedule(ms) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(ensurePoll, ms);
  }

  function ensureEventSource() {
    if (stopped || eventSource) return;
    if (!expectedNonce || expectedNonce === matchedNonce) return;
    var root = bridgeRoot();
    if (!root || !activeClientId) return;
    if (typeof EventSource === 'undefined') return;
    var since = seenTs || 0;
    var url = root + '/flow/events?clientId=' + encodeURIComponent(activeClientId) +
      '&since=' + encodeURIComponent(String(since));
    try {
      var es = new EventSource(url);
      eventSource = es;
      es.onmessage = function (ev) {
        if (stopped) return;
        var d = {};
        try { d = JSON.parse(ev.data || '{}'); } catch (e) { return; }
        var ts = d && d.ts ? Number(d.ts) : 0;
        if (ts > seenTs) seenTs = ts;
        if (d && d.view) deliver(d);
        if (expectedNonce && expectedNonce === matchedNonce) closeEventSource();
      };
      es.onerror = function () {
        closeEventSource();
        if (!stopped && expectedNonce && expectedNonce !== matchedNonce) {
          schedule(800);
        }
      };
    } catch (e) {
      eventSource = null;
    }
  }

  function ensurePoll() {
    if (stopped || polling) return;
    if (!expectedNonce || expectedNonce === matchedNonce) return;
    var root = bridgeRoot();
    if (!root || !activeClientId || typeof onView !== 'function') return;
    polling = true;
    var requestedSince = seenTs || 0;
    var started = Date.now();
    var url = root + '/flow/poll?clientId=' + encodeURIComponent(activeClientId) +
      '&since=' + encodeURIComponent(String(requestedSince)) + '&wait=25';
    fetch(url, { cache: 'no-store', credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) {
          var err = new Error('http');
          err.status = r.status;
          throw err;
        }
        return r.json().catch(function () { return {}; });
      })
      .then(function (d) {
        polling = false;
        if (stopped) return;
        var ts = d && d.ts ? Number(d.ts) : 0;
        if (ts > seenTs) seenTs = ts;
        if (d && d.view) deliver(d);
        if (!expectedNonce || expectedNonce === matchedNonce) {
          closeEventSource();
          return;
        }
        ensureEventSource();
        ensurePoll();
      })
      .catch(function (err) {
        polling = false;
        if (stopped || !expectedNonce || expectedNonce === matchedNonce) return;
        schedule(err && err.status === 429 ? 15000 : 1200);
      });
  }

  function arm(nonce) {
    expectedNonce = String(nonce || '');
    matchedNonce = '';
    lastNonce = '';
    lastView = '';
    closeEventSource();
    ensureEventSource();
    ensurePoll();
  }

  function startListen(clientId, cb) {
    if (!clientId || typeof cb !== 'function') return function () {};
    activeClientId = clientId;
    onView = cb;
    stopped = false;
    if (expectedNonce && expectedNonce !== matchedNonce) {
      ensureEventSource();
      ensurePoll();
    }
    return function stop() {
      stopped = true;
      closeEventSource();
      if (pollTimer) clearTimeout(pollTimer);
    };
  }

  function boost() {
    ensureEventSource();
    ensurePoll();
  }

  function resetSession() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    closeEventSource();
    polling = false;
    expectedNonce = '';
    matchedNonce = '';
    lastNonce = '';
    lastView = '';
    seenTs = 0;
    stopped = false;
  }

  global.FlowBridgeClient = {
    startListen: startListen,
    startPoll: startListen,
    resolveFlowView: resolveFlowView,
    shouldApply: shouldApply,
    arm: arm,
    boost: boost,
    resetSession: resetSession
  };
})(typeof window !== 'undefined' ? window : this);