// Validates an uploaded scenario. Only these step types exist; nothing here can run arbitrary code.
const KEYS = new Set(['Enter','Escape','Tab','ArrowDown','ArrowUp','Control+End','Control+Home','PageDown','PageUp','Control+A','Backspace','Delete']);
const isStr = (x, n = 300) => typeof x === 'string' && x.length > 0 && x.length <= n;
const target = (t, where) => {
  if (isStr(t)) return;
  if (t && typeof t === 'object' && (isStr(t.text) || (isStr(t.role, 30) && (t.name == null || isStr(t.name))))) return;
  throw new Error(`${where}: target must be a selector string, {text, exact?} or {role, name?}`);
};
export function validateScenario(sc, allowUrl) {
  if (!sc || typeof sc !== 'object') throw new Error('Scenario must be a JSON object');
  if (!Array.isArray(sc.steps) || !sc.steps.length) throw new Error('Scenario needs a non-empty "steps" array');
  if (sc.steps.length > 500) throw new Error('Too many steps (max 500)');
  let typed = 0, waits = 0;
  const out = [];
  sc.steps.forEach((st, i) => {
    const w = `Step ${i + 1}`;
    if (!st || typeof st !== 'object') throw new Error(`${w}: not an object`);
    if (st.login) { out.push({ login: true }); return; }
    if (st.goto != null) { if (!allowUrl(st.goto)) throw new Error(`${w}: page not allowed (${String(st.goto).slice(0, 80)})`); out.push({ goto: st.goto, settle: Math.min(+st.settle || 2000, 10000) }); return; }
    if (st.wait != null) { const n = Math.min(Math.max(+st.wait || 0, 0), 120); waits += n; out.push({ wait: n }); return; }
    if (st.waitFor != null) { target(st.waitFor, w); out.push({ waitFor: st.waitFor, timeout: Math.min(+st.timeout || 60, 180) }); return; }
    if (st.hover != null) { target(st.hover, w); out.push({ hover: st.hover }); return; }
    if (st.click != null) { target(st.click, w); out.push(st.optional ? { click: st.click, optional: true } : { click: st.click }); return; }
    if (st.clickAt) {
      const c = st.clickAt; const ok = (v, m) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= m;
      if (!c || !ok(c.x, 4000) || !ok(c.y, 4000)) throw new Error(`${w}: clickAt needs numeric x and y`);
      out.push({ clickAt: { x: c.x, y: c.y }, after: Math.min(+st.after || 0.4, 10) }); return;
    }
    if (st.draw) {
      const d = st.draw; const ok = (v) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= 4000;
      if (!d || !Array.isArray(d.strokes) || !d.strokes.length || d.strokes.length > 12) throw new Error(`${w}: draw needs 1-12 strokes`);
      const strokes = d.strokes.map((pts) => {
        if (!Array.isArray(pts) || pts.length < 2 || pts.length > 60 || !pts.every((q) => Array.isArray(q) && q.length === 2 && ok(q[0]) && ok(q[1]))) throw new Error(`${w}: each stroke needs 2-60 [x,y] points`);
        return pts;
      });
      out.push({ draw: { strokes, jitter: Math.max(0, Math.min(+d.jitter || 0, 6)), ms: Math.max(200, Math.min(+d.ms || 700, 4000)) }, after: Math.min(+st.after || 0.6, 10) }); return;
    }
    if (st.press != null) { if (!KEYS.has(st.press)) throw new Error(`${w}: key not allowed (${st.press})`); out.push({ press: st.press }); return; }
    if (st.type != null) {
      if (typeof st.type !== 'string' || st.type.length > 8000) throw new Error(`${w}: "type" must be text up to 8000 characters`);
      typed += st.type.length;
      if (st.into != null && st.into !== false) target(st.into, w);
      out.push({ type: st.type, into: st.into, at: st.at === 'keep' ? 'keep' : undefined, mode: st.mode === 'keys' ? 'keys' : 'api' }); return;
    }
    if (st.run) { const r = st.run === true ? {} : st.run; out.push({ run: true, selector: isStr(r.selector, 120) ? r.selector : undefined, button: isStr(r.button, 30) ? r.button : undefined, busy: isStr(r.busy, 30) ? r.busy : undefined, minWait: Math.min(+r.minWait || 6, 60), timeout: Math.min(+r.timeout || 180, 600), after: Math.min(+r.after || 4, 30) }); return; }
    if (st.scroll) { if (st.scroll.selector != null && !isStr(st.scroll.selector)) throw new Error(`${w}: bad scroll selector`); out.push({ scroll: { selector: st.scroll.selector, by: Math.max(-3000, Math.min(+st.scroll.by || 300, 3000)) }, after: Math.min(+st.after || 0.5, 10) }); return; }
    if (st.insertAt) {
      const a = st.insertAt;
      if (!a || !isStr(a.find, 500) || typeof a.text !== 'string' || !a.text || a.text.length > 4000) throw new Error(`${w}: insertAt needs "find" and "text"`);
      typed += a.text.length;
      out.push({ insertAt: { find: a.find, text: a.text, where: a.where === 'before' ? 'before' : 'after', all: !!a.all, occurrence: Math.max(1, Math.min(+a.occurrence || 1, 50)) } }); return;
    }
    if (st.setEditor != null) { if (typeof st.setEditor !== 'string' || st.setEditor.length > 12000) throw new Error(`${w}: setEditor must be text up to 12000 characters`); out.push({ setEditor: st.setEditor }); return; }
    if (st.saveEditor) { out.push({ saveEditor: isStr(st.saveEditor, 40) ? st.saveEditor : true }); return; }
    if (st.restoreEditor) { out.push({ restoreEditor: isStr(st.restoreEditor, 40) ? st.restoreEditor : true }); return; }
    if (st.clearEditor) { out.push({ clearEditor: true }); return; }
    if (st.action === 'start' || st.action === 'stop') { out.push({ action: st.action }); return; }
    throw new Error(`${w}: unknown step ${JSON.stringify(st).slice(0, 80)}`);
  });
  if (typed > 40000) throw new Error('Too much text to type in one video (max 40,000 characters)');
  if (waits > 900) throw new Error('Too much total waiting (max 15 minutes)');
  const o = sc.output || sc.viewport || {};
  const clamp = (n, a, b) => Math.min(Math.max(n, a), b);
  const even = (n) => n - (n % 2);
  const ow = even(clamp(Math.round(+o.width) || 1600, 800, 1920)), oh = even(clamp(Math.round(+o.height) || 900, 450, 1080));
  let zoom = clamp(+sc.zoom || 1, 1, 2.5), viewport, ow2 = ow, oh2 = oh;
  const L = sc.layout;
  if (L && +L.width && +L.height) {
    // fixed page layout (CSS px) independent of the video size: the video scales up/down from it, so pixel coordinates stay valid
    const lw = clamp(Math.round(+L.width), 640, 2400), lh = clamp(Math.round(+L.height), 360, 1400);
    zoom = clamp(Math.min(ow / lw, 1080 / lh), 0.5, 3);
    ow2 = even(Math.round(lw * zoom)); oh2 = even(Math.round(lh * zoom));
    viewport = { width: lw, height: lh };
  } else {
    viewport = { width: Math.max(640, Math.round(ow / zoom)), height: Math.max(360, Math.round(oh / zoom)) };
  }
  const sharp = clamp(+sc.sharp || 1, 1, 2);
  return {
    output: { width: ow2, height: oh2 },
    zoom: zoom * sharp,
    viewport,
    typing: { cps: clamp(+sc.typing?.cps || 13, 3, 40), follow: +sc.typing?.follow > 0 ? clamp(+sc.typing.follow, 0.15, 0.9) : 0, followMax: +sc.typing?.follow > 0 && +sc.typing?.followMax > 0 ? clamp(+sc.typing.followMax, +sc.typing.follow, 0.95) : 0 },
    editor: isStr(sc.editor, 100) ? sc.editor : undefined,
    steps: out,
  };
}
