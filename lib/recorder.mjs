// Core: drive a page like a person and record it. Used by server.mjs.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const CURSOR_JS = (cfg) => `(() => {
  if (window.top !== window) return; if (window.__lrCursor) return; window.__lrCursor = true;
  const mk = () => {
    const c = document.createElement('div');
    c.style.cssText = 'position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px) scale(${cfg.scale});transform-origin:3px 2px;filter:drop-shadow(1px 2px 2px rgba(0,0,0,.35))';
    c.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24"><path d="M3 2 L3 19 L8 14.5 L11.5 22 L14.5 20.5 L11 13.5 L18 13.5 Z" fill="${cfg.color}" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    let x = -200, y = -200;
    window.__lrMove = (px, py) => { x = px; y = py; c.style.transform = 'translate(' + px + 'px,' + py + 'px) scale(${cfg.scale})'; };
    window.__lrRipple = (px, py) => { const r = document.createElement('div'); r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border:3px solid rgba(40,120,255,.8);border-radius:50%;width:10px;height:10px;left:' + (px - 5) + 'px;top:' + (py - 5) + 'px;transition:all .5s ease-out;opacity:1'; document.documentElement.appendChild(r); requestAnimationFrame(() => { r.style.width = '44px'; r.style.height = '44px'; r.style.left = (px - 22) + 'px'; r.style.top = (py - 22) + 'px'; r.style.opacity = '0'; }); setTimeout(() => r.remove(), 600); };
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; c.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(${cfg.scale})'; }, true);
  };
  if (document.documentElement) mk(); else addEventListener('DOMContentLoaded', mk);
})();`;

/**
 * @param sc        scenario object (see README)
 * @param opts      { outPath, log(msg), credentials:{email,password}, allowUrl(url)->bool, ffmpeg }
 * @returns         { out, seconds, screenshot? }
 */
export async function recordScenario(sc, opts) {
  const { outPath, log = () => {}, credentials, allowUrl = () => true, ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg' } = opts;
  log('Recorder 0.7.3 (screencast capture)');
  const vp = sc.viewport || { width: 1600, height: 900 };
  const outSize = sc.output || vp;
  const dsf = sc.zoom || 1;
  const typing = { cps: 13, jitter: 0.45, newlinePause: 0.35, hesitateChance: 0.04, follow: 0, ...(sc.typing || {}) };
  const cursorCfg = { scale: 1, color: '#ffffff', ...(sc.cursor || {}) };
  const editorSel = sc.editor || '.cm-content';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-'));

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--hide-scrollbars'],
  });
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dsf });
  await ctx.addInitScript(CURSOR_JS(cursorCfg));
  const t0 = Date.now();
  const page = await ctx.newPage();
  // Capture frames ourselves (CDP screencast) and let ffmpeg stamp them with wall-clock time,
  // so the video can never run faster or slower than what really happened.
  const cdp = await ctx.newCDPSession(page);
  let lastFrame = null, enc = null, ticker = null, encDone = null, rawPath = null, recStart = null, recEnd = null;
  cdp.on('Page.screencastFrame', (e) => {
    lastFrame = Buffer.from(e.data, 'base64');
    cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
    if (enc) enc.stdin.write(lastFrame);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: outSize.width, maxHeight: outSize.height, everyNthFrame: 1 });
  function startEnc() {
    if (enc) return;
    rawPath = path.join(tmp, 'raw.mkv');
    enc = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-use_wallclock_as_timestamps', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', 'pipe:0',
      '-vf', `fps=30,scale=${outSize.width}:${outSize.height}:flags=bicubic`, '-fps_mode', 'cfr', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', rawPath]);
    enc.stdin.on('error', () => {});
    enc.stderr.on('data', () => {});
    encDone = new Promise((res) => enc.on('close', res));
    recStart = Date.now();
    if (lastFrame) enc.stdin.write(lastFrame);
    ticker = setInterval(() => { if (lastFrame && enc) enc.stdin.write(lastFrame); }, 100);
  }
  async function stopEnc() {
    if (!enc) return;
    const e = enc; enc = null; clearInterval(ticker); recEnd = Date.now();
    if (lastFrame) e.stdin.write(lastFrame);
    await sleep(150); e.stdin.end(); await encDone;
  }
  if (!(sc.steps || []).some((x) => x.action === 'start')) startEnc();
  let cur = { x: vp.width * 0.6, y: vp.height * 0.6 };
  let saved = {}, lastKey = null, failure = null, shot = null;
  const mmove = async (x, y) => { await page.mouse.move(x, y); await page.evaluate(([a, b]) => window.__lrMove && window.__lrMove(a, b), [x, y]).catch(() => {}); };
  const mdown = async () => { await page.mouse.down(); await page.evaluate(([a, b]) => window.__lrRipple && window.__lrRipple(a, b), [cur.x, cur.y]).catch(() => {}); };
  await mmove(cur.x, cur.y);

  async function glide(to, ms = 750) {
    const from = { ...cur };
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    ms = Math.max(250, Math.min(ms, 400 + dist * 0.9));
    const steps = Math.max(14, Math.round(ms / 16));
    const arc = rand(-0.08, 0.08) * dist;
    const nx = -(to.y - from.y) / (dist || 1), ny = (to.x - from.x) / (dist || 1);
    for (let i = 1; i <= steps; i++) {
      const t = ease(i / steps), bend = Math.sin(Math.PI * t) * arc;
      await mmove(from.x + (to.x - from.x) * t + nx * bend, from.y + (to.y - from.y) * t + ny * bend);
      await sleep(ms / steps);
    }
    cur = { ...to };
  }
  async function locate(target, timeout = 30000) {
    let loc;
    if (typeof target === 'string') loc = page.locator(target).first();
    else if (target.text) loc = page.getByText(target.text, { exact: !!target.exact }).first();
    else if (target.role) loc = page.getByRole(target.role, { name: target.name }).first();
    else throw new Error('Unknown target');
    await loc.waitFor({ state: 'visible', timeout });
    await loc.scrollIntoViewIfNeeded();
    const box = await loc.boundingBox();
    return { x: box.x + box.width * rand(0.4, 0.6), y: box.y + box.height * rand(0.4, 0.6) };
  }
  async function click(target, timeout) {
    await glide(await locate(target, timeout));
    await sleep(rand(250, 450));
    await mdown(); await sleep(rand(60, 110)); await page.mouse.up();
  }
  const delaysFor = (text) => [...text].map((ch) => {
    let d = (1000 / typing.cps) * (1 + rand(-typing.jitter, typing.jitter));
    if (ch === ' ') d *= 1.3;
    if (',.:)]}'.includes(ch)) d *= 1.2;
    if (ch === '\n') d += typing.newlinePause * 1000;
    if (Math.random() < typing.hesitateChance) d += rand(150, 450);
    return Math.round(d);
  });
  // typing.follow (0.15-0.9): keep the caret about that fraction down the editor while typing, so new code
  // stays in the upper part of the screen instead of hugging the bottom edge. The editor can't normally scroll
  // past its last line, so we add invisible bottom padding (not blank lines in the file) to give it room.
  const follow = +typing.follow > 0 ? Math.min(Math.max(+typing.follow, 0.15), 0.9) : 0;
  // typing.followMax (optional, >= follow, <= 0.95): let the caret drift down to this fraction before re-centering
  // it back to `follow`. Default = follow, i.e. a gentle scroll after every line.
  const followMax = follow ? Math.min(Math.max(+typing.followMax || follow, follow), 0.95) : 0;
  async function followCaret() {
    if (!follow) return;
    await page.evaluate(({ sel, frac, max }) => {
      const v = document.querySelector(sel).cmView.view;
      const sc = v.scrollDOM, r = sc.getBoundingClientRect();
      v.contentDOM.style.setProperty('padding-bottom', Math.round(r.height * (1 - frac)) + 'px', 'important');
      const c = v.coordsAtPos(v.state.selection.main.head);
      if (!c) return;
      if (c.bottom > r.top + r.height * max + 4) sc.scrollBy({ top: c.bottom - (r.top + r.height * frac), behavior: 'smooth' });
    }, { sel: editorSel, frac: follow, max: followMax }).catch(() => {});
  }
  async function typeText(text, mode) {
    const d = delaysFor(text);
    await followCaret();
    if (mode === 'keys') {
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n') { await page.keyboard.press('Enter'); await followCaret(); } else await page.keyboard.type(text[i]);
        await sleep(d[i]);
      }
      return;
    }
    await page.evaluate(async ({ sel, text, d, frac, max }) => {
      const v = document.querySelector(sel).cmView.view;
      v.focus();
      const follow = () => {
        if (!frac) return;
        const sc = v.scrollDOM, r = sc.getBoundingClientRect();
        v.contentDOM.style.setProperty('padding-bottom', Math.round(r.height * (1 - frac)) + 'px', 'important');
        const c = v.coordsAtPos(v.state.selection.main.head);
        if (!c) return;
        if (c.bottom > r.top + r.height * max + 4) sc.scrollBy({ top: c.bottom - (r.top + r.height * frac), behavior: 'smooth' });
      };
      for (let i = 0; i < text.length; i++) {
        const pos = v.state.selection.main.head;
        v.dispatch({ changes: { from: pos, insert: text[i] }, selection: { anchor: pos + 1 }, scrollIntoView: true, userEvent: 'input.type' });
        if (text[i] === '\n') follow();
        await new Promise((r) => setTimeout(r, d[i]));
      }
    }, { sel: editorSel, text, d, frac: follow, max: followMax });
  }
  const editorDoc = () => page.evaluate((sel) => document.querySelector(sel).cmView.view.state.doc.toString(), editorSel);
  const setEditor = (text) => page.evaluate(({ sel, text }) => { const v = document.querySelector(sel).cmView.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }); }, { sel: editorSel, text });

  async function insertAt({ find, where = 'after', text, all = false, occurrence = 1 }) {
    const d = delaysFor(text);
    await page.evaluate(async ({ sel, find, where, text, all, occurrence, d }) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const v = document.querySelector(sel).cmView.view; v.focus();
      const doc0 = v.state.doc.toString(); const idx = []; let i = -1;
      while ((i = doc0.indexOf(find, i + 1)) >= 0) idx.push(i);
      if (!idx.length) throw new Error('Could not find this text in the editor: ' + find.slice(0, 60));
      const pick = all ? idx : [idx[Math.min(occurrence, idx.length) - 1]];
      let shift = 0;
      for (const base of pick) {
        let pos = base + shift + (where === 'after' ? find.length : 0);
        v.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        await sleep(450);
        for (let k = 0; k < text.length; k++) {
          v.dispatch({ changes: { from: pos, insert: text[k] }, selection: { anchor: pos + 1 }, scrollIntoView: true, userEvent: 'input.type' });
          pos++; await sleep(d[k]);
        }
        shift += text.length;
      }
    }, { sel: editorSel, find, where, text, all, occurrence, d });
  }

  async function login() {
    if (!credentials?.email || !credentials?.password) throw new Error('No demo account is configured on the server (CODE_ORG_EMAIL / CODE_ORG_PASSWORD).');
    await page.goto('https://studio.code.org/users/sign_in', { waitUntil: 'domcontentloaded' });
    const user = page.locator('#user_login').or(page.getByLabel(/email or username/i)).first();
    const pass = page.locator('#user_password').or(page.getByLabel(/^password/i)).first();
    await user.waitFor({ state: 'visible', timeout: 30000 });
    await user.fill(credentials.email);
    await pass.fill(credentials.password);
    await pass.press('Enter');
    try { await page.waitForURL((u) => !u.pathname.includes('sign_in'), { timeout: 30000 }); }
    catch { throw new Error('Sign-in did not complete. Check the demo account email and password (or whether it needs a CAPTCHA).'); }
  }

  try {
    const steps = sc.steps || [];
    for (const [i, step] of steps.entries()) {
      const kind = step.login ? 'Signing in' : step.goto ? 'Opening the lesson' : step.waitFor ? 'Waiting for the editor' : step.type != null ? 'Typing the code' : step.run ? 'Running the code' : (step.click || step.clickAt) ? 'Clicking' : step.draw ? 'Drawing' : step.wait != null ? 'Waiting' : step.action ? null : 'Preparing';
      if (kind) log(`${kind}…`);
      if (step.login) await login();
      else if (step.goto) { if (!allowUrl(step.goto)) throw new Error('URL not allowed: ' + step.goto); await page.goto(step.goto, { waitUntil: 'domcontentloaded' }); await sleep(step.settle ?? 1500);
        if (await page.getByText(/don't have access to this level/i).count()) throw new Error("The signed-in account doesn't have access to this lesson. Ask for it to be added to the course or pilot, or use an account that can open it.");
      }
      else if (step.wait != null) await sleep(step.wait * 1000);
      else if (step.waitFor) { const t = step.waitFor; const l = typeof t === 'string' ? page.locator(t) : page.getByText(t.text); await l.first().waitFor({ state: 'visible', timeout: (step.timeout ?? 60) * 1000 }); }
      else if (step.hover) await glide(await locate(step.hover));
      else if (step.clickAt) { await glide(step.clickAt); await sleep(rand(250, 450)); await mdown(); await sleep(rand(60, 110)); await page.mouse.up(); await sleep((step.after || 0.4) * 1000); }
      else if (step.draw) {
        const { strokes, jitter, ms } = step.draw;
        for (const pts of strokes) {
          const j = () => rand(-jitter, jitter);
          await glide({ x: pts[0][0] + j(), y: pts[0][1] + j() });
          await mdown(); await sleep(rand(60, 110));
          for (let i = 1; i < pts.length; i++) {
            const a0 = { x: pts[i - 1][0], y: pts[i - 1][1] }, b0 = { x: pts[i][0] + j(), y: pts[i][1] + j() };
            const n = Math.max(6, Math.round(ms / pts.length / 16));
            for (let k = 1; k <= n; k++) { const t = ease(k / n); await mmove(a0.x + (b0.x - a0.x) * t, a0.y + (b0.y - a0.y) * t); await sleep(ms / pts.length / n); }
            cur = { ...b0 };
          }
          await page.mouse.up(); await sleep(rand(150, 300));
        }
        await sleep((step.after || 0.6) * 1000);
      }
      else if (step.click) {
        // optional: skip quietly if the target isn't visible within 3 s (e.g. Submit on a level that was already submitted)
        if (step.optional) await click(step.click, 3000).catch(() => log('Optional click skipped (not visible)'));
        else await click(step.click);
      }
      else if (step.press) await page.keyboard.press(step.press);
      else if (step.saveEditor) { lastKey = typeof step.saveEditor === 'string' ? step.saveEditor : 'default'; saved[lastKey] = await editorDoc(); }
      else if (step.restoreEditor) { const k = typeof step.restoreEditor === 'string' ? step.restoreEditor : 'default'; if (saved[k] != null) await setEditor(saved[k]); }
      else if (step.clearEditor) await setEditor('');
      else if (step.type != null) {
        if (step.into !== false) await click(step.into || editorSel);
        if (step.at !== 'keep') await page.keyboard.press('Control+End');
        await sleep(rand(250, 500));
        await typeText(step.type, step.mode || 'api');
      }
      else if (step.run) {
        const label = step.button || 'Run';
        const sel = step.selector;
        const btn = sel ? page.locator(sel).first() : page.getByText(label, { exact: true }).first();
        const ready = sel ? page.locator(`${sel}:not([disabled])`).first() : btn;
        await ready.waitFor({ state: 'visible', timeout: 60000 });
        await click(sel || { text: label, exact: true });
        const busy = step.busy ? page.getByText(step.busy, { exact: true }).first() : null;
        await sleep((step.minWait ?? 6) * 1000);
        if (busy) await busy.waitFor({ state: 'hidden', timeout: (step.timeout ?? 180) * 1000 }).catch(() => {});
        await ready.waitFor({ state: 'visible', timeout: (step.timeout ?? 180) * 1000 });
        await sleep((step.after ?? 4) * 1000);
      }
      else if (step.insertAt) await insertAt(step.insertAt);
      else if (step.setEditor != null) await setEditor(step.setEditor);
      else if (step.scroll) {
        const el = step.scroll.selector ? page.locator(step.scroll.selector).first() : page.locator('body');
        const box = await el.boundingBox();
        if (box) await glide({ x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 400) }, 500);
        const total = step.scroll.by ?? 300, n = Math.max(4, Math.round(Math.abs(total) / 40));
        for (let i = 0; i < n; i++) { await page.mouse.wheel(0, total / n); await sleep(40); }
        await sleep((step.after ?? 0.5) * 1000);
      }
      else if (step.action === 'start') startEnc();
      else if (step.action === 'stop') await stopEnc();
      else throw new Error('Unknown step');
    }
  } catch (e) {
    failure = e;
    try { shot = path.join(tmp, 'error.png'); await page.screenshot({ path: shot }); } catch { shot = null; }
    // put back the learner's code even if the run failed part-way
    try { if (lastKey && saved[lastKey] != null) await setEditor(saved[lastKey]); } catch {}
  }
  await sleep(500);
  await stopEnc();
  await cdp.send('Page.stopScreencast').catch(() => {});
  await page.close().catch(() => {});
  await ctx.close().catch(() => {});
  await browser.close().catch(() => {});

  if (failure) { const err = new Error(failure.message); err.screenshot = shot; throw err; }
  if (!rawPath || !fs.existsSync(rawPath)) throw new Error('Nothing was recorded');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  log('Encoding video…');
  const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', rawPath, '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outPath]);
  if (r.status !== 0) throw new Error('Video encoding failed');
  return { out: outPath, seconds: ((recEnd ?? Date.now()) - (recStart ?? t0)) / 1000 };
}
