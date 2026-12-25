/** Chỉ deploy site dd time (gh-k7t2ps8wn) — 2 admin ↔ ADAPT + DD TIME AUTO */
(function (g) {
  'use strict';
  var c = g.APP_CONFIG || (g.APP_CONFIG = {});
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
})(typeof window !== 'undefined' ? window : globalThis);