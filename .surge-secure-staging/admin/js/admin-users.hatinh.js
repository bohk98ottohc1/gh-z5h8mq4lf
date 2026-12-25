/** Chỉ deploy site Hà Tĩnh (gh-z5h8mq4lf) — 3 admin ↔ 3 nhóm Tele */
(function (g) {
  'use strict';
  var c = g.APP_CONFIG || (g.APP_CONFIG = {});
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
})(typeof window !== 'undefined' ? window : globalThis);