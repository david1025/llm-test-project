#!/usr/bin/env node
/* ============================================================
 * tools/verify.js —— 独立规则校验脚本（不依赖引擎内部统计）
 *
 * 从需求规则出发，独立重算并逐项核对：
 *   1. 地图与初始布局（60×30、200 货架、50 机器人、6 出货口、10 充电站、24 格封闭区）
 *   2. 订单 PRNG 序列（LCG 种子 20261222、每单严格两次 random()、分时段速率、共 1080 单）
 *   3. 逐时间步轨迹：边界 / 货架 / 重叠 / 越界 / 瞬移 / 交换位置 / 封闭区 / 故障期静止
 *   4. 电量守恒（移动 -0.12%、充电 +1.25%/步、静止不耗电、无耗尽）
 *   5. 取货/卸货各 1 秒（4 步）驻留；订单完成时间与轨迹一致
 *   6. KPI 与订单/轨迹独立重算一致
 *   7. 确定性：重复运行、无轨迹运行、中途读取快照/改变速度后结果完全一致
 *   8. 标准模式禁止修改；自由实验模式基本功能与零碰撞
 *
 * 输出：reports/verification-report.json  + 控制台摘要；任一检查失败时退出码为 1。
 * 用法：node tools/verify.js
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const REPORTS = path.join(ROOT, 'reports');
['rng.js', 'grid.js', 'pathfinding.js', 'pibt.js', 'engine.js', 'exporter.js'].forEach((f) => require(path.join(ROOT, 'js', f)));
const NS = globalThis.WRS;

const COLS = 60, ROWS = 30, STEP = 0.25, STEPS = 1200;
const MOVE_COST = 0.12, CHARGE_STEP = 1.25;
const FAULT = [2, 11, 20, 33, 46];
const SHELF_ROWS = [4, 9, 14, 19, 24];
const BLOCK_X = [5, 15, 25, 35, 45];
const PORT_Y = [4, 8, 12, 16, 20, 24];
const CHARGER_X = [4, 10, 16, 22, 28, 34, 40, 46, 52, 58];
const STATE_NAME = ['idle', 'toPick', 'picking', 'carrying', 'unloading', 'toCharger', 'charging', 'faulted', 'waiting'];

const checks = [];
function check(id, name, pass, detail) {
  checks.push({ id, name, pass: !!pass, detail: detail === undefined ? null : detail });
  const tag = pass ? 'PASS' : 'FAIL';
  console.log('[' + tag + '] ' + id + ' ' + name + (detail && !pass ? '  -> ' + JSON.stringify(detail).slice(0, 400) : ''));
}
const r2 = (v) => Math.round(v * 100) / 100;
const eq = (a, b, tol) => (tol === undefined ? a === b : Math.abs(a - b) <= tol);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function runStandard(opts) {
  const eng = new NS.Engine(Object.assign({ mode: 'standard' }, opts || {}));
  while (!eng.finished) eng.step();
  return eng;
}

function main() {
  // ============================================================
  // 1. 地图与初始布局
  // ============================================================
  const G = NS.GRID;
  check('A1', '网格 60×30', G.COLS === 60 && G.ROWS === 30 && G.CELLS === 1800);

  const expShelves = [];
  for (let r = 0; r < 5; r++) for (let b = 0; b < 5; b++) for (let o = 0; o < 8; o++) expShelves.push([BLOCK_X[b] + o, SHELF_ROWS[r]]);
  let shelfOk = G.shelves.length === 200 && expShelves.length === 200;
  for (let i = 0; i < 200 && shelfOk; i++) {
    const s = G.shelves[i];
    if (s.x !== expShelves[i][0] || s.y !== expShelves[i][1] || s.id !== 'S' + String(i + 1).padStart(3, '0')) shelfOk = false;
  }
  check('A2', '200 个货架位置与编号（S001~S200，从上到下、从左到右）', shelfOk);

  let robotOk = G.robotStarts.length === 50;
  for (let i = 0; i < 50 && robotOk; i++) {
    const st = G.robotStarts[i];
    if (st.id !== 'R' + String(i + 1).padStart(2, '0') || st.x !== 5 + i || st.y !== 1) robotOk = false;
  }
  check('A3', '50 台机器人初始位置 (5,1)~(54,1)，编号 R01~R50', robotOk);

  let portOk = G.ports.length === 6;
  for (let p = 0; p < 6 && portOk; p++) if (G.ports[p].x !== 58 || G.ports[p].y !== PORT_Y[p] || G.ports[p].id !== 'P' + (p + 1)) portOk = false;
  check('A4', '6 个出货口 (58,4)(58,8)(58,12)(58,16)(58,20)(58,24) = P1~P6', portOk);

  let chgOk = G.chargers.length === 10;
  for (let c = 0; c < 10 && chgOk; c++) if (G.chargers[c].x !== CHARGER_X[c] || G.chargers[c].y !== 28 || G.chargers[c].id !== 'C' + (c + 1)) chgOk = false;
  check('A5', '10 个充电站 Y=28，X=4,10,...,58 = C1~C10', chgOk);

  let closureN = 0, closureOk = true;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const inDef = x >= 24 && x <= 35 && (y === 11 || y === 12);
    const inMask = !!G.closureMask[y * COLS + x];
    if (inDef) closureN++;
    if (inDef !== inMask) closureOk = false;
  }
  check('A6', '封闭区域 X=24~35, Y=11~12 共 24 格', closureN === 24 && closureOk);

  let overlapOk = true;
  const shelfSet = new Set(G.shelves.map((s) => s.cell));
  G.ports.forEach((p) => { if (shelfSet.has(p.cell)) overlapOk = false; });
  G.chargers.forEach((c) => { if (shelfSet.has(c.cell)) overlapOk = false; });
  G.robotStarts.forEach((s) => { if (shelfSet.has(s.cell)) overlapOk = false; });
  check('A7', '货架不覆盖出货口/充电站/机器人初始格', overlapOk);

  // ============================================================
  // 运行标准 300 秒
  // ============================================================
  const eng = runStandard();
  const finalK = eng.finalSummary ? eng.finalSummary.kpis : eng.buildFinalSummary().kpis;
  const orders = eng.orders;
  const trace = eng.trace;

  // ============================================================
  // 2. 订单 PRNG 独立重算
  // ============================================================
  let seed = 20261222;
  function rnd() { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; }
  const expOrders = [];
  for (let s = 0; s < 300; s++) {
    const rate = s < 60 ? 2 : (s < 120 ? 10 : 2);
    for (let k = 0; k < rate; k++) {
      const sh = Math.floor(rnd() * 200) + 1;
      const pt = Math.floor(rnd() * 6) + 1;
      expOrders.push({ t: s, sh: sh, pt: pt });
    }
  }
  check('B1', '按 0~60s 2/s、60~120s 10/s、120~300s 2/s 生成 1080 单', orders.length === 1080 && expOrders.length === 1080, { got: orders.length, exp: expOrders.length });
  let prngOk = orders.length === expOrders.length;
  let firstMismatch = null;
  for (let i = 0; i < Math.min(orders.length, expOrders.length); i++) {
    const o = orders[i], e = expOrders[i];
    if (o.createdAt !== e.t || o.shelfIdx + 1 !== e.sh || o.portIdx + 1 !== e.pt || o.id !== 'O' + String(i + 1).padStart(4, '0')) {
      prngOk = false; if (!firstMismatch) firstMismatch = { i: i, got: [o.createdAt, o.shelfIdx + 1, o.portIdx + 1, o.id], exp: e };
    }
  }
  check('B2', '每单两次 LCG random()（货架→出货口）与独立重算逐单一致', prngOk, firstMismatch);
  const autoOk = orders.every((o) => o.source === 'auto');
  check('B3', '标准模式下订单全部来自自动生成（source=auto）', autoOk);

  // ============================================================
  // 3. 逐时间步轨迹校验
  // ============================================================
  check('C0', '轨迹共 1200 步、时间步长 0.25s、时间到 300.00s', trace.length === 1200 && trace[0].t === 0.25 && Math.abs(trace[1199].t - 300) < 1e-9 && trace.every((row, i) => row.s === i && Math.abs(row.t - (i + 1) * STEP) < 1e-9));

  const shelfCellSet = new Set(G.shelves.map((s) => s.cell));
  const portCellSet = new Set(G.ports.map((p) => p.cell));
  const chargerCellSet = new Set(G.chargers.map((c) => c.cell));
  const adjToShelf = new Uint8Array(COLS * ROWS);
  G.shelves.forEach((s) => s.adj.forEach((c) => { adjToShelf[c] = 1; }));

  let outOfBound = 0, onShelf = 0, dup = 0, teleport = 0, swap = 0, closureEnter = 0, badState = 0;
  let pickOffShelf = 0, unloadOffPort = 0, chargeOffStation = 0;
  let badBattery = 0, batteryFirst = null;

  let prevCells = new Int32Array(50);
  let prevBatt = new Float64Array(50);
  for (let i = 0; i < 50; i++) { prevCells[i] = G.robotStarts[i].cell; prevBatt[i] = 100; }

  const faultPosAt180 = {};
  const closure = G.closureMask;
  let faultMoveViolation = 0, faultStateViolation = 0, afterRestoreFaulted = 0;
  const faultSet = new Set(FAULT);

  for (let s = 0; s < trace.length; s++) {
    const row = trace[s];
    const t = row.t;
    const seen = new Int16Array(COLS * ROWS).fill(-1);
    const curCells = new Int32Array(50);
    for (let i = 0; i < 50; i++) {
      const d = row.r[i];
      const x = d[0], y = d[1], batt = d[2], st = d[3];
      const cell = y * COLS + x;
      curCells[i] = cell;
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) { outOfBound++; continue; }
      if (shelfCellSet.has(cell)) onShelf++;
      if (seen[cell] >= 0) dup++;
      seen[cell] = i;
      if (!(st >= 0 && st <= 8)) badState++;
      const pc = prevCells[i];
      const manh = Math.abs((pc % COLS) - x) + Math.abs(((pc / COLS) | 0) - y);
      if (manh > 1) teleport++;
      // 封闭区规则：120s 封闭后（<=240s），只允许从封闭区内向外/内部移动，禁止从外进入
      if (t > 120 + 1e-9 && t <= 240 + 1e-9) {
        if (!closure[pc] && closure[cell]) closureEnter++;
      }
      // 状态所在位置合理性
      if (st === 2 && !adjToShelf[cell]) pickOffShelf++;
      if (st === 4 && !portCellSet.has(cell)) unloadOffPort++;
      if (st === 6 && !chargerCellSet.has(cell)) chargeOffStation++;
      // 故障期
      if (t > 180 + 1e-9 && t <= 240 + 1e-9) {
        if (faultSet.has(i)) {
          if (Math.abs(t - 180.25) < 1e-9) faultPosAt180[i] = cell;
          else if (cell !== faultPosAt180[i]) faultMoveViolation++;
          if (st !== 7) faultStateViolation++;
        }
      }
      if (t > 240 + 1e-9 && faultSet.has(i) && st === 7) afterRestoreFaulted++;
      // 电量独立重算
      let b = prevBatt[i];
      const moved = cell !== pc;
      if (moved) {
        if (b < MOVE_COST - 1e-9) badBattery++; // 电量不足仍移动（耗尽规则）
        b = Math.max(0, b - MOVE_COST);
      } else if (b < 100 - 1e-9 && (st === 6 || (chargerCellSet.has(cell) && st === 0))) {
        // 停留且处于充电中（含充电完成的最后一步：该步结束时状态已切回 idle）
        if (chargerCellSet.has(cell)) b = Math.min(100, b + CHARGE_STEP);
      }
      if (Math.abs(r2(b) - batt) > 0.011) {
        badBattery++;
        if (!batteryFirst) batteryFirst = { s: s, t: t, robot: i + 1, calc: r2(b), got: batt, moved: moved, st: st };
      }
      prevBatt[i] = r2(b);
    }
    // 交换位置检测（两机器人互换）
    for (let i = 0; i < 50; i++) {
      const j = seen[prevCells[i]];
      if (j >= 0 && j !== i && curCells[i] !== prevCells[i] && curCells[j] === prevCells[i] && curCells[i] === prevCells[j]) swap++;
    }
    prevCells = curCells;
  }
  check('C1', '每步 50 台机器人均在地图边界内', outOfBound === 0, { outOfBound });
  check('C2', '任何时刻机器人不进入货架格', onShelf === 0, { onShelf });
  check('C3', '任意两步之间无位置重叠（无碰撞）', dup === 0 && eng.stats.collisions === 0 && eng.violations.length === 0, { dup, engineCollisions: eng.stats.collisions, violations: eng.violations.length });
  check('C4', '单步最多移动 1 格（无瞬移/穿墙）', teleport === 0 && eng.stats.illegalMoves === 0, { teleport, engineIllegal: eng.stats.illegalMoves });
  check('C5', '无两台机器人交换位置（禁止对穿）', swap === 0, { swap });
  check('C6', '120s 封闭后至 240s 解封前，禁止从外部进入封闭区', closureEnter === 0, { closureEnter });
  check('C7', '180s 故障的 5 台机器人（R03/R12/R21/R34/R47）在故障期内保持静止且状态为故障', faultMoveViolation === 0 && faultStateViolation === 0 && Object.keys(faultPosAt180).length === 5, { faultMoveViolation, faultStateViolation });
  check('C8', '240s 恢复后 5 台故障机器人重新投入调度（不再处于故障状态）', afterRestoreFaulted === 0, { afterRestoreFaulted });
  check('C9', '取货中仅在货架相邻格；卸货中仅在出货口格；充电中仅在充电站格', pickOffShelf === 0 && unloadOffPort === 0 && chargeOffStation === 0, { pickOffShelf, unloadOffPort, chargeOffStation });
  check('C10', '电量独立重算一致：移动 -0.12%、充电 +1.25%/步、静止不耗电、上限 100%、无电量耗尽移动', badBattery === 0 && eng.stats.depletions === 0, batteryFirst || { badBattery, depletions: eng.stats.depletions });
  check('C11', '轨迹状态码均合法（0~8）', badState === 0, { badState });

  // ============================================================
  // 4. 订单完成一致性（与轨迹逐步比对）
  // ============================================================
  const rowOfTime = (t) => Math.round(t / STEP) - 1;
  let completedChecked = 0, pickBad = 0, unloadBad = 0, flowBad = 0, pickFirst = null;
  let pendingBad = 0, execBad = 0;
  let completedN = 0, pendingN = 0, executingN = 0;
  const flows = [], compTimes = [];
  const perRobotDone = new Array(50).fill(0);

  for (let oi = 0; oi < orders.length; oi++) {
    const o = orders[oi];
    if (o.status === 'pending') {
      pendingN++;
      if (o.robotId !== null || o.picked) pendingBad++;
    } else if (o.status === 'executing') {
      executingN++;
      if (!o.robotId) execBad++;
    } else if (o.status === 'completed') {
      completedN++;
      flows.push(o.flowTime); compTimes.push(o.completedAt);
      if (!o.robotId || !o.picked || o.pickedAt === null || o.completedAt === null || o.assignedAt === null) { flowBad++; continue; }
      if (Math.abs(o.flowTime - (o.completedAt - o.createdAt)) > 1e-6) flowBad++;
      if (o.pickedAt < o.assignedAt - 1e-9 || o.completedAt < o.pickedAt + 1.0 - 1e-9) flowBad++;
      const ri = parseInt(o.robotId.slice(1), 10) - 1;
      perRobotDone[ri]++;
      // 取货：pickedAt 之前的 4 个时间步均处于“取货中”(2)，站位与货架正交相邻
      const pRow = rowOfTime(o.pickedAt);
      const sh = G.shelves[o.shelfIdx];
      let okP = pRow - 4 >= 0;
      for (let kk = 1; okP && kk <= 4; kk++) {
        const d = trace[pRow - kk].r[ri];
        const cell = d[1] * COLS + d[0];
        const adj = Math.abs(d[0] - sh.x) + Math.abs(d[1] - sh.y) === 1;
        if (d[3] !== 2 || !adj || d[4] !== o.seq) okP = false;
      }
      if (okP) {
        const d = trace[pRow].r[ri];
        if (d[3] !== 3 || d[4] !== o.seq) okP = false; // 完成取货后转为运输中
      }
      if (!okP) { pickBad++; if (!pickFirst) pickFirst = { order: o.id, robot: o.robotId, pickedAt: o.pickedAt, shelf: o.shelfId }; }
      // 卸货：completedAt 之前 4 个时间步处于“卸货中”(4) 且在出货口格；完成当步状态回到空闲(0)
      const eRow = rowOfTime(o.completedAt);
      const port = G.ports[o.portIdx];
      let okU = eRow - 4 >= 0 && eRow < trace.length;
      for (let kk = 1; okU && kk <= 4; kk++) {
        const d = trace[eRow - kk].r[ri];
        if (d[3] !== 4 || d[0] !== port.x || d[1] !== port.y || d[4] !== o.seq) okU = false;
      }
      if (okU) {
        const d = trace[eRow].r[ri];
        if (d[0] !== port.x || d[1] !== port.y || d[3] !== 0) okU = false;
      }
      if (!okU) { unloadBad++; }
      completedChecked++;
    } else {
      flowBad++;
    }
  }
  check('D1', '订单状态分类与执行机器人字段一致（待分配无机器人、执行中/已完成有机器人）', pendingBad === 0 && execBad === 0, { pendingBad, execBad, pendingN, executingN, completedN });
  check('D2', '每张已完成订单取货驻留 1 秒（4 步）且站位与货架相邻', completedChecked > 0 && pickBad === 0, pickFirst || { pickBad });
  check('D3', '每张已完成订单卸货驻留 1 秒（4 步）且站位为出货口格', completedChecked > 0 && unloadBad === 0, { unloadBad });
  check('D4', '订单流转时间一致（flowTime=completedAt-createdAt，completedAt-pickedAt≥1s）', flowBad === 0, { flowBad });
  let robotDoneOk = true;
  for (let i = 0; i < 50; i++) if (perRobotDone[i] !== eng.robots[i].ordersDone) robotDoneOk = false;
  check('D5', '各机器人完成订单计数与订单表一致', robotDoneOk);

  // ============================================================
  // 5. KPI 与独立重算一致
  // ============================================================
  flows.sort((a, b) => a - b);
  const expAvg = r2(flows.reduce((a, b) => a + b, 0) / flows.length);
  const expP95 = r2(flows[Math.min(flows.length - 1, Math.max(0, Math.ceil(flows.length * 0.95) - 1))]);
  const expTp = compTimes.filter((t) => t > 300 - 60 + 1e-9).length;
  const expMaxWait = orders.filter((o) => o.status !== 'completed').reduce((m, o) => Math.max(m, 300 - o.createdAt), 0);
  const lastRow = trace[1199].r;
  let avgB = 0, nIdle = 0, nWork = 0, nWait = 0, nChg = 0, nFlt = 0;
  for (let i = 0; i < 50; i++) {
    avgB += lastRow[i][2];
    const c = lastRow[i][3];
    if (c === 7) nFlt++; else if (c === 0) nIdle++; else if (c === 5 || c === 6) nChg++; else if (c === 8) nWait++; else nWork++;
  }
  avgB = r2(avgB / 50);
  let totalMoves = 0, waitRows = 0;
  for (let s = 0; s < trace.length; s++) {
    for (let i = 0; i < 50; i++) {
      const d = trace[s].r[i];
      const pcx = s === 0 ? G.robotStarts[i].x : trace[s - 1].r[i][0];
      const pcy = s === 0 ? G.robotStarts[i].y : trace[s - 1].r[i][1];
      if (pcx !== d[0] || pcy !== d[1]) totalMoves++;
      if (d[3] === 8) waitRows++;
    }
  }
  const exp = {
    generatedOrders: 1080, completedOrders: completedN, pendingOrders: pendingN, executingOrders: executingN,
    incompleteOrders: pendingN + executingN,
    completionRatePct: r2(completedN / 1080 * 100),
    avgCompletionTimeSec: expAvg, p95CompletionTimeSec: expP95,
    maxIncompleteWaitSec: r2(expMaxWait), throughputLast60s: expTp,
    avgBatteryPct: avgB, idleRobots: nIdle, workingRobots: nWork, faultedRobots: nFlt,
    totalRobotMoves: totalMoves, totalRobotWaitTimeSec: r2(waitRows * STEP),
    collisions: 0, illegalMoves: 0, batteryDepletions: 0
  };
  const mism = {};
  for (const k of Object.keys(exp)) if (finalK[k] !== exp[k]) mism[k] = { engine: finalK[k], independent: exp[k] };
  // 等待/充电口径：KPI 按“当前任务模式”归类（前往充电中即使被堵在路上也计入充电类），
  // 轨迹状态码把被堵在路上的前往充电机器人记为 waiting。两者之差必须完全对应，且总数守恒。
  const shift = finalK.chargingRobots - nChg;
  const okShift = shift >= 0 && (nWait - finalK.waitingRobots) === shift && (nIdle + nWork + nWait + nChg + nFlt) === 50 && (finalK.idleRobots + finalK.workingRobots + finalK.waitingRobots + finalK.chargingRobots + finalK.faultedRobots) === 50;
  if (!okShift) mism.robotStateClasses = { engine: [finalK.idleRobots, finalK.workingRobots, finalK.waitingRobots, finalK.chargingRobots, finalK.faultedRobots], trace: [nIdle, nWork, nWait, nChg, nFlt] };
  check('E1', 'KPI 与订单/轨迹独立重算逐项一致（时间/订单/完成率/平均与P95/吞吐/电量/状态/移动/等待/安全）', Object.keys(mism).length === 0, mism);
  const chargeStarts = eng.events.filter((e) => e.type === 'charge' && /开始充电/.test(e.message)).length;
  check('E2', '充电次数与事件日志“开始充电”条数一致', chargeStarts === finalK.chargeCount && finalK.chargeCount > 0, { chargeStarts, chargeCount: finalK.chargeCount });
  const evAt = (t, ty) => eng.events.some((e) => Math.abs(e.t - t) < 1e-9 && e.type === ty);
  check('E3', '标准时间线事件齐全：60s 提速 / 120s 封闭 / 180s 故障 / 240s 解封+恢复 / 300s 停止', evAt(60, 'pressure') && evAt(120, 'closure') && evAt(180, 'fault') && evAt(240, 'closure') && evAt(240, 'fault') && evAt(300, 'system'));

  // ============================================================
  // 6. 确定性
  // ============================================================
  const traceHash1 = sha(JSON.stringify(eng.trace));
  const ordersSig = (e) => sha(JSON.stringify(e.orders.map((o) => [o.id, o.createdAt, o.shelfIdx, o.portIdx, o.status, o.robotId, o.assignedAt, o.pickedAt, o.completedAt])));
  const kpiSig = (e) => JSON.stringify(e.finalSummary.kpis);

  const eng2 = runStandard();
  check('F1', '重复运行结果完全一致（KPI、订单流转、逐时间步轨迹哈希）',
    kpiSig(eng2) === kpiSig(eng) && ordersSig(eng2) === ordersSig(eng) && sha(JSON.stringify(eng2.trace)) === traceHash1,
    { kpiSame: kpiSig(eng2) === kpiSig(eng), traceSame: sha(JSON.stringify(eng2.trace)) === traceHash1 });

  const eng3 = runStandard({ recordTrace: false });
  check('F2', '关闭逐时间步记录（无动画快速运行）结果与完整记录一致', kpiSig(eng3) === kpiSig(eng));

  // 模拟 UI 行为：每步随机改变 speed、频繁读取快照（图表采样）、刷新统计，不应影响结果
  const eng4 = new NS.Engine({ mode: 'standard' });
  const speeds = [1, 5, 10, 20];
  while (!eng4.finished) {
    eng4.speed = speeds[eng4.stepIndex % 4];
    eng4.step();
    if (eng4.stepIndex % 3 === 0) eng4.getSnapshot();
  }
  check('F3', '运行中改变速度(1/5/10/20×)与频繁读取快照不改变结果（动画速度无关性）',
    kpiSig(eng4) === kpiSig(eng) && sha(JSON.stringify(eng4.trace)) === traceHash1);

  // ============================================================
  // 7. 模式约束
  // ============================================================
  const eStd = new NS.Engine({ mode: 'standard' });
  const stdLock = eStd.canEdit() === false && eStd.addObstacle(10, 2).ok === false && eStd.removeObstacle(10, 2).ok === false &&
    eStd.addManualOrder().ok === false && eStd.disableRobot(0).ok === false && eStd.enableRobot(0).ok === false;
  check('G1', '标准压力测试模式禁止一切修改（障碍/订单/停用机器人）', stdLock);

  const eFree = new NS.Engine({ mode: 'free' });
  const freeEditable = eFree.canEdit();
  const ob1 = eFree.addObstacle(20, 2);
  const obDup = eFree.addObstacle(20, 2);
  const shelfOb = eFree.addObstacle(G.shelves[0].x, G.shelves[0].y);
  const mo = eFree.addManualOrder();
  const dr = eFree.disableRobot(0);
  let obstacleIntact = true;
  let freeViol = 0;
  for (let s = 0; s < 600; s++) {
    eFree.step();
    const row = eFree.trace[eFree.trace.length - 1];
    for (let i = 0; i < 50; i++) {
      const d = row.r[i];
      if (d[0] === 20 && d[1] === 2) obstacleIntact = false;
      if (d[3] === 7 && i === 0 && (d[0] !== 5 || d[1] !== 1)) freeViol++;
    }
  }
  const rm = eFree.removeObstacle(20, 2);
  const en = eFree.enableRobot(0);
  for (let s = 600; s < 1200; s++) eFree.step();
  eFree.finish();
  check('G2', '自由实验模式：可添加/移除障碍、追加订单、停用/恢复机器人；障碍不可被穿越；全程零违规',
    freeEditable === true && eFree.canEdit() === false && ob1.ok && obDup.ok === false && shelfOb.ok === false && mo.ok && dr.ok && rm.ok && en.ok &&
    obstacleIntact && eFree.violations.length === 0 && eFree.stats.collisions === 0 && eFree.stats.depletions === 0,
    { ob1: ob1.ok, obDup: obDup.ok, shelfOb: shelfOb.ok, mo: mo.ok, dr: dr.ok, rm: rm.ok, en: en.ok, obstacleIntact, viol: eFree.violations.length, col: eFree.stats.collisions });

  // ============================================================
  // 汇总输出
  // ============================================================
  const failed = checks.filter((c) => !c.pass);
  const report = {
    generatedBy: 'tools/verify.js',
    generatedAt: new Date().toISOString(),
    runtime: 'Node.js ' + process.version,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    allPassed: failed.length === 0,
    fingerprints: {
      kpis: finalK,
      traceSha256: traceHash1,
      ordersSha256: ordersSig(eng)
    },
    checks
  };
  fs.mkdirSync(REPORTS, { recursive: true });
  fs.writeFileSync(path.join(REPORTS, 'verification-report.json'), JSON.stringify(report, null, 2));
  console.log('\n==== 校验结果：' + (checks.length - failed.length) + ' / ' + checks.length + ' 通过，' + failed.length + ' 失败 ====');
  if (failed.length) failed.forEach((f) => console.log('  FAIL:', f.id, f.name, JSON.stringify(f.detail)));
  process.exit(failed.length ? 1 : 0);
}

main();