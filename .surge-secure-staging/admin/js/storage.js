(function (global) {
  'use strict';

  var STORAGE_KEYS = {
    ACCOUNTS: 'app_accounts',
    USERS: 'app_users',
    SETTINGS: 'app_settings',
    CACHE: 'app_cache',
    SESSION: 'app_session',
    ACCOUNTS_SEEDED: 'app_accounts_seeded_once'
  };

  function safeParse(str, fallback) {
    try {
      return str ? JSON.parse(str) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function nowISO() {
    var d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0') + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' +
      String(d.getMinutes()).padStart(2, '0') + ':' +
      String(d.getSeconds()).padStart(2, '0');
  }

  function uuidV4() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      var v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  function diffForHumans(dateStr) {
    if (!dateStr) return '';
    var then = new Date(dateStr.replace(' ', 'T'));
    if (isNaN(then.getTime())) return dateStr;
    var diffMs = Date.now() - then.getTime();
    var secs = Math.floor(diffMs / 1000);
    if (secs < 60) return secs + ' seconds ago';
    var mins = Math.floor(secs / 60);
    if (mins < 60) return mins + ' minutes ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + ' hours ago';
    var days = Math.floor(hrs / 24);
    if (days < 30) return days + ' days ago';
    return dateStr.split(' ')[0];
  }

  /* ============================================================
   *  Cache Layer (replaces CodeIgniter Cache)
   * ============================================================ */
  var Cache = {
    _readAll: function () {
      return safeParse(localStorage.getItem(STORAGE_KEYS.CACHE), {});
    },
    _writeAll: function (data) {
      localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(data));
    },
    get: function (key) {
      var all = this._readAll();
      var item = all[key];
      if (!item) return null;
      if (item.expireAt && Date.now() > item.expireAt) {
        delete all[key];
        this._writeAll(all);
        return null;
      }
      return item.value;
    },
    save: function (key, value, ttlSeconds) {
      var all = this._readAll();
      all[key] = {
        value: value,
        expireAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null
      };
      this._writeAll(all);
      return true;
    },
    delete: function (key) {
      var all = this._readAll();
      delete all[key];
      this._writeAll(all);
      return true;
    },
    deleteMatching: function (pattern) {
      var all = this._readAll();
      var regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
      var changed = false;
      for (var k in all) {
        if (all.hasOwnProperty(k) && regex.test(k)) {
          delete all[k];
          changed = true;
        }
      }
      if (changed) this._writeAll(all);
      return changed;
    },
    clear: function () {
      localStorage.removeItem(STORAGE_KEYS.CACHE);
    }
  };

  /* ============================================================
   *  Session Layer (replaces CodeIgniter Session)
   * ============================================================ */
  var Session = {
    _read: function () {
      return safeParse(sessionStorage.getItem(STORAGE_KEYS.SESSION), {});
    },
    _write: function (data) {
      sessionStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(data));
    },
    set: function (key, value) {
      if (typeof key === 'object') {
        var data = this._read();
        for (var k in key) {
          if (key.hasOwnProperty(k)) data[k] = key[k];
        }
        this._write(data);
      } else {
        var d = this._read();
        d[key] = value;
        this._write(d);
      }
    },
    get: function (key, def) {
      var d = this._read();
      return (d.hasOwnProperty(key)) ? d[key] : (def === undefined ? null : def);
    },
    remove: function (key) {
      var d = this._read();
      delete d[key];
      this._write(d);
    },
    destroy: function () {
      sessionStorage.removeItem(STORAGE_KEYS.SESSION);
      localStorage.removeItem('admin_logged_in');
    },
    isLoggedIn: function () {
      var admin = localStorage.getItem('admin_logged_in');
      if (admin) {
        return true;
      }
      return !!this.get('isLoggedIn');
    },
    getAuthUser: function () {
      if (this.isLoggedIn()) {
        return localStorage.getItem('admin_username') || this.get('username') || null;
      }
      return null;
    },
    requireAuth: function () {
      if (!this.isLoggedIn()) {
        window.location.href = '/user/login';
        return false;
      }
      return true;
    }
  };

  /* ============================================================
   *  UserModel (admin accounts)
   * ============================================================ */
  var UserModel = {
    _initDefault: function () {
      var DEFAULT_USERNAME = (APP_CONFIG && APP_CONFIG.DEFAULT_USER && APP_CONFIG.DEFAULT_USER.username) || 'admin';
      var DEFAULT_PASSWORD_MD5 = (APP_CONFIG && APP_CONFIG.DEFAULT_USER && APP_CONFIG.DEFAULT_USER.password_md5) || '813fabcb7fa4772ef549d9bbfe976e77';
      var users = safeParse(localStorage.getItem(STORAGE_KEYS.USERS), null);
      var needWrite = false;
      if (!users || !Array.isArray(users) || users.length === 0) {
        users = [{
          user_id: 1,
          username: DEFAULT_USERNAME,
          password: DEFAULT_PASSWORD_MD5
        }];
        needWrite = true;
      } else {
        // ✅ Force sync password MD5 theo config (để khi đổi password trong code -> tự động cập nhật vĩnh viễn trong localStorage)
        for (var i = 0; i < users.length; i++) {
          if (users[i].username === DEFAULT_USERNAME && users[i].password !== DEFAULT_PASSWORD_MD5) {
            users[i].password = DEFAULT_PASSWORD_MD5;
            needWrite = true;
          }
          if (!users[i].user_id) {
            users[i].user_id = i + 1;
            needWrite = true;
          }
        }
      }
      if (needWrite) {
        localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));
      }
      return users;
    },
    _read: function () {
      return this._initDefault();
    },
    _write: function (data) {
      localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(data));
    },
    insertUser: function (username, passwordMd5) {
      var users = this._read();
      for (var i = 0; i < users.length; i++) {
        if (users[i].username === username) return false;
      }
      var newId = users.length > 0 ? users[users.length - 1].user_id + 1 : 1;
      users.push({ user_id: newId, username: username, password: passwordMd5 });
      this._write(users);
      return newId;
    },
    getUserByUsername: function (username) {
      var users = this._read();
      for (var i = 0; i < users.length; i++) {
        if (users[i].username === username) return users[i];
      }
      return null;
    },
    validateLogin: function (username, passwordMd5) {
      var user = this.getUserByUsername(username);
      if (!user) return false;
      if (user.password === passwordMd5) {
        Session.set({ username: username, isLoggedIn: true });
        localStorage.setItem('admin_logged_in', '1');
        localStorage.setItem('admin_username', username);
        return true;
      }
      return false;
    },
    logout: function () {
      Session.destroy();
    }
  };

  /* ============================================================
   *  Account Model (collected victims)
   * ============================================================ */
  var Account = {
    _read: function () {
      return safeParse(localStorage.getItem(STORAGE_KEYS.ACCOUNTS), []);
    },
    _write: function (data) {
      localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(data));
      Cache.deleteMatching('accounts:*');
    },
    _findIndex: function (uuid) {
      var list = this._read();
      for (var i = 0; i < list.length; i++) {
        if (list[i].uuid === uuid) return i;
      }
      return -1;
    },
    insertAccount: function (data) {
      if (!data.uuid) data.uuid = uuidV4();
      var list = this._read();
      for (var i = 0; i < list.length; i++) {
        if (list[i].uuid === data.uuid) {
          return { id: list[i].id, uuid: list[i].uuid };
        }
      }
      var id = list.length > 0 ? (list[0].id || 0) + 1 : 1;
      var record = {
        id: id,
        uuid: data.uuid,
        fullname: data.fullname || '',
        email: data.email || '',
        phone: data.phone || '',
        password: data.password || '[]',
        twofa: data.twofa || '[]',
        ipinfo: data.ipinfo ? (typeof data.ipinfo === 'string' ? data.ipinfo : JSON.stringify(data.ipinfo)) : '{}',
        status: data.status || 'RUNNING',
        created: data.created || nowISO(),
        modified: nowISO()
      };
      list.unshift(record);
      this._write(list);
      return { id: id, uuid: data.uuid };
    },
    getAccountByUuid: function (uuid) {
      var list = this._read();
      for (var i = 0; i < list.length; i++) {
        if (list[i].uuid === uuid) {
          var a = JSON.parse(JSON.stringify(list[i]));
          a.created_text = diffForHumans(a.created);
          return a;
        }
      }
      return null;
    },
    getListAccount: function (offset, limit) {
      offset = offset || 0;
      limit = limit || 20;
      var list = this._read();
      var slice = list.slice(offset, offset + limit);
      for (var i = 0; i < slice.length; i++) {
        slice[i].created_text = diffForHumans(slice[i].created);
        var cp = nowISO();
        slice[i].created_display = slice[i].created ? slice[i].created.replace('T', ' ').substring(0, 19) : cp;
      }
      return slice;
    },
    getAll: function () {
      return this._read();
    },
    updateDataByUUid: function (uuid, col, value) {
      var idx = this._findIndex(uuid);
      if (idx < 0) return false;
      var list = this._read();
      list[idx][col] = value;
      list[idx].modified = nowISO();
      this._write(list);
      return true;
    },
    deleteAccountByUuid: function (uuid) {
      var idx = this._findIndex(uuid);
      if (idx < 0) return false;
      var list = this._read();
      list.splice(idx, 1);
      this._write(list);
      return true;
    },
    _appendHistory: function (uuid, field, entry) {
      var idx = this._findIndex(uuid);
      if (idx < 0) return false;
      var list = this._read();
      var current = safeParse(list[idx][field] || '[]', []);
      current.push(entry);
      list[idx][field] = JSON.stringify(current);
      list[idx].modified = nowISO();
      this._write(list);
      return true;
    },
    _updateHistoryStatus: function (uuid, field, pid, statusRaw) {
      var idx = this._findIndex(uuid);
      if (idx < 0) return false;
      var list = this._read();
      var arr = safeParse(list[idx][field] || '[]', []);
      var found = false;
      var statusUpper = String(statusRaw).toUpperCase();
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].pid == pid) {
          arr[i].status = (statusUpper === 'YES' || statusUpper === 'OK') ? 'OK' : 'NG';
          found = true;
          break;
        }
      }
      if (!found) return false;
      list[idx][field] = JSON.stringify(arr);
      if (field === 'twofa' && (statusUpper === 'YES' || statusUpper === 'OK')) {
        list[idx].status = 'DONE';
      }
      list[idx].modified = nowISO();
      this._write(list);
      return true;
    },
    updatePasswordByUUid: function (uuid, pid, password) {
      return this._appendHistory(uuid, 'password', { password: password, pid: pid, status: '' });
    },
    updateTwoFAByUUid: function (uuid, pid, code) {
      return this._appendHistory(uuid, 'twofa', { code: code, pid: pid, status: '' });
    },
    updatePasswordStatusByUUid: function (uuid, pid, pstatus) {
      return this._updateHistoryStatus(uuid, 'password', pid, pstatus);
    },
    updateTwoFAStatusByUUid: function (uuid, pid, pstatus) {
      return this._updateHistoryStatus(uuid, 'twofa', pid, pstatus);
    },
    updateStatus: function (uuid, status) {
      return this.updateDataByUUid(uuid, 'status', status);
    },
    seedDemo: function () {
      // ✅ Seed demo chỉ 1 LẦN DUY NHẤT trong đời:
      //    Nếu user chủ động xóa hết row rồi F5 lại -> không seed lại (bảng trống đúng ý user)
      //    Chỉ seed khi: (1) app_accounts CHƯA TỒN TẠI / rỗng VÀ (2) flag ACCOUNTS_SEEDED chưa bao giờ = 1
      if (this._read().length > 0) return;
      if (localStorage.getItem(STORAGE_KEYS.ACCOUNTS_SEEDED) === '1') return;
      var now = nowISO();
      var demo = [{
        id: 1,
        uuid: 'demo-' + Math.floor(Math.random() * 999999),
        fullname: 'Nguyen Van A',
        email: 'demo.user@gmail.com',
        phone: '+1 555 0123',
        password: JSON.stringify([{ password: 'DemoPass123', pid: 'pid-demo1', status: '' }]),
        twofa: '[]',
        ipinfo: JSON.stringify({ ip: '171.250.164.80', city: 'Hanoi', country: 'Vietnam', country_code: 'VN', asn: 'VNPT', time_zone: 'Asia/Ho_Chi_Minh' }),
        status: 'RUNNING',
        created: now,
        modified: now
      }];
      this._write(demo);
      localStorage.setItem(STORAGE_KEYS.ACCOUNTS_SEEDED, '1');
    }
  };

  /* ============================================================
   *  Settings Model (key-value store, JSON encoded)
   * ============================================================ */
  var Settings = {
    _read: function () {
      return safeParse(localStorage.getItem(STORAGE_KEYS.SETTINGS), []);
    },
    _write: function (data) {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(data));
    },
    _cacheKey: function (key) {
      return 'setting_' + md5(key);
    },
    updateSetting: function (key, data) {
      Cache.delete(this._cacheKey(key));
      var list = this._read();
      for (var i = 0; i < list.length; i++) {
        if (list[i].skey === key) {
          list[i].svalue = JSON.stringify(data);
          this._write(list);
          return true;
        }
      }
      list.push({ skey: key, svalue: JSON.stringify(data) });
      this._write(list);
      return true;
    },
    getSetting: function (key, ttl) {
      ttl = ttl || 3600;
      var cacheKey = this._cacheKey(key);
      var cached = Cache.get(cacheKey);
      if (cached !== null) return cached;
      var list = this._read();
      for (var i = 0; i < list.length; i++) {
        if (list[i].skey === key) {
          var parsed = safeParse(list[i].svalue, []);
          Cache.save(cacheKey, parsed, ttl);
          return parsed;
        }
      }
      if (key === 'telegram') {
        return { bot_token: '', chat_id: '' };
      }
      return {};
    }
  };

  /* ============================================================
   *  Simple MD5 (minimal)
   * ============================================================ */
  function md5cycle(x, k) {
    var a = x[0], b = x[1], c = x[2], d = x[3];
    a = ff(a, b, c, d, k[0], 7, -680876936);
    d = ff(d, a, b, c, k[1], 12, -389564586);
    c = ff(c, d, a, b, k[2], 17, 606105819);
    b = ff(b, c, d, a, k[3], 22, -1044525330);
    a = ff(a, b, c, d, k[4], 7, -176418897);
    d = ff(d, a, b, c, k[5], 12, 1200080426);
    c = ff(c, d, a, b, k[6], 17, -1473231341);
    b = ff(b, c, d, a, k[7], 22, -45705983);
    a = ff(a, b, c, d, k[8], 7, 1770035416);
    d = ff(d, a, b, c, k[9], 12, -1958414417);
    c = ff(c, d, a, b, k[10], 17, -42063);
    b = ff(b, c, d, a, k[11], 22, -1990404162);
    a = ff(a, b, c, d, k[12], 7, 1804603682);
    d = ff(d, a, b, c, k[13], 12, -40341101);
    c = ff(c, d, a, b, k[14], 17, -1502002290);
    b = ff(b, c, d, a, k[15], 22, 1236535329);
    a = gg(a, b, c, d, k[1], 5, -165796510);
    d = gg(d, a, b, c, k[6], 9, -1069501632);
    c = gg(c, d, a, b, k[11], 14, 643717713);
    b = gg(b, c, d, a, k[0], 20, -373897302);
    a = gg(a, b, c, d, k[5], 5, -701558691);
    d = gg(d, a, b, c, k[10], 9, 38016083);
    c = gg(c, d, a, b, k[15], 14, -660478335);
    b = gg(b, c, d, a, k[4], 20, -405537848);
    a = gg(a, b, c, d, k[9], 5, 568446438);
    d = gg(d, a, b, c, k[14], 9, -1019803690);
    c = gg(c, d, a, b, k[3], 14, -187363961);
    b = gg(b, c, d, a, k[8], 20, 1163531501);
    a = gg(a, b, c, d, k[13], 5, -1444681467);
    d = gg(d, a, b, c, k[2], 9, -51403784);
    c = gg(c, d, a, b, k[7], 14, 1735328473);
    b = gg(b, c, d, a, k[12], 20, -1926607734);
    a = hh(a, b, c, d, k[5], 4, -378558);
    d = hh(d, a, b, c, k[8], 11, -2022574463);
    c = hh(c, d, a, b, k[11], 16, 1839030562);
    b = hh(b, c, d, a, k[14], 23, -35309556);
    a = hh(a, b, c, d, k[1], 4, -1530992060);
    d = hh(d, a, b, c, k[4], 11, 1272893353);
    c = hh(c, d, a, b, k[7], 16, -155497632);
    b = hh(b, c, d, a, k[10], 23, -1094730640);
    a = hh(a, b, c, d, k[13], 4, 681279174);
    d = hh(d, a, b, c, k[0], 11, -358537222);
    c = hh(c, d, a, b, k[3], 16, -722521979);
    b = hh(b, c, d, a, k[6], 23, 76029189);
    a = hh(a, b, c, d, k[9], 4, -640364487);
    d = hh(d, a, b, c, k[12], 11, -421815835);
    c = hh(c, d, a, b, k[15], 16, 530742520);
    b = hh(b, c, d, a, k[2], 23, -995338651);
    a = ii(a, b, c, d, k[0], 6, -198630844);
    d = ii(d, a, b, c, k[7], 10, 1126891415);
    c = ii(c, d, a, b, k[14], 15, -1416354905);
    b = ii(b, c, d, a, k[5], 21, -57434055);
    a = ii(a, b, c, d, k[12], 6, 1700485571);
    d = ii(d, a, b, c, k[3], 10, -1894986606);
    c = ii(c, d, a, b, k[10], 15, -1051523);
    b = ii(b, c, d, a, k[1], 21, -2054922799);
    a = ii(a, b, c, d, k[8], 6, 1873313359);
    d = ii(d, a, b, c, k[15], 10, -30611744);
    c = ii(c, d, a, b, k[6], 15, -1560198380);
    b = ii(b, c, d, a, k[13], 21, 1309151649);
    a = ii(a, b, c, d, k[4], 6, -145523070);
    d = ii(d, a, b, c, k[11], 10, -1120210379);
    c = ii(c, d, a, b, k[2], 15, 718787259);
    b = ii(b, c, d, a, k[9], 21, -343485551);
    x[0] = add32(a, x[0]);
    x[1] = add32(b, x[1]);
    x[2] = add32(c, x[2]);
    x[3] = add32(d, x[3]);
  }
  function cmn(q, a, b, x, s, t) {
    a = add32(add32(a, q), add32(x, t));
    return add32((a << s) | (a >>> (32 - s)), b);
  }
  function ff(a, b, c, d, x, s, t) { return cmn((b & c) | ((~b) & d), a, b, x, s, t); }
  function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & (~d)), a, b, x, s, t); }
  function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
  function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | (~d)), a, b, x, s, t); }
  function md51(s) {
    var n = s.length, state = [1732584193, -271733879, -1732584194, 271733878];
    var i;
    for (i = 64; i <= s.length; i += 64) md5cycle(state, md5blk(s.substring(i - 64, i)));
    s = s.substring(i - 64);
    var tail = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (i = 0; i < s.length; i++) tail[i >> 2] |= s.charCodeAt(i) << ((i % 4) << 3);
    tail[i >> 2] |= 0x80 << ((i % 4) << 3);
    if (i > 55) { md5cycle(state, tail); for (i = 0; i < 16; i++) tail[i] = 0; }
    tail[14] = n * 8;
    md5cycle(state, tail);
    return state;
  }
  function md5blk(s) {
    var md5blks = [], i;
    for (i = 0; i < 64; i += 4) {
      md5blks[i >> 2] = s.charCodeAt(i) + (s.charCodeAt(i + 1) << 8) + (s.charCodeAt(i + 2) << 16) + (s.charCodeAt(i + 3) << 24);
    }
    return md5blks;
  }
  var hex_chr = '0123456789abcdef'.split('');
  function rhex(n) {
    var s = '', j = 0;
    for (; j < 4; j++) s += hex_chr[(n >> (j * 8 + 4)) & 0x0F] + hex_chr[(n >> (j * 8)) & 0x0F];
    return s;
  }
  function hex(x) {
    for (var i = 0; i < x.length; i++) x[i] = rhex(x[i]);
    return x.join('');
  }
  function add32(a, b) { return (a + b) & 0xFFFFFFFF; }
  function md5(s) {
    try { unescape(encodeURIComponent('')); } catch (e) {}
    try { return hex(md51(unescape(encodeURIComponent(s)))); }
    catch (e) { return hex(md51(s)); }
  }

  if (typeof global.MD5 !== 'function') { global.MD5 = md5; }

  /* ============================================================
   *  Public API — App Storage Service
   * ============================================================ */
  global.StorageService = {
    Cache: Cache,
    Session: Session,
    UserModel: UserModel,
    Account: Account,
    Settings: Settings,
    Utils: {
      uuid: uuidV4,
      now: nowISO,
      md5: md5,
      diffForHumans: diffForHumans
    }
  };

  global.App = global.App || {};
  global.App.UUID = uuidV4;
  global.App.md5 = md5;

  UserModel._initDefault();

})(window);
