// Rapier physics world for AUREUM. No rendering dependencies.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { buildRoute, DIM, frameAxes } from './route.js';

let rapierReady = null;
export async function initRapier() {
  if (!rapierReady) rapierReady = RAPIER.init();
  await rapierReady;
}

const FIXED_DT = 1 / 120;
const UP = new THREE.Vector3(0, 1, 0);

export async function createSim(existingRoute = null) {
  await initRapier();
  const route = existingRoute ?? buildRoute();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  world.numSolverIterations = 8;
  if ('numAdditionalFrictionIterations' in world) world.numAdditionalFrictionIterations = 4;

  const sim = {
    world, route, RAPIER,
    dt: FIXED_DT,
    time: 0,
    started: false,
    startedAt: null,
    removed: new Set(),
    dominoBodies: [],
    dominoColliders: [],
    ballBodies: [],
    ballColliders: [],
    toppled: new Uint8Array(route.dominoes.length),
    toppleTime: new Float32Array(route.dominoes.length).fill(-1),
    uprightTilt: new Float32Array(route.dominoes.length),
    lastToppleAt: 0,
    toppleCount: 0,
    fixedBodies: [],
    joints: [],
    lever: null,
    seesaw: null,
    events: [],
  };

  // ---------- static root ----------
  const staticRoot = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  sim.staticRoot = staticRoot;
  // ground (top at y = 0)
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(62, 0.5, 46).setTranslation(2, -0.5, 2).setFriction(1.0).setRestitution(0.0),
    staticRoot
  );

  // ---------- structures ----------
  for (const s of route.structures) {
    if (!s.collide) continue;
    const desc = RAPIER.ColliderDesc.cuboid(s.size[0] / 2, s.size[1] / 2, s.size[2] / 2)
      .setTranslation(s.pos[0], s.pos[1], s.pos[2])
      .setRotation({ x: s.quat[0], y: s.quat[1], z: s.quat[2], w: s.quat[3] })
      .setFriction(s.friction)
      .setRestitution(s.restitution);
    world.createCollider(desc, staticRoot);
  }

  // ---------- ball chute trimesh (top ribbon) ----------
  if (route.track2) {
    const dense = route.track2.dense;
    const halfW = route.track2.width / 2;
    const verts = new Float32Array(dense.length * 2 * 3);
    const idx = new Uint32Array((dense.length - 1) * 6);
    for (let i = 0; i < dense.length; i++) {
      const a = dense[Math.max(0, i - 1)];
      const b = dense[Math.min(dense.length - 1, i + 1)];
      const T = b.clone().sub(a).normalize();
      const { x } = frameAxes(T);
      const L = dense[i].clone().addScaledVector(x, -halfW);
      const R = dense[i].clone().addScaledVector(x, halfW);
      verts.set([L.x, L.y, L.z, R.x, R.y, R.z], i * 6);
      if (i < dense.length - 1) {
        const k = i * 2; // vertex index
        idx.set([k, k + 2, k + 1, k + 1, k + 2, k + 3], i * 6);
      }
    }
    const trimesh = RAPIER.ColliderDesc.trimesh(verts, idx).setFriction(0.42).setRestitution(0.02);
    world.createCollider(trimesh, staticRoot);
    sim.track2MeshData = { verts, idx };

    // Continuous side-wall ribbons (inner face at halfW, outer at halfW + railT)
    const railT = route.track2.railT ?? 0.055;
    const wallH = route.track2.railH ?? 0.15;
    const segs = route.track2.railSegments ?? [{ dense, side: -1 }, { dense, side: 1 }];
    for (const seg of segs) {
      const rd = seg.dense; const side = seg.side;
      const wv = new Float32Array(rd.length * 4 * 3);
      const wi = new Uint32Array((rd.length - 1) * 12);
      for (let i = 0; i < rd.length; i++) {
        const a = rd[Math.max(0, i - 1)];
        const b = rd[Math.min(rd.length - 1, i + 1)];
        const T = b.clone().sub(a).normalize();
        const { x } = frameAxes(T);
        const base = rd[i].clone().addScaledVector(x, side * (halfW + 0.5 * railT)).addScaledVector(new THREE.Vector3(0, 1, 0), -0.004);
        const p0 = base.clone().addScaledVector(x, -side * railT / 2);
        const p1 = base.clone().addScaledVector(x, side * railT / 2);
        const up = new THREE.Vector3(0, wallH, 0);
        wv.set([p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p0.x + up.x, p0.y + up.y, p0.z + up.z, p1.x + up.x, p1.y + up.y, p1.z + up.z], i * 12);
        if (i < rd.length - 1) {
          const k = i * 4;
          wi.set([
            k, k + 4, k + 1, k + 1, k + 4, k + 5,   // inner face
            k, k + 2, k + 4, k + 4, k + 2, k + 6,   // top face
          ], i * 12);
        }
      }
      const wall = RAPIER.ColliderDesc.trimesh(wv, wi).setFriction(0.04).setRestitution(0.1);
      world.createCollider(wall, staticRoot);
    }
  }

  // ---------- seesaw static stops (fixed blocks, part of route.meta.seesaw) ----------
  if (route.meta.seesaw) {
    const ss = route.meta.seesaw;
    for (const st of [ss.stop, ss.eastStop]) {
      if (!st) continue;
      const sq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(st.q ?? 0));
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(st.h[0], st.h[1], st.h[2]).setTranslation(st.c[0], st.c[1], st.c[2])
          .setRotation({ x: sq.x, y: sq.y, z: sq.z, w: sq.w }).setFriction(0.9),
        staticRoot
      );
    }
  }

  // ---------- helper: dynamic domino body ----------
  const createDominoBody = (d) => {
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(d.pos[0], d.pos[1], d.pos[2])
      .setRotation({ x: d.quat[0], y: d.quat[1], z: d.quat[2], w: d.quat[3] })
      .setLinearDamping(0.015)
      .setAngularDamping(0.04)
      .setCanSleep(true);
    const body = world.createRigidBody(desc);
    const cd = RAPIER.ColliderDesc.cuboid(d.size[0] / 2, d.size[1] / 2, d.size[2] / 2)
      .setDensity(d.density ?? 980)
      .setFriction(0.92)
      .setRestitution(0.0);
    const collider = world.createCollider(cd, body);
    return { body, collider };
  };

  // ---------- dominoes ----------
  for (let i = 0; i < route.dominoes.length; i++) {
    const d = route.dominoes[i];
    const { body, collider } = createDominoBody(d);
    sim.dominoBodies.push(body);
    sim.dominoColliders.push(collider);
    const q = new THREE.Quaternion(d.quat[0], d.quat[1], d.quat[2], d.quat[3]);
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    sim.uprightTilt[i] = n.dot(UP);
  }

  // ---------- balls ----------
  for (const b of route.balls) {
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(b.pos[0], b.pos[1], b.pos[2])
      .setLinearDamping(b.linDamp ?? 0.02)
      .setAngularDamping(b.angDamp ?? 0.05)
      .setCcdEnabled(!!b.ccd);
    const body = world.createRigidBody(desc);
    const cd = RAPIER.ColliderDesc.ball(b.radius).setDensity(b.density).setFriction(b.friction).setRestitution(b.restitution);
    if (b.mass) cd.setMass(b.mass);
    const collider = world.createCollider(cd, body);
    sim.ballBodies.push(body);
    sim.ballColliders.push(collider);
  }

  // ---------- lever ----------
  if (route.meta.lever) {
    const L = route.meta.lever;
    const anchor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(L.pivot[0], L.pivot[1], L.pivot[2]));
    const ldesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(L.pivot[0], L.pivot[1], L.pivot[2])
      .setLinearDamping(0.1)
      .setAngularDamping(0.18)
      .setCanSleep(false);
    const body = world.createRigidBody(ldesc);
    for (const bar of L.bars) {
      const cd = RAPIER.ColliderDesc.cuboid(bar.h[0], bar.h[1], bar.h[2])
        .setTranslation(bar.c[0], bar.c[1], bar.c[2])
        .setDensity(L.density)
        .setFriction(0.6)
        .setRestitution(0.02);
      world.createCollider(cd, body);
    }
    const jd = RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: L.axis[0], y: L.axis[1], z: L.axis[2] });
    const joint = world.createImpulseJoint(jd, anchor, body, true);
    joint.setLimits(L.limits[0], L.limits[1]);
    sim.joints.push(joint);
    sim.lever = { body, anchor, joint };
  }

  // ---------- seesaw ----------
  if (route.meta.seesaw) {
    const S = route.meta.seesaw;
    const anchor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(S.pivot[0], S.pivot[1], S.pivot[2]));
    const q0 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), S.initialAngle);
    const bdesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(S.pivot[0], S.pivot[1], S.pivot[2])
      .setRotation({ x: q0.x, y: q0.y, z: q0.z, w: q0.w })
      .setLinearDamping(0.0)
      .setAngularDamping(S.angularDamping ?? 0.28)
      .setCanSleep(false);
    const body = world.createRigidBody(bdesc);
    // main plank
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(S.half[0], S.half[1], S.half[2]).setDensity(S.density).setFriction(0.95).setRestitution(0.0),
      body
    );
    // rigid parts of the beam (tray, web, stops, lips)
    const parts = [];
    if (S.shelf) parts.push({ ...S.shelf, density: S.shelf.density ?? S.density });
    for (const p of S.parts ?? []) parts.push({ density: S.density, friction: 0.95, ...p });
    if (S.cradleStop) parts.push({ ...S.cradleStop, density: S.density, friction: 0.8 });
    for (const ce of S.cradleEnds ?? []) parts.push({ ...ce, density: S.density, friction: 0.8 });
    if (S.cradleLip) parts.push({ ...S.cradleLip, density: S.density, friction: 0.8 });
    for (const cr of S.cradle ?? []) parts.push({ ...cr, density: S.density, friction: 0.8 });
    for (const p of parts) {
      const pq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), p.q ?? 0);
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(p.h[0], p.h[1], p.h[2]).setTranslation(p.c[0], p.c[1], p.c[2])
          .setRotation({ x: pq.x, y: pq.y, z: pq.z, w: pq.w })
          .setDensity(p.density).setFriction(p.friction).setRestitution(0.0),
        body
      );
    }
    const jd = RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    const joint = world.createImpulseJoint(jd, anchor, body, true);
    joint.setLimits(S.limits[0], S.limits[1]);
    sim.joints.push(joint);
    sim.seesaw = { body, anchor, joint };
  }

  // ---------- simulation helpers ----------
  sim.forwardOf = (i) => {
    const d = route.dominoes[i];
    return new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(d.quat[0], d.quat[1], d.quat[2], d.quat[3]));
  };

  sim.launch = (index = 0, strength = 16) => {
    const body = sim.dominoBodies[index];
    if (!body) return false;
    sim.started = true;
    sim.startedAt = sim.time;
    const d = route.dominoes[index];
    const q = new THREE.Quaternion(d.quat[0], d.quat[1], d.quat[2], d.quat[3]);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const p = body.translation();
    const top = { x: p.x, y: p.y + d.size[1] * 0.42, z: p.z };
    body.applyImpulseAtPoint({ x: fwd.x * strength, y: 0, z: fwd.z * strength }, top, true);
    sim.events.push({ t: sim.time, type: 'launch', index });
    return true;
  };

  sim.removeDomino = (index) => {
    if (sim.started || sim.removed.has(index)) return false;
    const body = sim.dominoBodies[index];
    if (!body) return false;
    world.removeRigidBody(body);
    sim.dominoBodies[index] = null;
    sim.dominoColliders[index] = null;
    sim.removed.add(index);
    sim.events.push({ t: sim.time, type: 'remove', index });
    return true;
  };

  sim.restoreDomino = (index) => {
    if (!sim.removed.has(index)) return false;
    const d = route.dominoes[index];
    const { body, collider } = createDominoBody(d);
    sim.dominoBodies[index] = body;
    sim.dominoColliders[index] = collider;
    sim.removed.delete(index);
    sim.toppled[index] = 0;
    sim.toppleTime[index] = -1;
    if (sim.toppleCount > 0) sim.toppleCount = sim.toppled.reduce((a, b) => a + b, 0);
    return true;
  };

  sim.updateToppled = () => {
    const up = new THREE.Vector3();
    const q = new THREE.Quaternion();
    for (let i = 0; i < route.dominoes.length; i++) {
      const body = sim.dominoBodies[i];
      if (!body) continue;
      const r = body.rotation();
      q.set(r.x, r.y, r.z, r.w);
      up.set(0, 1, 0).applyQuaternion(q);
      const dot = up.y;
      // threshold relative to the initial upright tilt (slopes): toppled when more than ~60deg from rest
      const initDot = sim.uprightTilt[i] || 1;
      if (!sim.toppled[i] && dot < Math.max(0.46, initDot - 0.52)) {
        sim.toppled[i] = 1;
        sim.toppleTime[i] = sim.time;
        sim.toppleCount++;
        sim.lastToppleAt = sim.time;
      }
    }
  };

  sim.step = (dt = FIXED_DT) => {
    world.timestep = dt;
    world.step();
    sim.time += dt;
    sim.updateToppled();
  };

  sim.stepN = (n) => {
    for (let i = 0; i < n; i++) sim.step();
  };

  sim.leverAngle = () => {
    if (!sim.lever) return 0;
    const r = sim.lever.body.rotation();
    return 2 * Math.atan2(r.y, r.w);
  };
  sim.seesawAngle = () => {
    if (!sim.seesaw) return 0;
    const r = sim.seesaw.body.rotation();
    return 2 * Math.atan2(r.z, r.w);
  };
  sim.ballInfo = () => sim.ballBodies.map((b, i) => {
    const p = b.translation();
    const v = b.linvel();
    return {
      id: route.balls[i].id, pos: [p.x, p.y, p.z], speed: Math.hypot(v.x, v.y, v.z),
      sleeping: b.isSleeping(),
    };
  });

  sim.regionStats = () => {
    const out = {};
    for (let i = 0; i < route.dominoes.length; i++) {
      const d = route.dominoes[i];
      const r = (out[d.region] ||= { total: 0, toppled: 0, removed: 0, firstTopple: null, lastTopple: null });
      r.total++;
      if (sim.removed.has(i)) r.removed++;
      if (sim.toppled[i]) {
        r.toppled++;
        if (r.firstTopple === null) r.firstTopple = sim.toppleTime[i];
        r.lastTopple = sim.toppleTime[i];
      }
    }
    return out;
  };

  sim.missed = () => {
    const list = [];
    for (let i = 0; i < route.dominoes.length; i++) {
      if (!sim.removed.has(i) && !sim.toppled[i]) list.push(i);
    }
    return list;
  };

  sim.activeCount = () => {
    let n = 0;
    for (const b of sim.dominoBodies) {
      if (b && !b.isSleeping()) n++;
    }
    return n;
  };

  return sim;
}

export { FIXED_DT };