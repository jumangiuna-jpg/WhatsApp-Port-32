import http from 'node:http';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, downloadMediaMessage, proto } from 'baileys';
import QRCode from 'qrcode';

const run = promisify(execFile);
fs.mkdirSync('media', { recursive: true });
let db = { chats: {}, msgs: {}, names: {} };
try { db = JSON.parse(fs.readFileSync('data.json')); } catch {}
let timer;
const persist = () => { clearTimeout(timer); timer = setTimeout(() => fs.writeFileSync('data.json', JSON.stringify(db)), 2000); };
let sock, status = 'connecting', qr = null;
const chat = id => db.chats[id] ||= { id, t: 0, last: '', unread: 0 };
const unwrap = c => c?.ephemeralMessage?.message || c?.viewOnceMessage?.message || c?.documentWithCaptionMessage?.message || c;
function info(m) {
  const c = unwrap(m);
  if (!c) return null;
  if (c.conversation || c.extendedTextMessage) return { text: c.conversation || c.extendedTextMessage.text };
  if (c.imageMessage) return { type: 'image', text: c.imageMessage.caption || '', label: '📷 Foto' };
  if (c.stickerMessage) return { type: 'sticker', text: '', label: 'Sticker' };
  if (c.videoMessage) return { type: 'video', text: c.videoMessage.caption || '', label: '🎥 Video' };
  if (c.audioMessage) return { type: 'audio', text: '', label: '🎤 Audio' };
  if (c.documentMessage) return { type: 'doc', text: c.documentMessage.fileName || 'Documento', label: '📄 Documento' };
  return null;
}
const norm = j => j?.replace(/:\d+@/, '@');
db.pn ||= {};
function addName(c) {
  const ids = [c.id, c.lid, c.lidJid, c.phoneNumber, c.pnJid].map(norm).filter(Boolean);
  const lid = ids.find(i => i.endsWith('@lid')), pn = ids.find(i => i.endsWith('@s.whatsapp.net'));
  if (lid && pn) db.pn[lid] = pn;
  const saved = c.name || c.subject, other = c.notify || c.verifiedName;
  ids.forEach(i => { if (saved) db.names[i] = saved; else if (other) db.names[i] ||= other; });
}
async function nameOf(id) {
  let pn = db.pn[id];
  if (!pn && id.endsWith('@lid')) pn = norm(await sock?.signalRepository?.lidMapping?.getPNForLID(id).catch(() => null));
  return db.names[pn] || db.names[id] || (pn || id.endsWith('@s.whatsapp.net') ? '+' + (pn || id).split('@')[0] : 'Sin nombre');
}
function addMsg(m, live) {
  const id = m?.key?.remoteJid, i = info(m?.message);
  if (!id || id === 'status@broadcast' || !i) return;
  if (m.key.remoteJidAlt) addName({ id, phoneNumber: m.key.remoteJidAlt });
  const list = db.msgs[id] ||= [];
  const raw = i.type ? Buffer.from(proto.WebMessageInfo.encode(m).finish()).toString('base64') : undefined;
  const old = list.find(x => x.id === m.key.id);
  if (old) { if (raw && !old.raw) Object.assign(old, { raw, type: i.type, text: i.text }); return; }
  const me = !!m.key.fromMe, t = Number(m.messageTimestamp) || 0;
  list.push({ id: m.key.id, me, t, text: i.text, type: i.type, raw, who: !me && id.endsWith('@g.us') ? m.pushName || '' : '' });
  list.sort((a, b) => a.t - b.t);
  if (list.length > 100) list.shift();
  if (!me && m.pushName && !id.endsWith('@g.us')) db.names[id] ||= m.pushName;
  const c = chat(id);
  if (t >= c.t) { c.t = t; c.last = i.type ? i.label : i.text; }
  if (live && !me) c.unread++;
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  sock = makeWASocket({ auth: state, browser: Browsers.macOS('Chrome'), markOnlineOnConnect: false });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async u => {
    if (u.qr) qr = await QRCode.toDataURL(u.qr, { width: 500 });
    if (u.qr && process.env.NUMERO && !sock.pedido) {
      sock.pedido = true;
      sock.requestPairingCode(process.env.NUMERO)
        .then(c => console.log('\n>>> CODIGO: ' + c + ' <<<\n'))
        .catch(e => console.log('Error al pedir codigo:', e.message));
    }
    if (u.connection === 'open') { status = 'open'; qr = null; console.log('WhatsApp conectado');
      sock.groupFetchAllParticipating().then(g => { Object.values(g).forEach(addName); persist(); }).catch(() => {}); }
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
  for (const e of ['contacts.update', 'chats.upsert', 'chats.update', 'groups.update']) sock.ev.on(e, l => { l.forEach(addName); persist(); });
  sock.ev.on('lid-mapping.update', x => { addName({ lid: x.lid, phoneNumber: x.pn }); persist(); });
  sock.ev.on('messages.upsert', ({ messages, type }) => { messages.forEach(m => addMsg(m, type === 'notify')); persist(); });
}

const EXT = { image: ['jpg', 'image/jpeg'], sticker: ['webp', 'image/webp'], video: ['mp4', 'video/mp4'], audio: ['m4a', 'audio/mp4'], doc: ['bin', 'application/octet-stream'] };
async function mediaFile(chatId, msgId, thumb) {
  const x = db.msgs[chatId]?.find(v => v.id === msgId);
  if (!x?.raw) throw new Error('sin archivo');
  const [ext, mime] = EXT[x.type];
  const base = 'media/' + msgId.replace(/\W/g, '');
  let file = `${base}.${ext}`;
  if (!fs.existsSync(file)) {
    const m = proto.WebMessageInfo.decode(Buffer.from(x.raw, 'base64'));
    m.message = unwrap(m.message);
    const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: sock.logger, reuploadRequest: sock.updateMediaMessage });
    if (x.type === 'audio') {
      fs.writeFileSync(base + '.ogg', buf);
      await run('ffmpeg', ['-y', '-i', base + '.ogg', '-c:a', 'aac', '-b:a', '64k', file]);
    } else fs.writeFileSync(file, buf);
  }
  // iOS 9 no muestra WebP: los stickers y las miniaturas se pasan a PNG/JPG
  if (x.type === 'sticker' || (thumb && x.type === 'image')) {
    const small = base + (x.type === 'sticker' ? '.png' : '.t.jpg');
    if (!fs.existsSync(small)) await run('ffmpeg', ['-y', '-i', file, '-vf', "scale='min(360,iw)':-2", '-frames:v', '1', small]);
    return [small, x.type === 'sticker' ? 'image/png' : 'image/jpeg'];
  }
  return [file, mime];
}
function serve(req, res, file, mime) {
  const size = fs.statSync(file).size;
  const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  let a = 0, b = size - 1;
  if (r) {
    if (r[1]) { a = +r[1]; if (r[2]) b = Math.min(+r[2], b); }
    else a = Math.max(0, size - +r[2]);
  }
  if (a > b) { res.writeHead(416); return res.end(); }
  const h = { 'Content-Type': mime, 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'max-age=86400' };
  if (r) h['Content-Range'] = `bytes ${a}-${b}/${size}`;
  res.writeHead(r ? 206 : 200, h);
  fs.createReadStream(file, { start: a, end: b }).pipe(res);
}
const body = (req, max) => new Promise((ok, fail) => {
  const parts = []; let n = 0;
  req.on('data', d => { n += d.length; if (n > max) { req.destroy(); fail(new Error('muy grande')); } else parts.push(d); });
  req.on('end', () => ok(Buffer.concat(parts)));
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const q = k => url.searchParams.get(k);
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  try {
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync('public/index.html'));
    }
    if (url.pathname === '/media') return serve(req, res, ...await mediaFile(q('c'), q('m'), q('t')));
    if (url.pathname === '/avatar') {
      const file = 'media/av_' + q('j').replace(/\W/g, '') + '.jpg';
      if (!fs.existsSync(file)) {
        const link = await sock.profilePictureUrl(q('j'), 'preview').catch(() => null);
        if (!link) return json({}, 404);
        fs.writeFileSync(file, Buffer.from(await (await fetch(link)).arrayBuffer()));
      }
      return serve(req, res, file, 'image/jpeg');
    }
    // La cabecera impide que otras webs envíen mensajes a escondidas
    if (req.headers['x-key'] === undefined) return json({}, 401);
    if (url.pathname === '/api/state') return json({ status, qr });
    if (url.pathname === '/api/chats') return json(await Promise.all(Object.values(db.chats).filter(c => db.msgs[c.id]).sort((a, b) => b.t - a.t).slice(0, 60)
      .map(async c => ({ ...c, name: await nameOf(c.id) }))));
    if (url.pathname === '/api/messages') {
      const id = q('id');
      if (db.chats[id]) db.chats[id].unread = 0;
      return json((db.msgs[id] || []).slice(-40).map(({ raw, ...m }) => ({ ...m, file: !!raw })));
    }
    if (url.pathname === '/api/send' && req.method === 'POST') {
      const { id, text } = JSON.parse(await body(req, 20000));
      addMsg(await sock.sendMessage(id, { text }));
      persist(); return json({ ok: true });
    }
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      let buf = await body(req, 40e6), content;
      if (q('type') === 'video') {
        const tmp = 'media/up' + Date.now();
        fs.writeFileSync(tmp, buf);
        await run('ffmpeg', ['-y', '-i', tmp, '-c', 'copy', '-movflags', '+faststart', tmp + '.mp4']);
        content = { video: fs.readFileSync(tmp + '.mp4'), mimetype: 'video/mp4' };
        fs.rmSync(tmp); fs.rmSync(tmp + '.mp4');
      } else if (q('type') === 'audio') {
        const tmp = 'media/up' + Date.now();
        fs.writeFileSync(tmp, buf);
        await run('ffmpeg', ['-y', '-i', tmp, '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', tmp + '.ogg']);
        content = { audio: fs.readFileSync(tmp + '.ogg'), ptt: true, mimetype: 'audio/ogg; codecs=opus' };
        fs.rmSync(tmp); fs.rmSync(tmp + '.ogg');
      } else content = { image: buf };
      addMsg(await sock.sendMessage(q('id'), content));
      persist(); return json({ ok: true });
    }
    json({}, 404);
  } catch (e) { console.log('Error:', e.message); if (!res.headersSent) json({}, 500); }
}).listen(3000, '0.0.0.0', () => console.log('Puente en el puerto 3000'));
start();
