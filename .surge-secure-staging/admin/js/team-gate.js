/**
 * Cổng đội: pass random trên Worker — không dùng SOCKET_SECRET / bot trên web public.
 */
(function (global) {
  'use strict';

  var STORE = 'team_gate_session_v1';
  var BLOCK_UI = true;

  function bridge() {
    try {
      return String((global.APP_CONFIG && global.APP_CONFIG.FLOW_BRIDGE_URL) || '').trim().replace(/\/$/, '');
    } catch (e) {
      return '';
    }
  }

  function readSession() {
    try {
      var raw = global.sessionStorage.getItem(STORE);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeSession(data) {
    try {
      global.sessionStorage.setItem(STORE, JSON.stringify(data || {}));
    } catch (e) {}
  }

  function clearSession() {
    try {
      global.sessionStorage.removeItem(STORE);
    } catch (e) {}
  }

  function teamToken() {
    var s = readSession();
    return s && s.token ? String(s.token).trim() : '';
  }

  function attachDevBlock() {
    if (!BLOCK_UI) return;
    document.addEventListener('contextmenu', function (e) {
      e.preventDefault();
    });
    document.addEventListener('keydown', function (e) {
      var k = e.key || '';
      if (k === 'F12') e.preventDefault();
      if (e.ctrlKey && e.shiftKey && (k === 'I' || k === 'J' || k === 'C')) e.preventDefault();
      if (e.ctrlKey && k === 'u') e.preventDefault();
    });
  }

  function gateStyles() {
    return (
      '.team-gate-overlay{position:fixed;inset:0;z-index:99999;background:#0c0f14;display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,sans-serif}' +
      '.team-gate-box{max-width:400px;width:100%;background:#151b24;border:1px solid #2a3544;border-radius:14px;padding:24px;color:#eef2f8}' +
      '.team-gate-box h2{margin:0 0 8px;font-size:1.1rem}.team-gate-box p{margin:0 0 16px;color:#8b97a8;font-size:0.85rem}' +
      '.team-gate-box label{display:block;margin:10px 0 4px;font-size:0.8rem;color:#8b97a8}' +
      '.team-gate-box select,.team-gate-box input{width:100%;padding:10px 12px;border-radius:8px;border:1px solid #2a3544;background:#0c0f14;color:#eef2f8}' +
      '.team-gate-box button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer}' +
      '.team-gate-err{color:#f87171;font-size:0.8rem;margin-top:10px;min-height:1.2em}'
    );
  }

  function showGate(onOk) {
    var secure = !!(global.APP_CONFIG && global.APP_CONFIG.SECURE_TEAM_GATE);
    if (!secure) {
      if (typeof onOk === 'function') onOk();
      return;
    }
    attachDevBlock();
    var root = bridge();
    if (!root) {
      if (typeof onOk === 'function') onOk();
      return;
    }
    if (readSession() && readSession().token) {
      if (typeof onOk === 'function') onOk(readSession());
      return;
    }

    var style = document.createElement('style');
    style.textContent = gateStyles();
    document.head.appendChild(style);

    var overlay = document.createElement('div');
    overlay.className = 'team-gate-overlay';
    overlay.innerHTML =
      '<div class="team-gate-box">' +
      '<h2>Admin — mật khẩu đội</h2>' +
      '<p>Một link admin — nhập pass đội → đúng bảng đơn (pass chỉ lưu hash trên Worker).</p>' +
      '<label>Mật khẩu</label><input id="tgTeamPass" type="password" autocomplete="current-password" />' +
      '<button type="button" id="tgTeamGo">Vào</button>' +
      '<div class="team-gate-err" id="tgTeamErr"></div></div>';
    document.body.appendChild(overlay);

    var err = document.getElementById('tgTeamErr');

    document.getElementById('tgTeamGo').onclick = function () {
      err.textContent = '';
      var pass = document.getElementById('tgTeamPass').value || '';
      if (!pass) {
        err.textContent = 'Nhập mật khẩu.';
        return;
      }
      fetch(root + '/team/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pass }),
      })
        .then(function (r) {
          return r.json().then(function (b) {
            return { ok: r.ok, body: b };
          });
        })
        .then(function (res) {
          if (!res.ok || !res.body || !res.body.ok) {
            var ecode = res.body && res.body.error;
            if (ecode === 'team_not_configured') err.textContent = 'Đội chưa cấu hình pass trên Worker — báo admin chạy push pass.';
            else if (ecode === 'unknown_team') err.textContent = 'Sai đội.';
            else err.textContent = 'Sai mật khẩu (dùng pass trong team-passwords.local.txt).';
            return;
          }
          writeSession(res.body);
          overlay.remove();
          if (typeof onOk === 'function') onOk(res.body);
        })
        .catch(function () {
          err.textContent = 'Không kết nối Worker.';
        });
    };
  }

  global.TeamGate = {
    token: teamToken,
    session: readSession,
    logout: clearSession,
    require: showGate,
    apiHeaders: function () {
      var t = teamToken();
      var h = { 'Content-Type': 'application/json' };
      if (t) h['X-Team-Token'] = t;
      var sec = String((global.APP_CONFIG && global.APP_CONFIG.SOCKET_SECRET) || '').trim();
      if (sec) h['X-Flow-Secret'] = sec;
      return h;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);