// AUREUM — application shell: state machine, camera direction, UI, input, test hooks.
import * as THREE from 'three';
import { createSim, FIXED_DT } from './physics.js';
import { createView } from './scene.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const CHAPTERS = [
  { id: 'ignite', name: '启幕', regions: ['ignite', 'descent'] },
  { id: 'fork', name: '分形', regions: ['forkUpper', 'forkLower', 'merge'] },
  { id: 'lever', name: '机关', regions: ['lever'] },
  { id: 'ascent', name: '攀升', regions: ['ascent'] },
  { id: 'finale', name: '终章', regions: ['vortex', 'core'] },
];

const S = {
  sim: null, view: null,
  state: 'idle',           // idle | running | done
  complete: false,
  paused: false,
  speed: 1,
  follow: true,
  accum: 0,
  resetting: false,
  finalElapsed: 0,
  finaleShownAt: 0,
  dragging: false,
  hoverIndex: -1,
  ready: false,
};

/* ------------------------------------------------------------------ UI helpers */
const ui = {
  status: $('st-status'), toppled: $('st-toppled'), total: $('st-total'), time: $('st-time'),
  removed: $('st-removed'), missed: $('st-missed'), chapters: $('chapters'),
  intro: $('intro'), finale: $('finale'), toast: $('toast'),
  btnPause: $('btn-pause'), btnFollow: $('btn-follow'), btnReset: $('btn-reset'),
  speedBtns: [...document.querySelectorAll('#speed-group button')],
  finKicker: $('fin-kicker'), finTitle: $('fin-title'), finSub: $('fin-sub'), finStats: $('fin-stats'),
};
const chEls = CHAPTERS.map((c) => {
  const el = document.createElement('div');
  el.className = 'ch';
  el.innerHTML = `<span class="nm">${c.name}</span><span class="bar"><i></i></span><span class="pct">0%</span>`;
  ui.chapters.appendChild(el);
  return { el, fill: el.querySelector('i'), pct: el.querySelector('.pct') };
});

let toastTimer = 0;
function toast(msg, ms = 2200) {
  ui.toast.textContent = msg;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), ms);
}

function chapterProgress(stats) {
  return CHAPTERS.map((c) => {
    let total = 0, toppled = 0, removed = 0, active = false;
    for (const r of c.regions) {
      const s = stats[r];
      if (!s) continue;
      total += s.total; toppled += s.toppled; removed += s.removed;
      if (s.toppled > 0 && s.toppled < s.total - s.removed) active = true;
    }
    return { total, toppled, removed, pct: total ? toppled / Math.max(1, total - removed) : 0, active };
  });
}

let lastHud = 0;
function updateHud(force = false) {
  const sim = S.sim;
  if (!sim) return;
  const now = performance.now();
  if (!force && now - lastHud < 90) return;
  lastHud = now;

  const stats = sim.regionStats();
  const total = sim.route.dominoes.length;
  const removed = sim.removed.size;
  const toppled = sim.toppleCount;
  const elapsed = sim.started ? (S.state === 'done' && S.finalElapsed ? S.finalElapsed : sim.time - sim.startedAt) : 0;

  // status pill
  let txt = '待触发', cls = '';
  if (S.state === 'running') { if (S.paused) { txt = '已暂停'; cls = 'paused'; } else { txt = '连锁中'; cls = 'running'; } }
  else if (S.state === 'done') { txt = S.complete ? '完成' : '中断'; cls = 'done'; }
  if (ui.status.textContent !== txt) ui.status.textContent = txt;
  ui.status.className = cls;

  ui.toppled.textContent = String(toppled);
  ui.total.textContent = String(total);
  ui.time.textContent = `${elapsed.toFixed(1)} s`;
  ui.removed.textContent = String(removed);
  ui.removed.className = removed > 0 ? 'rem' : '';
  ui.missed.textContent = String(S.state === 'idle' ? total - removed : total - removed - toppled);

  const prog = chapterProgress(stats);
  let curAssigned = false;
  prog.forEach((p, i) => {
    const e = chEls[i];
    e.fill.style.width = `${(p.pct * 100).toFixed(1)}%`;
    const pctTxt = `${Math.round(p.pct * 100)}%`;
    if (e.pct.textContent !== pctTxt) e.pct.textContent = pctTxt;
    const done = p.pct >= 0.999 && p.toppled > 0;
    let cls = 'ch';
    if (done) cls += ' done';
    else if (!curAssigned && (p.active || (S.state !== 'idle' && p.toppled > 0)) ) { cls += ' active'; curAssigned = true; }
    else if (!curAssigned && S.state !== 'idle' && i === prog.findIndex((q) => q.toppled < q.total - q.removed)) { cls += ' active'; curAssigned = true; }
    if (e.el.className !== cls) e.el.className = cls;
  });

  // pause button
  const pauseLabel = (S.state === 'running' && S.paused) ? '▶ 继续' : '❚❚ 暂停';
  if (ui.btnPause.textContent !== pauseLabel) ui.btnPause.textContent = pauseLabel;
  ui.btnPause.classList.toggle('on', S.state === 'running' && S.paused);
}

function syncButtons() {
  ui.btnFollow.classList.toggle('on', S.follow);
  for (const b of ui.speedBtns) b.classList.toggle('on', Number(b.dataset.speed) === S.speed);
}

/* ------------------------------------------------------------------ actions */
function setSpeed(v) {
  S.speed = v;
  syncButtons();
}

function setFollow(on, silent = false) {
  if (S.follow === on) return;
  S.follow = on;
  syncButtons();
  if (!silent) toast(on ? '自动跟随：开启' : '自动跟随：关闭 · 自由视角');
}

function togglePause(force) {
  if (S.state !== 'running') return;
  S.paused = force === undefined ? !S.paused : !!force;
  updateHud(true);
}

function startChain() {
  if (S.state !== 'idle' || !S.sim || S.resetting) return;
  if (!S.sim.launch(0, 30)) return;
  S.state = 'running';
  S.accum = 0;
  ui.intro.classList.add('hide');
  ui.finale.className = 'hide';
  S.view.rig.lastInteraction = -1e9;
  updateHud(true);
}

function removeAt(i) {
  const sim = S.sim;
  if (!sim || S.state !== 'idle') return false;
  if (i === 0) { toast('第 1 块为点火牌，点击它将触发连锁'); return false; }
  if (!sim.removeDomino(i)) return false;
  toast(`已移除第 ${i + 1} 块骨牌 · 连锁将在缺口处断开`);
  updateHud(true);
  return true;
}

function finish(complete) {
  if (S.state !== 'running') return;
  const sim = S.sim;
  const total = sim.route.dominoes.length;
  const removed = sim.removed.size;
  const toppled = sim.toppleCount;
  const missed = total - removed - toppled;
  S.state = 'done';
  S.complete = complete;
  S.paused = false;
  S.finalElapsed = sim.time - sim.startedAt;
  S.finaleShownAt = performance.now();

  if (complete) {
    ui.finale.className = 'show';
    ui.finKicker.textContent = 'Cascade Complete';
    ui.finTitle.textContent = 'AUREUM';
    ui.finSub.textContent = removed > 0 ? '黄金漩涡 · 穿越缺口，依旧圆满' : '黄金漩涡 · 全部骨牌依次倾倒';
    ui.finStats.textContent = `${toppled} / ${total} 块骨牌 · 链式时间 ${S.finalElapsed.toFixed(1)} s${missed ? ` · 未波及 ${missed}` : ''}`;
  } else {
    ui.finale.className = 'show fail';
    ui.finKicker.textContent = 'Chain Interrupted';
    ui.finTitle.textContent = '连锁中断';
    ui.finSub.textContent = removed > 0 ? '反应链在缺口处停止 —— 重置后可重新尝试' : '反应链在此处停止 —— 重置后可重新尝试';
    ui.finStats.textContent = `${toppled} / ${total} 块已倾倒 · 未波及 ${missed} 块 · 链式时间 ${S.finalElapsed.toFixed(1)} s`;
  }
  updateHud(true);
}

async function resetAll() {
  if (S.resetting || !S.ready) return;
  S.resetting = true;
  ui.btnReset.textContent = '⟳ …';
  await new Promise((r) => setTimeout(r, 30));
  try {
    const old = S.sim;
    const next = await createSim(null);
    S.sim = next;
    S.view.setSim(next);
    try { old.world.free(); } catch (e) { /* ignore */ }
    S.state = 'idle'; S.complete = false; S.paused = false; S.speed = 1; S.accum = 0;
    S.follow = true; S.finalElapsed = 0; S.hoverIndex = -1;
    S.view.setHover(-1);
    S.view.resetRig();
    S.view.rig.lastInteraction = -1e9;
    S.view.sync(0, 0.016, true);
    ui.finale.className = 'hide';
    ui.intro.classList.remove('hide');
    syncButtons();
    updateHud(true);
  } finally {
    ui.btnReset.textContent = '⟲ 重置';
    S.resetting = false;
  }
}

/* ------------------------------------------------------------------ camera direction */
const SPI = new THREE.Vector3();
const focusTmp = new THREE.Vector3();
const camTmp = new THREE.Vector3();

function updateCamera(dt, now) {
  const sim = S.sim, view = S.view;
  const rig = view.rig;
  if (S.state === 'idle') {
    if (now - rig.lastInteraction > 4500 && !S.dragging) rig.goalYaw += dt * 0.035;
    return;
  }
  if (!S.follow) return;

  const r = sim.route.meta.spiral;
  SPI.set(r.cx, 0.5, r.cz);

  // 1) lead of the cascade: the most recently toppled domino
  let leadIdx = -1, maxT = -1;
  const N = sim.route.dominoes.length;
  for (let i = 0; i < N; i++) {
    if (sim.toppled[i] && sim.toppleTime[i] > maxT) { maxT = sim.toppleTime[i]; leadIdx = i; }
  }
  if (leadIdx >= 0) {
    const b = sim.dominoBodies[leadIdx];
    if (b) { const t = b.translation(); focusTmp.set(t.x, t.y + 0.25, t.z); }
    else focusTmp.set(0, 0, 0);
  } else {
    const d = sim.route.dominoes[0];
    focusTmp.set(d.pos[0], d.pos[1], d.pos[2]);
  }

  // 2) rolling balls pull the focus forward
  let ballLead = null;
  for (let i = 0; i < sim.ballBodies.length; i++) {
    const v = sim.ballBodies[i].linvel();
    const sp = Math.hypot(v.x, v.y, v.z);
    if (sp > 0.55) {
      const t = sim.ballBodies[i].translation();
      camTmp.set(t.x, t.y + 0.12, t.z);
      const distToLead = camTmp.distanceTo(focusTmp);
      if (distToLead < 16 && distToLead > 0.4) {
        const w = clamp((distToLead - 0.4) / 3.0, 0, 1) * 0.55;
        focusTmp.lerp(camTmp, w);
        ballLead = camTmp;
      }
    }
  }

  const stats = sim.regionStats();
  const vx = stats.vortex || { total: 1, toppled: 0 };
  const coreDone = stats.core && stats.core.toppled > 0;
  let dist = 7.6, pitch = 0.44;

  if (coreDone) {
    focusTmp.lerp(SPI, 0.88);
    if (S.complete) {
      // frame the golden rose in the lower two thirds, leaving the top for the title card
      focusTmp.copy(SPI); focusTmp.z += 3.4;
      dist = 27.5; pitch = 1.02;
    } else {
      dist = 14; pitch = 0.72;
    }
  } else if (vx.toppled > 0) {
    const frac = vx.toppled / Math.max(1, vx.total);
    focusTmp.lerp(SPI, 0.22 + 0.46 * frac);
    dist = 11.5 + 3.5 * frac;
    pitch = 0.6 + 0.22 * frac;
  } else if ((stats.ascent && stats.ascent.toppled > 0) || (stats.lever && stats.lever.toppled >= 2)) {
    dist = ballLead ? 8.2 : 9.0;
    pitch = 0.5;
  } else if (stats.forkUpper && (stats.forkUpper.toppled > 0 || stats.forkLower.toppled > 0 || stats.merge.toppled > 0)) {
    dist = 8.4;
    pitch = 0.5;
  } else if (stats.ignite && (stats.ignite.toppled > 1 || stats.descent.toppled > 0)) {
    dist = ballLead ? 7.0 : 7.6;
    pitch = 0.42;
  } else {
    dist = 6.6;
    pitch = 0.38;
  }

  rig.goalTarget.copy(focusTmp);
  rig.goalDist += (dist - rig.goalDist) * (1 - Math.exp(-dt * 2.2));
  if (now - rig.lastInteraction > 4500 && !S.dragging) {
    // gentle cinematic orbiting + stage pitch when the user is not steering
    rig.goalPitch += (pitch - rig.goalPitch) * (1 - Math.exp(-dt * 1.8));
    const yawSpeed = coreDone ? 0.05 : 0.085;
    rig.goalYaw += dt * yawSpeed;
  }
}

/* ------------------------------------------------------------------ input */
function bindInput() {
  const el = S.view.renderer.domElement;
  let drag = null;

  const orbit = (dx, dy) => {
    const rig = S.view.rig;
    rig.goalYaw -= dx * 0.0052;
    rig.goalPitch = clamp(rig.goalPitch + dy * 0.0042, 0.05, 1.46);
    rig.lastInteraction = performance.now();
  };
  const pan = (dx, dy) => {
    const rig = S.view.rig;
    const k = rig.goalDist * 0.0015;
    const cy = Math.cos(rig.goalYaw), sy = Math.sin(rig.goalYaw);
    rig.goalTarget.x += -dx * k * cy;
    rig.goalTarget.z += dx * k * sy;
    rig.goalTarget.y += dy * k;
    rig.lastInteraction = performance.now();
    if (S.follow) setFollow(false);
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    el.setPointerCapture?.(e.pointerId);
    drag = {
      x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, btn: e.button, moved: false,
      pan: e.button === 2 || e.button === 1 || e.shiftKey, id: e.pointerId,
    };
    S.dragging = true;
    el.style.cursor = 'grabbing';
  });

  el.addEventListener('pointermove', (e) => {
    if (drag && drag.id === e.pointerId) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5) drag.moved = true;
      if (drag.moved) {
        if (drag.pan) pan(dx, dy); else orbit(dx, dy);
      }
      return;
    }
    if (e.pointerType === 'mouse') {
      const i = S.view.pickDomino(e.clientX, e.clientY);
      if (i !== S.hoverIndex) {
        S.hoverIndex = i;
        S.view.setHover(i);
      }
      if (S.state === 'idle') el.style.cursor = i === 0 ? 'pointer' : (i > 0 ? 'cell' : 'grab');
      else el.style.cursor = i >= 0 ? 'pointer' : 'grab';
    }
  });

  const endDrag = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    S.dragging = false;
    el.style.cursor = 'grab';
    S.view.rig.lastInteraction = performance.now();
    if (d.moved) return;
    // it's a click
    const i = S.view.pickDomino(e.clientX, e.clientY);
    if (i < 0) return;
    if (S.state === 'idle') {
      if (d.btn === 0 && i === 0) startChain();
      else if (d.btn === 0 || d.btn === 2) removeAt(i);
      else if (d.btn === 2) { /* nothing */ }
    } else if (S.state === 'running' || S.state === 'done') {
      // focus the camera on the clicked domino (only in free mode it re-targets)
      if (d.btn === 2) { /* reserved */ }
    }
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', (e) => { if (drag && drag.id === e.pointerId) { drag = null; S.dragging = false; el.style.cursor = 'grab'; } });
  el.addEventListener('contextmenu', (e) => e.preventDefault());

  // wheel zoom
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rig = S.view.rig;
    const f = Math.exp(clamp(e.deltaY, -240, 240) * 0.0012);
    rig.goalDist = clamp(rig.goalDist * f, 2.2, 80);
    rig.lastInteraction = performance.now();
    if (S.follow && S.state !== 'idle') setFollow(false);
  }, { passive: false });

  // pinch zoom (touch)
  let pinch = null;
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    }
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinch) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      const rig = S.view.rig;
      rig.goalDist = clamp(rig.goalDist * (pinch / Math.max(1, d)), 2.2, 80);
      pinch = d;
      rig.lastInteraction = performance.now();
      if (S.follow && S.state !== 'idle') setFollow(false);
    }
  }, { passive: true });

  // keyboard
  window.addEventListener('keydown', (e) => {
    if (e.target && /input|textarea/i.test(e.target.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); togglePause(); }
    else if (e.key === 'r' || e.key === 'R') resetAll();
    else if (e.key === 'f' || e.key === 'F') setFollow(!S.follow);
    else if (e.key === '1') setSpeed(1);
    else if (e.key === '2') setSpeed(0.5);
    else if (e.key === '3') setSpeed(0.25);
    else if (e.key === '4') setSpeed(0.1);
  });
}

function bindUI() {
  ui.btnPause.addEventListener('click', () => togglePause());
  ui.btnFollow.addEventListener('click', () => setFollow(!S.follow));
  ui.btnReset.addEventListener('click', () => resetAll());
  for (const b of ui.speedBtns) b.addEventListener('click', () => setSpeed(Number(b.dataset.speed)));
}

/* ------------------------------------------------------------------ main loop */
let lastNow = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dtReal = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;
  const sim = S.sim;
  if (!sim) return;

  if (S.state === 'running' && !S.paused && !S.resetting) {
    S.accum += dtReal * S.speed;
    let steps = 0;
    const maxSteps = 600;
    while (S.accum >= FIXED_DT && steps < maxSteps) {
      sim.step();
      S.accum -= FIXED_DT;
      steps++;
    }
    if (steps >= maxSteps) S.accum = 0;

    // completion / stall detection
    const stats = sim.regionStats();
    const coreDone = stats.core && stats.core.toppled >= 1;
    let ballFast = false;
    for (const b of sim.ballBodies) {
      const v = b.linvel();
      if (Math.hypot(v.x, v.y, v.z) > 0.14) { ballFast = true; break; }
    }
    if (coreDone) finish(true);
    else if (sim.time - sim.startedAt > 2.5 && sim.time - sim.lastToppleAt > 8 && !ballFast) finish(false);
  }

  updateCamera(dtReal, now);
  S.view.sync(sim.time, dtReal, S.paused || S.state !== 'running');
  S.view.applyCamera(dtReal);
  S.view.renderer.render(S.view.scene, S.view.camera);

  updateHud();
  // fade the finale banner after a while
  if (S.state === 'done' && now - S.finaleShownAt > 11000 && !ui.finale.classList.contains('hide')) {
    ui.finale.classList.add('hide');
  }
}

/* ------------------------------------------------------------------ test hooks */
function exposeHooks() {
  window.__DOMINO__ = {
    get sim() { return S.sim; },
    get state() { return S.state; },
    get paused() { return S.paused; },
    get speed() { return S.speed; },
    get follow() { return S.follow; },
    get ready() { return S.ready; },
    start: () => { startChain(); return S.state; },
    pause: () => { togglePause(true); return S.paused; },
    resume: () => { togglePause(false); return S.paused; },
    setSpeed: (v) => { setSpeed(v); return S.speed; },
    setFollow: (b) => { setFollow(!!b, true); return S.follow; },
    removeAt: (i) => removeAt(i),
    reset: () => resetAll(),
    stats: () => {
      const sim = S.sim;
      const st = sim.regionStats();
      const out = { state: S.state, paused: S.paused, speed: S.speed, follow: S.follow,
        toppled: sim.toppleCount, total: sim.route.dominoes.length, removed: sim.removed.size,
        time: sim.started ? sim.time - sim.startedAt : 0, regions: {} };
      for (const k of Object.keys(st)) out.regions[k] = { toppled: st[k].toppled, total: st[k].total };
      return out;
    },
    camera: () => {
      const r = S.view.rig;
      return { target: [r.target.x, r.target.y, r.target.z], dist: r.dist, yaw: r.yaw, pitch: r.pitch,
        pos: [S.view.camera.position.x, S.view.camera.position.y, S.view.camera.position.z] };
    },
    setCamera: (yaw, pitch, dist, tx, ty, tz) => {
      const r = S.view.rig;
      if (yaw != null) r.goalYaw = r.yaw = yaw;
      if (pitch != null) r.goalPitch = r.pitch = pitch;
      if (dist != null) r.goalDist = r.dist = dist;
      if (tx != null) { r.target.set(tx, ty, tz); r.goalTarget.set(tx, ty, tz); }
    },
    worldToScreen: (i) => {
      const b = S.sim.dominoBodies[i];
      if (!b) return null;
      const t = b.translation();
      const v = new THREE.Vector3(t.x, t.y, t.z).project(S.view.camera);
      const r = S.view.renderer.domElement.getBoundingClientRect();
      return [(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top];
    },
    // fast-forward the simulation without rendering (for automated verification)
    advance: (seconds) => {
      const n = Math.round(seconds / FIXED_DT);
      for (let k = 0; k < n; k++) S.sim.step();
      return S.sim.toppleCount;
    },
  };
}

/* ------------------------------------------------------------------ boot */
async function boot() {
  try {
    const sim = await createSim(null);
    S.sim = sim;
    S.view = createView($('stage'), sim);
    bindUI();
    bindInput();
    exposeHooks();
    S.view.sync(0, 0.016, true);
    S.ready = true;
    updateHud(true);
    lastNow = performance.now();
    requestAnimationFrame(frame);
    $('loading').classList.add('gone');
    setTimeout(() => { const l = $('loading'); if (l) l.style.display = 'none'; }, 900);
  } catch (err) {
    console.error(err);
    const lt = $('loading-text');
    if (lt) lt.textContent = '初始化失败：' + (err && err.message ? err.message : String(err));
  }
}
boot();