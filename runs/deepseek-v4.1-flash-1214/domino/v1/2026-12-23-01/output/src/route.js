// AUREUM — route design
// Pure data generator shared by the browser scene and the Node physics verifier.
import * as THREE from 'three';

export const DIM = { H: 0.72, W: 0.40, T: 0.10, S: 0.42 };
const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);

export const REGIONS = {
  ignite: { label: '启幕台', chapter: 0 },
  descent: { label: '降临', chapter: 0 },
  forkUpper: { label: '分叉 · 赤', chapter: 1 },
  forkLower: { label: '分叉 · 青', chapter: 1 },
  merge: { label: '汇流', chapter: 1 },
  lever: { label: '机关 · 杠杆', chapter: 2 },
  ascent: { label: '云端坡道', chapter: 2 },
  vortex: { label: '黄金漩涡', chapter: 3 },
  core: { label: '核心', chapter: 3 },
};

export const CHAPTERS = [
  { id: 0, name: '启幕', en: 'IGNITION', desc: '高台直线 · 金属球下坡' },
  { id: 1, name: '分合', en: 'THE EYE', desc: 'S 弯 · 分叉 · 汇流' },
  { id: 2, name: '机关', en: 'MECHANISM', desc: '闸杆 · 坡道 · 跷跷板' },
  { id: 3, name: '终章', en: 'GOLDEN VORTEX', desc: '螺旋下降 · 黄金核心' },
];

const C = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const PALETTE = {
  pearl: C(0xffe3a8),
  gold: C(0xffb347),
  amber: C(0xff9247),
  coral: C(0xff5d3a),
  teal: C(0x1fc8c6),
  champagne: C(0xffd27a),
  vermilion: C(0xff4b2e),
  sun: C(0xffd36c),
  ember: C(0xff5a24),
  core: C(0xfff0c2),
};

export function frameAxes(T) {
  const t = T.clone().normalize();
  let x = new V3().crossVectors(UP, t);
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
  x.normalize();
  const n = new V3().crossVectors(t, x).normalize();
  return { x, n, t };
}

export function quatFromTangent(T) {
  const { x, n, t } = frameAxes(T);
  const m = new THREE.Matrix4().makeBasis(x, n, t);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

export function quatHeading(thetaXZ) {
  // theta: map angle, dir = (cos, 0, sin)
  return quatFromTangent(new V3(Math.cos(thetaXZ), 0, Math.sin(thetaXZ)));
}

const deg = (d) => (d * Math.PI) / 180;

function pushDomino(route, surf, quat, opts = {}) {
  const w = opts.w ?? DIM.W;
  const h = opts.h ?? DIM.H;
  const t = opts.t ?? DIM.T;
  const n = new V3(0, 1, 0).applyQuaternion(quat);
  const pos = surf.clone().addScaledVector(n, h / 2);
  const d = {
    id: route.dominoes.length,
    region: opts.region ?? 'descent',
    kind: opts.kind ?? 'normal',
    pos: [pos.x, pos.y, pos.z],
    quat: [quat.x, quat.y, quat.z, quat.w],
    size: [w, h, t],
    color: opts.color ?? PALETTE.pearl,
    density: opts.density ?? 980,
    primary: !!opts.primary,
  };
  route.dominoes.push(d);
  return d;
}

/** Place dominoes at equal arc-length spacing along a Catmull-Rom curve (surface centerline). */
function addCurveDominoes(route, pts, optsBase = {}) {
  const points = pts.map((p) => (p.isVector3 ? p.clone() : new V3(p[0], p[1], p[2])));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const len = curve.getLength();
  let n = optsBase.count ?? Math.max(2, Math.round(len / DIM.S) + 1);
  if (optsBase.start) {
    // caller guarantees the first point is exactly the start
  }
  const startId = route.dominoes.length;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    // plumb: keep the domino vertical (heading only from the horizontal projection) so a
    // domino standing on a slope is never tilted past its balance angle
    const q = optsBase.plumb ? quatFromTangent(new V3(t.x, 0, t.z).lengthSq() > 1e-10 ? new V3(t.x, 0, t.z) : t) : quatFromTangent(t);
    const isFirst = i === 0;
    const isLast = i === n - 1;
    const opts = { ...optsBase };
    if (!isFirst && !isLast && optsBase.normalOpts) Object.assign(opts, optsBase.normalOpts);
    if (isFirst && optsBase.firstOpts) Object.assign(opts, optsBase.firstOpts);
    if (isLast && optsBase.lastOpts) Object.assign(opts, optsBase.lastOpts);
    if (optsBase.regionFn) opts.region = optsBase.regionFn(i / (n - 1), isFirst, isLast);
    if (optsBase.colorFn) opts.color = optsBase.colorFn(i / (n - 1), isFirst, isLast);
    pushDomino(route, p, q, opts);
  }
  const first = route.dominoes[startId];
  const last = route.dominoes[route.dominoes.length - 1];
  return { count: n, first, last, len };
}

/** Resample a dense polyline at equal arc-length spacing (3D length). */
function resamplePolyline(points, n, closed = false) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + points[i].distanceTo(points[i - 1]));
  const total = cum[cum.length - 1];
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = (k / (n - 1)) * total;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const seg = cum[j + 1] - cum[j] || 1e-9;
    const a = (d - cum[j]) / seg;
    const p = points[j].clone().lerp(points[j + 1], Math.min(1, Math.max(0, a)));
    out.push(p);
  }
  return { samples: out, total };
}

function addPolylineDominoes(route, dense, optsBase = {}) {
  const approx = dense.reduce((s, p, i) => (i ? s + p.distanceTo(dense[i - 1]) : 0), 0);
  const n = optsBase.count ?? Math.max(2, Math.round(approx / DIM.S) + 1);
  const { samples, total } = resamplePolyline(dense, n);
  const startId = route.dominoes.length;
  for (let i = 0; i < n; i++) {
    const p = samples[i];
    let t;
    if (i === 0) t = samples[1].clone().sub(samples[0]);
    else if (i === n - 1) t = samples[n - 1].clone().sub(samples[n - 2]);
    else t = samples[i + 1].clone().sub(samples[i - 1]);
    // plumb: keep the domino vertical (heading only from the horizontal projection) so a
    // domino standing on a slope is never tilted past its balance angle
    const q = optsBase.plumb ? quatFromTangent(new V3(t.x, 0, t.z).lengthSq() > 1e-10 ? new V3(t.x, 0, t.z) : t) : quatFromTangent(t);
    const isFirst = i === 0;
    const isLast = i === n - 1;
    const opts = { ...optsBase };
    if (!isFirst && !isLast && optsBase.normalOpts) Object.assign(opts, optsBase.normalOpts);
    if (isFirst && optsBase.firstOpts) Object.assign(opts, optsBase.firstOpts);
    if (isLast && optsBase.lastOpts) Object.assign(opts, optsBase.lastOpts);
    if (optsBase.regionFn) opts.region = optsBase.regionFn(i / (n - 1), isFirst, isLast);
    if (optsBase.colorFn) opts.color = optsBase.colorFn(i / (n - 1), isFirst, isLast);
    pushDomino(route, p, q, opts);
  }
  return {
    count: n,
    total,
    first: route.dominoes[startId],
    last: route.dominoes[route.dominoes.length - 1],
    spacing: total / (n - 1),
  };
}

function makeBox(route, id, pos, quat, size, opts = {}) {
  const s = {
    id,
    pos: [pos.x, pos.y, pos.z],
    quat: [quat.x, quat.y, quat.z, quat.w],
    size: [size[0], size[1], size[2]],
    collide: opts.collide !== false,
    material: opts.material ?? 'stone',
    friction: opts.friction ?? 0.9,
    restitution: opts.restitution ?? 0.0,
    castShadow: opts.castShadow !== false,
    receiveShadow: opts.receiveShadow !== false,
    group: opts.group ?? 'structure',
  };
  route.structures.push(s);
  return s;
}

function addRailsAlongDense(route, dense, width, opts = {}) {
  const railThick = opts.railThick ?? 0.06;
  const railH = opts.railH ?? 0.15;
  const segLen = opts.segLen ?? 0.46;
  const mat = opts.material ?? 'brass';
  const fracStart = opts.fracStart ?? 0;
  const fracEnd = opts.fracEnd ?? 1;
  const approx = dense.reduce((s, p, i) => (i ? s + p.distanceTo(dense[i - 1]) : 0), 0);
  const totalUse = (fracEnd - fracStart) * approx;
  const nSeg = Math.max(2, Math.round(totalUse / segLen));
  const { samples } = resamplePolyline(dense, nSeg + 1);
  for (let i = 0; i < nSeg; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const T = b.clone().sub(a).normalize();
    const { x, n } = frameAxes(T);
    const len = a.distanceTo(b) + 0.035;
    const q = quatFromTangent(T);
    for (const side of [-1, 1]) {
      const p = mid.clone().addScaledVector(x, side * (width / 2 + railThick / 2)).addScaledVector(n, railH / 2 - 0.004);
      makeBox(route, `rail_${route.structures.length}`, p, q, [railThick, railH, len], {
        collide: opts.collide ?? true,
        material: mat,
        friction: opts.friction ?? 0.25,
        restitution: opts.restitution ?? 0.05,
        castShadow: false,
        group: 'rail',
      });
    }
  }
}

function lerpColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function buildRoute() {
  const route = {
    dim: DIM,
    dominoes: [],
    structures: [],
    balls: [],
    palette: PALETTE,
    meta: {},
  };

  // ============================================================
  // ACT 0 — Ignition terrace (height 2.4 m) + first rolling ball
  // ============================================================
  const terraceTop = 2.4;
  const terrace = {
    x0: -24.65, x1: -16.95, z0: -2.85, z1: -0.35, top: terraceTop, thick: 0.38,
  };
  route.meta.terrace = terrace;
  makeBox(
    route, 'terrace',
    new V3((terrace.x0 + terrace.x1) / 2, terraceTop - terrace.thick / 2, (terrace.z0 + terrace.z1) / 2),
    new THREE.Quaternion(),
    [terrace.x1 - terrace.x0, terrace.thick, terrace.z1 - terrace.z0],
    { material: 'stone', friction: 0.9, group: 'terrace' }
  );

  const firstX = -24.15;
  const act0Count = 15;
  const zLine = -1.6;
  for (let i = 0; i < act0Count; i++) {
    const x = firstX + i * DIM.S;
    pushDomino(route, new V3(x, terraceTop, zLine), quatHeading(0), {
      region: 'ignite',
      kind: i === 0 ? 'first' : 'normal',
      primary: i === 0,
      color: i === 0 ? PALETTE.pearl : (i % 2 ? PALETTE.gold : PALETTE.pearl),
    });
  }
  const act0Last = route.dominoes[route.dominoes.length - 1];

  // --- Ball 1 track: flat bay on terrace, then long slope to ground
  const bay = { z: zLine, width: 0.74, railH: 0.15, railT: 0.06 };
  const ball1R = 0.24;
  const ball1X = act0Last.pos[0] + DIM.S + ball1R + 0.30; // resting so the last domino strikes the ball near its equator
  const xRampTop = terrace.x1; // -16.95
  const xRampBot = -6.45;
  route.meta.ballTrack1 = {
    z: zLine, width: bay.width, railH: bay.railH, railT: bay.railT,
    xRampTop, xRampBot, yTop: terraceTop, yBot: 0,
    ballStart: [ball1X, terraceTop + ball1R, zLine], ballRadius: ball1R,
  };
  // bay rails
  {
    const len = 1.45;
    const cx = terrace.x1 - len / 2 - 0.02;
    for (const side of [-1, 1]) {
      makeBox(route, `bayrail_${side}`,
        new V3(cx, terraceTop + bay.railH / 2, zLine + side * (bay.width / 2 + bay.railT / 2)),
        new THREE.Quaternion(), [len, bay.railH, bay.railT],
        { material: 'brass', friction: 0.3, castShadow: false, group: 'track1' });
    }
  }
  {
    const p0 = new V3(xRampTop, terraceTop, zLine);
    const p1 = new V3(xRampBot, 0, zLine);
    const T = p1.clone().sub(p0);
    const len = T.length();
    T.normalize();
    const { x, n } = frameAxes(T);
    const q = quatFromTangent(T);
    const mid = p0.clone().add(p1).multiplyScalar(0.5);
    const thick = 0.11;
    makeBox(route, 'ballRamp1', mid.clone().addScaledVector(n, -thick / 2), q, [bay.width, thick, len], {
      material: 'metal', friction: 0.5, restitution: 0.02, group: 'track1',
    });
    for (const side of [-1, 1]) {
      const rp = mid.clone().addScaledVector(x, side * (bay.width / 2 + bay.railT / 2)).addScaledVector(n, bay.railH / 2);
      makeBox(route, `ramprail1_${side}`, rp, q, [bay.railT, bay.railH, len], {
        material: 'brass', friction: 0.25, restitution: 0.05, castShadow: false, group: 'track1',
      });
    }
    route.meta.ballTrack1.ramp = { p0: p0.toArray(), p1: p1.toArray(), len, thick };
  }
  // Support columns for terrace and ball ramp (visual only)
  for (const sx of [-24.2, -21.2, -18.2]) {
    for (const sz of [-2.55, -0.65]) {
      makeBox(route, `tw_${sx}_${sz}`, new V3(sx, (terraceTop - terrace.thick) / 2, sz), new THREE.Quaternion(),
        [0.26, terraceTop - terrace.thick, 0.26], { collide: false, material: 'metal', group: 'deco' });
    }
  }
  for (const fx of [0.2, 0.5, 0.8]) {
    const x = xRampTop + (xRampBot - xRampTop) * fx;
    const yTop = terraceTop * (1 - fx) - 0.14;
    if (yTop > 0.3) {
      makeBox(route, `ramp1col_${fx}`, new V3(x, yTop / 2, zLine), new THREE.Quaternion(), [0.24, yTop, 0.5],
        { collide: false, material: 'metal', group: 'deco' });
    }
  }

  route.balls.push({
    id: 'ball1', pos: [ball1X, terraceTop + ball1R, zLine], radius: ball1R,
    density: 1000, mass: 58, friction: 0.28, restitution: 0.04, linDamp: 0.02, angDamp: 0.05, ccd: true,
  });

  // ============================================================
  // ACT 1 — Descent serpentine to the fork gate
  // ============================================================
  const S1 = new V3(-5.40, 0, -1.60);
  const F = new V3(3.70, 0, 0.95);
  const act1Points = [
    S1,
    new V3(-4.55, 0, -1.60),
    new V3(-3.55, 0, -1.58),
    new V3(-2.50, 0, -1.18),
    new V3(-1.40, 0, -0.35),
    new V3(-0.05, 0, 0.46),
    new V3(1.25, 0, 0.86),
    new V3(2.50, 0, 0.95),
    F,
  ];
  const act1 = addCurveDominoes(route, act1Points, {
    region: 'descent',
    firstOpts: { kind: 'master', w: 0.54, h: 0.84, t: 0.13, color: PALETTE.champagne, primary: true },
    lastOpts: { kind: 'gate', w: 0.66, h: 0.84, t: 0.13, color: PALETTE.vermilion, region: 'descent' },
    colorFn: (u) => (u < 0.08 ? PALETTE.champagne : lerpColor(PALETTE.gold, PALETTE.amber, u)),
  });
  route.meta.act1 = { start: S1.toArray(), forkGate: F.toArray(), count: act1.count };

  // ============================================================
  // Fork / Merge — "The Eye"
  // ============================================================
  const M = new V3(10.0, 0, 0.95);
  const halfSep = 0.95;
  const forkStartAngle = deg(20);
  const mergeAngle = deg(32);
  const branchStarterDist = 0.43;
  const lastDist = 0.48;

  function branchPoints(side) {
    const P0 = new V3(
      F.x + branchStarterDist * Math.cos(forkStartAngle),
      0,
      F.z + side * branchStarterDist * Math.sin(forkStartAngle)
    );
    const d0 = new V3(Math.cos(forkStartAngle), 0, side * Math.sin(forkStartAngle));
    const P1 = P0.clone().addScaledVector(d0, 0.55);
    const P2 = new V3(5.30, 0, F.z + side * 1.30);
    const P3 = new V3(6.50, 0, F.z + side * 2.08);
    const P4 = new V3(7.75, 0, F.z + side * 1.80);
    const P5 = new V3(8.42, 0, F.z + side * 1.22);
    const P6 = new V3(9.10, 0, F.z + side * 0.68);
    const L = new V3(
      M.x - lastDist * Math.cos(mergeAngle),
      0,
      M.z + side * lastDist * Math.sin(mergeAngle)
    );
    return [P0, P1, P2, P3, P4, P5, P6, L];
  }

  for (const side of [1, -1]) {
    const pts = branchPoints(side);
    const baseColor = side > 0 ? PALETTE.coral : PALETTE.teal;
    const endColor = side > 0 ? PALETTE.gold : PALETTE.champagne;
    const res = addCurveDominoes(route, pts, {
      region: side > 0 ? 'forkUpper' : 'forkLower',
      colorFn: (u, first, last) => (last ? endColor : lerpColor(baseColor, endColor, u * 0.55)),
      normalOpts: { w: 0.36 },
      firstOpts: { w: 0.44, kind: 'starter' },
      lastOpts: { color: endColor, w: 0.36 },
    });
    route.meta[side > 0 ? 'branchUpper' : 'branchLower'] = {
      count: res.count, first: res.first.pos, last: res.last.pos, color: baseColor,
    };
  }

  // Merge collector
  pushDomino(route, M.clone(), quatHeading(0), {
    region: 'merge', kind: 'collector', w: 0.66, h: 0.86, t: 0.13, color: PALETTE.champagne,
  });
  // Post-merge run to lever paddle
  for (let i = 1; i <= 4; i++) {
    pushDomino(route, new V3(M.x + i * DIM.S, 0, M.z), quatHeading(0), {
      region: 'lever', color: i === 4 ? PALETTE.vermilion : lerpColor(PALETTE.champagne, PALETTE.gold, i / 4),
    });
  }

  // ============================================================
  // Lever (bell crank) — redirects chain momentum sideways into Act 3
  // ============================================================
  const leverPivot = new V3(12.20, 0.44, 1.95);
  const lever = {
    pivot: leverPivot.toArray(),
    axis: [0, 1, 0],
    limits: [-1.10, 0.015],
    density: 800,
    bars: [
      // input arm along -Z
      { c: [0, 0, -0.52], h: [0.045, 0.04, 0.52] },
      // input paddle blade (tall, faces +X/-X)
      { c: [0, 0.10, -1.00], h: [0.04, 0.27, 0.15] },
      // output arm along +X
      { c: [0.74, 0, 0], h: [0.74, 0.04, 0.045] },
      // output hammer head
      { c: [1.52, 0.22, 0], h: [0.08, 0.16, 0.16] },
    ],
  };
  route.meta.lever = lever;
  route.meta.leverPaddle = { x: leverPivot.x - 0.04, y: leverPivot.y + 0.10, z: leverPivot.z - 1.0 };
  // static post (visual)
  makeBox(route, 'leverPost', new V3(leverPivot.x, 0.20, leverPivot.z), new THREE.Quaternion(), [0.22, 0.40, 0.22],
    { collide: false, material: 'brass', group: 'deco' });

  // ============================================================
  // ACT 3 — ascending ramp, platform corner, seesaw balcony
  // ============================================================
  const ramp3 = { x: 13.0, z0: 3.05, z1: 9.4, y0: 0.0, y1: 0.60, width: 1.5, thick: 0.18 };
  const platform = { x0: 11.9, x1: 18.7, z0: 9.3, z1: 16.2, top: 0.60, thick: 0.30 };
  route.meta.ramp3 = ramp3;
  route.meta.platform = platform;

  // ramp slab
  {
    const p0 = new V3(ramp3.x, ramp3.y0, ramp3.z0);
    const p1 = new V3(ramp3.x, ramp3.y1, ramp3.z1);
    const T = p1.clone().sub(p0);
    const len = T.length();
    T.normalize();
    const { n, x } = frameAxes(T);
    const q = quatFromTangent(T);
    const mid = p0.clone().add(p1).multiplyScalar(0.5);
    makeBox(route, 'ramp3', mid.clone().addScaledVector(n, -ramp3.thick / 2), q, [ramp3.width, ramp3.thick, len], {
      material: 'stone', friction: 1.0, group: 'ramp3',
    });
    // side trims of the ramp
    for (const side of [-1, 1]) {
      const p = mid.clone().addScaledVector(x, side * (ramp3.width / 2 + 0.015)).addScaledVector(n, 0.01);
      makeBox(route, `ramp3trim_${side}`, p, q, [0.05, 0.045, len], {
        collide: false, material: 'brass', group: 'deco', castShadow: false,
      });
    }
    route.meta.ramp3Frame = { p0: p0.toArray(), p1: p1.toArray(), len };
  }

  // --- balcony deck: an L-shaped cut leaves a seesaw pit (x 15.08..18.70, z 12.70..14.00)
  //     and an open gutter channel (x 17.62..18.70, z 9.30..12.70) in the slab.
  const HOLE = { x0: 15.08, x1: 18.70, z0: 12.86, z1: 14.10 };
  const CHAN = { x0: 17.62, x1: 18.70, z0: 9.30, z1: 12.70 };
  platform.hole = HOLE; platform.chan = CHAN;
  {
    const top = platform.top, th = platform.thick, cy = top - th / 2;
    const deck = (id, xa, xb, za, zb) => makeBox(route, id, new V3((xa + xb) / 2, cy, (za + zb) / 2), new THREE.Quaternion(),
      [xb - xa, th, zb - za], { material: 'stone', friction: 1.0, group: 'platform' });
    deck('platform_nw', platform.x0, CHAN.x0, platform.z0, HOLE.z0);
    deck('platform_s', platform.x0, platform.x1, HOLE.z1, platform.z1);
    deck('platform_w', platform.x0, HOLE.x0, HOLE.z0, HOLE.z1);
  }
  // platform columns (visual)
  for (const cx of [12.35, 15.3, 18.42]) {
    for (const cz of [9.7, 12.6, 16.0]) {
      makeBox(route, `pcol_${cx}_${cz}`, new V3(cx, (platform.top - platform.thick) / 2, cz), new THREE.Quaternion(),
        [0.26, platform.top - platform.thick, 0.26], { collide: false, material: 'metal', group: 'deco' });
    }
  }
  // trim on platform edges (visual)
  {
    const y = platform.top + 0.008;
    makeBox(route, 'plattrim_n', new V3((platform.x0 + CHAN.x0) / 2, y, platform.z0 + 0.04), new THREE.Quaternion(),
      [CHAN.x0 - platform.x0, 0.018, 0.06], { collide: false, material: 'brass', group: 'deco', castShadow: false });
    makeBox(route, 'plattrim_s', new V3((platform.x0 + platform.x1) / 2, y, platform.z1 - 0.04), new THREE.Quaternion(),
      [platform.x1 - platform.x0, 0.018, 0.06], { collide: false, material: 'brass', group: 'deco', castShadow: false });
    makeBox(route, 'plattrim_e', new V3(CHAN.x0 - 0.04, y, (platform.z0 + HOLE.z0) / 2), new THREE.Quaternion(),
      [0.06, 0.018, HOLE.z0 - platform.z0], { collide: false, material: 'brass', group: 'deco', castShadow: false });
    makeBox(route, 'plattrim_w', new V3(platform.x0 + 0.04, y, (platform.z0 + platform.z1) / 2), new THREE.Quaternion(),
      [0.06, 0.018, platform.z1 - platform.z0], { collide: false, material: 'brass', group: 'deco', castShadow: false });
  }

  // Act 3 path: ramp up to the balcony -> two wide quarter circles -> last dominoes topple
  // south (+Z) onto the east arm of the flush seesaw set into the pit.
  const seesawZ = 13.60;     // plank centre line (ball lane)
  const seesawX = 16.50;
  {
    const dense = [];
    const zStart = 3.24;
    const yAt = (z) => ((z - ramp3.z0) / (ramp3.z1 - ramp3.z0)) * (ramp3.y1 - ramp3.y0);
    // The first few dominoes curve gently in from the lever's hammer meeting point
    // (x = 13.18) to the ramp centreline (x = 13.00).
    const xAt = (z) => ramp3.x + 0.12 * Math.min(1, Math.max(0, (4.20 - z) / 0.96));
    for (let z = zStart; z < ramp3.z1 - 0.02; z += 0.25) dense.push(new V3(xAt(z), yAt(z), z));
    dense.push(new V3(ramp3.x, ramp3.y1, ramp3.z1));
    // balcony route: two wide quarter circles (R = 1.6) joined by a short straight along
    // z = 11.0, ending heading +Z at x = 17.05 just north of the seesaw's east arm
    {
      const c1 = new THREE.Vector2(14.60, ramp3.z1), r1 = 1.60;
      for (let a = 180; a >= 90; a -= 2) dense.push(new V3(c1.x + r1 * Math.cos(deg(a)), ramp3.y1, c1.y + r1 * Math.sin(deg(a))));
      for (let x = c1.x + 0.15; x <= 15.45; x += 0.25) dense.push(new V3(x, ramp3.y1, c1.y + r1));
      const c2 = new THREE.Vector2(15.45, c1.y + r1 + 1.60), r2 = 1.60;
      for (let a = -90; a <= 0; a += 2) dense.push(new V3(c2.x + r2 * Math.cos(deg(a)), ramp3.y1, c2.y + r2 * Math.sin(deg(a))));
      dense.push(new V3(17.05, ramp3.y1, 12.64));
    }
    const res = addPolylineDominoes(route, dense, {
      region: 'ascent',
      firstOpts: { kind: 'trigger', density: 420, w: 0.40, color: PALETTE.core },
      lastOpts: { color: PALETTE.vermilion },
      colorFn: (u) => lerpColor(PALETTE.gold, PALETTE.vermilion, u * 0.75),
    });
    route.meta.act3 = { count: res.count, first: res.first.pos, last: res.last.pos, spacing: res.spacing };
  }

  // --- Seesaw flush with the balcony deck: the beam lies in the pit with its top at deck
  //     level (y = platform.top).  The parked ball rests on the west arm against a small
  //     cradle stop; the beam leans on a static rest block under its west tip.  Dominoes
  //     toppling onto the east arm add their weight there -> the east arm sinks into the
  //     pit (until its tip meets the stop block below), the west arm lifts and the ball
  //     rolls east across the pivot and off the east tip into the gutter.
  const seesaw = {
    pivot: [seesawX, platform.top - 0.05, seesawZ],
    initialAngle: 0.0,
    limits: [-0.21, 0.10],
    density: 220,
    angularDamping: 1.2,
    half: [1.35, 0.05, 0.28],
    shelf: null,
    // flush load ledge on the north side of the east arm: the last dominoes topple onto it
    // (light: its own weight must not out-torque the parked ball)
    parts: [{ c: [1.0, 0.0, -0.50], h: [0.35, 0.05, 0.22], q: 0, friction: 0.95, density: 35 }],
    cradle: [],
    cradleStop: { c: [-0.79, 0.085, 0], h: [0.012, 0.035, 0.25] },
    cradleEnds: [
      { c: [0.245, 0.15, 0.195], h: [1.105, 0.10, 0.012] },
      { c: [0.245, 0.15, -0.195], h: [1.105, 0.10, 0.012] },
    ],
    cradleLip: { c: [-1.20, 0.085, 0], h: [0.012, 0.035, 0.25] },
    // static rest block under the west tip (preloaded by the parked ball)
    stop: { c: [15.47, 0.424, seesawZ], q: 0, h: [0.16, 0.05, 0.24] },
    // static stop under the east tip: the beam sinks until it lands here
    eastStop: { c: [17.80, 0.250, seesawZ], q: 0, h: [0.06, 0.05, 0.26] },
    ballRadius: 0.17,
    ballDensity: 300,
    ballLocal: [-0.60, 0.22, 0.0],
  };
  {
    // world position of the resting ball (beam frame rotated about Z by initialAngle)
    const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), seesaw.initialAngle);
    const local = new V3(...seesaw.ballLocal).applyQuaternion(q);
    seesaw.ballStart = [seesaw.pivot[0] + local.x, seesaw.pivot[1] + local.y, seesaw.pivot[2] + local.z];
  }
  route.meta.seesaw = seesaw;
  route.balls.push({
    id: 'ball2', pos: seesaw.ballStart, radius: seesaw.ballRadius,
    density: seesaw.ballDensity, friction: 0.45, restitution: 0.04, linDamp: 0.0, angDamp: 0.003, ccd: true,
  });
  // visual fulcrum pedestal under the pivot (decorative)
  makeBox(route, 'seesawFulcrum', new V3(seesaw.pivot[0], (seesaw.pivot[1] - 0.05) / 2, seesawZ), new THREE.Quaternion(), [0.34, seesaw.pivot[1] - 0.05, 0.52],
    { collide: false, material: 'brass', group: 'deco' });

  // --- Ball chute (ball 2): the ball rolls off the east tip of the seesaw into a brass
  //     gutter sunk into the deck, is deflected south by a 45-degree chamfer and rides one
  //     long slope down to the plaza, arriving at the golden spiral's entrance.
  const CHUTE_X = 18.185;
  const Cx = CHUTE_X + 6.2, Cz = 0.8, R0 = 6.2, R1 = 1.55, turns = 3.6;
  route.meta.spiral = { cx: Cx, cz: Cz, R0, R1, turns, theta0: Math.PI };
  const track2 = { endZ: 1.20, endY: 0.0, width: 0.89, railH: 0.24, railT: 0.055 };
  const flatY = platform.top + 0.004;
  // gutter bed profile: (z, y) knots
  const chutePts = [[13.95, 0.28], [12.66, 0.28], [9.15, 0.20], [track2.endZ, 0.0]];
  const chuteTopZ = chutePts[0][0];
  track2.x = CHUTE_X; track2.topZ = chuteTopZ; track2.topY = chutePts[0][1];
  function chuteY(z) {
    for (let i = 1; i < chutePts.length; i++) {
      const [za, ya] = chutePts[i - 1], [zb, yb] = chutePts[i];
      if (z >= zb) return yb + (ya - yb) * (z - zb) / (za - zb);
    }
    return 0;
  }
  function buildTrack2Dense(za = chuteTopZ, zb = track2.endZ) {
    const knots = [za, ...chutePts.map((k) => k[0]).filter((z) => z < za && z > zb), zb];
    const pts = [];
    for (let i = 1; i < knots.length; i++) {
      const z0 = knots[i - 1], z1 = knots[i];
      const n = Math.max(1, Math.round((z0 - z1) / 0.2));
      for (let k = (i === 1 ? 0 : 1); k <= n; k++) {
        const z = z0 + (z1 - z0) * (k / n);
        pts.push(new V3(CHUTE_X, chuteY(z), z));
      }
    }
    return pts;
  }
  const track2Dense = buildTrack2Dense();
  // the west rail is interrupted between z = 12.70 and 13.80: through the pit there is no
  // rail, the beam's east tip and the ball occupy that space
  // west rail starts only south of z = 13.20 (the beam's east tip + load ledge swing through that band)
  // NOTE: side +1 is the WEST wall (x = CHUTE_X - halfW), side -1 the EAST wall
  const railSegments = [
    { dense: buildTrack2Dense(12.88, track2.endZ), side: 1 },
    { dense: track2Dense, side: -1 },
  ];
  route.meta.track2 = { ...track2, flatY, dense: track2Dense.map((p) => p.toArray()), start: track2Dense[0].toArray(), end: track2Dense[track2Dense.length - 1].toArray() };
  route.track2 = { dense: track2Dense, width: track2.width, railH: track2.railH, railT: track2.railT, railSegments };
  // Visual rail segments only: physics uses smooth continuous rail ribbons (see physics.js)
  for (const seg of railSegments) addRailsAlongDense(route, seg.dense, track2.width, { segLen: 0.44, railH: track2.railH, railThick: track2.railT, material: 'brass', collide: false });
  // 45-degree chamfer deflector that turns the ball from +X into -Z inside the gutter mouth
  {
    const a = new V3(18.02, 0.43, 13.82), b = new V3(18.58, 0.43, 13.26);
    const dir = b.clone().sub(a); const len = dir.length();
    const yaw = Math.atan2(-dir.z, dir.x);
    const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), yaw);
    makeBox(route, 'chuteChamfer', a.clone().add(b).multiplyScalar(0.5), q, [len, 0.30, 0.06],
      { material: 'brass', friction: 0.25, restitution: 0.12, group: 'chute' });
  }
  // end-of-gutter funnel: two angled guide walls centre the ball so it strikes the
  // golden spiral's first domino dead-on
  {
    const funnel = (id, ax, az, bx, bz) => {
      const a = new V3(ax, 0, az), b = new V3(bx, 0, bz);
      const dir = b.clone().sub(a); const len = dir.length();
      const yaw = Math.atan2(-dir.z, dir.x);
      const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), yaw);
      const zm = (az + bz) / 2;
      makeBox(route, id, new V3((ax + bx) / 2, chuteY(zm) + 0.20, zm), q, [len, 0.44, 0.05],
        { material: 'brass', friction: 0.02, restitution: 0.0, group: 'chute' });
    };
    // upstream ends are flush with the gutter rails (inner faces at x = 18.63 / 17.74)
    funnel('chuteFunnelE', 18.655, 4.60, 18.43, 1.45);
    funnel('chuteFunnelW', 17.715, 4.60, 17.96, 1.45);
  }
  // chute support columns (visual) under the suspended part of the gutter
  {
    for (const z of [8.4, 6.6, 4.8, 3.0]) {
      const surfY = chuteY(z) - 0.07;
      const h = Math.max(0.06, surfY);
      makeBox(route, `chutecol_${z}`, new V3(CHUTE_X, h / 2, z), new THREE.Quaternion(), [0.20, h, 0.20],
        { collide: false, material: 'metal', group: 'deco' });
      makeBox(route, `chutecap_${z}`, new V3(CHUTE_X, h + 0.03, z), new THREE.Quaternion(), [0.72, 0.05, 0.16],
        { collide: false, material: 'brass', group: 'deco' });
    }
  }

  // ============================================================
  // ACT 4 — Golden Vortex (spiral finale on the plaza)
  // ============================================================
  {
    const N = 6000;
    const dense = [];
    const cum = [0];
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const theta = Math.PI + 2 * Math.PI * turns * t;
      const r = R0 + (R1 - R0) * t;
      dense.push(new V3(Cx + r * Math.cos(theta), 0, Cz + r * Math.sin(theta)));
      if (i > 0) cum.push(cum[i - 1] + dense[i].distanceTo(dense[i - 1]));
    }
    const total = cum[cum.length - 1];
    const n = Math.round(total / DIM.S) + 1;
    const samples = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const d = (k / (n - 1)) * total;
      while (j < cum.length - 2 && cum[j + 1] < d) j++;
      const a = (d - cum[j]) / (cum[j + 1] - cum[j] || 1e-9);
      samples.push(dense[j].clone().lerp(dense[j + 1], Math.min(1, Math.max(0, a))));
    }
    const startId = route.dominoes.length;
    for (let i = 0; i < n; i++) {
      const p = samples[i];
      let T;
      if (i === 0) T = samples[1].clone().sub(samples[0]);
      else if (i === n - 1) T = samples[n - 1].clone().sub(samples[n - 2]);
      else T = samples[i + 1].clone().sub(samples[i - 1]);
      const q = quatFromTangent(T);
      const u = i / (n - 1);
      pushDomino(route, p, q, {
        region: 'vortex',
        kind: i === 0 ? 'vortexStart' : 'normal',
        color: lerpColor(PALETTE.sun, PALETTE.ember, Math.pow(u, 0.85)),
        ...(i === 0 ? { w: 0.60, h: 0.84, t: 0.07, density: 320 } : {}),
      });
    }
    const last = route.dominoes[route.dominoes.length - 1];
    const lastT = samples[n - 1].clone().sub(samples[n - 2]).setY(0).normalize();
    const keySurf = samples[n - 1].clone().addScaledVector(lastT, 0.46);
    pushDomino(route, keySurf, quatFromTangent(lastT), {
      region: 'core', kind: 'keystone', w: 0.66, h: 0.92, t: 0.14, color: PALETTE.core,
    });
    route.meta.vortex = {
      count: n, totalLen: total, spacing: total / (n - 1), first: samples[0].toArray(), last: samples[n - 1].toArray(),
      center: [Cx, 0, Cz], key: route.dominoes[route.dominoes.length - 1].pos, angleEnd: Math.PI + 2 * Math.PI * turns,
      firstIndex: startId,
    };
  }

  // Track 2 ends at z=1.30, spiral starter at z=0.80
  route.meta.count = route.dominoes.length;
  route.meta.track2Start = track2Dense[0].toArray();

  // Physical sanity: unique ids
  route.dominoes.forEach((d, i) => (d.id = i));
  return route;
}

export const PALETTE_COLORS = PALETTE;