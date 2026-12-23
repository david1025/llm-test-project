/* ======================== ENGINE_CORE_BEGIN ======================== */
/* ============================================================================
 * 智能物流仓库机器人调度系统 — 核心模拟引擎 (纯逻辑，无 DOM 依赖)
 * 固定时间步 DT = 0.25s；电量使用整数 0.01%（100% = 10000）消除浮点累计误差。
 * 模块划分：StaticMap / PathPlanner(A*) / Scheduler / SimulationEngine / Verifier
 * ========================================================================== */
(function (global) {
  'use strict';

  const W = 60, H = 30, N = W * H, DT = 0.25, TOTAL_STEPS = 1200;
  const SHELF_ROWS = [4, 9, 14, 19, 24];
  const SHELF_X0 = [5, 15, 25, 35, 45];
  const DOCK_Y = [4, 8, 12, 16, 20, 24];
  const CHARGER_X = [4, 10, 16, 22, 28, 34, 40, 46, 52, 58];
  const FAULT_IDS = [3, 12, 21, 34, 47];
  const STATUS_CODES = ['idle', 'to_pick', 'carrying', 'waiting', 'charging', 'to_charge', 'fault'];
  const ACTION_CODES = ['idle', 'move', 'pick', 'drop', 'charge', 'wait', 'fault', 'dock_wait'];

  const idx = (x, y) => y * W + x;
  const inBounds = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
  const manhattan = (a, b) => Math.abs((a % W) - (b % W)) + Math.abs(((a / W) | 0) - ((b / W) | 0));
  const pad = (n, w) => String(n).padStart(w, '0');

  // --------------------------------------------------------------------------
  // 1. 静态地图与预计算最短路距离场
  // --------------------------------------------------------------------------
  function buildStaticMap() {
    const shelfAt = new Int16Array(N).fill(-1);
    const shelves = [];
    let sid = 0;
    for (let r = 0; r < 5; r++) {
      for (let g = 0; g < 5; g++) {
        for (let dx = 0; dx < 8; dx++) {
          const x = SHELF_X0[g] + dx, y = SHELF_ROWS[r];
          shelfAt[idx(x, y)] = sid;
          shelves.push({ index: sid, id: sid + 1, code: 'S' + pad(sid + 1, 3), x, y, neighbors: [] });
          sid++;
        }
      }
    }
    for (const s of shelves) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = s.x + dx, ny = s.y + dy;
        if (inBounds(nx, ny) && shelfAt[idx(nx, ny)] === -1) s.neighbors.push(idx(nx, ny));
      }
    }
    const dockCells = DOCK_Y.map(y => idx(58, y));
    const dockMask = new Uint8Array(N);
    dockCells.forEach(c => { dockMask[c] = 1; });
    const gateCells = DOCK_Y.map(y => idx(57, y));
    const gateDock = new Int8Array(N).fill(-1);
    gateCells.forEach((c, d) => { gateDock[c] = d; });
    const chargers = CHARGER_X.map((x, i) => ({ index: i, id: i + 1, x, y: 28, cell: idx(x, 28) }));
    const chargerAt = new Int16Array(N).fill(-1);
    chargers.forEach(c => { chargerAt[c.cell] = c.index; });
    const closureMask = new Uint8Array(N);
    for (let y = 11; y <= 12; y++) for (let x = 24; x <= 35; x++) closureMask[idx(x, y)] = 1;

    function bfsField(sources) {
      const dist = new Int16Array(N).fill(30000);
      const queue = new Int32Array(N);
      let head = 0, tail = 0;
      for (const s of sources) { dist[s] = 0; queue[tail++] = s; }
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % W, cy = (cur / W) | 0, nd = dist[cur] + 1;
        if (cx > 0) { const nx = cur - 1; if (shelfAt[nx] === -1 && dist[nx] > nd) { dist[nx] = nd; queue[tail++] = nx; } }
        if (cx < W - 1) { const nx = cur + 1; if (shelfAt[nx] === -1 && dist[nx] > nd) { dist[nx] = nd; queue[tail++] = nx; } }
        if (cy > 0) { const ny = cur - W; if (shelfAt[ny] === -1 && dist[ny] > nd) { dist[ny] = nd; queue[tail++] = ny; } }
        if (cy < H - 1) { const ny = cur + W; if (shelfAt[ny] === -1 && dist[ny] > nd) { dist[ny] = nd; queue[tail++] = ny; } }
      }
      return dist;
    }

    const shelfApproachField = shelves.map(s => bfsField(s.neighbors));
    const dockField = dockCells.map(c => bfsField([c]));
    const gateField = gateCells.map(c => bfsField([c]));
    const shelfDockBest = shelves.map(s => DOCK_Y.map((_, d) => {
      let best = 30000;
      for (const n of s.neighbors) best = Math.min(best, dockField[d][n]);
      return best;
    }));
    const chargerField = chargers.map(c => bfsField([c.cell]));
    const minDockCharger = dockCells.map(dc => {
      let best = 30000;
      for (const f of chargerField) best = Math.min(best, f[dc]);
      return best;
    });
    const parkOffsetsX = [53, 55];
    const queueSlots = dockCells.map((dc, d) => {
      const dy = DOCK_Y[d], out = [];
      for (const x of parkOffsetsX) {
        for (let oy = -4; oy <= 4; oy++) {
          const y = dy + oy;
          if (!inBounds(x, y) || oy === 0 || DOCK_Y.includes(y) || y === 28) continue;
          const c = idx(x, y);
          if (shelfAt[c] === -1 && chargerAt[c] === -1) out.push(c);
        }
      }
      return out;
    });
    const nearChargerStage = chargers.map(c => {
      const out = [];
      for (let dx = -2; dx <= 2; dx++) {
        const x = c.x + dx, y = 26;
        if (inBounds(x, y) && shelfAt[idx(x, y)] === -1) out.push(idx(x, y));
      }
      return out;
    });
    return { shelfAt, shelves, dockCells, dockMask, gateCells, gateDock, chargers, chargerAt, closureMask, shelfApproachField, dockField, gateField, shelfDockBest, chargerField, minDockCharger, queueSlots, nearChargerStage };
  }

  const STATIC = buildStaticMap();

  // --------------------------------------------------------------------------
  // 2. A* 多目标路径规划器（代际标记免清空、二叉堆、动态硬/软避障）
  // --------------------------------------------------------------------------
  class PathPlanner {
    constructor(map) {
      this.map = map;
      this.g = new Float64Array(N);
      this.f = new Float64Array(N);
      this.parent = new Int32Array(N);
      this.state = new Uint8Array(N);
      this.stamp = new Int32Array(N);
      this.gen = 0;
      this.heap = new Int32Array(N * 10);
      this.heapSize = 0;
      this.calls = 0;
      this.expanded = 0;
    }
    push(n) {
      let i = this.heapSize++;
      this.heap[i] = n;
      const f = this.f, heap = this.heap;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (f[heap[p]] <= f[heap[i]]) break;
        const t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p;
      }
    }
    pop() {
      const heap = this.heap, f = this.f;
      const top = heap[0];
      this.heapSize--;
      if (this.heapSize > 0) {
        heap[0] = heap[this.heapSize];
        let i = 0;
        while (true) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < this.heapSize && f[heap[l]] < f[heap[m]]) m = l;
          if (r < this.heapSize && f[heap[r]] < f[heap[m]]) m = r;
          if (m === i) break;
          const t = heap[m]; heap[m] = heap[i]; heap[i] = t; i = m;
        }
      }
      return top;
    }
    find(start, goals, ctx, opts = {}) {
      this.calls++;
      const map = this.map;
      const goalSet = goals instanceof Set ? goals : new Set(goals);
      if (goalSet.has(start)) return [];
      const goalArr = Array.from(goalSet);
      this.gen++;
      const gen = this.gen, stamp = this.stamp, g = this.g, f = this.f, parent = this.parent, state = this.state;
      this.heapSize = 0;
      const occ = ctx.occupancy, hardAvoid = opts.hardAvoid || null, robotNum = ctx.robotNum;
      const allowClosure = !!ctx.allowClosure, allowDockGoal = !!opts.allowDockGoal;
      const softRobotCost = opts.softRobotCost !== undefined ? opts.softRobotCost : 150;
      const heat = ctx.heat, heatW = opts.heatWeight !== undefined ? opts.heatWeight : 0.15;
      const inbound = ctx.pickInbound || null, inboundW = opts.inboundWeight !== undefined ? opts.inboundWeight : 12;
      const maxExpand = opts.maxExpand || 6000;
      const hOf = (c) => {
        const cx = c % W, cy = (c / W) | 0;
        let best = 100000;
        for (let k = 0; k < goalArr.length; k++) {
          const gc = goalArr[k];
          const d = Math.abs(cx - (gc % W)) + Math.abs(cy - ((gc / W) | 0));
          if (d < best) best = d;
        }
        return best * 10;
      };
      const passable = (c) => {
        if (map.shelfAt[c] !== -1 || ctx.manualObs[c]) return false;
        if (map.closureMask[c] && ctx.closureActive && !allowClosure) return false;
        if (map.dockMask[c]) {
          const d = map.dockCells.indexOf(c);
          if (!(allowDockGoal && goalSet.has(c) && ctx.server[d] === robotNum)) return false;
        }
        if (map.gateDock[c] !== -1 && c !== start) {
          const gd = map.gateDock[c];
          const allowedHere = (ctx.stager[gd] === robotNum) || (ctx.server[gd] === robotNum);
          if (!allowedHere) return false;
        }
        if (hardAvoid && hardAvoid[c]) return false;
        const chIdx = map.chargerAt[c];
        if (chIdx >= 0) {
          const res = ctx.chargerReservedBy[chIdx];
          if (res !== 0 && res !== robotNum) return false;
        }
        if (ctx.faultBlock[c] && c !== start) return false;
        if (ctx.stationaryBlock[c] && c !== start && !goalSet.has(c)) return false;
        return true;
      };

      stamp[start] = gen; state[start] = 1; g[start] = 0; f[start] = hOf(start); parent[start] = -1;
      this.push(start);
      let expanded = 0, found = -1;
      while (this.heapSize > 0 && expanded < maxExpand) {
        const cur = this.pop();
        if (stamp[cur] === gen && state[cur] === 2) continue;
        state[cur] = 2;
        expanded++;
        if (goalSet.has(cur)) { found = cur; break; }
        const cx = cur % W, cy = (cur / W) | 0;
        for (let dir = 0; dir < 4; dir++) {
          let nb;
          if (dir === 0) { if (cx === 0) continue; nb = cur - 1; }
          else if (dir === 1) { if (cx === W - 1) continue; nb = cur + 1; }
          else if (dir === 2) { if (cy === 0) continue; nb = cur - W; }
          else { if (cy === H - 1) continue; nb = cur + W; }
          if (!passable(nb)) continue;
          let stepCost = 10;
          const occR = occ[nb];
          if (occR !== 0 && occR !== robotNum) stepCost += softRobotCost;
          if (map.chargerAt[nb] >= 0 && !goalSet.has(nb)) stepCost += 35;
          if (inbound) stepCost += (inbound[nb] || 0) * inboundW;
          if (heatW && heat[nb] > 20) stepCost += Math.min(12, heat[nb] * heatW);
          const ng = g[cur] + stepCost;
          const known = stamp[nb] === gen;
          if (!known || ng < g[nb]) {
            if (!known || state[nb] !== 2) {
              stamp[nb] = gen; state[nb] = 1;
              g[nb] = ng; f[nb] = ng + hOf(nb); parent[nb] = cur;
              this.push(nb);
            }
          }
        }
      }
      this.expanded += expanded;
      if (found === -1) return null;
      const path = [];
      let cur = found;
      while (cur !== start && cur !== -1) { path.push(cur); cur = parent[cur]; }
      path.reverse();
      return path;
    }
  }

  // --------------------------------------------------------------------------
  // 3. 模拟引擎
  // --------------------------------------------------------------------------
  class SimulationEngine {
    constructor(options = {}) {
      this.map = STATIC;
      this.planner = new PathPlanner(STATIC);
      this.cfg = Object.assign({
        ageWeight: 0.02, sptWeight: 1.5,
        robotApproachW: 1.5, shelfHaulW: 1.2, dockInboundW: 4.0, shelfCrowdW: 1.5, agePairW: 0.04,
        highDemandBattery: 40, lowDemandBattery: 62, chargeTarget: 85, reserveEnergyCenti: 1600,
        candidateFactor: 8, useHeatPenalty: true
      }, options.config || {});
      this.mode = options.mode || 'stress';
      this.recordTrace = options.recordTrace !== false;
      this.speed = 1;
      this.reset(this.mode);
    }

    reset(mode = this.mode) {
      this.mode = mode;
      this.tick = 0; this.finished = false; this.orderSeed = 20261222;
      this.orders = []; this.completedCount = 0; this.completionTimes = []; this.durations = [];
      this.manualObs = new Uint8Array(N); this.closureActive = false; this.faultActive = false;
      this.autoOrders = true; this.freeRatePerSec = 2;
      this.events = []; this.alerts = []; this.trace = [];
      this.chartSeries = { throughput: [], backlog: [], utilization: [] };
      this.stats = {
        collisions: 0, illegalMoves: 0, preventedIllegalMoves: 0, batteryDepleted: 0,
        totalDistance: 0, totalWaitTicks: 0, replans: 0, assignments: 0,
        faultReassignments: 0, peakBacklog: 0, throughputPeakPerMin: 0
      };
      this.server = new Int32Array(6);
      this.stager = new Int32Array(6);
      this.serverGrantTick = new Int32Array(6);
      this.parkOwner = new Int32Array(N);
      this.chargerReservedBy = new Int32Array(10);
      this.pickInbound = new Uint16Array(N);
      this.occupancy = new Int16Array(N);
      this.faultBlock = new Uint8Array(N);
      this.stationaryBlock = new Uint8Array(N);
      this.heat = new Float32Array(N);
      this.trafficTotal = new Float64Array(N);
      this.decayCounter = 0;
      this.robots = [];
      for (let i = 1; i <= 50; i++) {
        const x = 4 + i, y = 1;
        this.robots.push({
          num: i, id: 'R' + pad(i, 2), x, y, battery: 10000, depletedFlag: false,
          faulted: false, disabled: false, manuallyDisabled: false,
          mode: 'idle', taskId: null, hasCargo: false,
          path: [], goalCell: -1, goalType: '', parkCell: -1,
          pickRemaining: 0, dropRemaining: 0, blockedTicks: 0, stuckTicks: 0, lastMovedTick: 0,
          waitTicks: 0, distance: 0, chargeTicks: 0, dockWaitTicks: 0,
          replanCooldown: 0, needsReplan: false, canExitClosure: false,
          chargerIdx: -1, lastDir: 'right', movedLastTick: false,
          actionLast: 'idle', idleOnSpecialTicks: 0
        });
        this.occupancy[idx(x, y)] = i;
      }
      this.logEvent('system', this.mode === 'stress' ? '标准压力测试环境就绪（60×30 网格，200 货架，50 机器人，固定种子 20261222）' : '自由实验环境就绪', { level: 'info' });
      this.recordSnapshot();
      this.refreshChartSample(true);
    }

    get time() { return this.tick * DT; }

    orderRandom() {
      this.orderSeed = (Math.imul(1664525, this.orderSeed) + 1013904223) >>> 0;
      return this.orderSeed / 4294967296;
    }

    logEvent(type, message, extra = {}) {
      const e = Object.assign({ seq: this.events.length + 1, time: Number(this.time.toFixed(2)), tick: this.tick, type, message, level: 'info' }, extra);
      this.events.push(e);
      if (extra.level === 'warn' || extra.level === 'critical' || extra.alert) {
        this.alerts.push({ time: this.time, message, level: extra.level || 'warn', type });
        if (this.alerts.length > 8) this.alerts.shift();
      }
      return e;
    }

    triggerEventsAt(t) {
      if (this.mode !== 'stress') return;
      if (t === 0) {
        this.logEvent('start', '第 0 秒：50 台机器人开始正常工作', { level: 'info', alert: true });
      } else if (t === 60) {
        this.logEvent('surge', '第 60 秒：订单生成速率提升至 5 倍（10 单/秒）', { level: 'warn', alert: true });
      } else if (t === 120) {
        this.closureActive = true;
        for (const r of this.robots) {
          r.canExitClosure = !!this.map.closureMask[idx(r.x, r.y)];
          r.needsReplan = true; r.replanCooldown = 0;
          if (r.canExitClosure) this.logEvent('closure_exit', `${r.id} 位于封闭区内，允许驶离且驶离后不得再次进入`, { level: 'warn' });
        }
        this.logEvent('closure', '第 120 秒：中央通道封闭 X=24~35, Y=11~12（24 格），区外机器人禁止进入', { level: 'critical', alert: true });
      } else if (t === 180) {
        this.faultActive = true;
        for (const id of FAULT_IDS) {
          const r = this.robots[id - 1];
          r.faulted = true; r.canExitClosure = false;
          this.clearRobotResources(r); r.path = [];
          if (r.taskId !== null) {
            const o = this.orders[r.taskId - 1];
            if (o && o.status === 'assigned') {
              o.status = 'pending'; o.lastRobotId = r.num; o.robotId = null; o.assignedAt = null; o.reassignCount++;
              r.taskId = null; r.hasCargo = false; r.mode = 'idle';
              this.stats.faultReassignments++;
              this.logEvent('fault_release', `${r.id} 故障，未取货订单 ${o.id} 释放回待分配队列`, { level: 'warn' });
            } else if (o && o.status === 'carrying') {
              r.mode = 'carry_hold';
              this.logEvent('fault_cargo_hold', `${r.id} 故障时已载货（订单 ${o.id}），货物保留至恢复后继续配送`, { level: 'warn' });
            }
          } else r.mode = 'idle';
          this.logEvent('fault', `机器人 ${r.id} 发生故障，停在 (${r.x},${r.y}) 作为动态障碍物`, { level: 'critical', alert: id === FAULT_IDS[0] });
        }
      } else if (t === 240) {
        this.closureActive = false; this.faultActive = false;
        for (const r of this.robots) {
          r.canExitClosure = false;
          if (r.faulted) {
            r.faulted = false; r.needsReplan = true; r.replanCooldown = 0; r.blockedTicks = 0;
            r.mode = r.hasCargo && r.taskId !== null ? 'queue_wait' : 'idle';
            if (r.hasCargo && r.taskId !== null) this.dispatchCarry(r);
          }
        }
        this.rebuildFaultBlock();
        this.logEvent('recover', '第 240 秒：中央通道解除封闭，全部故障机器人恢复运行', { level: 'success', alert: true });
      }
      this.rebuildFaultBlock();
      this.updateStationaryBlock();
    }

    rebuildFaultBlock() {
      this.faultBlock.fill(0);
      for (const r of this.robots) if (r.faulted || r.disabled) this.faultBlock[idx(r.x, r.y)] = 1;
    }

    updateStationaryBlock() {
      this.stationaryBlock.fill(0);
      for (const r of this.robots) {
        if (r.faulted || r.disabled || r.mode === 'pick' || r.mode === 'drop' || r.mode === 'charge' || r.mode === 'gate_wait' || r.mode === 'queue_wait') {
          this.stationaryBlock[idx(r.x, r.y)] = 1;
        }
      }
    }

    clearRobotResources(r) {
      for (let d = 0; d < 6; d++) {
        if (this.server[d] === r.num) this.server[d] = 0;
        if (this.stager[d] === r.num) this.stager[d] = 0;
      }
      this.releaseChargerOnly(r);
      this.releaseParkSlot(r);
    }

    releaseChargerOnly(r) {
      for (let c = 0; c < 10; c++) if (this.chargerReservedBy[c] === r.num) this.chargerReservedBy[c] = 0;
      r.chargerIdx = -1;
    }

    releaseParkSlot(r) {
      if (r.parkCell >= 0 && this.parkOwner[r.parkCell] === r.num) this.parkOwner[r.parkCell] = 0;
      r.parkCell = -1;
    }

    generateOrdersAt(t) {
      if (this.mode === 'stress') {
        const count = t < 60 ? 2 : (t < 120 ? 10 : 2);
        for (let i = 0; i < count; i++) this.createOrderFromPRNG(t);
      } else if (this.autoOrders) {
        for (let i = 0; i < this.freeRatePerSec; i++) this.createOrderFromPRNG(t);
      }
    }

    createOrderFromPRNG(t) {
      const shelfId = Math.floor(this.orderRandom() * 200) + 1;
      const dockId = Math.floor(this.orderRandom() * 6) + 1;
      return this.addOrderObject(shelfId, dockId, t, false);
    }

    addOrderObject(shelfId, dockId, t, manual = false) {
      const num = this.orders.length + 1;
      const o = {
        num, id: 'O' + pad(num, 4), createdAt: t, shelfId, dockId,
        status: 'pending', robotId: null, lastRobotId: null,
        assignedAt: null, firstAssignedAt: null, pickedAt: null, completedAt: null,
        reassignCount: 0, manual
      };
      this.orders.push(o);
      return o;
    }

    // ------------------------- 手动自由实验接口 -------------------------
    canEdit() { return this.mode === 'free' && !this.finished; }
    addObstacle(x, y) {
      if (!this.canEdit() || !inBounds(x, y)) return { ok: false, reason: '标准压力测试模式禁止修改地图，或坐标越界' };
      const c = idx(x, y);
      if (this.map.shelfAt[c] !== -1 || this.map.dockMask[c] || this.map.chargerAt[c] !== -1 || this.occupancy[c] !== 0 || this.map.gateDock[c] !== -1) {
        return { ok: false, reason: '不能放置在货架、出货口、门位、充电站或机器人占用格上' };
      }
      this.manualObs[c] = 1;
      for (const r of this.robots) r.needsReplan = true;
      this.logEvent('manual_obstacle_add', `手动添加临时障碍物 (${x},${y})`, { level: 'info' });
      return { ok: true };
    }
    removeObstacle(x, y) {
      if (!this.canEdit() || !inBounds(x, y)) return { ok: false, reason: '标准压力测试模式禁止修改地图，或坐标越界' };
      const c = idx(x, y);
      if (!this.manualObs[c]) return { ok: false, reason: '该格不是临时障碍物' };
      this.manualObs[c] = 0;
      for (const r of this.robots) r.needsReplan = true;
      this.logEvent('manual_obstacle_remove', `移除临时障碍物 (${x},${y})`, { level: 'info' });
      return { ok: true };
    }
    addManualOrder(shelfId, dockId) {
      if (!this.canEdit()) return { ok: false, reason: '标准压力测试模式禁止添加订单' };
      shelfId = Math.max(1, Math.min(200, Number(shelfId) || 1));
      dockId = Math.max(1, Math.min(6, Number(dockId) || 1));
      const o = this.addOrderObject(shelfId, dockId, this.time, true);
      this.logEvent('manual_order', `手动添加订单 ${o.id}（S${pad(shelfId, 3)} → D${dockId}）`, { level: 'info' });
      return { ok: true, order: o };
    }
    toggleRobot(num) {
      if (!this.canEdit()) return { ok: false, reason: '标准压力测试模式禁止停用机器人' };
      const r = this.robots[num - 1];
      if (!r || r.faulted) return { ok: false, reason: '机器人不存在或处于压力测试故障中' };
      if (!r.manuallyDisabled) {
        if (r.taskId !== null) {
          const o = this.orders[r.taskId - 1];
          if (o && o.status === 'assigned') {
            o.status = 'pending'; o.robotId = null; o.assignedAt = null; o.lastRobotId = r.num; o.reassignCount++;
            r.taskId = null; r.hasCargo = false;
          }
        }
        this.clearRobotResources(r);
        r.manuallyDisabled = true; r.disabled = true; r.mode = r.hasCargo ? 'carry_hold' : 'idle'; r.path = [];
        this.logEvent('manual_robot_stop', `手动停用机器人 ${r.id}（位置 ${r.x},${r.y}）`, { level: 'warn' });
      } else {
        r.manuallyDisabled = false; r.disabled = false; r.mode = r.hasCargo ? 'queue_wait' : 'idle';
        if (r.hasCargo) this.dispatchCarry(r);
        this.logEvent('manual_robot_resume', `手动恢复机器人 ${r.id}`, { level: 'info' });
      }
      this.rebuildFaultBlock();
      this.updateStationaryBlock();
      return { ok: true, disabled: r.manuallyDisabled };
    }

    // ------------------------- 状态映射 -------------------------
    robotStatus(r) {
      if (r.faulted || r.disabled) return 'fault';
      switch (r.mode) {
        case 'idle': case 'exit_dock': case 'carry_hold': return 'idle';
        case 'pick_move': case 'pick': return 'to_pick';
        case 'approach_dock': case 'drop': case 'to_gate': case 'to_park': return 'carrying';
        case 'gate_wait': case 'queue_wait': return 'waiting';
        case 'charge_move': return 'to_charge';
        case 'charge': return 'charging';
        default: return 'idle';
      }
    }
    robotAction(r) {
      if (r.faulted || r.disabled) return 'fault';
      if (r.mode === 'pick') return 'pick';
      if (r.mode === 'drop') return 'drop';
      if (r.mode === 'charge') return 'charge';
      if (r.mode === 'gate_wait' || r.mode === 'queue_wait') return 'dock_wait';
      if (r.movedLastTick) return 'move';
      if (r.path.length > 0) return 'wait';
      return 'idle';
    }

    plannerCtx(r) {
      return {
        occupancy: this.occupancy, manualObs: this.manualObs,
        closureActive: this.closureActive, allowClosure: this.closureActive && r.canExitClosure,
        chargerReservedBy: this.chargerReservedBy, faultBlock: this.faultBlock,
        stationaryBlock: this.stationaryBlock, server: this.server, stager: this.stager,
        heat: this.heat, pickInbound: this.pickInbound, robotNum: r.num
      };
    }

    buildHardAvoid(r) {
      const avoid = new Uint8Array(this.stationaryBlock);
      for (const o of this.robots) {
        if (o.num === r.num) continue;
        if (o.faulted || o.disabled || (o.stuckTicks || 0) >= 4 || o.mode === 'queue_wait' || o.mode === 'gate_wait' || (!o.movedLastTick && o.path.length > 0)) avoid[idx(o.x, o.y)] = 1;
      }
      return avoid;
    }

    // ------------------------- 路径规划 -------------------------
    planPick(r) {
      const o = r.taskId ? this.orders[r.taskId - 1] : null;
      if (!o) { r.mode = 'idle'; r.taskId = null; return false; }
      const shelf = this.map.shelves[o.shelfId - 1];
      this.updateStationaryBlock();
      const cur = idx(r.x, r.y);
      if (shelf.neighbors.includes(cur)) { this.startPick(r); return true; }
      let goals = shelf.neighbors.filter(c => (this.occupancy[c] === 0 || this.occupancy[c] === r.num) && !this.stationaryBlock[c] && this.pickInbound[c] < 2);
      if (!goals.length) goals = shelf.neighbors.filter(c => this.occupancy[c] === 0 || this.occupancy[c] === r.num);
      if (!goals.length) goals = shelf.neighbors.slice();
      const ctx = this.plannerCtx(r);
      let path = this.planner.find(cur, goals, ctx, { softRobotCost: 150, heatWeight: this.cfg.useHeatPenalty ? 0.15 : 0 });
      if (!path) path = this.planner.find(cur, goals, ctx, { hardAvoid: this.buildHardAvoid(r), softRobotCost: 150 });
      if (!path) path = this.planner.find(cur, goals, ctx, { softRobotCost: 150 });
      if (!path) { r.needsReplan = true; return false; }
      const end = path.length ? path[path.length - 1] : cur;
      r.goalCell = end; r.goalType = 'pick'; r.path = path; r.mode = 'pick_move';
      r.replanCooldown = 8; r.lastPathLen = path.length;
      this.stats.replans++;
      return true;
    }

    startPick(r) {
      const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
      const shelf = o ? this.map.shelves[o.shelfId - 1] : null;
      if (shelf && shelf.neighbors.includes(idx(r.x, r.y))) {
        r.mode = 'pick'; r.pickRemaining = 4; r.path = []; r.actionLast = 'pick';
        return true;
      }
      return false;
    }

    ensureParkSlot(r) {
      if (r.parkCell >= 0 && this.parkOwner[r.parkCell] === r.num) return r.parkCell;
      const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
      if (!o) return -1;
      const slots = this.map.queueSlots[o.dockId - 1], cur = idx(r.x, r.y);
      let best = -1, bestScore = Infinity;
      for (const c of slots) {
        if (this.parkOwner[c] !== 0 && this.parkOwner[c] !== r.num) continue;
        if (this.occupancy[c] !== 0 && this.occupancy[c] !== r.num) continue;
        const d = manhattan(cur, c);
        if (d < bestScore) { bestScore = d; best = c; }
      }
      if (best >= 0) { this.releaseParkSlot(r); this.parkOwner[best] = r.num; r.parkCell = best; }
      return r.parkCell;
    }

    planToGate(r, d) {
      const w = this.map.gateCells[d], cur = idx(r.x, r.y);
      this.releaseParkSlot(r);
      if (cur === w) { r.mode = 'gate_wait'; r.goalType = 'gate'; r.goalCell = w; r.path = []; return true; }
      const ctx = this.plannerCtx(r);
      let path = this.planner.find(cur, [w], ctx, { softRobotCost: 150, heatWeight: 0.1 });
      if (!path) path = this.planner.find(cur, [w], ctx, { hardAvoid: this.buildHardAvoid(r), softRobotCost: 150 });
      if (!path) return false;
      r.mode = 'to_gate'; r.goalType = 'gate'; r.goalCell = w; r.path = path;
      r.replanCooldown = 12;
      this.stats.replans++;
      return true;
    }

    planToPark(r) {
      const pc = this.ensureParkSlot(r);
      if (pc < 0) { r.mode = 'queue_wait'; r.goalType = 'park'; r.path = []; return false; }
      const cur = idx(r.x, r.y);
      if (cur === pc) { r.mode = 'queue_wait'; r.goalType = 'park'; r.goalCell = pc; r.path = []; return true; }
      const ctx = this.plannerCtx(r);
      let path = this.planner.find(cur, [pc], ctx, { softRobotCost: 150, heatWeight: 0.12 });
      if (!path) path = this.planner.find(cur, [pc], ctx, { hardAvoid: this.buildHardAvoid(r), softRobotCost: 150 });
      if (!path) { r.needsReplan = true; r.mode = 'queue_wait'; r.path = []; return false; }
      r.mode = 'to_park'; r.goalType = 'park'; r.goalCell = pc; r.path = path;
      r.replanCooldown = 12;
      this.stats.replans++;
      return true;
    }

    planToDock(r) {
      const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
      if (!o || !r.hasCargo) return false;
      const d = o.dockId - 1, dockCell = this.map.dockCells[d], cur = idx(r.x, r.y);
      if (cur === dockCell) { r.mode = 'drop'; r.dropRemaining = 4; r.path = []; r.goalType = 'dock'; r.goalCell = dockCell; return true; }
      const ctx = this.plannerCtx(r);
      const hardMode = r.blockedTicks >= 4 || r.needsReplan;
      let path = this.planner.find(cur, [dockCell], ctx, {
        allowDockGoal: true, softRobotCost: hardMode ? 220 : 160,
        hardAvoid: hardMode ? this.buildHardAvoid(r) : null, heatWeight: 0.1
      });
      if (!path) path = this.planner.find(cur, [dockCell], ctx, { allowDockGoal: true, softRobotCost: 150 });
      if (!path) { r.needsReplan = true; return false; }
      r.mode = 'approach_dock'; r.goalType = 'dock'; r.goalCell = dockCell; r.path = path;
      r.replanCooldown = 8;
      this.stats.replans++;
      return true;
    }

    dispatchCarry(r) {
      if (r.taskId === null || !r.hasCargo) { r.mode = 'idle'; return; }
      const o = this.orders[r.taskId - 1], d = o.dockId - 1, cur = idx(r.x, r.y);
      if (this.server[d] === r.num) { this.planToDock(r); return; }
      // 仅当载货机器人距目标门位很近（<=8格）且门位令牌空闲时才认领 stager，避免远端车辆长时间占住门位令牌
      if (this.stager[d] === 0 && this.map.gateField[d][cur] <= 3) {
        this.stager[d] = r.num;
        if (this.planToGate(r, d)) return;
        this.stager[d] = 0;
      }
      this.planToPark(r);
    }

    sendToCharge(r) {
      if (r.faulted || r.disabled || (r.taskId !== null)) return false;
      const cur = idx(r.x, r.y), options = [];
      for (let c = 0; c < 10; c++) {
        const res = this.chargerReservedBy[c];
        if (res !== 0 && res !== r.num) continue;
        if (this.occupancy[this.map.chargers[c].cell] !== 0 && res !== r.num) continue;
        options.push({ c, dist: this.map.chargerField[c][cur] });
      }
      options.sort((a, b) => a.dist - b.dist || a.c - b.c);
      const ctx = this.plannerCtx(r);
      for (let i = 0; i < Math.min(5, options.length); i++) {
        const c = options[i].c;
        const path = this.planner.find(cur, [this.map.chargers[c].cell], ctx, { softRobotCost: 150, heatWeight: 0.1 });
        if (path !== null) {
          this.releaseChargerOnly(r);
          this.chargerReservedBy[c] = r.num;
          r.chargerIdx = c; r.goalCell = this.map.chargers[c].cell; r.goalType = 'charger';
          r.mode = 'charge_move'; r.path = path; r.blockedTicks = 0;
          r.needsReplan = false; r.replanCooldown = 12; r.idleOnSpecialTicks = 0;
          if (path.length === 0) { r.mode = 'charge'; r.actionLast = 'charge'; }
          this.stats.replans++;
          return true;
        }
      }
      return false;
    }

    leaveSpecialCell(r) {
      const cands = [];
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = r.x + dx, ny = r.y + dy;
        if (!inBounds(nx, ny)) continue;
        const c = idx(nx, ny);
        if (this.map.shelfAt[c] === -1 && !this.map.dockMask[c] && this.map.chargerAt[c] === -1 && this.map.gateDock[c] === -1 && !this.manualObs[c] && this.occupancy[c] === 0 && !this.stationaryBlock[c]) cands.push(c);
      }
      if (!cands.length) return false;
      r.mode = 'exit_dock'; r.goalType = 'stage'; r.goalCell = cands[0]; r.path = [cands[0]];
      return true;
    }

    // ------------------------- 调度决策 -------------------------
    decide() {
      this.updateStationaryBlock();
      const now = this.time;

      // 0. 校验门位与出货口令牌有效性
      for (let d = 0; d < 6; d++) {
        const sn = this.server[d];
        if (sn) {
          const r = this.robots[sn - 1], o = r && r.taskId !== null ? this.orders[r.taskId - 1] : null;
          const ok = r && !r.faulted && !r.disabled && o && o.status === 'carrying' && o.dockId - 1 === d && (r.mode === 'approach_dock' || r.mode === 'drop');
          if (!ok) this.server[d] = 0;
          else if (now - this.serverGrantTick[d] > 30 && r.mode !== 'drop') { r.needsReplan = true; this.server[d] = 0; }
        }
        const gn = this.stager[d];
        if (gn) {
          const r = this.robots[gn - 1], o = r && r.taskId !== null ? this.orders[r.taskId - 1] : null;
          const ok = r && !r.faulted && !r.disabled && o && o.status === 'carrying' && o.dockId - 1 === d && (r.mode === 'to_gate' || r.mode === 'gate_wait');
          if (!ok) this.stager[d] = 0;
        }
      }

      const dockInbound = new Int16Array(6), shelfActive = new Int16Array(200);
      for (const r of this.robots) {
        if (r.taskId !== null && !r.faulted) {
          const o = this.orders[r.taskId - 1];
          if (o.status === 'carrying') dockInbound[o.dockId - 1]++;
          else if (o.status === 'assigned') shelfActive[o.shelfId - 1]++;
        }
      }
      this.pickInbound.fill(0);
      for (const r of this.robots) if (r.mode === 'pick_move' && r.goalCell >= 0) this.pickInbound[r.goalCell]++;

      // 1. 路径状态维护
      for (const r of this.robots) {
        if (r.replanCooldown > 0) r.replanCooldown--;
        if (r.faulted || r.disabled) continue;
        if (r.mode === 'idle') {
          if (this.map.chargerAt[idx(r.x, r.y)] !== -1 || this.map.dockMask[idx(r.x, r.y)]) r.idleOnSpecialTicks++;
          else r.idleOnSpecialTicks = 0;
          continue;
        }
        if (r.mode === 'pick_move') {
          if (r.needsReplan || (r.path.length === 0 && r.goalCell !== idx(r.x, r.y))) this.planPick(r);
        } else if (r.mode === 'to_gate') {
          const d = this.stager.indexOf(r.num);
          if (d === -1) { this.planToPark(r); continue; }
          if ((r.needsReplan && r.replanCooldown <= 0) || (r.path.length === 0 && idx(r.x, r.y) !== this.map.gateCells[d])) this.planToGate(r, d);
        } else if (r.mode === 'to_park') {
          if (this.server.includes(r.num) || this.stager.includes(r.num)) continue;
          if ((r.needsReplan && r.replanCooldown <= 0) || (r.path.length === 0 && r.parkCell !== idx(r.x, r.y))) this.planToPark(r);
        } else if (r.mode === 'queue_wait' || r.mode === 'gate_wait') {
          if (r.mode === 'queue_wait' && r.parkCell < 0 && r.dockWaitTicks % 16 === 0 && !this.server.includes(r.num) && !this.stager.includes(r.num)) this.planToPark(r);
          r.dockWaitTicks++;
        } else if (r.mode === 'approach_dock') {
          if ((r.needsReplan && r.replanCooldown <= 0) || (r.path.length === 0 && !(r.x === 58 && DOCK_Y.includes(r.y)))) this.planToDock(r);
        } else if (r.mode === 'exit_dock') {
          if (!this.map.dockMask[idx(r.x, r.y)] && r.path.length === 0) { r.mode = 'idle'; r.goalType = ''; r.idleOnSpecialTicks = 0; }
          else if (this.map.dockMask[idx(r.x, r.y)] && r.path.length === 0) { r.path = this.chooseExitStep(r); }
        } else if (r.mode === 'charge_move') {
          if (r.chargerIdx < 0 || this.chargerReservedBy[r.chargerIdx] !== r.num) this.sendToCharge(r);
          else if (r.x === this.map.chargers[r.chargerIdx].x && r.y === this.map.chargers[r.chargerIdx].y && r.path.length === 0) r.mode = 'charge';
          else if (r.needsReplan && r.replanCooldown <= 0) this.sendToCharge(r);
        }
      }

      // 2. 出货口流水线晋升：stager 仅授予紧邻门位的机器人；server 优先由 stager 晋升，避免两条线抢同一门位
      for (let d = 0; d < 6; d++) {
        if (this.server[d] !== 0) {
          const sr = this.robots[this.server[d] - 1];
          const so = sr && sr.taskId !== null ? this.orders[sr.taskId - 1] : null;
          if (!sr || sr.faulted || sr.disabled || !so || so.dockId - 1 !== d || !sr.hasCargo) {
            this.server[d] = 0;
          } else if (!['approach_dock', 'drop'].includes(sr.mode)) {
            this.server[d] = 0; this.planToPark(sr);
          }
        }
        if (this.server[d] === 0) {
          const gn = this.stager[d];
          let chosen = null;
          if (gn) {
            const g = this.robots[gn - 1];
            const go = g && g.taskId !== null ? this.orders[g.taskId - 1] : null;
            if (g && !g.faulted && !g.disabled && go && go.dockId - 1 === d && g.hasCargo && this.map.dockField[d][idx(g.x, g.y)] <= 4) chosen = g;
          }
          if (!chosen) {
            let bestScore = Infinity;
            for (const r of this.robots) {
              if (r.faulted || r.disabled || r.taskId === null || !r.hasCargo) continue;
              if (this.stager.includes(r.num) || this.server.includes(r.num)) continue;
              const o = this.orders[r.taskId - 1];
              if (!o || o.status !== 'carrying' || o.dockId - 1 !== d) continue;
              if (!['to_park', 'queue_wait'].includes(r.mode)) continue;
              const df = this.map.dockField[d][idx(r.x, r.y)];
              if (df > 10) continue;
              const sc = df - Math.min(40, r.dockWaitTicks * DT) * 0.5;
              if (sc < bestScore) { bestScore = sc; chosen = r; }
            }
          }
          if (chosen) {
            // 若原 stager 不是 chosen，解除其 stager 身份并令其退回候车位，避免挡在门位冲突
            if (this.stager[d] && this.stager[d] !== chosen.num) {
              const oldG = this.robots[this.stager[d] - 1];
              this.stager[d] = 0;
              if (oldG && !oldG.faulted && !oldG.disabled && oldG.hasCargo && this.map.gateDock[idx(oldG.x, oldG.y)] === d) {
                this.planToPark(oldG);
              }
            } else if (this.stager[d] === chosen.num) {
              this.stager[d] = 0;
            }
            this.server[d] = chosen.num; this.serverGrantTick[d] = now;
            this.releaseParkSlot(chosen);
            chosen.path = []; chosen.needsReplan = false; chosen.replanCooldown = 0;
            if (!this.planToDock(chosen)) { this.server[d] = 0; this.planToPark(chosen); }
          }
        }
        // 补门位令牌：仅从未持令牌的近端 queue_wait / to_park 中挑选距门位 <= 7 格的机器人
        if (this.stager[d] === 0) {
          let best = null, bestScore = Infinity;
          for (const r of this.robots) {
            if (r.faulted || r.disabled || r.taskId === null || !r.hasCargo || r.mode !== 'queue_wait') continue;
            if (this.server.includes(r.num) || this.stager.includes(r.num)) continue;
            const o = this.orders[r.taskId - 1];
            if (!o || o.status !== 'carrying' || o.dockId - 1 !== d) continue;
            const gd = this.map.gateField[d][idx(r.x, r.y)];
            if (gd > 7) continue;
            const score = gd - Math.min(40, r.dockWaitTicks * DT) * 0.5;
            if (score < bestScore) { bestScore = score; best = r; }
          }
          if (best) { this.stager[d] = best.num; if (!this.planToGate(best, d)) this.stager[d] = 0; }
        }
      }

      // 3a. 派单前先拦截低于充电阈值的空闲机器人，避免低电机器人在充电阈值以下被反复派短单耗尽电量
      const prePendingCount = this.orders.reduce((acc, o) => acc + (o.status === 'pending' ? 1 : 0), 0);
      for (const r of this.robots) {
        if (r.mode !== 'idle' || r.faulted || r.disabled) continue;
        const stagger = ((r.num * 7) % 9) - 4;
        const baseTh = (prePendingCount / 50 > 0.8 ? this.cfg.highDemandBattery : this.cfg.lowDemandBattery) + stagger;
        if (r.battery < baseTh * 100) this.sendToCharge(r);
      }

      // 3b. 待分配订单与空闲机器人最小成本匹配
      const pending = [];
      for (const o of this.orders) if (o.status === 'pending') pending.push(o);
      const idleBots = this.robots.filter(r => r.mode === 'idle' && !r.faulted && !r.disabled);
      if (pending.length && idleBots.length) {
        const scored = pending.map(o => {
          const age = now - o.createdAt, haul = this.map.shelfDockBest[o.shelfId - 1][o.dockId - 1];
          return { o, prio: age * this.cfg.ageWeight - haul * this.cfg.sptWeight };
        });
        scored.sort((a, b) => b.prio - a.prio || a.o.num - b.o.num);
        const poolSize = Math.min(scored.length, Math.max(40, idleBots.length * this.cfg.candidateFactor));
        const candOrders = scored.slice(0, poolSize).map(x => x.o);
        const pairs = [];
        for (const r of idleBots) {
          const rc = idx(r.x, r.y);
          for (const o of candOrders) {
            const s = o.shelfId - 1, d = o.dockId - 1;
            const dApproach = this.map.shelfApproachField[s][rc];
            if (dApproach >= 30000) continue;
            const dHaul = this.map.shelfDockBest[s][d];
            const needBattery = (dApproach + dHaul + this.map.minDockCharger[d]) * 12 + this.cfg.reserveEnergyCenti;
            if (r.battery < needBattery) continue;
            const age = now - o.createdAt;
            const cost = dApproach * this.cfg.robotApproachW + dHaul * this.cfg.shelfHaulW +
              dockInbound[d] * this.cfg.dockInboundW + shelfActive[s] * this.cfg.shelfCrowdW - age * this.cfg.agePairW;
            pairs.push({ cost, r, o });
          }
        }
        pairs.sort((a, b) => a.cost - b.cost || a.o.num - b.o.num || a.r.num - b.r.num);
        const usedR = new Set(), usedO = new Set();
        for (const p of pairs) {
          if (usedR.has(p.r.num) || usedO.has(p.o.num)) continue;
          usedR.add(p.r.num); usedO.add(p.o.num);
          this.assignOrder(p.r, p.o);
        }
      }

      // 4. 剩余空闲机器人：错峰电量阈值去充电 / 离开充电站或出货口物理格
      const pendingCount = pending.length;
      for (const r of this.robots) {
        if (r.mode !== 'idle' || r.faulted || r.disabled) continue;
        const stagger = ((r.num * 7) % 9) - 4;
        const baseTh = (pendingCount / 50 > 0.8 ? this.cfg.highDemandBattery : this.cfg.lowDemandBattery) + stagger;
        if (r.battery < baseTh * 100) { if (this.sendToCharge(r)) continue; }
        if ((this.map.chargerAt[idx(r.x, r.y)] !== -1 || this.map.dockMask[idx(r.x, r.y)]) && r.idleOnSpecialTicks >= 1) this.leaveSpecialCell(r);
      }
    }

    assignOrder(r, o) {
      this.releaseParkSlot(r);
      o.status = 'assigned'; o.robotId = r.num; o.assignedAt = this.time;
      if (o.firstAssignedAt === null) o.firstAssignedAt = this.time;
      r.taskId = o.num; r.hasCargo = false; r.mode = 'pick_move'; r.path = [];
      r.blockedTicks = 0; r.stuckTicks = 0; r.needsReplan = false; r.dockWaitTicks = 0; r.idleOnSpecialTicks = 0;
      this.stats.assignments++;
      this.planPick(r);
    }

    // ------------------------- 推进一个固定步 -------------------------
    stepOnce() {
      if (this.finished) return false;
      if (this.tick >= TOTAL_STEPS) { this.finish(); return false; }
      const tNow = this.time;
      if (this.mode === 'stress' && Number.isInteger(tNow)) this.triggerEventsAt(tNow);
      if (Number.isInteger(tNow)) this.generateOrdersAt(tNow);

      this.decide();
      this.advanceStep();
      this.tick++;

      this.decayCounter++;
      if (this.decayCounter >= 16) { this.decayCounter = 0; for (let i = 0; i < N; i++) this.heat[i] *= 0.85; }

      if (this.tick >= TOTAL_STEPS) this.finish();
      this.recordSnapshot();
      if (this.tick % 8 === 0 || this.finished) this.refreshChartSample();
      this.stats.peakBacklog = Math.max(this.stats.peakBacklog, this.orders.length - this.completedCount);
      return true;
    }

    advanceStep() {
      const tAfter = (this.tick + 1) * DT;
      for (const r of this.robots) { r.movedLastTick = false; r.actionLast = 'idle'; }

      const movers = [];
      for (const r of this.robots) {
        if (r.faulted || r.disabled) { r.actionLast = 'fault'; continue; }
        if (r.mode === 'pick' || r.mode === 'drop' || r.mode === 'charge') continue;
        if (!r.path.length) continue;
        let p = 300;
        if (r.mode === 'exit_dock') p = 2200;
        else if (r.mode === 'approach_dock') p = 1800;
        else if (r.mode === 'to_gate') p = 1000;
        else if (r.mode === 'pick_move') p = 800;
        else if (r.mode === 'to_park') p = 600;
        else if (r.mode === 'charge_move') p = 500;
        p += Math.min(r.stuckTicks || 0, 120) * 12;
        movers.push({ r, p });
      }
      movers.sort((a, b) => b.p - a.p || a.r.num - b.r.num);

      for (const { r } of movers) {
        const cur = idx(r.x, r.y), next = r.path[0];
        let legal = next >= 0 && next < N && manhattan(cur, next) === 1;
        if (legal && (this.map.shelfAt[next] !== -1 || this.manualObs[next] || this.faultBlock[next])) legal = false;
        if (legal && this.map.closureMask[next] && this.closureActive && !r.canExitClosure) legal = false;
        if (legal && this.map.dockMask[next]) {
          const d = this.map.dockCells.indexOf(next);
          const ro = r.taskId !== null ? this.orders[r.taskId - 1] : null;
          if (d < 0 || r.mode !== 'approach_dock' || this.server[d] !== r.num || !ro || ro.dockId - 1 !== d) legal = false;
        }
        if (legal && this.map.gateDock[next] !== -1) {
          const gd = this.map.gateDock[next];
          if (this.stager[gd] !== r.num && this.server[gd] !== r.num) legal = false;
        }
        if (legal && this.map.chargerAt[next] !== -1) {
          const ci = this.map.chargerAt[next], res = this.chargerReservedBy[ci];
          if (res !== 0 && res !== r.num) legal = false;
        }
        if (!legal) { this.stats.preventedIllegalMoves++; r.path = []; r.needsReplan = true; r.blockedTicks++; r.stuckTicks = (r.stuckTicks || 0) + 1; continue; }

        const occupant = this.occupancy[next];
        if (occupant !== 0 && occupant !== r.num) {
          r.blockedTicks++; r.stuckTicks = (r.stuckTicks || 0) + 1; r.waitTicks++; this.stats.totalWaitTicks++;
          if (r.blockedTicks >= 6) r.needsReplan = true;
          r.actionLast = 'wait';
          continue;
        }
        if (r.battery < 12) {
          if (!r.depletedFlag) { this.stats.batteryDepleted++; r.depletedFlag = true; }
          r.path = []; r.needsReplan = true; r.actionLast = 'wait';
          continue;
        }

        this.occupancy[cur] = 0; this.occupancy[next] = r.num;
        const ox = r.x;
        r.x = next % W; r.y = (next / W) | 0;
        if (r.x > ox) r.lastDir = 'right'; else if (r.x < ox) r.lastDir = 'left';
        else if (r.y > (cur / W | 0)) r.lastDir = 'down'; else if (r.y < (cur / W | 0)) r.lastDir = 'up';
        r.battery -= 12;
        if (r.battery <= 0) { r.battery = 0; if (!r.depletedFlag) { this.stats.batteryDepleted++; r.depletedFlag = true; } }
        r.distance++; this.stats.totalDistance++;
        r.movedLastTick = true; r.actionLast = 'move'; r.blockedTicks = 0; r.stuckTicks = 0; r.lastMovedTick = this.tick;
        r.path.shift();
        this.heat[next] += r.mode === 'approach_dock' ? 1.2 : 1;
        this.trafficTotal[next] += 1;

        if (this.closureActive && r.canExitClosure && !this.map.closureMask[next]) {
          r.canExitClosure = false;
          if (r.path.some(c => this.map.closureMask[c])) { r.path = []; r.needsReplan = true; }
        }
        if (this.map.chargerAt[cur] !== -1 && r.mode !== 'charge_move') this.releaseChargerOnly(r);

        if (r.mode === 'pick_move') {
          const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
          const shelf = o ? this.map.shelves[o.shelfId - 1] : null;
          if (shelf && shelf.neighbors.includes(next)) this.startPick(r);
          else if (!r.path.length) r.needsReplan = true;
        } else if (r.mode === 'approach_dock') {
          const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
          if (o && next === this.map.dockCells[o.dockId - 1]) { r.mode = 'drop'; r.dropRemaining = 4; r.path = []; r.actionLast = 'drop'; }
          else if (!r.path.length) r.needsReplan = true;
        } else if (r.mode === 'to_gate') {
          if (next === r.goalCell) { r.mode = 'gate_wait'; r.path = []; r.actionLast = 'dock_wait'; }
          else if (!r.path.length) r.needsReplan = true;
        } else if (r.mode === 'to_park') {
          if (next === r.goalCell) { r.mode = 'queue_wait'; r.path = []; r.actionLast = 'dock_wait'; }
          else if (!r.path.length) r.needsReplan = true;
        } else if (r.mode === 'charge_move') {
          if (r.chargerIdx >= 0 && next === this.map.chargers[r.chargerIdx].cell) { r.mode = 'charge'; r.path = []; r.actionLast = 'charge'; }
          else if (!r.path.length) r.needsReplan = true;
        } else if (r.mode === 'exit_dock') {
          if (!this.map.dockMask[next]) { r.mode = 'idle'; r.path = []; r.goalType = ''; r.idleOnSpecialTicks = 0; }
        }
      }

      // 静止服务计时与充电恢复
      for (const r of this.robots) {
        if (r.faulted || r.disabled) { r.actionLast = 'fault'; continue; }
        if (r.mode === 'pick') {
          r.actionLast = 'pick';
          if (!r.movedLastTick) r.pickRemaining--;
          if (r.pickRemaining <= 0) {
            const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
            if (o && o.status === 'assigned') { o.status = 'carrying'; o.pickedAt = tAfter; r.hasCargo = true; r.goalType = ''; this.dispatchCarry(r); }
            else { r.taskId = null; r.hasCargo = false; r.mode = 'idle'; }
          }
        } else if (r.mode === 'drop') {
          r.actionLast = 'drop';
          if (!r.movedLastTick) r.dropRemaining--;
          if (r.dropRemaining <= 0) {
            const o = r.taskId !== null ? this.orders[r.taskId - 1] : null;
            if (o && o.status === 'carrying' && r.x === 58 && r.y === DOCK_Y[o.dockId - 1]) {
              o.status = 'completed'; o.completedAt = tAfter;
              this.completedCount++; this.completionTimes.push(tAfter); this.durations.push(tAfter - o.createdAt);
              if (this.server[o.dockId - 1] === r.num) this.server[o.dockId - 1] = 0;
            }
            r.taskId = null; r.hasCargo = false; r.goalType = 'exit'; r.mode = 'exit_dock';
            r.path = this.chooseExitStep(r); r.idleOnSpecialTicks = 0;
          }
        } else if (r.mode === 'charge') {
          r.actionLast = 'charge';
          if (r.chargerIdx < 0 || this.chargerReservedBy[r.chargerIdx] !== r.num || idx(r.x, r.y) !== this.map.chargers[r.chargerIdx].cell) {
            r.mode = 'charge_move'; r.needsReplan = true;
          } else if (!r.movedLastTick) {
            r.battery = Math.min(10000, r.battery + 125); r.depletedFlag = false; r.chargeTicks++;
            if (r.battery >= this.cfg.chargeTarget * 100) { this.releaseChargerOnly(r); r.mode = 'idle'; r.idleOnSpecialTicks = 0; }
          }
        }
      }
      this.rebuildFaultBlock();
      this.updateStationaryBlock();
    }

    chooseExitStep(r) {
      const dy = r.y, opts = [[59, dy], [58, dy - 1], [58, dy + 1]];
      for (const [x, y] of opts) {
        if (!inBounds(x, y)) continue;
        const c = idx(x, y);
        if (this.map.shelfAt[c] === -1 && !this.map.dockMask[c] && this.occupancy[c] === 0 && !this.manualObs[c] && this.map.gateDock[c] === -1) return [c];
      }
      return [];
    }

    finish() {
      if (this.finished) return;
      this.finished = true;
      this.logEvent('finish', `模拟在 t=${this.time.toFixed(2)}s 冻结结束：累计生成 ${this.orders.length} 单，完成 ${this.completedCount} 单`, { level: 'success', alert: true });
      this.refreshChartSample(true);
    }

    runFast(maxSteps = TOTAL_STEPS) {
      const target = Math.min(TOTAL_STEPS, this.tick + maxSteps);
      while (this.tick < target && !this.finished) this.stepOnce();
      return this.getReport();
    }

    // ------------------------- 指标与报表 -------------------------
    refreshChartSample(force = false) {
      const now = this.time, arr = this.chartSeries.throughput;
      if (!force && arr.length && now - arr[arr.length - 1].t < 1.99) return;
      const wStart = Math.max(0, now - 60);
      let tp = 0;
      for (let i = this.completionTimes.length - 1; i >= 0; i--) {
        if (this.completionTimes[i] > now) continue;
        if (this.completionTimes[i] < wStart) break;
        tp++;
      }
      const tpPerMin = now < 60 ? tp * (60 / Math.max(5, now)) : tp;
      this.stats.throughputPeakPerMin = Math.max(this.stats.throughputPeakPerMin, tpPerMin);
      let work = 0;
      for (const r of this.robots) { const s = this.robotStatus(r); if (s === 'to_pick' || s === 'carrying') work++; }
      this.chartSeries.throughput.push({ t: now, v: tpPerMin });
      this.chartSeries.backlog.push({ t: now, v: this.orders.length - this.completedCount });
      this.chartSeries.utilization.push({ t: now, v: work / 50 * 100 });
    }

    computeMetrics() {
      const now = this.time;
      let pendingCount = 0, executing = 0, longestWait = 0;
      for (const o of this.orders) {
        if (o.status === 'pending') pendingCount++;
        else if (o.status !== 'completed') executing++;
        if (o.status !== 'completed') longestWait = Math.max(longestWait, now - o.createdAt);
      }
      const generated = this.orders.length, uncompleted = generated - this.completedCount;
      const sd = this.durations.slice().sort((a, b) => a - b);
      const avgDur = sd.length ? sd.reduce((a, b) => a + b, 0) / sd.length : 0;
      const p95 = sd.length ? sd[Math.min(sd.length - 1, Math.ceil(sd.length * 0.95) - 1)] : 0;
      let idle = 0, work = 0, wait = 0, charging = 0, fault = 0, bSum = 0, dist = 0, waitSec = 0;
      for (const r of this.robots) {
        bSum += r.battery; dist += r.distance; waitSec += r.waitTicks * DT;
        const s = this.robotStatus(r);
        if (s === 'idle') idle++;
        else if (s === 'to_pick' || s === 'carrying') work++;
        else if (s === 'waiting') wait++;
        else if (s === 'charging' || s === 'to_charge') charging++;
        else fault++;
      }
      const wStart = Math.max(0, now - 60);
      let tpCount = 0;
      for (let i = this.completionTimes.length - 1; i >= 0; i--) {
        if (this.completionTimes[i] <= now && this.completionTimes[i] >= wStart) tpCount++; else if (this.completionTimes[i] < wStart) break;
      }
      const tpMin = now < 60 ? tpCount * (60 / Math.max(1, now)) : tpCount;
      return {
        time: now, speed: this.speed, generated, completed: this.completedCount,
        pending: pendingCount, executing, uncompleted,
        completionRate: generated ? this.completedCount / generated * 100 : 0,
        avgCompletionTime: avgDur, p95CompletionTime: p95,
        longestUncompletedWait: longestWait, throughputPerMin: tpMin,
        avgBattery: bSum / 50 / 100, idleRobots: idle, workingRobots: work,
        waitingRobots: wait, chargingRobots: charging, faultRobots: fault,
        totalDistance: dist, totalWaitTime: waitSec,
        collisions: this.stats.collisions, illegalMoves: this.stats.illegalMoves, batteryDepleted: this.stats.batteryDepleted
      };
    }

    recordSnapshot() {
      if (!this.recordTrace) return;
      const robots = new Array(50);
      for (let i = 0; i < 50; i++) {
        const r = this.robots[i];
        robots[i] = [r.num, r.x, r.y, r.battery, r.taskId || 0, STATUS_CODES.indexOf(this.robotStatus(r)), ACTION_CODES.indexOf(this.robotAction(r))];
      }
      this.trace.push({ step: this.tick, t: Number(this.time.toFixed(2)), gen: this.orders.length, done: this.completedCount, r: robots });
    }

    getReport() {
      return {
        schemaVersion: '2.0', generatedAtRealTime: new Date().toISOString(), mode: this.mode,
        config: { W, H, DT, totalSteps: TOTAL_STEPS, robotCount: 50, speedCellsPerSec: 4, moveCostBatteryPct: 0.12, chargeRatePctPerSec: 5, pickSeconds: 1, dropSeconds: 1, seed: 20261222 },
        algorithmParams: Object.assign({}, this.cfg),
        metrics: this.computeMetrics(),
        diagnostics: {
          preventedIllegalIntents: this.stats.preventedIllegalMoves,
          assignments: this.stats.assignments, faultOrderReleases: this.stats.faultReassignments,
          peakBacklog: this.stats.peakBacklog, peakThroughputPerMin: Number(this.stats.throughputPeakPerMin.toFixed(1)),
          astarCalls: this.planner.calls, astarExpandedNodes: this.planner.expanded
        },
        events: this.events,
        robots: this.robots.map(r => ({
          id: r.id, x: r.x, y: r.y, batteryPct: Number((r.battery / 100).toFixed(2)),
          status: this.robotStatus(r), currentOrder: r.taskId ? this.orders[r.taskId - 1].id : null,
          carrying: r.hasCargo, distanceCells: r.distance, waitSeconds: Number((r.waitTicks * DT).toFixed(2)),
          chargeSeconds: Number((r.chargeTicks * DT).toFixed(2)), faulted: r.faulted
        })),
        charts: this.chartSeries
      };
    }

    exportOrdersCSV() {
      const header = 'order_id,order_num,created_at_s,shelf_code,shelf_id,dock_id,status,current_robot,first_assigned_at_s,picked_at_s,completed_at_s,duration_s,reassign_count,manual\r\n';
      const rows = this.orders.map(o => {
        const curRobot = o.robotId ? 'R' + pad(o.robotId, 2) : '';
        const dur = o.completedAt !== null ? (o.completedAt - o.createdAt).toFixed(2) : '';
        return [o.id, o.num, o.createdAt.toFixed(2), 'S' + pad(o.shelfId, 3), o.shelfId, o.dockId, o.status, curRobot,
          o.firstAssignedAt !== null ? o.firstAssignedAt.toFixed(2) : '', o.pickedAt !== null ? o.pickedAt.toFixed(2) : '',
          o.completedAt !== null ? o.completedAt.toFixed(2) : '', dur, o.reassignCount, o.manual ? 1 : 0].join(',');
      });
      return header + rows.join('\r\n');
    }

    exportTraceCSV() {
      const out = ['step,time_s,robot_id,x,y,battery_pct,order_id,status,action'];
      for (const snap of this.trace) {
        for (const row of snap.r) {
          const [num, x, y, bc, taskNum, st, act] = row;
          out.push(`${snap.step},${snap.t.toFixed(2)},R${pad(num, 2)},${x},${y},${(bc / 100).toFixed(2)},${taskNum ? 'O' + pad(taskNum, 4) : ''},${STATUS_CODES[st]},${ACTION_CODES[act]}`);
        }
      }
      return out.join('\r\n');
    }

    exportEventsCSV() {
      const q = s => '"' + String(s).replace(/"/g, '""') + '"';
      return 'seq,time_s,tick,type,level,message\r\n' + this.events.map(e => [e.seq, e.time.toFixed(2), e.tick, e.type, e.level, q(e.message)].join(',')).join('\r\n');
    }

    exportBundleJSON() {
      return JSON.stringify({
        schema: {
          trace: 'trace[i] = {step, t(快照时间戳秒，等于step*0.25), gen(已生成订单数), done(累计完成数), r:[50台机器人行]}',
          robotRow: '每行 7 元素 [机器人编号1-50, x, y, 电量(整数，单位0.01个百分点，如10000=100%), 当前订单数字编号(0表示未持有任务), statusCode索引, actionCode索引]',
          timeSemantics: 'DT=0.25s。step=0 为初始状态；快照 step=s 是第 s 个步进区间 ((s-1)*0.25, s*0.25] 推进完成后的状态。订单 createdAt 为该整数秒步进的起始时刻（故 createdAt=t 的订单出现在快照 step >= t*4+1 中）。完成时间 completedAt 为卸货完成步结束时刻。电量移动一格减12（即0.12个百分点），静止充电每非移动步加125（即1.25个百分点，5个百分点/秒），取货/卸货仅在到达后的非移动步计时（各4个非移动步=1秒）。',
          statusCodes: STATUS_CODES, actionCodes: ACTION_CODES,
          map: { width: W, height: H, dockXY: this.map.dockCells.map(c => [c % W, Math.floor(c / W)]), chargersXY: this.map.chargers.map(c => [c.x, c.y]), shelfRowY: [4, 9, 14, 19, 24], shelfSegX: [5, 15, 25, 35, 45], closureRect: [24, 35, 11, 12], faultRobotIds: FAULT_IDS, initialRobotXY: 'R01..R50 位于 (5,1)..(54,1)' },
          seed: 20261222, prng: 'seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; r = seed / 4294967296; 每单依次取两次 r 得 shelfId=floor(r1*200)+1, dockId=floor(r2*6)+1',
          ordersFields: 'orders[] 中 shelfId 为 1..200，dockId 为 1..6，robotId 为最后/当前执行机器人编号(1..50)，reassignCount 为改派次数'
        },
        report: this.getReport(), events: this.events, orders: this.orders, trace: this.trace
      });
    }
  }

  // --------------------------------------------------------------------------
  // 4. 独立不变量校验器：严格基于真实轨迹逐拍独立复核全部硬规则
  // --------------------------------------------------------------------------
  function verifyRun(engine) {
    const map = engine.map, errors = [];
    const warn = m => { if (errors.length < 200) errors.push(m); };
    const check = (cond, msg) => { if (!cond) warn(msg); };
    let overlapViolations = 0, swapViolations = 0, wallViolations = 0, speedViolations = 0,
      closureViolations = 0, faultMoveViolations = 0, batteryViolations = 0, dockShareViolations = 0,
      serviceViolations = 0, taskConsistencyViolations = 0;

    const isStress = engine.mode === 'stress';
    const fullStress = isStress && engine.finished;
    if (fullStress) check(engine.orders.length === 1080, `应生成 1080 单，实际 ${engine.orders.length}`);
    let seed = 20261222;
    const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
    let nExp = 0;
    for (let t = 0; t < 300; t++) {
      const cnt = t < 60 ? 2 : (t < 120 ? 10 : 2);
      for (let k = 0; k < cnt; k++) {
        const sid = Math.floor(rnd() * 200) + 1, did = Math.floor(rnd() * 6) + 1;
        const o = engine.orders[nExp];
        if (isStress && nExp < engine.orders.length) check(o && o.shelfId === sid && o.dockId === did && o.createdAt === t, `订单序号 ${nExp + 1} 与 PRNG 规则不符`);
        nExp++;
      }
    }
    let completedCnt = 0;
    const idSet = new Set();
    for (const o of engine.orders) {
      check(!idSet.has(o.id), `订单 ID 重复 ${o.id}`); idSet.add(o.id);
      if (o.status === 'completed') {
        completedCnt++;
        check(o.pickedAt !== null && o.completedAt !== null && o.pickedAt >= o.createdAt && o.completedAt >= o.pickedAt + 1 - 1e-9, `订单 ${o.id} 时间戳非法`);
      } else check(o.completedAt === null, `未完成订单 ${o.id} 存在完成时间`);
    }
    check(engine.completedCount === completedCnt, '完成计数与订单列表不一致');

    const trace = engine.trace;
    check(trace.length === engine.tick + 1, `轨迹帧数应等于 tick+1 (${engine.tick + 1})，实际 ${trace.length}`);
    if (fullStress) check(trace.length === TOTAL_STEPS + 1, `完整运行轨迹帧数应为 1201，实际 ${trace.length}`);
    const prev = new Int32Array(50), prevBatt = new Int32Array(50).fill(10000);
    for (let i = 0; i < 50; i++) prev[i] = idx(5 + i, 1);
    const insideClosureOK = new Uint8Array(50), faultPos = new Map();

    for (let s = 0; s < trace.length; s++) {
      const snap = trace[s], seen = new Int32Array(N), dockSeen = new Int32Array(6);
      const holders = new Set();
      for (let k = 0; k < 50; k++) {
        const [num, x, y, bc, taskNum] = snap.r[k];
        if (x < 0 || x >= W || y < 0 || y >= H) { wallViolations++; continue; }
        const c = idx(x, y);
        if (seen[c]) overlapViolations++;
        seen[c] = num;
        if (map.shelfAt[c] !== -1) wallViolations++;
        if (map.dockMask[c]) { const d = map.dockCells.indexOf(c); if (dockSeen[d]) dockShareViolations++; dockSeen[d]++; }
        const pc = prev[num - 1], dist = manhattan(pc, c);
        if (s > 0 && dist > 1) speedViolations++;
        if (s > 0 && dist === 1) {
          for (let j = 0; j < 50; j++) {
            if (j !== k && prev[j] === c) { const rj = snap.r[j]; if (idx(rj[1], rj[2]) === pc) swapViolations++; }
          }
        }
        if (isStress && s >= 480 && s < 960) {
          if (s === 480) insideClosureOK[num - 1] = map.closureMask[c] ? 1 : 0;
          if (map.closureMask[c]) { if (!insideClosureOK[num - 1]) closureViolations++; }
          else insideClosureOK[num - 1] = 0;
        }
        if (isStress) {
          if (s === 720 && FAULT_IDS.includes(num)) faultPos.set(num, c);
          else if (s > 720 && s < 960 && faultPos.has(num) && faultPos.get(num) !== c) faultMoveViolations++;
          else if (s === 960) faultPos.clear();
        }
        if (s > 0) {
          const delta = bc - prevBatt[num - 1];
          const okDelta = (dist === 1 && delta === -12) || (dist === 0 && (delta === 0 || delta === 125));
          if (!okDelta || bc < 0 || bc > 10000) batteryViolations++;
        }
        prev[num - 1] = c; prevBatt[num - 1] = bc;

        if (taskNum !== 0) {
          if (holders.has(taskNum)) taskConsistencyViolations++;
          holders.add(taskNum);
          const o = engine.orders[taskNum - 1];
          if (!o || o.firstAssignedAt === null || s * DT < o.firstAssignedAt - 1e-6) taskConsistencyViolations++;
        }
      }
      if (isStress) {
        const t = snap.t;
        const lastGenSec = t === 0 ? -1 : (Number.isInteger(t) ? t - 1 : Math.floor(t));
        let expectedGen = 0;
        for (let sec = 0; sec <= lastGenSec; sec++) expectedGen += sec < 60 ? 2 : (sec < 120 ? 10 : 2);
        check(snap.gen === expectedGen, `快照 step=${snap.step} 累计生成 ${snap.gen} 应为 ${expectedGen}`);
      }
    }

    // 复核每笔完成订单：到达货架相邻格后连续 4 个非移动时间步停留；在出货口格连续停留 4 个非移动步
    for (const o of engine.orders) {
      if (o.pickedAt !== null) {
        const sPickEnd = Math.round(o.pickedAt / DT);
        const sDropEnd = o.completedAt !== null ? Math.round(o.completedAt / DT) : -1;
        const rAtEnd = trace[sPickEnd] && trace[sPickEnd].r.find(r => r[4] === o.num);
        check(!!rAtEnd, `订单 ${o.id} 在 pickedAt 帧无对应任务持有者`);
        if (rAtEnd) {
          const shelf = map.shelves[o.shelfId - 1], rn = rAtEnd[0];
          // sPickEnd-4 .. sPickEnd 共 5 个连续快照（4 个完整步间隔）均位于货架相邻格
          for (let k = sPickEnd - 4; k <= sPickEnd; k++) {
            const rr = trace[k] && trace[k].r.find(r => r[0] === rn);
            if (!rr || !shelf.neighbors.includes(idx(rr[1], rr[2]))) serviceViolations++;
          }
          if (sDropEnd > 0) {
            for (let k = sDropEnd - 4; k <= sDropEnd; k++) {
              const rr = trace[k] && trace[k].r.find(r => r[0] === rn);
              if (!rr || rr[1] !== 58 || rr[2] !== DOCK_Y[o.dockId - 1]) serviceViolations++;
            }
          }
        }
      }
    }

    check(overlapViolations === 0, `机器人重叠 ${overlapViolations} 次`);
    check(swapViolations === 0, `直接交换位置 ${swapViolations} 次`);
    check(wallViolations === 0, `穿货架或越界 ${wallViolations} 次`);
    check(speedViolations === 0, `单步移动超过 1 格（瞬移）${speedViolations} 次`);
    check(dockShareViolations === 0, `出货口同时被多台机器人占用 ${dockShareViolations} 次`);
    check(closureViolations === 0, `违反中央封闭规则 ${closureViolations} 次`);
    check(faultMoveViolations === 0, `故障期间移动 ${faultMoveViolations} 次`);
    check(batteryViolations === 0, `电量变化不守恒 ${batteryViolations} 次`);
    check(serviceViolations === 0, `取货/卸货停留位置或时长不符 ${serviceViolations} 次`);
    check(taskConsistencyViolations === 0, `任务持有唯一性异常 ${taskConsistencyViolations} 次`);

    return {
      passed: errors.length === 0, errors,
      checks: {
        ordersGenerated: engine.orders.length, expectedOrders1080: !fullStress || engine.orders.length === 1080,
        prngSequenceExact: !errors.some(e => e.includes('PRNG')), traceFrames: trace.length,
        overlapViolations, swapViolations, wallViolations, speedViolations, dockShareViolations,
        closureViolations, faultMoveViolations, batteryViolations, serviceViolations, taskConsistencyViolations,
        collisionsReported: engine.stats.collisions, illegalMovesReported: engine.stats.illegalMoves,
        batteryDepletedCount: engine.stats.batteryDepleted, ordersCompleted: engine.completedCount
      }
    };
  }

  const API = { SimulationEngine, verifyRun, STATIC, W, H, DT, TOTAL_STEPS, STATUS_CODES, ACTION_CODES, FAULT_IDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  global.WarehouseEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);

/* ======================== ENGINE_CORE_END ======================== */
