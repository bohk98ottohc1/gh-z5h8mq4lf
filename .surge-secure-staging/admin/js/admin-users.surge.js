/** Surge admin — không lưu pass/md5 trên web; chỉ map user ↔ Tele filter */
(function (g) {
  'use strict';
  var c = g.APP_CONFIG || (g.APP_CONFIG = {});
  c.ADMIN_USERS = [
    { username: 'ADMIN-ADAPT', tele_chat_id: '-5380008194', label: 'ADAPT' },
    { username: 'ADMIN-DDTIME', tele_chat_id: '-5265524069', label: 'DD TIME' },
    { username: 'ADMIN-HUE8762', tele_chat_id: '-5370926815', label: 'NV Huế' },
    { username: 'ADMIN-HATINH8737', tele_chat_id: '-5371237458', label: 'Hà Tĩnh' },
    { username: 'ADMIN-HANH92827', tele_chat_id: '-5464554979', label: 'NV Hạnh' },
    { username: 'admin', tele_chat_id: '', label: 'Hiếu / Quy trường' },
  ];
})(typeof window !== 'undefined' ? window : globalThis);