import http from 'node:http';
import fs from 'node:fs';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers } from 'baileys';
import QRCode from 'qrcode';

const KEY = process.env.CLAVE;
if (!KEY) { console.error('Usa: CLAVE=tuclave npm start'); process.exit(1); }

let db = { chats: {}, msgs: {}, names: {} };
try { db = JSON.parse(fs.readFileSync('data.json')); } catch {}
let timer;
const persist = () => { clearTimeout(timer); timer = setTimeout(() => fs.writeFileSync('data.json', JSON.stringify(db)), 2000); };

let sock, status = 'connecting', qr = null;

const chat = id => db.chats[id] ||= { id, t: 0, last: '', unread: 0 };
const textOf = m => {
  const c = m?.ephemeralMessage?.message || m;
  if (!c) return '';
  return c.conversation || c.extendedTextMessage?.text ||
    (c.imageMessage && '📷 Foto') || (c.videoMessage && '🎥 Video') ||
    (c.audioMessage && '🎤 Audio') || (c.documentMessage && '📄 Documento') ||
    (c.stickerMessage && 'Sticker') || '';
};
function addName(c) {
  const n = c.name || c.notify || c.verifiedName || c.subject;
  if (c.id && n) db.names[c.id] = n;
}
function addMsg(m, live) {
  const id = m.key.remoteJid, text = textOf(m.message);
  if (!id || id === 'status@broadcast' || !text) return;
  const list = db.msgs[id] ||= [];
  if (list.some(x => x.id === m.key.id)) return;
  const me = !!m.key.fromMe, t = Number(m.messageTimestamp) || 0;
  list.push({ id: m.key.id, me, t, text, who: !me && id.endsWith('@g.us') ? m.pushName || '' : '' });
  list.sort((a, b) => a.t - b.t);
  if (list.length > 100) list.shift();
  if (!me && m.pushName && !id.endsWith('@g.us')) db.names[id] ||= m.pushName;
  const c = chat(id);
  if (t >= c.t) { c.t = t; c.last = text; }
  if (live && !me) c.unread++;
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  sock = makeWASocket({ auth: state, browser: Browsers.macOS('Desktop'), markOnlineOnConnect: false });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async u => {
    if (u.qr) qr = await QRCode.toDataURL(u.qr, { width: 500 });
    if (u.connection === 'open') { status = 'open'; qr = null; console.log('WhatsApp conectado'); }
    if (u.connection === 'close') {
      status = 'connecting';
      const code = u.lastDisconnect?.error?.output?.statusCode;
      console.log('Desconectado:', code);
      if (code === DisconnectReason.loggedOut) fs.rmSync('auth', { recursive: true, force: true });
      setTimeout(start, 3000);
    }
  });
  sock.ev.on('messaging-history.set', h => {
    h.contacts?.forEach(addName);
    h.chats?.forEach(c => { addName(c); chat(c.id).t ||= Number(c.conversationTimestamp) || 0; });
    h.messages?.forEach(m => addMsg(m));
    persist();
  });
  sock.ev.on('contacts.upsert', l => { l.forEach(addName); persist(); });
  sock.ev.on('groups.upsert', l => { l.forEach(addName); persist(); });
  sock.ev.on('messages.upsert', ({ messages, type }) => { messages.forEach(m => addMsg(m, type === 'notify')); persist(); });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync('public/index.html'));
  }
  if (req.headers['x-key'] !== encodeURIComponent(KEY)) return json({}, 401);
  if (url.pathname === '/api/state') return json({ status, qr });
  if (url.pathname === '/api/chats') {
    return json(Object.values(db.chats).filter(c => db.msgs[c.id]).sort((a, b) => b.t - a.t).slice(0, 60)
      .map(c => ({ ...c, name: db.names[c.id] || c.id.split('@')[0] })));
  }
  if (url.pathname === '/api/messages') {
    const id = url.searchParams.get('id');
    if (db.chats[id]) db.chats[id].unread = 0;
    return json(db.msgs[id] || []);
  }
  if (url.pathname === '/api/send' && req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 20000) req.destroy(); });
    req.on('end', async () => {
      try {
        const { id, text } = JSON.parse(body);
        addMsg(await sock.sendMessage(id, { text }));
        persist(); json({ ok: true });
      } catch (e) { console.log(e.message); json({}, 500); }
    });
    return;
  }
  json({}, 404);
}).listen(3000, '0.0.0.0', () => console.log('Puente en el puerto 3000'));

start();
