window.APP_CONFIG = {
  SOCKET_URL: 'https://x-socket.boltnew.store',
  SOCKET_SECRET: '',
  /*
   * Surge + Cloudflare Worker webhook: để trống (Yes/No qua socket).
   * Yes/No: Cloudflare Worker (setup-mot-lan.ps1).
   */
  FLOW_BRIDGE_URL: 'https://tele-flow-bridge.phongduytran1449.workers.dev',
  /** true trên bản .surge secure — bắt đăng nhập đội trước admin */
  SECURE_TEAM_GATE: true,
  /** Bản .sh khách: không gửi Telegram, chỉ Worker feed → admin web */
  WEB_NO_TELEGRAM: true,
  /** Gán lúc deploy = site_key (vd. user.github.io/ten-repo). Đơn Worker tách theo web. */
  SITE_KEY: '',
  /* Admin admin77: username + password_md5 (MD5 pass, không ghi pass thường vào đây) */
  DEFAULT_USER: {
    username: 'admin',
    password_md5: 'a41028b2e5b8eaa59b1d8c46211ee2bb'
  },
  get SITE_ID() {
    try {
      if (window && window.location && window.location.hostname) {
        return String(window.location.hostname || '').toLowerCase().trim() || 'localhost';
      }
      return 'localhost';
    } catch (e) { return 'localhost'; }
  },
  isSameSite: function (otherHostOrUrl) {
    try {
      var here = (this.SITE_ID || '').toLowerCase().trim();
      var other = String(otherHostOrUrl || '').toLowerCase().trim();
      if (!other) return true;
      if (other === here) return true;
      if (/^https?:\/\//i.test(other)) {
        try { other = new URL(other).hostname.toLowerCase().trim(); } catch (e) {}
      }
      return other === here;
    } catch (e) { return false; }
  }
};
