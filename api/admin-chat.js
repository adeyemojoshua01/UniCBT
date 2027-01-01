// POST /api/admin-chat — private messaging: chat with one student, or announce to everyone. Password protected.
// Actions: chats, thread, send, read, users, broadcast, broadcasts, delbroadcast
const fsr = require('../lib/firestore-rest');
const auth = require('../lib/admin-auth');
const push = require('../lib/push');
const UID = /^[A-Za-z0-9_-]{6,128}$/;
const txt = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, n);
const inc = (f) => ({ fieldPath: f, increment: { integerValue: '1' } });

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const a = await auth.check(req, b);
    if (!a.ok) return res.status(a.status).json({ error: a.error, needPassword: a.needPassword });
    const out = { token: a.token };
    const now = new Date();

    if (b.action === 'ping') { /* password check only */ }
    else if (b.action === 'chats') {
      out.chats = (await fsr.runQuery('', { from: [{ collectionId: 'chats' }], orderBy: [{ field: { fieldPath: 'lastAt' }, direction: 'DESCENDING' }], limit: 200 }))
        .map((c) => ({ uid: c.id, name: c.name || '', email: c.email || '', lastText: c.lastText || '', lastFrom: c.lastFrom || '', lastAt: c.lastAt || 0, unread: c.unreadAdmin || 0 }));
    } else if (b.action === 'thread') {
      if (!UID.test(b.uid || '')) return res.status(400).json({ error: 'Bad user.' });
      out.messages = (await fsr.runQuery('chats/' + b.uid, { from: [{ collectionId: 'messages' }], orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }], limit: 400 }))
        .map((m) => ({ id: m.id, from: m.from, text: m.text, at: m.at || 0 }));
    } else if (b.action === 'send') {
      const text = txt(b.text, 2000); if (!UID.test(b.uid || '') || !text) return res.status(400).json({ error: 'Type a message first.' });
      const f = { uid: b.uid, lastText: text.slice(0, 120), lastFrom: 'admin', lastAt: now, unreadAdmin: 0 };
      const mask = ['uid', 'lastText', 'lastFrom', 'lastAt', 'unreadAdmin'];
      if (b.name) { f.name = txt(b.name, 80); mask.push('name'); } if (b.email) { f.email = txt(b.email, 120); mask.push('email'); }
      await fsr.commit([
        { update: { name: fsr.docName('chats/' + b.uid + '/messages/' + fsr.newId()), fields: fsr.fields({ from: 'admin', text, at: now }) }, currentDocument: { exists: false } },
        { update: { name: fsr.docName('chats/' + b.uid), fields: fsr.fields(f) }, updateMask: { fieldPaths: mask }, updateTransforms: [inc('unreadUser')] }
      ]);
      out.sent = true;
      out.push = await push.notify(b.uid, { title: 'New message from AcademyCBT', body: text.slice(0, 120), url: './index.html#inbox', tag: 'msg' });   // phone notification (if they turned it on)
    } else if (b.action === 'read') {
      if (!UID.test(b.uid || '')) return res.status(400).json({ error: 'Bad user.' });
      await fsr.commit([{ update: { name: fsr.docName('chats/' + b.uid), fields: fsr.fields({ unreadAdmin: 0 }) }, updateMask: { fieldPaths: ['unreadAdmin'] } }]);
      out.ok = true;
    } else if (b.action === 'users') {
      const q = txt(b.q, 60).toLowerCase();
      const all = await fsr.runQuery('', { from: [{ collectionId: 'app_users' }], orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: 1000 });
      out.users = all.filter((u) => !q || ((u.name || '') + ' ' + (u.email || '')).toLowerCase().indexOf(q) > -1).slice(0, 30).map((u) => ({ uid: u.uid || u.id, name: u.name || '', email: u.email || '' }));
    } else if (b.action === 'broadcast') {
      const text = txt(b.text, 2000), title = txt(b.title, 80); if (!text) return res.status(400).json({ error: 'Type the announcement first.' });
      await fsr.commit([{ update: { name: fsr.docName('broadcasts/' + fsr.newId()), fields: fsr.fields({ title, text, at: now }) }, currentDocument: { exists: false } }]);
      out.sent = true;
      out.push = await push.notify(null, { title: title || 'Announcement from AcademyCBT', body: text.slice(0, 120), url: './index.html#inbox', tag: 'announce' });
    } else if (b.action === 'broadcasts') {
      out.broadcasts = (await fsr.runQuery('', { from: [{ collectionId: 'broadcasts' }], orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }], limit: 30 })).map((x) => ({ id: x.id, title: x.title || '', text: x.text || '', at: x.at || 0 }));
    } else if (b.action === 'delbroadcast') {
      if (!/^[a-z0-9]{10,40}$/.test(b.id || '')) return res.status(400).json({ error: 'Bad id.' });
      await fsr.commit([{ delete: fsr.docName('broadcasts/' + b.id) }]); out.ok = true;
    } else return res.status(400).json({ error: 'Unknown action.' });
    return res.status(200).json(out);
  } catch (e) { return res.status(500).json({ error: 'Chat service problem: ' + (e.message || 'unknown') }); }
};
