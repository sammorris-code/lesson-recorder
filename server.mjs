import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { recordScenario } from './lib/recorder.mjs';
import { validateScenario } from './lib/scenario.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 8080;
const OUT = path.join(os.tmpdir(), 'recordings');
fs.mkdirSync(OUT, { recursive: true });
const ALLOWED = (process.env.ALLOWED_HOSTS || 'studio.code.org,levelbuilder-studio.code.org').split(',').map((s) => s.trim());
const ALLOW_LOCAL = process.env.ALLOW_LOCAL === '1'; // tests only
const MAX_CODE = 6000;

const allowUrl = (u) => {
  try {
    const x = new URL(u);
    if (ALLOW_LOCAL && (x.hostname === 'localhost' || x.protocol === 'file:')) return true;
    return x.protocol === 'https:' && ALLOWED.includes(x.hostname);
  } catch { return false; }
};

let s3 = null;
async function presign(file, key) {
  if (!process.env.S3_BUCKET) return null;
  const { S3Client, PutObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
  const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
  s3 ||= new S3Client({});
  const Key = `${process.env.S3_PREFIX || ''}recordings/${key}`;
  await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key, Body: fs.createReadStream(file), ContentType: 'video/mp4' }));
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key, ResponseContentDisposition: `attachment; filename="${key}"` }), { expiresIn: 3600 });
}

function buildScenario(b) {
  const steps = [];
  if (b.signIn) steps.push({ login: true });
  steps.push({ goto: b.url, settle: 2500 });
  steps.push({ waitFor: b.editor || '.cm-content', timeout: 60 });
  if (b.file !== '') steps.push({ click: { text: b.file || 'main.py', exact: true } }, { wait: 1 });
  steps.push({ saveEditor: true });
  steps.push({ wait: 1.5 }, { action: 'start' });
  steps.push({ clearEditor: true });
  steps.push({ type: b.code, mode: 'api' });
  steps.push({ wait: 1 });
  if (b.run !== false) steps.push({ run: true, timeout: 180, after: 4 });
  steps.push({ action: 'stop' }, { restoreEditor: true });
  return { typing: { cps: 13 }, steps };
}

function applyOptions(sc, o = {}) {
  const w = Math.round(+o.width), h = Math.round(+o.height);
  if (w && h) sc.output = { width: w, height: h };
  if (+o.zoom) sc.zoom = +o.zoom;
  if (+o.cps) sc.typing = { ...(sc.typing || {}), cps: +o.cps };
  return sc;
}

let busy = false;
const readBody = (req) => new Promise((res, rej) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 50000) { rej(new Error('Too large')); req.destroy(); } }); req.on('end', () => res(s)); });

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/healthz') return res.end('ok');
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(fs.readFileSync(path.join(__dirname, 'public/index.html')));
    }
    if (req.method === 'GET' && u.pathname.startsWith('/videos/')) {
      const f = path.join(OUT, path.basename(u.pathname));
      if (!fs.existsSync(f)) { res.statusCode = 404; return res.end('Not found (recordings are temporary)'); }
      res.setHeader('content-type', 'video/mp4');
      res.setHeader('content-disposition', `inline; filename="${path.basename(f)}"`);
      return fs.createReadStream(f).pipe(res);
    }
    if (req.method === 'POST' && u.pathname === '/api/record') {
      const b = JSON.parse(await readBody(req) || '{}');
      res.setHeader('content-type', 'application/x-ndjson');
      res.setHeader('cache-control', 'no-store');
      const send = (o) => res.write(JSON.stringify(o) + '\n');
      if (!b.scenario && !allowUrl(b.url)) { send({ error: `That page isn't allowed. Use a https://studio.code.org/... lesson link.` }); return res.end(); }
      let scenario;
      try {
        if (b.scenario) {
          const raw = typeof b.scenario === 'string' ? JSON.parse(b.scenario) : b.scenario;
          scenario = validateScenario(applyOptions(raw, b.options), allowUrl);
        } else {
          if (typeof b.code !== 'string' || !b.code.trim() || b.code.length > MAX_CODE) throw new Error(`Paste the code to type (up to ${MAX_CODE} characters).`);
          if (!allowUrl(b.url)) throw new Error("That page isn't allowed. Use a https://studio.code.org/... lesson link.");
          scenario = validateScenario(applyOptions(buildScenario(b), b.options), allowUrl);
        }
      } catch (e) { send({ error: b.scenario ? 'Scenario problem: ' + e.message : e.message }); return res.end(); }
      if (busy) { send({ error: 'Another recording is running on this instance. Try again in a minute.' }); return res.end(); }
      busy = true;
      const id = crypto.randomBytes(5).toString('hex');
      const file = path.join(OUT, `lesson-${id}.mp4`);
      const hb = setInterval(() => send({ ping: 1 }), 10000); // keep the stream alive
      try {
        const r = await recordScenario(scenario, {
          outPath: file,
          log: (m) => send({ log: m }),
          credentials: { email: process.env.CODE_ORG_EMAIL, password: process.env.CODE_ORG_PASSWORD },
          allowUrl,
        });
        const link = (await presign(file, path.basename(file))) || `/videos/${path.basename(file)}`;
        send({ done: true, url: link, seconds: Math.round(r.seconds) });
      } catch (e) {
        let shot;
        if (e.screenshot && fs.existsSync(e.screenshot)) shot = 'data:image/png;base64,' + fs.readFileSync(e.screenshot).toString('base64');
        send({ error: e.message, screenshot: shot });
      } finally { clearInterval(hb); busy = false; res.end(); }
      return;
    }
    res.statusCode = 404; res.end('Not found');
  } catch (e) { if (!res.headersSent) res.statusCode = 500; res.end(String(e.message)); }
});
server.requestTimeout = 0;
server.listen(PORT, () => console.log('lesson-recorder listening on', PORT));
