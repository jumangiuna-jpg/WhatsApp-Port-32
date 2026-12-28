import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('usuarios/', import.meta.url));
fs.mkdirSync(dir, { recursive: true });
const load = f => { try { return JSON.parse(fs.readFileSync(dir + f)); } catch { return {}; } };
const save = (f, o) => fs.writeFileSync(dir + f, JSON.stringify(o), { mode: 0o600 });
const devices = load('dispositivos.json'), kids = {}, tickets = {};
const rnd = () => crypto.randomBytes(32).toString('hex');
const sha = v => crypto.createHash('sha256').update(v).digest('hex').slice(0, 24);
const persist = () => save('dispositivos.json', devices);

function start(id) {
  const u = devices[id], k = kids[id] ||= { token: rnd(), media: rnd(), seen: Date.now() };
  fs.mkdirSync(dir + id, { recursive: true });
  const env = { ...process.env, CLAVE: rnd(), INTERNO: k.token, MEDIAKEY: k.media, PORT: String(u.port), HOST: '127.0.0.1' };
  delete env.NUMERO;
  k.proc = spawn(process.execPath, [fileURLToPath(new URL('server.js', import.meta.url))], { cwd: dir + id, stdio: 'ignore', env });
  k.proc.on('exit', () => setTimeout(() => devices[id] && start(id), 5000));
}
function remove(id) {
  delete devices[id]; persist();
  kids[id]?.proc.kill(); delete kids[id];
  setTimeout(() => fs.rmSync(dir + id, { recursive: true, force: true }), 2000);
}
// Libera los huecos de quien abrió la app y nunca escaneó
setInterval(() => {
  for (const id of Object.keys(devices))
    if (!fs.existsSync(dir + id + '/numero.txt') && Date.now() - kids[id].seen > 600000) remove(id);
}, 60000);
process.on('exit', () => Object.values(kids).forEach(k => k.proc?.kill()));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit());
const note = (res, msg, code = 200) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width"><h2 style="font-family:Arial;text-align:center;padding:40px">' + msg + '</h2>'); };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
  // La puerta fija (Worker) manda la identidad de cada iPad en ?d=
  const d = url.searchParams.get('d');
  if (url.pathname === '/' && /^[a-f0-9]{32}$/.test(d || '')) {
    const id = sha(d);
    if (!devices[id]) {
      // Solo la app (que lleva la clave dentro) puede añadir un iPad
      const key = process.env.APPKEY;
      if (!key || !(req.headers['user-agent'] || '').includes('Port32:' + key)) return note(res, 'Solo se puede entrar desde la app', 403);
      const used = Object.values(devices).map(x => x.port);
      const port = [3101, 3102, 3103, 3104, 3105].find(p => !used.includes(p));
      if (!port) return note(res, 'Ya hay 5 dispositivos');
      devices[id] = { port }; persist(); start(id);
    }
    res.writeHead(303, { Location: '/', 'Set-Cookie': `m=${d}; Path=/; HttpOnly; Max-Age=2592000` });
    return res.end();
  }
  const m = /(?:^|;\s*)m=([a-f0-9]{32})/.exec(req.headers.cookie || '')?.[1];
  let id = m && devices[sha(m)] ? sha(m) : null;
  if (id && url.pathname === '/api/logout') { remove(id); res.writeHead(200); return res.end('{}'); }
  if (id && url.pathname === '/api/ticket') tickets[ip + url.searchParams.get('id')] = { id, until: Date.now() + 300000 };
  if (!id && url.pathname === '/media') id = Object.keys(kids).find(n => kids[n].media === url.searchParams.get('k'));
  if (!id && url.pathname === '/api/upload') { const t = tickets[ip + url.searchParams.get('id')]; if (t?.until > Date.now() && devices[t.id]) id = t.id; }
  if (!id) return url.pathname === '/' ? note(res, 'Abre la app con tu dirección fija workers.dev') : (res.writeHead(401), res.end('{}'));
  kids[id].seen = Date.now();
  const out = http.request({ host: '127.0.0.1', port: devices[id].port, path: req.url, method: req.method,
    headers: { ...req.headers, 'x-interno': kids[id].token } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.on('error', () => note(res, '<meta http-equiv="refresh" content="3">Preparando tu código QR…', 502));
  req.pipe(out);
}).listen(3000, '0.0.0.0', () => { console.log('Servidor listo'); Object.keys(devices).forEach(start); });
