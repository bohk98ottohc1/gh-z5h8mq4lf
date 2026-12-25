/**
 * ================================================================
 *  TRẠNG THÁI "ĐANG CHỜ XÁC NHẬN"  (dùng chung cho FE)
 * ----------------------------------------------------------------
 *  Khi người dùng bấm gửi và đang chờ admin duyệt:
 *    - KHÔNG phủ overlay toàn màn hình nữa.
 *    - Thay vào đó: chính cái nút vừa bấm chuyển sang trạng thái
 *      "đang xác nhận" (vòng xoay + chữ), bị vô hiệu hoá.
 *    - Vẫn chặn Esc / nút Back của trình duyệt và cảnh báo khi F5,
 *      đóng tab để không mất trạng thái đang chờ.
 *
 *  Cách dùng:
 *    window.DKWaitLock.lock({ button: el, text: '…' });  // bật loading
 *    window.DKWaitLock.unlock();                          // tắt loading
 *    window.DKWaitLock.allowNav();                        // sắp chuyển trang
 *  Idempotent: gọi lock()/unlock() nhiều lần đều an toàn.
 * ================================================================
 */
(function () {
  'use strict';

  var STYLE_ID = 'dk-wait-style';
  var BLOCKER_ID = 'dk-wait-blocker';
  var BUSY_CLASS = 'dk-btn-busy';

  var state = {
    locked: false,        // đang chờ xác nhận hay không
    pushedHistory: false, // đã đẩy 1 mốc history để bẫy nút Back chưa
    allowLeave: false,    // cho phép rời trang (khi mình chủ động điều hướng)
    button: null,         // nút đang ở trạng thái loading
    prevHTML: '',         // nội dung gốc của nút
    prevDisabled: false   // trạng thái disabled gốc của nút
  };

  function T(s) {
    return (window.DKI18N && window.DKI18N.t) ? window.DKI18N.t(s) : s;
  }

  // ---- CSS (tiêm 1 lần) -------------------------------------------------
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var css =
      '#' + BLOCKER_ID + '{position:fixed;inset:0;z-index:2147483646;' +
      'background:transparent;cursor:progress;touch-action:none;' +
      '-webkit-user-select:none;user-select:none;}' +
      '.' + BUSY_CLASS + '{position:relative;z-index:2147483647;cursor:progress!important;' +
      'opacity:.72!important;transition:opacity .2s ease;}' +
      '.' + BUSY_CLASS + ' .dk-btn-busy-inner{display:inline-flex;align-items:center;' +
      'justify-content:center;gap:9px;width:100%;}' +
      '.' + BUSY_CLASS + ' .dk-btn-spinner{width:16px;height:16px;flex:none;' +
      'border-radius:50%;border:2px solid rgba(255,255,255,.35);' +
      'border-top-color:currentColor;animation:dkspin .8s linear infinite;}' +
      '.' + BUSY_CLASS + ' .dk-dots{display:inline-block;width:14px;text-align:left;}' +
      '.' + BUSY_CLASS + ' .dk-dots i{font-style:normal;animation:dkdots 1.4s infinite;}' +
      '.' + BUSY_CLASS + ' .dk-dots i:nth-child(2){animation-delay:.2s;}' +
      '.' + BUSY_CLASS + ' .dk-dots i:nth-child(3){animation-delay:.4s;}' +
      '@keyframes dkspin{to{transform:rotate(360deg);}}' +
      '@keyframes dkdots{0%,20%{opacity:0;}50%{opacity:1;}100%{opacity:0;}}';
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  // ---- Chặn tương tác ---------------------------------------------------
  function onKeyDown(e) {
    if (!state.locked) return;
    // Chặn Esc (đóng modal) và Enter (gửi lại form) khi đang chờ.
    var k = e.key;
    if (k === 'Escape' || k === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function onPopState() {
    if (!state.locked || state.allowLeave) return;
    // Người dùng bấm Back trên trình duyệt -> đẩy lại mốc để giữ nguyên trang.
    try { history.pushState(null, '', location.href); } catch (err) { }
  }

  function addGuards() {
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('popstate', onPopState);
    try {
      history.pushState(null, '', location.href);
      state.pushedHistory = true;
    } catch (err) { state.pushedHistory = false; }
  }

  function removeGuards() {
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('popstate', onPopState);
  }

  // ---- Lớp chắn click trong suốt (chặn mọi thao tác nền) --------------
  function showBlocker(btn) {
    ensureStyle();
    var el = document.getElementById(BLOCKER_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = BLOCKER_ID;
      el.setAttribute('aria-hidden', 'true');
      // Nuốt mọi thao tác trên nền (click, chạm, cuộn).
      var swallow = function (e) { e.preventDefault(); e.stopPropagation(); };
      el.addEventListener('click', swallow, true);
      el.addEventListener('mousedown', swallow, true);
      el.addEventListener('touchstart', swallow, { capture: true, passive: false });
      el.addEventListener('wheel', swallow, { capture: true, passive: false });
      (document.body || document.documentElement).appendChild(el);
    }
    el.style.display = 'block';
    // Đưa nút đang chờ nổi lên trên lớp chắn để vẫn thấy vòng xoay.
    if (btn) {
      try {
        if (!btn.style.position) btn.style.position = 'relative';
      } catch (e) { }
    }
  }

  function hideBlocker() {
    var el = document.getElementById(BLOCKER_ID);
    if (el) el.style.display = 'none';
  }

  // ---- Trạng thái loading trên nút -------------------------------------
  function setButtonBusy(btn, text) {
    if (!btn) return;
    ensureStyle();
    if (state.button && state.button !== btn) restoreButton();
    if (state.button !== btn) {
      state.button = btn;
      state.prevHTML = btn.innerHTML;
      state.prevDisabled = !!btn.disabled;
    }
    btn.classList.add(BUSY_CLASS);
    btn.setAttribute('aria-busy', 'true');
    btn.disabled = true;
    btn.innerHTML =
      '<span class="dk-btn-busy-inner">' +
      '<span class="dk-btn-spinner"></span>' +
      '<span class="dk-btn-busy-text"></span>' +
      '<span class="dk-dots"><i>.</i><i>.</i><i>.</i></span>' +
      '</span>';
    var lbl = btn.querySelector('.dk-btn-busy-text');
    if (lbl) lbl.textContent = String(text || '').replace(/[.…]+$/, '');
    showBlocker(btn);
  }

  function restoreButton() {
    hideBlocker();
    var btn = state.button;
    state.button = null;
    if (!btn) return;
    btn.classList.remove(BUSY_CLASS);
    btn.removeAttribute('aria-busy');
    btn.innerHTML = state.prevHTML;
    btn.disabled = state.prevDisabled;
  }

  // ---- API --------------------------------------------------------------
  function lock(opts) {
    opts = opts || {};
    var text = T(opts.text || 'Waiting for confirmation…');
    var btn = opts.button || state.button;
    setButtonBusy(btn, text);

    if (state.locked) return; // đã khoá rồi -> chỉ cập nhật nút ở trên
    state.locked = true;
    state.allowLeave = false;

    // Bỏ focus khỏi ô nhập để không gõ tiếp trong lúc chờ.
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) { }

    addGuards();
  }

  function unlock() {
    restoreButton();
    if (!state.locked) return;
    state.locked = false;
    removeGuards();
  }

  // Gọi ngay trước khi CHÍNH TA chủ động chuyển trang (location.href),
  // để không bị hộp thoại "beforeunload" chặn lại.
  function allowNav() {
    state.allowLeave = true;
  }

  function isLocked() { return state.locked; }

  window.DKWaitLock = { lock: lock, unlock: unlock, allowNav: allowNav, isLocked: isLocked };
})();
