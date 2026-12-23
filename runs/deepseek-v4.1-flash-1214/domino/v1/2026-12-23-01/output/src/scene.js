// Three.js presentation layer for AUREUM. Builds the world from a physics sim and syncs meshes each frame.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function roundedBoxGeometry() {
  // unit box (1x1x1) with rounded edges, centred at origin; front face = +Z
  const r = 0.075, w = 1, h = 1, t = 1;
  const shape = new THREE.Shape();
  const x0 = -w / 2, y0 = -h / 2, x1 = w / 2, y1 = h / 2;
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x1 - r, y0); shape.quadraticCurveTo(x1, y0, x1, y0 + r);
  shape.lineTo(x1, y1 - r); shape.quadraticCurveTo(x1, y1, x1 - r, y1);
  shape.lineTo(x0 + r, y1); shape.quadraticCurveTo(x0, y1, x0, y1 - r);
  shape.lineTo(x0, y0 + r); shape.quadraticCurveTo(x0, y0, x0 + r, y0);
  const depth = 1 - 2 * 0.05;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, steps: 1, curveSegments: 4,
  });
  g.translate(0, 0, -(depth / 2));
  g.computeVertexNormals();
  return g;
}

function softDiscTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const grd = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  grd.addColorStop(0, 'rgba(0,0,0,0.85)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.45)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createView(mount, sim) {
  /* ------------------------------------------------------------------ renderer */
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  {
    const c = document.createElement('canvas'); c.width = 4; c.height = 256;
    const g2 = c.getContext('2d');
    const grd = g2.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#070912'); grd.addColorStop(0.55, '#05060c'); grd.addColorStop(1, '#020308');
    g2.fillStyle = grd; g2.fillRect(0, 0, 4, 256);
    const bt = new THREE.CanvasTexture(c); bt.colorSpace = THREE.SRGBColorSpace;
    scene.background = bt;
  }
  scene.fog = new THREE.FogExp2(0x04060c, 0.0075);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.42;

  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 400);

  /* ------------------------------------------------------------------ lights */
  const hemi = new THREE.HemisphereLight(0x8fa2ff, 0x1a120a, 0.42);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffdcb0, 2.85);
  key.position.set(-10, 30, -16);
  key.target.position.set(4, 0, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.left = -34; key.shadow.camera.right = 34;
  key.shadow.camera.top = 30; key.shadow.camera.bottom = -30;
  key.shadow.camera.near = 2; key.shadow.camera.far = 80;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.035;
  key.shadow.radius = 2.2;
  scene.add(key, key.target);

  const rim = new THREE.DirectionalLight(0x4f78ff, 0.95);
  rim.position.set(26, 11, -28);
  rim.target.position.set(6, 1, 4);
  scene.add(rim, rim.target);

  const warm = new THREE.DirectionalLight(0xff9a4a, 0.5);
  warm.position.set(20, 5, 30);
  warm.target.position.set(8, 2, 2);
  scene.add(warm, warm.target);

  const spots = [];
  const addSpot = (x, y, z, tx, ty, tz, color, intensity) => {
    const s = new THREE.SpotLight(color, intensity, 60, 0.62, 0.75, 1.4);
    s.position.set(x, y, z);
    s.target.position.set(tx, ty, tz);
    scene.add(s, s.target);
    spots.push(s);
  };
  addSpot(-20.5, 13, -1.6, -20.5, 2.4, -1.6, 0xffd28a, 420);   // terrace / ignition
  addSpot(24.4, 15, 0.8, 24.4, 0, 0.8, 0xffb466, 900);          // golden vortex
  addSpot(9.5, 12, 5.5, 9.5, 0.4, 6.0, 0xffc98a, 500);          // fork / lever

  /* ------------------------------------------------------------------ floor */
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x07080d, roughness: 0.82, metalness: 0.06, envMapIntensity: 0.06 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(240, 200), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(2, 0, 2);
  floor.receiveShadow = true;
  scene.add(floor);

  // soft baked contact darkening beneath large assemblies (grounding "contact shadows")
  const discTex = softDiscTexture();
  const addDisc = (x, z, rx, rz, opacity = 0.55, y = 0.004) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: discTex, transparent: true, opacity, depthWrite: false, color: 0x000000, toneMapped: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.scale.set(rx, rz, 1);
    m.position.set(x, y, z);
    m.renderOrder = 1;
    scene.add(m);
    return m;
  };
  addDisc(24.4, 0.8, 15.5, 15.5, 0.62, 0.006);
  {
    const sp = sim.route.meta.spiral;
    const ringDefs = [[6.72, 6.78, 0.42], [8.05, 8.08, 0.24], [10.4, 10.43, 0.14]];
    for (const [r0, r1, op] of ringDefs) {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(r0, r1, 160),
        new THREE.MeshBasicMaterial({ color: 0xffc978, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(sp.cx, 0.012, sp.cz);
      m.renderOrder = 2;
      scene.add(m);
    }
  }
  addDisc(11.5, 6.5, 9, 9, 0.45, 0.004);
  addDisc(-20.5, -1.6, 10, 8, 0.45, 0.004);

  /* ------------------------------------------------------------------ shared material presets */
  const MAT = {
    stone: new THREE.MeshStandardMaterial({ color: 0x22242c, roughness: 0.62, metalness: 0.18, envMapIntensity: 0.7 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xd4a04a, roughness: 0.24, metalness: 1.0, envMapIntensity: 1.25 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.36, metalness: 0.92, envMapIntensity: 1.0 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x0d0e13, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.6 }),
  };
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);

  /* ------------------------------------------------------------------ static structures */
  for (const s of sim.route.structures) {
    const mat = MAT[s.material] || MAT.stone;
    const mesh = new THREE.Mesh(boxGeo, mat);
    mesh.position.set(s.pos[0], s.pos[1], s.pos[2]);
    mesh.quaternion.set(s.quat[0], s.quat[1], s.quat[2], s.quat[3]);
    mesh.scale.set(s.size[0], s.size[1], s.size[2]);
    mesh.castShadow = s.castShadow !== false;
    mesh.receiveShadow = s.receiveShadow !== false;
    scene.add(mesh);
  }

  /* ------------------------------------------------------------------ dominoes (instanced) */
  const doms = sim.route.dominoes;
  const N = doms.length;
  const dGeo = roundedBoxGeometry();
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.3, metalness: 0.04, clearcoat: 0.85, clearcoatRoughness: 0.16, envMapIntensity: 0.85,
  });
  const bodyMesh = new THREE.InstancedMesh(dGeo, bodyMat, N);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.frustumCulled = false;
  bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const glowMesh = new THREE.InstancedMesh(dGeo, glowMat, N);
  glowMesh.frustumCulled = false;
  glowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  glowMesh.renderOrder = 3;
  scene.add(bodyMesh, glowMesh);

  const baseCol = new Float32Array(N * 3);
  const c0 = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const d = doms[i];
    c0.setRGB(d.color[0], d.color[1], d.color[2], THREE.SRGBColorSpace);
    baseCol[i * 3] = c0.r; baseCol[i * 3 + 1] = c0.g; baseCol[i * 3 + 2] = c0.b;
    bodyMesh.setColorAt(i, c0);
    glowMesh.setColorAt(i, c0.setRGB(0, 0, 0));
  }
  bodyMesh.instanceColor.needsUpdate = true;
  glowMesh.instanceColor.needsUpdate = true;

  // first domino is the "master": give it a slightly larger id and a pulsing beacon
  const first = doms[0];
  const beacon = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.46, 64), ringMat);
  ring.rotation.x = -Math.PI / 2;
  beacon.add(ring);
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.6, 64), ringMat.clone());
  ring2.rotation.x = -Math.PI / 2;
  beacon.add(ring2);
  beacon.position.set(first.pos[0], first.pos[1] - first.size[1] / 2 + 0.012, first.pos[2]);
  scene.add(beacon);

  /* ------------------------------------------------------------------ seesaw visuals */
  const seesawGroup = new THREE.Group();
  const SS = sim.route.meta.seesaw;
  if (SS) {
    const add = (c, h, mat) => {
      const m = new THREE.Mesh(boxGeo, mat);
      m.position.set(c[0], c[1], c[2]);
      m.scale.set(h[0] * 2, h[1] * 2, h[2] * 2);
      m.castShadow = true; m.receiveShadow = true;
      seesawGroup.add(m);
    };
    add([0, 0, 0], SS.half, MAT.brass);
    for (const p of SS.parts ?? []) add(p.c, p.h, MAT.brass);
    if (SS.cradleStop) add(SS.cradleStop.c, SS.cradleStop.h, MAT.metal);
    for (const ce of SS.cradleEnds ?? []) add(ce.c, ce.h, MAT.metal);
    if (SS.cradleLip) add(SS.cradleLip.c, SS.cradleLip.h, MAT.metal);
    // axle visual
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 20), MAT.metal);
    axle.rotation.x = Math.PI / 2; axle.castShadow = true;
    const pivotFrame = new THREE.Group();
    pivotFrame.position.set(SS.pivot[0], SS.pivot[1], SS.pivot[2]);
    pivotFrame.add(axle);
    // static stops (world space)
    for (const st of [SS.stop, SS.eastStop]) {
      if (!st) continue;
      const m = new THREE.Mesh(boxGeo, MAT.metal);
      m.position.set(st.c[0], st.c[1], st.c[2]);
      m.scale.set(st.h[0] * 2, st.h[1] * 2, st.h[2] * 2);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
    scene.add(seesawGroup, pivotFrame);
  }

  /* ------------------------------------------------------------------ lever visuals */
  const leverGroup = new THREE.Group();
  const LV = sim.route.meta.lever;
  if (LV) {
    leverGroup.position.set(LV.pivot[0], LV.pivot[1], LV.pivot[2]);
    for (const bar of LV.bars) {
      const m = new THREE.Mesh(boxGeo, MAT.brass);
      m.position.set(bar.c[0], bar.c[1], bar.c[2]);
      m.scale.set(bar.h[0] * 2, bar.h[1] * 2, bar.h[2] * 2);
      m.castShadow = true; m.receiveShadow = true;
      leverGroup.add(m);
    }
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, LV.pivot[1] + 0.2, 20), MAT.metal);
    post.position.set(LV.pivot[0], (LV.pivot[1] - 0.1) / 2, LV.pivot[2]);
    post.castShadow = true;
    scene.add(post, leverGroup);
  }

  /* ------------------------------------------------------------------ balls */
  const ballMeshes = sim.ballBodies.map((b, i) => {
    const spec = sim.route.balls[i];
    const steel = i === 0;
    const mat = new THREE.MeshStandardMaterial({
      color: steel ? 0xd8dde8 : 0xffcf7a, metalness: 1.0, roughness: steel ? 0.1 : 0.14, envMapIntensity: 1.5,
    });
    const m = new THREE.Mesh(new THREE.SphereGeometry(spec.radius, 48, 32), mat);
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    return m;
  });

  /* ------------------------------------------------------------------ per-frame sync */
  const mTmp = new THREE.Matrix4(), pTmp = new THREE.Vector3(), qTmp = new THREE.Quaternion(), sTmp = new THREE.Vector3();
  const glowState = new Float32Array(N); // current glow level per domino
  const glowTarget = new Uint8Array(N);
  const gCol = new THREE.Color();
  let hoverIndex = -1;
  let pulse = 0;

  function syncDominoes(time, dt) {
    let glowDirty = false;
    for (let i = 0; i < N; i++) {
      const d = doms[i];
      const body = sim.dominoBodies[i];
      const s = d.size;
      if (!body) {
        // removed: collapse to nothing
        pTmp.set(d.pos[0], d.pos[1] - 100, d.pos[2]);
        qTmp.set(d.quat[0], d.quat[1], d.quat[2], d.quat[3]);
        sTmp.set(0.0001, 0.0001, 0.0001);
      } else {
        const t = body.translation(), r = body.rotation();
        pTmp.set(t.x, t.y, t.z);
        qTmp.set(r.x, r.y, r.z, r.w);
        sTmp.set(s[0], s[1], s[2]);
      }
      mTmp.compose(pTmp, qTmp, sTmp);
      bodyMesh.setMatrixAt(i, mTmp);

      // glow logic
      let g = glowState[i];
      const toppled = sim.toppled[i];
      if (toppled && !glowTarget[i]) glowTarget[i] = 1;
      if (!toppled) glowTarget[i] = 0;
      let tgt = 0;
      if (glowTarget[i]) {
        const age = time - sim.toppleTime[i];
        const pop = 1 - Math.exp(-age * 14);
        const settle = Math.exp(-age * 1.1);
        tgt = 0.09 + 0.5 * pop * (0.32 + 0.68 * settle) + (d.kind === 'keystone' ? 0.16 : 0);
      }
      if (hoverIndex === i) tgt = Math.max(tgt, 0.16 + 0.08 * pulse);
      if (tgt !== glowTarget[i] || Math.abs(tgt - g) > 0.004) {
        const k = 1 - Math.exp(-(dt || 0.016) * 10);
        g += (tgt - g) * (tgt > g ? Math.min(1, k * 2.2) : k);
        glowState[i] = g;
        glowDirty = true;
      }
      // glow mesh: slightly inflated
      const gs = g > 0.002 ? 1.045 : 0.00001;
      sTmp.set(s[0] * gs, s[1] * gs, s[2] * gs);
      mTmp.compose(pTmp, qTmp, sTmp);
      glowMesh.setMatrixAt(i, mTmp);
      // emissive colour = warm push of base colour
      const bc = baseCol;
      gCol.setRGB(
        clamp(bc[i * 3] * 1.06 + 0.06, 0, 2) * g,
        clamp(bc[i * 3 + 1] * 0.98 + 0.02, 0, 2) * g,
        clamp(bc[i * 3 + 2] * 0.78, 0, 2) * g
      );
      glowMesh.setColorAt(i, gCol);
    }
    bodyMesh.instanceMatrix.needsUpdate = true;
    glowMesh.instanceMatrix.needsUpdate = true;
    glowMesh.instanceColor.needsUpdate = true;
    return glowDirty;
  }

  function sync(time, dt, paused) {
    syncDominoes(time, dt);

    for (let i = 0; i < sim.ballBodies.length; i++) {
      const t = sim.ballBodies[i].translation();
      ballMeshes[i].position.set(t.x, t.y, t.z);
    }
    if (sim.seesaw) {
      const t = sim.seesaw.body.translation(), r = sim.seesaw.body.rotation();
      seesawGroup.position.set(t.x, t.y, t.z);
      seesawGroup.quaternion.set(r.x, r.y, r.z, r.w);
    }
    if (sim.lever) {
      const r = sim.lever.body.rotation();
      leverGroup.quaternion.set(r.x, r.y, r.z, r.w);
    }
    // beacon pulse on the first domino
    pulse += dt * (paused ? 0.35 : 2.2);
    const vis = !sim.started;
    beacon.visible = vis;
    if (vis) {
      const s = 1 + 0.16 * Math.sin(pulse);
      ring.scale.setScalar(s);
      ring2.scale.setScalar(1.55 - 0.25 * Math.sin(pulse));
      ringMat.opacity = 0.55 + 0.35 * Math.sin(pulse * 1.3);
      ring2.material.opacity = 0.3 + 0.25 * Math.sin(pulse * 1.3 + 1.0);
    }
  }

  /* ------------------------------------------------------------------ camera rig */
  const HOME = { target: [1.0, 0.3, 2.0], dist: 62, yaw: 3.30, pitch: 0.78 };
  const rig = {
    target: new THREE.Vector3(...HOME.target),
    dist: HOME.dist, yaw: HOME.yaw, pitch: HOME.pitch,
    goalTarget: new THREE.Vector3(...HOME.target), goalDist: HOME.dist, goalYaw: HOME.yaw, goalPitch: HOME.pitch,
    autoOrbit: true, lastInteraction: -1e9,
  };

  function applyCamera(dt) {
    const k = 1 - Math.exp(-dt * 3.2);
    rig.target.lerp(rig.goalTarget, k);
    rig.dist += (rig.goalDist - rig.dist) * k;
    rig.yaw += (rig.goalYaw - rig.yaw) * k;
    rig.pitch += (rig.goalPitch - rig.pitch) * k;
    const cp = Math.cos(rig.pitch);
    camera.position.set(
      rig.target.x + rig.dist * cp * Math.sin(rig.yaw),
      rig.target.y + rig.dist * Math.sin(rig.pitch),
      rig.target.z + rig.dist * cp * Math.cos(rig.yaw)
    );
    camera.lookAt(rig.target);
  }

  function resetRig() {
    rig.target.set(...HOME.target); rig.goalTarget.set(...HOME.target);
    rig.dist = rig.goalDist = HOME.dist;
    rig.yaw = rig.goalYaw = HOME.yaw;
    rig.pitch = rig.goalPitch = HOME.pitch;
  }

  /* ------------------------------------------------------------------ picking */
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pickDomino(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(bodyMesh, false);
    if (!hits.length) return -1;
    // ignore hits on removed dominoes (hidden far below)
    const idx = hits[0].instanceId;
    return sim.dominoBodies[idx] ? idx : -1;
  }

  function setHover(i) { hoverIndex = i; }

  /* ------------------------------------------------------------------ resize */
  function resize() {
    const w = mount.clientWidth || window.innerWidth, h = mount.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  return {
    renderer, scene, camera, rig, HOME, resetRig, sync, applyCamera, pickDomino, setHover, resize, ballMeshes, beacon,
    setSim(nextSim) { sim = nextSim; },
  };
}