import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, downloadMediaMessage, proto } from 'baileys';
import QRCode from 'qrcode';

const run = promisify(execFile);
const CLAVE = process.env.CLAVE || '';
if (CLAVE.length < 10) { console.log('La clave debe tener al menos 10 caracteres'); process.exit(1); }
const hash = v => crypto.createHash('sha256').update(v).digest();
const rnd = () => crypto.randomBytes(32).toString('hex');
let sessions = [];
try { sessions = JSON.parse(fs.readFileSync('auth/sesiones.json')); } catch {}
const mediaKey = process.env.MEDIAKEY || rnd(), tickets = {};
let code = '';
let fails = 0, lock = 0;
const page = msg => `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Arial;background:#f4f7f5;text-align:center;padding:60px 20px"><h1 style="color:#075E54">WhatsApp Port 32</h1><p>${msg}</p><form method="post" action="/login"><input name="c" type="password" placeholder="Clave" style="font-size:18px;padding:14px;width:260px"><br><br><button style="font-size:18px;padding:14px 40px;background:#25D366;color:#fff;border:0;border-radius:10px">ENTRAR</button></form>`;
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
  if (c.ptvMessage) return { type: 'video', text: '', label: '⭕ Video nota' };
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
  db.saved ||= {};
  if (c.name && pn) db.saved[pn] = 1;
  const saved = c.name || c.subject, other = c.notify || c.verifiedName;
  ids.forEach(i => { if (saved) db.names[i] = saved; else if (other) db.names[i] ||= other; });
}
const nameOf = async id => (await rawName(id)).normalize('NFKC');
const modes = {}, presence = {};
let away;
async function rawName(id) {
  let pn = db.pn[id];
  if (!pn && id.endsWith('@lid')) pn = norm(await sock?.signalRepository?.lidMapping?.getPNForLID(id).catch(() => null));
  return db.names[pn] || db.names[id] || (pn || id.endsWith('@s.whatsapp.net') ? '+' + (pn || id).split('@')[0] : 'Sin nombre');
}
function addMsg(m, live) {
  const id = m?.key?.remoteJid, i = info(m?.message);
  if (!id || !i) return;
  if (m.key.remoteJidAlt) addName({ id, phoneNumber: m.key.remoteJidAlt });
  const list = db.msgs[id] ||= [];
  const raw = i.type ? Buffer.from(proto.WebMessageInfo.encode(m).finish()).toString('base64') : undefined;
  const old = list.find(x => x.id === m.key.id);
  if (old) { if (raw && !old.raw) Object.assign(old, { raw, type: i.type, text: i.text }); return; }
  const me = !!m.key.fromMe, t = Number(m.messageTimestamp) || 0;
  list.push({ id: m.key.id, me, t, text: i.text, type: i.type, label: i.label === '⭕ Video nota' ? i.label : undefined, raw, who: !me && (id.endsWith('@g.us') || id === 'status@broadcast') ? m.pushName || '' : '', from: norm(m.key.participantAlt || m.key.participant) });
  list.sort((a, b) => a.t - b.t);
  if (list.length > 100) list.shift();
  if (!me && m.pushName && !id.endsWith('@g.us')) db.names[id] ||= m.pushName;
  if (id === 'status@broadcast') return;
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
        .then(c => (code = c) && console.log('\n>>> CODIGO: ' + c + ' <<<\n'))
        .catch(e => console.log('Error al pedir codigo:', e.message));
    }
    if (u.connection === 'open') { status = 'open'; qr = null; console.log('WhatsApp conectado');
      if (process.env.INTERNO) {
        // Un mismo número no puede estar en dos iPad
        const n = sock.user.id.split(/[:@]/)[0], mine = process.cwd().split('/').pop();
        const used = fs.readdirSync('..').some(d => { try { return d !== mine && fs.readFileSync('../' + d + '/numero.txt', 'utf8') === n; } catch { return false; } });
        if (used) { db = { chats: {}, msgs: {}, names: {}, pn: {} }; persist(); return sock.logout(); }
        fs.writeFileSync('numero.txt', n);
      }
      sock.groupFetchAllParticipating().then(g => { Object.values(g).forEach(x => { addName(x); chat(x.id); db.msgs[x.id] ||= []; }); persist(); }).catch(() => {}); }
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
  sock.ev.on('call', calls => {
    for (const k of calls) if (k.status === 'offer') addMsg({ key: { remoteJid: k.chatId, id: 'call' + k.id, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000),
      message: { conversation: (k.isVideo ? '📹 Videollamada' : '📞 Llamada') + ' entrante: contéstala en tu teléfono' } }, true);
    persist();
  });
  sock.ev.on('presence.update', ({ id, presences }) => { const p = Object.values(presences)[0]; if (p) presence[id] = p; });
  sock.ev.on('messages.upsert', ({ messages, type }) => { messages.forEach(m => addMsg(m, type === 'notify')); persist(); });
}

const audience = () => Object.keys(db.saved || {});
const statusOpts = id => id === 'status@broadcast' ? { statusJidList: [...audience(), norm(sock.user.id)], broadcast: true } : undefined;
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
    const local = /127\.0\.0\.1|::1$/.test(req.socket.remoteAddress);
    const ip = (local && req.headers['cf-connecting-ip']) || req.socket.remoteAddress;
    const html = (t, code = 200) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(t); };
    const logged = (!!process.env.INTERNO && req.headers['x-interno'] === process.env.INTERNO) || (req.headers.cookie || '').split(/;\s*/).some(c => c.startsWith('s=') && sessions.includes(c.slice(2)));
    if (url.pathname === '/login' && req.method === 'POST') {
      // Freno contra quien intente adivinar la clave
      if (Date.now() < lock) return html(page('Demasiados intentos. Espera 10 minutos.'), 429);
      const c = new URLSearchParams(String(await body(req, 2000))).get('c') || '';
      if (!crypto.timingSafeEqual(hash(c), hash(CLAVE))) {
        if (++fails >= 5) { lock = Date.now() + 600000; fails = 0; }
        return html(page('Clave incorrecta'), 401);
      }
      fails = 0;
      const s = rnd();
      sessions = [...sessions.slice(-4), s];
      fs.mkdirSync('auth', { recursive: true });
      fs.writeFileSync('auth/sesiones.json', JSON.stringify(sessions));
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      res.writeHead(303, { Location: '/', 'Set-Cookie': `s=${s}; Path=/; HttpOnly; Max-Age=2592000${secure}` });
      return res.end();
    }
    // La app sube fotos sin cookie: se permite 5 minutos a quien la pidió con sesión
    const t = tickets[ip + q('id')];
    const allowed = logged || (url.pathname === '/media' && q('k') === mediaKey) || (url.pathname === '/api/upload' && t > Date.now());
    if (!allowed) return url.pathname === '/' ? html(page('Escribe tu clave')) : json({}, 401);
    if (url.pathname === '/api/ticket') { tickets[ip + q('id')] = Date.now() + 300000; return json({}); }
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(new URL('public/index.html', import.meta.url)));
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
    if (url.pathname === '/bg') return serve(req, res, 'media/bg_' + q('id').replace(/\W/g, '') + '.jpg', 'image/jpeg');
    if (url.pathname === '/stk') return serve(req, res, 'media/' + q('f').replace(/\W/g, '') + '.png', 'image/png');
    // La cabecera impide que otras webs envíen mensajes a escondidas
    if (req.headers['x-key'] === undefined) return json({}, 401);
    if (url.pathname === '/api/state') return json({ status, qr, code, k: mediaKey, n: audience().length, me: sock?.user?.name || '', num: sock?.user?.id?.split(/[:@]/)[0] || '' });
    if (url.pathname === '/api/chats') return json(await Promise.all(Object.values(db.chats).filter(c => db.msgs[c.id] && c.id !== 'status@broadcast').sort((a, b) => b.t - a.t).slice(0, 200)
      .map(async c => ({ ...c, name: await nameOf(c.id) }))));
    if (url.pathname === '/api/status') {
      const who = {};
      for (const m of db.msgs['status@broadcast'] || []) if (m.t > Date.now() / 1000 - 86400) {
        const k = m.me ? 'me' : m.from || '?';
        who[k] = { from: k, t: m.t, n: (who[k]?.n || 0) + 1 };
      }
      return json(await Promise.all(Object.values(who).sort((a, b) => b.t - a.t).map(async x => ({ ...x, name: x.from === 'me' ? 'Mi estado' : await nameOf(x.from) }))));
    }
    if (url.pathname === '/api/mode') { modes[q('id')] = { m: q('m'), until: Date.now() + 300000 }; return json({}); }
    if (url.pathname === '/api/presence') {
      const id = q('id');
      await sock.sendPresenceUpdate('available');
      await sock.presenceSubscribe(id);
      clearTimeout(away);
      away = setTimeout(() => sock.sendPresenceUpdate('unavailable').catch(() => {}), 20000);
      return json(presence[id] || {});
    }
    if (url.pathname === '/api/stickers') return json(fs.readdirSync('media').filter(f => f.endsWith('.webp') && fs.existsSync('media/' + f.replace('.webp', '.png'))).map(f => f.slice(0, -5)).slice(-40));
    if (url.pathname === '/api/sticker' && req.method === 'POST') {
      const { id, f } = JSON.parse(await body(req, 500));
      addMsg(await sock.sendMessage(id, { sticker: fs.readFileSync('media/' + f.replace(/\W/g, '') + '.webp') }));
      persist(); return json({});
    }
    if (url.pathname === '/api/calls') {
      const l = [];
      for (const [id, m] of Object.entries(db.msgs)) for (const x of m) if (x.id.startsWith('call')) l.push({ id, t: x.t, text: x.text.split(' entrante')[0], name: await nameOf(id) });
      return json(l.sort((a, b) => b.t - a.t).slice(0, 40));
    }
    if (url.pathname === '/api/privacy') {
      if (req.method === 'POST') {
        const { k, v } = JSON.parse(await body(req, 500));
        const fn = { last: 'updateLastSeenPrivacy', online: 'updateOnlinePrivacy', profile: 'updateProfilePicturePrivacy', status: 'updateStatusPrivacy', readreceipts: 'updateReadReceiptsPrivacy', groupadd: 'updateGroupsAddPrivacy' }[k];
        if (k === 'timer') await sock.updateDefaultDisappearingMode(Number(v)); else if (fn) await sock[fn](v);
        return json({});
      }
      return json(await sock.fetchPrivacySettings(true));
    }
    if (url.pathname === '/api/block' && req.method === 'POST') {
      const { id, on } = JSON.parse(await body(req, 500));
      await sock.updateBlockStatus(id, on ? 'block' : 'unblock'); return json({});
    }
    if (url.pathname === '/api/storage') {
      if (req.method === 'POST') { for (const f of fs.readdirSync('media')) fs.rmSync('media/' + f, { force: true }); }
      return json({ mb: (fs.readdirSync('media').reduce((n, f) => n + fs.statSync('media/' + f).size, 0) / 1048576).toFixed(1) });
    }
    if (url.pathname === '/api/messages') {
      const id = q('id');
      if (db.chats[id]) db.chats[id].unread = 0;
      const list = (db.msgs[id] || []).filter(m => id !== 'status@broadcast' || (m.t > Date.now() / 1000 - 86400 && (m.me ? 'me' : m.from || '?') === q('from'))).slice(-40);
      return json(await Promise.all(list.map(async ({ raw, from, ...m }) => ({ ...m, file: !!raw,
        who: id === 'status@broadcast' && !m.me && from ? await nameOf(from) : m.who }))));
    }
    if (url.pathname === '/api/send' && req.method === 'POST') {
      const { id, text } = JSON.parse(await body(req, 20000));
      if (id === 'status@broadcast' && !audience().length) return json({}, 400);
      addMsg(await sock.sendMessage(id, { text }, statusOpts(id) && { ...statusOpts(id), backgroundColor: '#075E54', font: 1 }));
      persist(); return json({ ok: true });
    }
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      let buf = await body(req, 40e6), content;
      const mode = modes[q('id')]?.until > Date.now() ? modes[q('id')].m : '';
      delete modes[q('id')];
      if (mode) {
        const tmp = 'media/up' + Date.now();
        fs.writeFileSync(tmp, buf);
        if (mode === 'fondo') {
          await run('ffmpeg', ['-y', '-i', tmp, '-vf', "scale='min(1024,iw)':-2", '-frames:v', '1', 'media/bg_' + q('id').replace(/\W/g, '') + '.jpg']);
          fs.rmSync(tmp); return json({ ok: true });
        }
        if (mode === 'sticker') {
          const out = 'media/s' + Date.now();
          await run('ffmpeg', ['-y', '-i', tmp, '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:-1:-1:color=0x00000000', '-frames:v', '1', out + '.webp']);
          await run('ffmpeg', ['-y', '-i', tmp, '-vf', 'scale=160:-2', '-frames:v', '1', out + '.png']);
          content = { sticker: fs.readFileSync(out + '.webp') };
        } else {
          await run('ffmpeg', ['-y', '-i', tmp, '-t', '60', '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=480:480", '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tmp + '.mp4']);
          content = { video: fs.readFileSync(tmp + '.mp4'), ptv: true };
          fs.rmSync(tmp + '.mp4');
        }
        fs.rmSync(tmp);
      } else if (q('type') === 'video') {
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
      if (q('id') === 'status@broadcast' && !audience().length) return json({}, 400);
      addMsg(await sock.sendMessage(q('id'), content, statusOpts(q('id'))));
      persist(); return json({ ok: true });
    }
    if (url.pathname === '/api/profile' && req.method === 'POST') {
      const p = JSON.parse(await body(req, 2000));
      if (p.name) await sock.updateProfileName(p.name);
      if (p.about) await sock.updateProfileStatus(p.about);
      return json({});
    }
    if (url.pathname === '/api/logout') {
      sessions = []; fs.writeFileSync('auth/sesiones.json', '[]');
      return json({});
    }
    json({}, 404);
  } catch (e) { console.log('Error:', e.message); if (!res.headersSent) json({}, 500); }
}).listen(Number(process.env.PORT) || 3000, process.env.HOST || '0.0.0.0', () => console.log('Puente en el puerto 3000'));
start();
