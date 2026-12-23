/* ============================================================
 * engine.js —— 仓库机器人调度模拟引擎（核心，不依赖任何 DOM）
 *
 * 模拟语义：
 *  - 固定时间步 0.25s，300s = 1200 步；1 步 = 1 格移动
 *  - 单个时间步内的处理顺序：触发突发事件 → 生成订单 → 调度决策 → 推进模拟
 *  - 所有随机性仅来自订单专用 PRNG；其余全部确定性
 *
 * 一次 step() 内部的调度决策包括：
 *  - 刷新各机器人距离场、判定不可达目标
 *  - 空闲机器人任务分配（最小化"到取货点 + 取货点到出货口"综合代价）
 *  - 低电量机器人充电站预约
 *  - 占用出货口/充电站格子的空闲机器人自动泊车让位
 * 推进模拟包括：
 *  - PIBT 多机器人协同移动求解（防碰撞 / 防对穿 / 防交换位置）
 *  - 取货/卸货 1 秒驻留计时、充电恢复、电量扣减、订单状态流转
 *  - 逐步校验（碰撞、非法移动）、逐时间步轨迹记录、每秒统计采样
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};
  var G = NS.GRID, PATH = NS.PATH, PIBT = NS.PIBT;
  var COLS = G.COLS, ROWS = G.ROWS, CELLS = G.CELLS, INF = G.INF;

  // ---- 规则常量 ----
  var STEP_SEC = 0.25;
  var STEPS_PER_SEC = 4;
  var MOVE_COST = 0.12;          // 每移动一格消耗电量（百分点）
  var CHARGE_PER_STEP = 1.25;    // 每步恢复 1.25% = 每秒 5%
  var PICK_STEPS = 4;            // 取货停留 1 秒
  var UNLOAD_STEPS = 4;          // 卸货停留 1 秒
  var TOTAL_STEPS = 1200;        // 300 秒
  var FAULT_ROBOT_INDICES = [2, 11, 20, 33, 46]; // R03, R12, R21, R34, R47

  // ---- 可调参数（可通过 NS.TUNING 覆盖，仅用于离线调参；默认值为最终采用值）----
  var DEFAULT_TUNING = {
    energyMargin: 4.5,
    idleChargeLevel: 92,
    portPenalty: 4,
    ageBonus: 0.04,
    firstThresholds: [90, 81, 72, 63, 54, 45, 36, 27],
    repeatThreshold: 16,
    waitBoost: 20
  };
  NS.TUNING = Object.assign({}, DEFAULT_TUNING);

  // ---- 调度参数 ----
  var ENERGY_MARGIN = 4.5;       // 任务结束后为"去充电"预留的电量安全余量（%）
  var IDLE_CHARGE_LEVEL = 92;    // 空闲且低于该电量时主动补电
  var PORT_PENALTY = 4;          // 每个已在途订单的出货口拥堵代价（等效格数）
  var AGE_BONUS = 0.04;          // 订单等待时间老化补偿（每秒等效格数，最高 60 秒）
  // 充电相位错峰：首次充电阈值按机器人编号分组，避免 50 台机器人同时耗尽电量
  var FIRST_CHARGE_THRESHOLDS = [90, 81, 72, 63, 54, 45, 36, 27];
  var REPEAT_CHARGE_THRESHOLD = 16; // 此后统一在电量降到 16% 时充电（深充深放，减少往返充电站）

  var STATE_CODE = { idle: 0, toPick: 1, picking: 2, carrying: 3, unloading: 4, toCharger: 5, charging: 6, faulted: 7, waiting: 8 };
  var STATE_NAME = ['空闲', '前往取货', '取货中', '运输中', '卸货中', '前往充电', '充电中', '故障', '等待'];

  function pad(n, w) { return String(n).padStart(w, '0'); }
  function round2(v) { return Math.round(v * 100) / 100; }
  function round1(v) { return Math.round(v * 10) / 10; }

  function Engine(opts) {
    opts = opts || {};
    this.mode = opts.mode || 'standard'; // 'standard' | 'free'
    this.recordTrace = opts.recordTrace !== false;
    this.T = Object.assign({}, DEFAULT_TUNING, NS.TUNING, opts.tuning || {});
    this.reset();
  }

  Engine.prototype.reset = function () {
    this.stepIndex = 0;
    this.time = 0;
    this.finished = false;
    this.orderRng = NS.createOrderRng();   // 订单专用 PRNG（仅用于自动订单）
    this.freeRng = NS.createFreeRng();     // 自由模式手动加单专用（独立种子）
    this.orders = [];
    this.pending = [];
    this.events = [];
    this.timeline = [];
    this.trace = [];
    this.violations = [];

    this.closureActive = false;
    this.obstacles = new Uint8Array(CELLS);
    this.heat = new Int32Array(CELLS);   // 机器人通行热度（交通拥堵热力图数据源）
    this.shelfBlock = new Uint8Array(CELLS);
    for (var i = 0; i < G.shelves.length; i++) this.shelfBlock[G.shelves[i].cell] = 1;

    this.blockedNormal = new Uint8Array(CELLS);
    this.blockedIC = new Uint8Array(CELLS);
    this.fieldCacheNormal = new Map();
    this.fieldCacheIC = new Map();
    this.version = 0;
    this._spd = null;
    this._p95cache = null;

    // 机器人
    this.robots = [];
    for (i = 0; i < 50; i++) {
      var st = G.robotStarts[i];
      this.robots.push({
        idx: i, id: st.id,
        cell: st.cell, x: st.x, y: st.y,
        prevCell: st.cell, prevX: st.x, prevY: st.y,
        battery: 100,
        mode: 'idle', faulted: false,
        orderIdx: -1, orderId: null,
        stayRemaining: 0,
        chargerIdx: -1, chargeCount: 0, chargedSteps: 0,
        chargeThreshold: this.T.firstThresholds[i % this.T.firstThresholds.length],
        field: null, noPath: false,
        waitStreak: 0, waitTime: 0, moves: 0, waits: 0, ordersDone: 0,
        insideClosure: false,
        resumeMode: null,
        moved: false, movedThisTask: false,
        dirX: 0, dirY: 1,
        logState: 'idle', startMode: 'idle'
      });
    }
    this.chargerReserved = new Int32Array(10).fill(-1);
    this.portEnRoute = new Int16Array(6);

    this.chargerReserve = new Float32Array(6);
    for (var p = 0; p < 6; p++) {
      // 从出货口出发到最近充电站 (58,28) 的距离所需电量 + 安全余量
      var d = 28 - G.ports[p].y;
      this.chargerReserve[p] = d * MOVE_COST + this.T.energyMargin;
    }

    this.flowSum = 0;
    this.completedFlows = [];
    this.completedTimes = [];

    this.stats = {
      generated: 0, completed: 0,
      collisions: 0, illegalMoves: 0, depletions: 0,
      totalMoves: 0, totalWaitTime: 0,
      chargeCount: 0, faultEvents: 0, reassigned: 0, closedEvents: 0
    };

    this.speed = 1; // 仅 UI 使用，不影响引擎

    this.rebuildBlocked();
    this.logEvent(0, 'system', '仿真初始化：50 台机器人 R01~R50 就位，200 个货架，6 个出货口，10 个充电站', false);
    if (this.mode === 'standard') {
      this.logEvent(0, 'system', '标准压力测试模式已就绪：0~60s 订单 2 单/秒；60~120s 提升至 10 单/秒；120s 封闭中央通道；180s 五台机器人故障；240s 恢复；300s 结束', false);
    } else {
      this.logEvent(0, 'system', '自由实验模式：允许手动添加/移除障碍物、追加订单、停用/恢复机器人（无自动压力事件）', false);
    }
  };

  // ============================================================
  // 基础：障碍重建与距离场缓存
  // ============================================================
  Engine.prototype.rebuildBlocked = function () {
    this.version++;
    var bn = this.blockedNormal, bi = this.blockedIC, c;
    bn.fill(0); bi.fill(0);
    for (c = 0; c < CELLS; c++) {
      if (this.shelfBlock[c] || this.obstacles[c]) { bn[c] = 1; bi[c] = 1; }
      else if (this.closureActive && G.closureMask[c]) { bn[c] = 1; }
    }
    for (var i = 0; i < this.robots.length; i++) {
      var r = this.robots[i];
      // 故障机器人与正在充电（长时间静止）的机器人视为静态障碍，距离场绕开它们
      if (r.faulted || r.mode === 'charging') { bn[r.cell] = 1; bi[r.cell] = 1; }
    }
    this.fieldCacheNormal.clear();
    this.fieldCacheIC.clear();
    this._spd = null;
  };

  Engine.prototype.goalsForKey = function (key) {
    var parts = key.split(':');
    if (parts[0] === 'port') return [G.ports[+parts[1]].cell];
    if (parts[0] === 'chg') return [G.chargers[+parts[1]].cell];
    if (parts[0] === 'shelf') return G.shelves[+parts[1]].adj;
    if (parts[0] === 'park') return G.parkCells;
    return [];
  };

  Engine.prototype.getFieldByKey = function (key, ignoreClosure) {
    var cache = ignoreClosure ? this.fieldCacheIC : this.fieldCacheNormal;
    var f = cache.get(key);
    if (!f) {
      f = PATH.bfsField(this.goalsForKey(key), ignoreClosure ? this.blockedIC : this.blockedNormal);
      cache.set(key, f);
    }
    return f;
  };

  Engine.prototype.getFieldFor = function (r) {
    var key;
    if (r.mode === 'toPick') key = 'shelf:' + this.orders[r.orderIdx].shelfIdx;
    else if (r.mode === 'carrying') key = 'port:' + this.orders[r.orderIdx].portIdx;
    else if (r.mode === 'toCharger') key = 'chg:' + r.chargerIdx;
    else if (r.mode === 'toPark') key = 'park';
    else return null;
    var ic = r.insideClosure ? ':ic' : '';
    return this.getFieldByKey(key + ic, r.insideClosure);
  };

  /** 出货口 p 到各货架相邻格的最短距离表 [6][200]，随障碍版本缓存 */
  Engine.prototype.getShelfPortDist = function () {
    if (this._spd) return this._spd;
    var spd = [];
    for (var p = 0; p < 6; p++) {
      var f = this.getFieldByKey('port:' + p, false);
      var arr = new Int16Array(200);
      for (var s = 0; s < 200; s++) {
        var adj = G.shelves[s].adj, m = INF;
        for (var k = 0; k < adj.length; k++) { var d = f[adj[k]]; if (d < m) m = d; }
        arr[s] = m;
      }
      spd.push(arr);
    }
    this._spd = spd;
    return spd;
  };

  Engine.prototype.pickDistMin = function (shelfIdx, field) {
    var adj = G.shelves[shelfIdx].adj, m = INF;
    for (var k = 0; k < adj.length; k++) { var d = field[adj[k]]; if (d < m) m = d; }
    return m;
  };

  Engine.prototype.passableFor = function (r, cell) {
    if (this.shelfBlock[cell] || this.obstacles[cell]) return false;
    if (this.closureActive && G.closureMask[cell] && !r.insideClosure) return false;
    return true;
  };

  // ============================================================
  // 事件日志
  // ============================================================
  Engine.prototype.logEvent = function (t, type, message, alert) {
    var ev = { t: round2(t), type: type, message: message, alert: !!alert };
    this.events.push(ev);
    if (typeof this.onEvent === 'function') this.onEvent(ev);
  };

  // ============================================================
  // 订单
  // ============================================================
  Engine.prototype.generateOrders = function (t) {
    var rate;
    if (this.mode === 'standard') rate = t < 60 ? 2 : (t < 120 ? 10 : (t < 300 ? 2 : 0));
    else rate = 2;
    for (var k = 0; k < rate; k++) {
      // 严格两次 random()：货架 → 出货口
      var s = Math.floor(this.orderRng.next() * 200) + 1;
      var p = Math.floor(this.orderRng.next() * 6) + 1;
      this.createOrder(s, p, t, 'auto');
    }
  };

  Engine.prototype.createOrder = function (shelfNo, portNo, t, source) {
    var seq = this.orders.length + 1;
    var o = {
      seq: seq,
      id: 'O' + pad(seq, 4),
      createdAt: t,
      shelfIdx: shelfNo - 1, shelfId: G.shelves[shelfNo - 1].id,
      portIdx: portNo - 1, portId: G.ports[portNo - 1].id,
      status: 'pending',        // pending → executing → completed
      robotId: null,
      assignedAt: null, pickedAt: null, completedAt: null,
      picked: false, flowTime: null, source: source
    };
    this.orders.push(o);
    this.pending.push(seq - 1);
    this.stats.generated++;
    return o;
  };

  Engine.prototype.releaseOrder = function (r, reason) {
    if (r.orderIdx < 0) return;
    var o = this.orders[r.orderIdx];
    if (!o.picked) {
      o.status = 'pending'; o.robotId = null; o.assignedAt = null;
      this.portEnRoute[o.portIdx]--;
      this.pending.push(r.orderIdx);
      this.stats.reassigned++;
    }
    r.orderIdx = -1; r.orderId = null; r.field = null;
    r.mode = 'idle';
  };

  Engine.prototype.releaseCharger = function (r) {
    if (r.chargerIdx >= 0) {
      if (this.chargerReserved[r.chargerIdx] === r.idx) this.chargerReserved[r.chargerIdx] = -1;
      r.chargerIdx = -1;
    }
  };

  // ============================================================
  // 突发事件（标准压力测试）
  // ============================================================
  Engine.prototype.handleEvents = function (t) {
    if (t === 60) {
      this.logEvent(t, 'pressure', '订单生成速度提升至 10 单/秒（正常水平的 5 倍）', true);
    } else if (t === 120) {
      this.closeArea(t);
      this.logEvent(t, 'closure', '中央通道封闭：区域 X=24~35，Y=11~12（24 格），区域内机器人允许驶离，其余机器人禁止进入', true);
    } else if (t === 180) {
      this.faultRobots(FAULT_ROBOT_INDICES, t);
    } else if (t === 240) {
      this.openArea(t);
      this.restoreRobots(t);
    }
  };

  Engine.prototype.closeArea = function (t) {
    this.closureActive = true;
    this.stats.closedEvents++;
    for (var i = 0; i < 50; i++) {
      var r = this.robots[i];
      if (G.closureMask[r.cell]) r.insideClosure = true;
    }
    this.rebuildBlocked();
  };

  Engine.prototype.openArea = function (t) {
    this.closureActive = false;
    for (var i = 0; i < 50; i++) this.robots[i].insideClosure = false;
    this.rebuildBlocked();
    this.logEvent(t, 'closure', '中央通道解除封闭，全部区域恢复通行', true);
  };

  Engine.prototype.faultRobots = function (idxs, t) {
    var names = [];
    for (var k = 0; k < idxs.length; k++) {
      var r = this.robots[idxs[k]];
      if (r.faulted) continue;
      names.push(r.id);
      if (r.mode === 'picking' || r.mode === 'toPick') {
        // 尚未取货 → 释放订单回待分配池
        this.releaseOrder(r, 'fault');
        r.resumeMode = 'idle';
      } else if (r.mode === 'carrying' || r.mode === 'unloading') {
        // 已取货 → 订单保留在原机器人上，恢复后继续配送
        r.resumeMode = 'carrying';
        r.stayRemaining = 0;
      } else if (r.mode === 'toCharger' || r.mode === 'charging') {
        r.resumeMode = r.mode; // 保留充电站预约
      } else if (r.mode === 'toPark') {
        r.resumeMode = 'idle';
      } else {
        r.resumeMode = 'idle';
      }
      r.faulted = true; r.mode = 'faulted'; r.field = null; r.noPath = false;
      r.waitStreak = 0; r.stayRemaining = 0;
      this.stats.faultEvents++;
    }
    this.rebuildBlocked();
    this.logEvent(t, 'fault', '突发事件：机器人 ' + names.join('、') + ' 发生故障，停止移动并保留在当前位置作为动态障碍物；已取货订单保留，未取货订单已释放回待分配池', true);
  };

  Engine.prototype.restoreRobots = function (t, idxList) {
    var names = [];
    for (var i = 0; i < 50; i++) {
      if (idxList && idxList.indexOf(i) < 0) continue;
      var r = this.robots[i];
      if (!r.faulted) continue;
      r.faulted = false;
      r.disabled = false;
      names.push(r.id);
      if (r.resumeMode === 'carrying') { r.mode = 'carrying'; r.field = null; }
      else if (r.resumeMode === 'toCharger') { r.mode = 'toCharger'; r.field = null; }
      else if (r.resumeMode === 'charging') { r.mode = 'charging'; }
      else { r.mode = 'idle'; }
      r.resumeMode = null;
    }
    this.rebuildBlocked();
    if (names.length) this.logEvent(t, idxList ? 'free' : 'fault', (idxList ? '机器人恢复运行：' : '故障机器人全部恢复：') + names.join('、') + ' 重新投入调度', true);
  };

  // ============================================================
  // 调度决策（每个时间步、推进模拟之前执行）
  // ============================================================
  Engine.prototype.schedule = function (t) {
    var robots = this.robots, i, r, m;

    // A. 有目标的机器人：刷新距离场，处理不可达与到点
    for (i = 0; i < 50; i++) {
      r = robots[i];
      if (r.faulted) continue;
      m = r.mode;
      if (m === 'toPick' || m === 'carrying' || m === 'toCharger' || m === 'toPark') {
        var f = this.getFieldFor(r);
        if (!f || f[r.cell] >= INF) {
          r.noPath = true; r.field = null;
          if (m === 'toPick') {
            this.releaseOrder(r, 'nopath');
          } else if (m === 'toCharger') {
            this.releaseCharger(r); r.mode = 'idle';
          } else if (m === 'toPark') {
            r.mode = 'idle';
          }
          // carrying：保持原地等待路径恢复（如故障机器人占用了出货口）
        } else {
          r.noPath = false; r.field = f;
          if (f[r.cell] === 0) this.onPointReached(r, t, true);
        }
      }
    }

    // B. 空闲机器人：任务分配 / 充电 / 泊车
    this.assignIdle(t);
  };

  Engine.prototype.onPointReached = function (r, t, atScheduling) {
    if (r.mode === 'toPick') {
      r.mode = 'picking'; r.stayRemaining = PICK_STEPS; r.field = null;
    } else if (r.mode === 'carrying') {
      r.mode = 'unloading'; r.stayRemaining = UNLOAD_STEPS; r.field = null;
    } else if (r.mode === 'toCharger') {
      r.mode = 'charging'; r.chargeCount++; this.stats.chargeCount++; r.field = null;
      this.rebuildBlocked();
      this.logEvent(t, 'charge', '机器人 ' + r.id + ' 到达充电站 ' + G.chargers[r.chargerIdx].id + '，开始充电（当前电量 ' + round1(r.battery) + '%）', false);
    } else if (r.mode === 'toPark') {
      r.mode = 'idle'; r.field = null;
    }
  };

  Engine.prototype.assignIdle = function (t) {
    var robots = this.robots, i, r;
    var idle = [];
    for (i = 0; i < 50; i++) {
      r = robots[i];
      if (r.mode === 'idle' && !r.faulted && r.orderIdx < 0) idle.push(r);
    }
    if (!idle.length) return;

    // 清理待分配队列中的失效引用
    if (this.pending.length) {
      var ordersRef = this.orders;
      this.pending = this.pending.filter(function (oi) { return ordersRef[oi].status === 'pending'; });
    }

    var assigned = {};
    var avail = [];
    for (i = 0; i < idle.length; i++) {
      r = idle[i];
      // 已到充电阈值：优先安排充电，未预约到充电站则原地等待（等待不耗电）
      if (r.battery <= r.chargeThreshold && r.battery < 100 - 1e-6) {
        this.tryCharge(r, t);
      } else {
        avail.push(r);
      }
    }
    idle = avail;
    if (!idle.length) return;

    if (this.pending.length) {
      var bfsMap = {};
      for (i = 0; i < idle.length; i++) {
        r = idle[i];
        bfsMap[r.idx] = PATH.bfsFrom(r.cell, r.insideClosure ? this.blockedIC : this.blockedNormal);
      }
      var spd = this.getShelfPortDist();
      var orderRef = this.orders, pending = this.pending;

      while (pending.length) {
        var bestR = null, bestOi = -1, bestPos = -1, bestCost = Infinity;
        for (i = 0; i < idle.length; i++) {
          r = idle[i];
          if (assigned[r.idx]) continue;
          var df = bfsMap[r.idx];
          var localBest = Infinity, localOi = -1, localPos = -1;
          for (var k = 0; k < pending.length; k++) {
            var oi = pending[k], o = orderRef[oi];
            if (o.status !== 'pending') continue;
            var d1 = this.pickDistMin(o.shelfIdx, df);
            if (d1 >= INF) continue;
            var d2 = spd[o.portIdx][o.shelfIdx];
            if (d2 >= INF) continue;
            var cells = d1 + d2;
            if (r.battery < cells * MOVE_COST + this.chargerReserve[o.portIdx]) continue;
            var age = t - o.createdAt;
            var cost = cells + this.portEnRoute[o.portIdx] * this.T.portPenalty - Math.min(age, 60) * this.T.ageBonus;
            if (cost < localBest) { localBest = cost; localOi = oi; localPos = k; }
          }
          if (localOi >= 0 && localBest < bestCost - 1e-9) {
            bestCost = localBest; bestR = r; bestOi = localOi; bestPos = localPos;
          }
        }
        if (!bestR) break;
        pending.splice(bestPos, 1);
        this.assignOrder(bestR, bestOi, t);
        assigned[bestR.idx] = true;
      }
      this.pending = pending;
    }

    // 未分配到任务的空闲机器人：低电补电 / 泊车让位
    for (i = 0; i < idle.length; i++) {
      r = idle[i];
      if (assigned[r.idx] || r.orderIdx >= 0 || r.mode !== 'idle') continue;
      if (this.mode === 'free' && r.disabled) continue;
      if (r.battery < this.T.idleChargeLevel && r.battery < 100 - 1e-6) {
        if (this.tryCharge(r, t)) continue;
      }
      if (G.portAt[r.cell] >= 0 || G.chargerAt[r.cell] >= 0) {
        r.mode = 'toPark'; r.field = null;
        var pf = this.getFieldFor(r);
        if (!pf || pf[r.cell] >= INF) { r.mode = 'idle'; r.field = null; }
        else if (pf[r.cell] === 0) { r.mode = 'idle'; r.field = null; }
        else r.field = pf;
      }
    }
  };

  Engine.prototype.assignOrder = function (r, oi, t) {
    var o = this.orders[oi];
    o.status = 'executing'; o.assignedAt = t; o.robotId = r.id;
    r.orderIdx = oi; r.orderId = o.id;
    r.field = null;
    this.portEnRoute[o.portIdx]++;
    var adj = G.shelves[o.shelfIdx].adj;
    if (adj.indexOf(r.cell) >= 0) {
      // 已站在货架相邻格，直接开始取货计时
      r.mode = 'picking'; r.stayRemaining = PICK_STEPS;
    } else {
      r.mode = 'toPick';
      r.field = this.getFieldFor(r);
    }
  };

  Engine.prototype.tryCharge = function (r, t) {
    var df = PATH.bfsFrom(r.cell, r.insideClosure ? this.blockedIC : this.blockedNormal);
    var bestC = -1, bestD = INF;
    for (var c = 0; c < 10; c++) {
      if (this.chargerReserved[c] !== -1) continue;
      var d = df[G.chargers[c].cell];
      if (d < bestD && r.battery >= d * MOVE_COST + 1.0) { bestD = d; bestC = c; }
    }
    if (bestC < 0 || bestD >= INF) return false;
    this.chargerReserved[bestC] = r.idx;
    r.chargerIdx = bestC;
    if (r.cell === G.chargers[bestC].cell) {
      r.mode = 'charging'; r.chargeCount++; this.stats.chargeCount++;
      this.rebuildBlocked();
      this.logEvent(t, 'charge', '机器人 ' + r.id + ' 抵达充电站 ' + G.chargers[bestC].id + '，开始充电（当前电量 ' + round1(r.battery) + '%）', false);
      return true;
    }
    r.mode = 'toCharger'; r.field = null;
    var f = this.getFieldFor(r);
    if (!f || f[r.cell] >= INF) {
      this.chargerReserved[bestC] = -1; r.chargerIdx = -1; r.mode = 'idle';
      return false;
    }
    r.field = f;
    return true;
  };

  // ============================================================
  // 推进模拟（PIBT 移动 + 状态流转 + 统计）
  // ============================================================
  Engine.prototype.prioCompare = function (a, b) {
    var wb0 = this.T.waitBoost;
    var ua = a.waitStreak >= wb0 ? 0 : 1;
    var ub = b.waitStreak >= wb0 ? 0 : 1;
    if (ua !== ub) return ua - ub;
    var wa = a.mode === 'carrying' ? 0 : (a.mode === 'toPick' ? 1 : 2);
    var wb = b.mode === 'carrying' ? 0 : (b.mode === 'toPick' ? 1 : 2);
    if (wa !== wb) return wa - wb;
    var da = a.field ? a.field[a.cell] : 0;
    var db = b.field ? b.field[b.cell] : 0;
    if (da !== db) return da - db;
    return a.idx - b.idx;
  };

  Engine.prototype.advance = function (t) {
    var robots = this.robots, i, r;
    var timeAfter = t + STEP_SEC;
    var STEP_IDX = this.stepIndex;

    var cur = new Int32Array(50);
    var prevArr = new Int32Array(50);
    var movers = new Uint8Array(50);
    var stalled = new Uint8Array(50); // 有行驶意图但不可达/无路径而原地等待的机器人
    var occ = new Int16Array(CELLS).fill(-1);
    for (i = 0; i < 50; i++) {
      r = robots[i];
      cur[i] = r.cell; occ[r.cell] = i;
      r.prevCell = r.cell; r.prevX = r.x; r.prevY = r.y;
      prevArr[i] = r.prevCell;
      r.moved = false;
      r.startMode = r.mode;
    }

    // 参与移动决策的机器人
    var orderList = [];
    for (i = 0; i < 50; i++) {
      r = robots[i];
      if (r.faulted) continue;
      var m = r.mode;
      if (m === 'toPick' || m === 'carrying' || m === 'toCharger' || m === 'toPark') {
        if (!r.field) {
          r.field = this.getFieldFor(r);
          r.noPath = !r.field || r.field[r.cell] >= INF;
        }
        if (r.noPath || !r.field) {
          // 目标不可达：原地等待（toPark 泊车不算等待）
          if (m !== 'toPark') stalled[i] = 1;
          continue;
        }
        if (r.battery < MOVE_COST - 1e-9) {
          if (m !== 'toPark') stalled[i] = 1;
          // 电量耗尽：无法移动（正常调度下不应出现）
          if (!r._depletedLogged) {
            r._depletedLogged = true;
            this.stats.depletions++;
            this.logEvent(t, 'warn', '机器人 ' + r.id + ' 电量耗尽，无法移动', true);
          }
          r.battery = 0; continue;
        }
        movers[i] = 1; orderList.push(r);
      }
    }
    orderList.sort(this.prioCompare.bind(this));
    var orderIdxList = new Array(orderList.length);
    for (i = 0; i < orderList.length; i++) orderIdxList[i] = orderList[i].idx;

    var self = this;
    var nextArr = PIBT.resolve({
      nRobots: 50, nCells: CELLS,
      movers: movers, order: orderIdxList,
      curCell: cur, prevCell: prevArr, occNow: occ,
      neighbors: G.neighbors,
      passable: function (ri, cell) { return self.passableFor(robots[ri], cell); },
      fieldOf: function (ri) { return robots[ri].field; }
    });

    // ---- 逐步合法性校验 ----
    this.validateTransition(cur, nextArr, movers, occ, t, STEP_IDX);

    // ---- 应用移动 ----
    for (i = 0; i < 50; i++) {
      r = robots[i];
      var nc = nextArr[i];
      if (nc !== r.cell) {
        var ox = r.x, oy = r.y;
        r.cell = nc; r.x = nc % COLS; r.y = (nc / COLS) | 0;
        r.dirX = r.x - ox; r.dirY = r.y - oy;
        this.heat[nc]++;
        r.moved = true;
        r.battery -= MOVE_COST;
        if (r.battery < 0) r.battery = 0;
        r.moves++; this.stats.totalMoves++;
        r.waitStreak = 0;
        if (r.insideClosure && !G.closureMask[nc]) { r.insideClosure = false; r.field = null; }
      } else if (movers[i] || stalled[i]) {
        r.waitStreak++; // 连续等待步数（用于 PIBT 优先级提升，含泊车让位）
        if (r.mode !== 'toPark') {
          // 任务相关等待时间（前往取货 / 运输 / 前往充电被堵塞，或目标不可达）；泊车让位不计入任务等待
          r.waitTime += STEP_SEC; r.waits++;
          this.stats.totalWaitTime += STEP_SEC;
        }
      }
    }

    // ---- 到达目标后的状态切换（本步移动抵达） ----
    for (i = 0; i < 50; i++) {
      r = robots[i];
      if (r.faulted || !movers[i] || !r.moved) continue;
      if (r.field && r.field[r.cell] === 0) this.onPointReached(r, timeAfter, false);
    }

    // ---- 计时器 / 充电（仅处理本步开始时已处于该阶段的机器人） ----
    for (i = 0; i < 50; i++) {
      r = robots[i];
      if (r.faulted) continue;
      if (r.startMode === 'picking' && r.mode === 'picking') {
        r.stayRemaining--;
        if (r.stayRemaining <= 0) {
          var op = this.orders[r.orderIdx];
          if (op) { op.picked = true; op.pickedAt = timeAfter; }
          r.mode = 'carrying'; r.field = null; r.stayRemaining = 0;
        }
      } else if (r.startMode === 'unloading' && r.mode === 'unloading') {
        r.stayRemaining--;
        if (r.stayRemaining <= 0) {
          this.completeOrder(r, timeAfter);
        }
      } else if (r.startMode === 'charging' && r.mode === 'charging') {
        r.battery = Math.min(100, r.battery + CHARGE_PER_STEP);
        r.chargedSteps++;
        if (r.battery >= 100 - 1e-9) {
          r.battery = 100;
          r.mode = 'idle';
          r.chargeThreshold = this.T.repeatThreshold;
          var cid = r.chargerIdx;
          this.releaseCharger(r);
          this.rebuildBlocked();
          this.logEvent(timeAfter, 'charge', '机器人 ' + r.id + ' 充电完成（100%），离开充电站 ' + G.chargers[cid].id, false);
        }
      }
    }

    // ---- 记录状态与轨迹 ----
    var traceRow = null;
    if (this.recordTrace) traceRow = new Array(50);
    for (i = 0; i < 50; i++) {
      r = robots[i];
      var ls;
      if (r.faulted) ls = 'faulted';
      else if (r.mode === 'toPick' || r.mode === 'carrying' || r.mode === 'toCharger') {
        // 本步移动了 → 当前行驶状态；有意图但被堵塞/不可达 → waiting；
        // 其余（例如刚完成取货由 picking 切换为 carrying）→ 记录切换后的真实状态
        ls = r.moved ? r.mode : ((movers[i] || stalled[i]) ? 'waiting' : r.mode);
      } else if (r.mode === 'toPark') ls = 'idle';
      else ls = r.mode;
      r.logState = ls;
      if (traceRow) {
        traceRow[i] = [r.x, r.y, Math.round(r.battery * 100) / 100, STATE_CODE[ls], r.orderIdx >= 0 ? this.orders[r.orderIdx].seq : 0];
      }
    }
    if (traceRow) this.trace.push({ s: STEP_IDX, t: timeAfter, r: traceRow });

    // ---- 每秒采样 ----
    if ((STEP_IDX + 1) % STEPS_PER_SEC === 0) this.sampleTimeline(timeAfter);
  };

  Engine.prototype.completeOrder = function (r, timeAfter) {
    var o = this.orders[r.orderIdx];
    o.status = 'completed';
    o.completedAt = timeAfter;
    o.flowTime = timeAfter - o.createdAt;
    this.portEnRoute[o.portIdx]--;
    this.stats.completed++;
    this.completedFlows.push(o.flowTime);
    this.completedTimes.push(timeAfter);
    this.flowSum += o.flowTime;
    r.ordersDone++;
    r.orderIdx = -1; r.orderId = null; r.mode = 'idle'; r.field = null; r.stayRemaining = 0;
    if (this.stats.completed % 100 === 0) {
      this.logEvent(timeAfter, 'milestone', '累计完成订单达到 ' + this.stats.completed + ' 单', false);
    }
  };

  Engine.prototype.validateTransition = function (cur, nextArr, movers, occ, t, stepIdx) {
    var self = this;
    var seen = new Int16Array(CELLS).fill(-1);
    var run = 0, runIllegal = 0;
    function report(msg, i) {
      run++;
      if (self.violations.length < 100) self.violations.push({ step: stepIdx, t: t, robot: self.robots[i].id, msg: msg });
    }
    for (var i = 0; i < 50; i++) {
      var nc = nextArr[i], cc = cur[i], r = this.robots[i];
      if (nc < 0 || nc >= CELLS) { runIllegal++; report('越界目标格 ' + nc, i); continue; }
      if (nc !== cc) {
        if (!movers[i]) { runIllegal++; report('非移动状态机器人发生移动', i); }
        var dx = Math.abs((nc % COLS) - (cc % COLS));
        var dy = Math.abs(((nc / COLS) | 0) - ((cc / COLS) | 0));
        if (dx + dy !== 1) { runIllegal++; report('非相邻移动（瞬移）', i); }
        if (!this.passableFor(r, nc)) { runIllegal++; report('进入不可通行格', i); }
        // 交换位置检测
        var j = occ[nc];
        if (j >= 0 && j !== i && nextArr[j] === cc) { runIllegal++; report('与 ' + this.robots[j].id + ' 交换位置', i); }
      }
      if (seen[nc] !== -1) { run++; report('与 ' + this.robots[seen[nc]].id + ' 目标格重叠', i); }
      else seen[nc] = i;
    }
    if (run > 0) {
      this.stats.collisions += run;
      // 注：重叠与交换属于碰撞类违规，统一计入 collisions；其它计入 illegalMoves
      this.stats.illegalMoves += Math.max(0, runIllegal);
      if (this.violations.length <= 100) this.logEvent(t, 'warn', '检测到 ' + run + ' 项移动违规（第 ' + stepIdx + ' 步），已记录', true);
    }
  };

  // ============================================================
  // 单步推进
  // ============================================================
  Engine.prototype.step = function () {
    if (this.finished) return false;
    var t = this.stepIndex * STEP_SEC;
    // 1. 触发突发事件
    if (this.mode === 'standard') this.handleEvents(t);
    // 2. 生成订单（整数秒开始时，含第 0 秒，不含第 300 秒）
    if (Math.abs(t - Math.round(t)) < 1e-9) this.generateOrders(t);
    // 3. 执行调度决策
    this.schedule(t);
    // 4. 推进模拟
    this.advance(t);

    this.stepIndex++;
    this.time = this.stepIndex * STEP_SEC;

    if (this.mode === 'standard' && this.stepIndex >= TOTAL_STEPS) {
      this.finish();
    }
    return true;
  };

  Engine.prototype.finish = function () {
    if (this.finished) return;
    this.finished = true;
    this.logEvent(this.time, 'system', '模拟到达 300 秒终点：停止模拟并冻结当前状态，生成最终统计报告', true);
    // 最终状态快照（含冻结时所有关键指标）
    this.finalSnapshot = this.getSnapshot();
    this.finalSummary = this.buildFinalSummary();
  };

  // ============================================================
  // 统计
  // ============================================================
  Engine.prototype.getSnapshot = function () {
    var robots = this.robots, i;
    var idle = 0, working = 0, waiting = 0, charging = 0, faulted = 0;
    var battSum = 0, totalMoves = 0, totalWait = 0;
    for (i = 0; i < 50; i++) {
      var r = robots[i];
      battSum += r.battery; totalMoves += r.moves; totalWait += r.waitTime;
      if (r.faulted) faulted++;
      else if (r.mode === 'idle' || r.mode === 'toPark') idle++;
      else if (r.mode === 'charging' || r.mode === 'toCharger') charging++;
      else if (r.logState === 'waiting') waiting++;
      else working++;
    }
    var pending = 0, executing = 0, maxWait = 0, n = this.orders.length, now = this.time;
    for (i = 0; i < n; i++) {
      var o = this.orders[i];
      if (o.status === 'pending') { pending++; var w = now - o.createdAt; if (w > maxWait) maxWait = w; }
      else if (o.status === 'executing') { executing++; var w2 = now - o.createdAt; if (w2 > maxWait) maxWait = w2; }
    }
    var completed = this.stats.completed;
    // 近 60 秒吞吐量
    var tp = 0, ct = this.completedTimes;
    for (i = ct.length - 1; i >= 0; i--) { if (ct[i] > now - 60 + 1e-9) tp++; else break; }
    // P95 完成时间
    var p95 = 0;
    if (completed > 0) {
      if (!this._p95cache || this._p95cache.n !== completed) {
        var arr = this.completedFlows.slice().sort(function (a, b) { return a - b; });
        var idx = Math.min(arr.length - 1, Math.max(0, Math.ceil(arr.length * 0.95) - 1));
        this._p95cache = { n: completed, v: arr[idx] };
      }
      p95 = this._p95cache.v;
    }
    return {
      time: now,
      mode: this.mode,
      finished: this.finished,
      generated: this.stats.generated,
      completed: completed,
      pending: pending,
      executing: executing,
      incomplete: pending + executing,
      completionRate: this.stats.generated > 0 ? completed / this.stats.generated * 100 : 0,
      avgCompletionTime: completed > 0 ? this.flowSum / completed : 0,
      p95CompletionTime: p95,
      maxIncompleteWait: maxWait,
      throughputPerMin: tp,
      avgBattery: battSum / 50,
      idleCount: idle, workingCount: working, waitingCount: waiting, chargingCount: charging, faultedCount: faulted,
      utilization: working / 50 * 100,
      totalMoves: totalMoves,
      totalWaitTime: totalWait,
      collisions: this.stats.collisions,
      illegalMoves: this.stats.illegalMoves,
      depletions: this.stats.depletions,
      chargeCount: this.stats.chargeCount,
      reassigned: this.stats.reassigned
    };
  };

  Engine.prototype.sampleTimeline = function (t) {
    var s = this.getSnapshot();
    this.timeline.push({
      t: s.time, generated: s.generated, completed: s.completed, pending: s.pending, executing: s.executing,
      avgBattery: round1(s.avgBattery), utilization: round1(s.utilization), throughput: s.throughputPerMin,
      waiting: s.waitingCount, charging: s.chargingCount, faulted: s.faultedCount
    });
  };

  Engine.prototype.buildFinalSummary = function () {
    var s = this.finalSnapshot || this.getSnapshot();
    var robotStats = [];
    for (var i = 0; i < 50; i++) {
      var r = this.robots[i];
      robotStats.push({
        id: r.id, mode: r.mode, faulted: r.faulted, x: r.x, y: r.y,
        battery: round2(r.battery), moves: r.moves, waitTime: round2(r.waitTime),
        ordersDone: r.ordersDone, chargeCount: r.chargeCount, waitStreak: r.waitStreak
      });
    }
    var uncompleted = [];
    for (i = 0; i < this.orders.length; i++) {
      var o = this.orders[i];
      if (o.status !== 'completed') {
        uncompleted.push({ id: o.id, status: o.status, robotId: o.robotId, picked: o.picked, shelf: o.shelfId, port: o.portId, createdAt: o.createdAt, waitTime: round2(this.time - o.createdAt) });
      }
    }
    return {
      meta: {
        mode: this.mode,
        orderSeed: NS.ORDER_SEED,
        durationSec: this.time,
        steps: this.stepIndex,
        stepSec: STEP_SEC,
        gridCols: COLS, gridRows: ROWS,
        robots: 50, shelves: 200, ports: 6, chargers: 10
      },
      kpis: {
        currentTime: s.time,
        generatedOrders: s.generated,
        completedOrders: s.completed,
        pendingOrders: s.pending,
        executingOrders: s.executing,
        incompleteOrders: s.incomplete,
        completionRatePct: round2(s.completionRate),
        avgCompletionTimeSec: round2(s.avgCompletionTime),
        p95CompletionTimeSec: round2(s.p95CompletionTime),
        maxIncompleteWaitSec: round2(s.maxIncompleteWait),
        throughputLast60s: s.throughputPerMin,
        avgBatteryPct: round2(s.avgBattery),
        idleRobots: s.idleCount, workingRobots: s.workingCount, waitingRobots: s.waitingCount,
        chargingRobots: s.chargingCount, faultedRobots: s.faultedCount,
        totalRobotMoves: s.totalMoves,
        totalRobotWaitTimeSec: round2(s.totalWaitTime),
        collisions: s.collisions,
        illegalMoves: s.illegalMoves,
        batteryDepletions: s.depletions,
        chargeCount: s.chargeCount,
        reassignedOrders: s.reassigned
      },
      robots: robotStats,
      uncompletedOrders: uncompleted
    };
  };

  // ============================================================
  // 自由实验模式 API（标准压力测试期间禁用）
  // ============================================================
  Engine.prototype.canEdit = function () { return this.mode === 'free' && !this.finished; };

  Engine.prototype.addObstacle = function (x, y) {
    if (!this.canEdit()) return { ok: false, msg: '标准压力测试期间禁止修改地图' };
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return { ok: false, msg: '坐标越界' };
    var c = y * COLS + x;
    if (this.shelfBlock[c]) return { ok: false, msg: '该格为货架，不可放置障碍' };
    if (this.obstacles[c]) return { ok: false, msg: '该格已有障碍' };
    if (G.chargerAt[c] >= 0) return { ok: false, msg: '充电站所在格不可放置障碍' };
    for (var i = 0; i < 50; i++) if (this.robots[i].cell === c) return { ok: false, msg: '该格有机器人占用，不可放置障碍' };
    this.obstacles[c] = 1;
    this.rebuildBlocked();
    this.logEvent(this.time, 'free', '【自由实验】添加障碍物：(' + x + ', ' + y + ')', false);
    return { ok: true };
  };

  Engine.prototype.removeObstacle = function (x, y) {
    if (!this.canEdit()) return { ok: false, msg: '标准压力测试期间禁止修改地图' };
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return { ok: false, msg: '坐标越界' };
    var c = y * COLS + x;
    if (!this.obstacles[c]) return { ok: false, msg: '该格没有可移除的障碍物' };
    this.obstacles[c] = 0;
    this.rebuildBlocked();
    this.logEvent(this.time, 'free', '【自由实验】移除障碍物：(' + x + ', ' + y + ')', false);
    return { ok: true };
  };

  Engine.prototype.addManualOrder = function () {
    if (!this.canEdit()) return { ok: false, msg: '标准压力测试期间禁止修改订单' };
    var s = Math.floor(this.freeRng.next() * 200) + 1;
    var p = Math.floor(this.freeRng.next() * 6) + 1;
    var o = this.createOrder(s, p, this.time, 'manual');
    this.logEvent(this.time, 'free', '【自由实验】手动追加订单 ' + o.id + '：货架 ' + o.shelfId + ' → ' + G.ports[p - 1].name, false);
    return { ok: true, order: o };
  };

  Engine.prototype.disableRobot = function (idx) {
    if (!this.canEdit()) return { ok: false, msg: '标准压力测试期间禁止修改机器人状态' };
    var r = this.robots[idx];
    if (!r || r.faulted) return { ok: false, msg: '机器人已是停用状态' };
    this.faultRobots([idx], this.time);
    r.disabled = true;
    return { ok: true };
  };

  Engine.prototype.enableRobot = function (idx) {
    if (!this.canEdit()) return { ok: false, msg: '标准压力测试期间禁止修改机器人状态' };
    var r = this.robots[idx];
    if (!r || !r.faulted) return { ok: false, msg: '机器人未停用' };
    this.restoreRobots(this.time, [idx]);
    return { ok: true };
  };

  /** 选中机器人详情（供 UI 检查面板） */
  Engine.prototype.getRobotInfo = function (idx) {
    var r = this.robots[idx];
    if (!r) return null;
    var o = r.orderIdx >= 0 ? this.orders[r.orderIdx] : null;
    var path = [];
    if (r.field && r.field[r.cell] < INF && (r.mode === 'toPick' || r.mode === 'carrying' || r.mode === 'toCharger' || r.mode === 'toPark')) {
      path = PATH.extractPath(r.field, r.cell, r.insideClosure ? this.blockedIC : this.blockedNormal);
    }
    var goal = null, goalType = null;
    if (r.mode === 'toPick' || r.mode === 'picking') { goal = '货架 ' + (o ? o.shelfId : ''); goalType = 'shelf'; }
    else if (r.mode === 'carrying' || r.mode === 'unloading') { goal = '出货口 ' + (o ? o.portId : ''); goalType = 'port'; }
    else if (r.mode === 'toCharger' || r.mode === 'charging') { goal = '充电站 ' + (r.chargerIdx >= 0 ? G.chargers[r.chargerIdx].id : ''); goalType = 'charger'; }
    else if (r.mode === 'toPark') { goal = '停车位'; goalType = 'park'; }
    return {
      idx: r.idx, id: r.id, x: r.x, y: r.y,
      battery: round2(r.battery), mode: r.mode, logState: r.logState,
      stateName: STATE_NAME[STATE_CODE[r.logState]] || r.logState,
      order: o ? { id: o.id, shelfId: o.shelfId, portId: o.portId, status: o.status, picked: o.picked, createdAt: o.createdAt } : null,
      goal: goal, goalType: goalType,
      path: path.map(function (c) { return [c % COLS, (c / COLS) | 0]; }),
      pathLength: path.length,
      moves: r.moves, waitTime: round2(r.waitTime), waitStreak: r.waitStreak,
      ordersDone: r.ordersDone, chargeCount: r.chargeCount,
      faulted: r.faulted, insideClosure: r.insideClosure
    };
  };

    NS.Engine = Engine;
  NS.CONST = { STEP_SEC: STEP_SEC, MOVE_COST: MOVE_COST, CHARGE_PER_STEP: CHARGE_PER_STEP, TOTAL_STEPS: TOTAL_STEPS, STATE_CODE: STATE_CODE, STATE_NAME: STATE_NAME, FAULT_ROBOT_INDICES: FAULT_ROBOT_INDICES };
})(typeof globalThis !== 'undefined' ? globalThis : this);