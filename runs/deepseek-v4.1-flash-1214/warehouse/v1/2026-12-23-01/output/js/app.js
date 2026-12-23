/* ============================================================
 * app.js —— 应用主控：仿真循环、动画插值、交互、面板、图表、导出
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};
  var STEP = NS.CONST.STEP_SEC;

  function $(id) { return document.getElementById(id); }
  function fmt(v, n) { return Number(v).toFixed(n === undefined ? 2 : n); }
  function pad3(v) { return String(v).padStart(3, '0'); }

  // ---------------- KPI 配置（23 项实时数据） ----------------
  var KPI_DEFS = [
    { id: 'kTime', label: '当前模拟时间', cls: 'cyan', fmt: function (s, app) { return fmt(s.time, 2) + ' s'; } },
    { id: 'kSpeed', label: '当前模拟速度', cls: 'cyan', fmt: function (s, app) { return app.speed + '×'; } },
    { id: 'kGen', label: '累计生成订单数', cls: '', fmt: function (s) { return String(s.generated); } },
    { id: 'kDone', label: '累计完成订单数', cls: 'good', fmt: function (s) { return String(s.completed); } },
    { id: 'kPending', label: '待分配订单数', cls: '', fmt: function (s) { return String(s.pending); } },
    { id: 'kExec', label: '执行中订单数', cls: '', fmt: function (s) { return String(s.executing); } },
    { id: 'kIncomp', label: '未完成订单数', cls: '', fmt: function (s) { return String(s.incomplete); } },
    { id: 'kRate', label: '订单完成率', cls: 'cyan', fmt: function (s) { return fmt(s.completionRate, 1) + ' %'; } },
    { id: 'kAvg', label: '平均订单完成时间', cls: '', fmt: function (s) { return fmt(s.avgCompletionTime, 1) + ' s'; } },
    { id: 'kP95', label: 'P95订单完成时间', cls: '', fmt: function (s) { return fmt(s.p95CompletionTime, 1) + ' s'; } },
    { id: 'kMaxWait', label: '最长未完成订单等待', cls: 'warn', fmt: function (s) { return fmt(s.maxIncompleteWait, 1) + ' s'; } },
    { id: 'kTpm', label: '每分钟订单吞吐量', cls: 'cyan', fmt: function (s) { return s.throughputPerMin + ' 单'; } },
    { id: 'kBatt', label: '机器人平均电量', cls: '', fmt: function (s) { return fmt(s.avgBattery, 1) + ' %'; } },
    { id: 'kIdle', label: '空闲机器人数量', cls: '', fmt: function (s) { return String(s.idleCount); } },
    { id: 'kWork', label: '工作机器人数量', cls: 'good', fmt: function (s) { return String(s.workingCount); } },
    { id: 'kWait', label: '等待机器人数量', cls: 'warn', fmt: function (s) { return String(s.waitingCount); } },
    { id: 'kChg', label: '充电机器人数量', cls: '', fmt: function (s) { return String(s.chargingCount); } },
    { id: 'kFault', label: '故障机器人数量', cls: 'bad', fmt: function (s) { return String(s.faultedCount); } },
    { id: 'kMoves', label: '机器人累计移动距离', cls: '', fmt: function (s) { return s.totalMoves + ' 格'; } },
    { id: 'kWaitT', label: '机器人累计等待时间', cls: '', fmt: function (s) { return fmt(s.totalWaitTime, 1) + ' s'; } },
    { id: 'kColl', label: '碰撞次数', cls: '', zeroCls: 'good', fmt: function (s) { return String(s.collisions); } },
    { id: 'kIllegal', label: '非法移动次数', cls: '', zeroCls: 'good', fmt: function (s) { return String(s.illegalMoves); } },
    { id: 'kDepl', label: '电量耗尽次数', cls: '', zeroCls: 'good', fmt: function (s) { return String(s.depletions); } }
  ];

  // ============================================================
  // App
  // ============================================================
  function App() {
    this.engine = null;
    this.renderer = new NS.Renderer($('mapCanvas'), null);
    this.charts = {
      throughput: new NS.Chart($('chartThroughput')),
      backlog: new NS.Chart($('chartBacklog')),
      util: new NS.Chart($('chartUtil'))
    };
    this.speed = 1;
    this.running = false;
    this.acc = 0;
    this.lastTs = 0;
    this.lastUI = 0;
    this.selectedIdx = -1;
    this.hoverIdx = -1;
    this.tool = 'select';
    this.dragging = false;
    this.dragMoved = 0;
    this.alertTimer = null;
    this.fastRunning = false;
    this.lastTimelineLen = -1;
    this.lastChartTime = -1;

    this.buildKPI();
    this.bindControls();
    this.bindMap();
    this.setEngine('standard');
    window.addEventListener('resize', this.onResize.bind(this));
    this.lastTs = performance.now();
    this.tick = this.tick.bind(this);
    var self0 = this;
    self0.onResize();
    // 定时器驱动：页面在后台/隐藏标签时 rAF 会被暂停，定时器仍能推进仿真
    this.timer = setInterval(function () { self0.tick(performance.now()); }, 33);
    this.tick(performance.now());
  }

  App.prototype.buildKPI = function () {
    var html = '';
    for (var i = 0; i < KPI_DEFS.length; i++) {
      var d = KPI_DEFS[i];
      html += '<div class="kpi ' + d.cls + '" id="' + d.id + 'Wrap"><div class="k-label">' + d.label + '</div><div class="k-val" id="' + d.id + '">-</div></div>';
    }
    $('kpiGrid').innerHTML = html;
  };

  App.prototype.onResize = function () {
    this.renderer.resize();
    this.charts.throughput.resize();
    this.charts.backlog.resize();
    this.charts.util.resize();
    this.lastTimelineLen = -1;
  };

  // ---------------- 引擎生命周期 ----------------
  App.prototype.setEngine = function (mode) {
    var self = this;
    this.engine = new NS.Engine({ mode: mode });
    this.engine.onEvent = function (ev) { self.onEngineEvent(ev); };
    this.renderer.setEngine(this.engine);
    this.renderer.selectedIdx = -1;
    this.selectedIdx = -1;
    this.running = false;
    this.acc = 0;
    this.lastTimelineLen = -1;
    this.lastChartTime = -1;
    this.rebuildEventLog();
    this.updateModeUI();
    this.refreshUI(true);
  };

  App.prototype.updateModeUI = function () {
    var free = this.engine.mode === 'free';
    var badge = $('modeBadge');
    if (this.engine.finished) {
      badge.textContent = free ? '自由实验 · 已结束' : '压力测试 · 已完成';
      badge.className = 'mode-badge finished';
    } else if (free) {
      badge.textContent = '自由实验模式';
      badge.className = 'mode-badge free';
    } else {
      badge.textContent = '标准压力测试';
      badge.className = 'mode-badge standard';
    }
    $('freeToolbar').classList.toggle('show', free);
    if ($('btnStress')) $('btnStress').style.display = free ? 'none' : '';
    $('btnFree').textContent = free ? '⚡ 切换标准测试' : '🧪 自由实验';
    $('btnFree').classList.toggle('active-mode', free);
    $('kpiHint').textContent = free ? '自由实验模式' : '标准压力测试';
    this.updateToolButtons();
  };

  App.prototype.rebuildEventLog = function () {
    var log = $('eventLog');
    log.innerHTML = '';
    var evs = this.engine.events;
    for (var i = evs.length - 1; i >= 0; i--) this.appendEventDom(evs[i]);
    $('eventCount').textContent = evs.length + ' 条';
  };

  App.prototype.appendEventDom = function (ev) {
    var log = $('eventLog');
    var div = document.createElement('div');
    div.className = 'ev ' + ev.type;
    div.innerHTML = '<span class="ev-t">' + fmt(ev.t, 2) + 's</span><span class="ev-m"></span>';
    div.querySelector('.ev-m').textContent = ev.message;
    log.insertBefore(div, log.firstChild);
    while (log.children.length > 220) log.removeChild(log.lastChild);
    $('eventCount').textContent = this.engine.events.length + ' 条';
  };

  App.prototype.onEngineEvent = function (ev) {
    this.appendEventDom(ev);
    if (ev.alert) this.showAlert(ev.message, ev.type);
  };

  App.prototype.showAlert = function (msg, type) {
    var el = $('alertBanner');
    el.textContent = (type === 'fault' || type === 'closure' || type === 'warn' ? '⚠ ' : '● ') + msg;
    el.classList.remove('info');
    if (type === 'pressure' || type === 'free' || type === 'system') el.classList.add('info');
    el.classList.add('show');
    var self = this;
    if (this.alertTimer) clearTimeout(this.alertTimer);
    this.alertTimer = setTimeout(function () { el.classList.remove('show'); }, 4200);
  };

  App.prototype.toast = function (msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  };

  // ---------------- 控制按钮 ----------------
  App.prototype.bindControls = function () {
    var self = this;
    $('btnPlay').addEventListener('click', function () { self.togglePlay(); });
    $('btnStep').addEventListener('click', function () { self.singleStep(); });
    $('btnRestart').addEventListener('click', function () { self.restart(); });
    $('btnStress').addEventListener('click', function () { self.startStressTest(); });
    $('btnFree').addEventListener('click', function () {
      if (self.engine.mode === 'free') self.startStressTest();
      else self.enterFreeMode();
    });
    $('btnFast').addEventListener('click', function () { self.fastRun(); });

    var spdBtns = document.querySelectorAll('#speedGroup .spd');
    Array.prototype.forEach.call(spdBtns, function (b) {
      b.addEventListener('click', function () {
        self.speed = +b.dataset.speed;
        Array.prototype.forEach.call(spdBtns, function (o) { o.classList.toggle('active', o === b); });
        self.refreshUI(true);
      });
    });

    // 地图图层开关
    $('tgPaths').addEventListener('click', function () { self.renderer.showPaths = !self.renderer.showPaths; this.classList.toggle('active', self.renderer.showPaths); });
    $('tgGrid').addEventListener('click', function () { self.renderer.showGrid = !self.renderer.showGrid; this.classList.toggle('active', self.renderer.showGrid); });
    $('tgHeat').addEventListener('click', function () { self.renderer.showHeat = !self.renderer.showHeat; this.classList.toggle('active', self.renderer.showHeat); });
    $('zoomIn').addEventListener('click', function () { self.renderer.zoomAt(self.renderer.cw / 2, self.renderer.ch / 2, 1.25); });
    $('zoomOut').addEventListener('click', function () { self.renderer.zoomAt(self.renderer.cw / 2, self.renderer.ch / 2, 0.8); });
    $('zoomFit').addEventListener('click', function () { self.renderer.userInteracted = false; self.renderer.fit(); });

    // 自由实验工具
    var tools = document.querySelectorAll('#freeToolbar .tool');
    Array.prototype.forEach.call(tools, function (b) {
      b.addEventListener('click', function () {
        self.tool = b.dataset.tool;
        self.updateToolButtons();
      });
    });
    $('btnAddOrder').addEventListener('click', function () { self.freeAddOrder(1); });
    $('btnAddOrder10').addEventListener('click', function () { self.freeAddOrder(10); });
    $('btnToggleRobot').addEventListener('click', function () { self.freeToggleRobot(); });
    $('btnClearObstacles').addEventListener('click', function () {
      if (!self.engine.canEdit()) { self.toast('标准压力测试期间禁止修改地图'); return; }
      var cnt = 0;
      for (var c = 0; c < NS.GRID.CELLS; c++) if (self.engine.obstacles[c]) { self.engine.obstacles[c] = 0; cnt++; }
      if (cnt) { self.engine.rebuildBlocked(); self.engine.logEvent(self.engine.time, 'free', '【自由实验】清空自建障碍物 ' + cnt + ' 个', false); self.toast('已清空 ' + cnt + ' 个障碍物'); }
    });

    // 导出
    $('btnReport').addEventListener('click', function () { self.openReport(); });
    $('btnExportFull').addEventListener('click', function () { self.exportFull(); });
    $('btnExportOrders').addEventListener('click', function () { self.exportOrdersCSV(); });
    $('btnExportTrace').addEventListener('click', function () { self.exportTraceCSV(); });
    $('btnExportEvents').addEventListener('click', function () { self.exportEventsCSV(); });
    $('btnCloseReport').addEventListener('click', function () { $('reportModal').classList.add('hidden'); });
    $('reportModal').addEventListener('click', function (e) { if (e.target === $('reportModal')) $('reportModal').classList.add('hidden'); });
    $('btnReportExportFull').addEventListener('click', function () { self.exportFull(); });
    $('btnReportExportSummary').addEventListener('click', function () { self.exportSummaryJSON(); });
    $('btnReportExportOrders').addEventListener('click', function () { self.exportOrdersCSV(); });
    $('btnReportExportTrace').addEventListener('click', function () { self.exportTraceCSV(); });
    $('btnReportExportEvents').addEventListener('click', function () { self.exportEventsCSV(); });

    window.addEventListener('keydown', function (e) {
      var modalOpen = !$('reportModal').classList.contains('hidden');
      if (e.code === 'Space') { e.preventDefault(); if (!modalOpen) self.togglePlay(); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); if (!modalOpen) self.singleStep(); }
      else if (e.code === 'Escape') { if (modalOpen) $('reportModal').classList.add('hidden'); }
    });
  };

  App.prototype.updateToolButtons = function () {
    var self = this;
    var tools = document.querySelectorAll('#freeToolbar .tool');
    Array.prototype.forEach.call(tools, function (b) { b.classList.toggle('active', b.dataset.tool === self.tool); });
    var cv = $('mapCanvas');
    cv.classList.toggle('tool-obstacle-add', this.engine.mode === 'free' && this.tool === 'obstacle-add');
    cv.classList.toggle('tool-obstacle-remove', this.engine.mode === 'free' && this.tool === 'obstacle-remove');
  };

  App.prototype.togglePlay = function () {
    if (this.engine.finished) { this.restart(); }
    if (this.fastRunning) return;
    this.running = !this.running;
    if (this.running) this.lastTs = performance.now();
    this.refreshUI(true);
  };

  App.prototype.singleStep = function () {
    if (this.fastRunning) return;
    if (this.engine.finished) { this.toast('模拟已结束，请点击“重新开始”'); return; }
    this.running = false;
    this.engine.step();
    this.acc = 0;
    if (this.engine.finished) this.onFinished();
    this.refreshUI(true);
  };

  App.prototype.restart = function () {
    if (this.fastRunning) return;
    var mode = this.engine.mode;
    this.setEngine(mode);
    this.toast(mode === 'free' ? '已重新开始自由实验模式' : '已重新开始标准压力测试（点击开始运行）');
  };

  App.prototype.startStressTest = function () {
    if (this.fastRunning) return;
    this.setEngine('standard');
    this.speed = 10;
    this.applySpeedUI();
    this.running = true;
    this.lastTs = performance.now();
    this.toast('已启动标准压力测试（10× 速度），300 秒全流程一键运行中');
    this.refreshUI(true);
  };

  App.prototype.enterFreeMode = function () {
    if (this.fastRunning) return;
    this.setEngine('free');
    this.speed = 1;
    this.applySpeedUI();
    this.running = false;
    this.tool = 'select';
    this.updateToolButtons();
    this.toast('已进入自由实验模式：可添加/移除障碍物、追加订单、停用机器人');
    this.refreshUI(true);
  };

  App.prototype.applySpeedUI = function () {
    var spdBtns = document.querySelectorAll('#speedGroup .spd');
    var sp = this.speed;
    Array.prototype.forEach.call(spdBtns, function (b) { b.classList.toggle('active', +b.dataset.speed === sp); });
  };

  App.prototype.fastRun = function () {
    if (this.fastRunning) return;
    if (this.engine.finished) { this.openReport(); return; }
    var self = this;
    this.running = false;
    this.fastRunning = true;
    $('fastProgress').classList.remove('hidden');
    var engine = this.engine;
    var targetSteps = engine.mode === 'standard' ? NS.CONST.TOTAL_STEPS : Math.max(NS.CONST.TOTAL_STEPS, engine.stepIndex + 1);
    function chunk() {
      var t0 = performance.now();
      while (!engine.finished && engine.stepIndex < targetSteps && performance.now() - t0 < 28) {
        engine.step();
      }
      if (engine.mode === 'free' && engine.stepIndex >= targetSteps) engine.finish();
      var pct = Math.min(100, Math.round(engine.stepIndex / targetSteps * 100));
      $('fastProgressText').textContent = pct + '%';
      if (!engine.finished && engine.stepIndex < targetSteps) {
        setTimeout(chunk, 0);
      } else {
        if (!engine.finished) engine.finish();
        self.fastRunning = false;
        $('fastProgress').classList.add('hidden');
        self.acc = 0;
        self.onFinished();
      }
    }
    setTimeout(chunk, 0);
  };

  App.prototype.onFinished = function () {
    this.running = false;
    this.updateModeUI();
    this.refreshUI(true);
    this.toast('模拟完成，已生成最终统计报告');
    this.openReport();
  };

  // ---------------- 地图交互 ----------------
  App.prototype.bindMap = function () {
    var self = this, cv = $('mapCanvas');
    cv.addEventListener('mousedown', function (e) {
      self.dragging = true; self.dragMoved = 0;
      self.lastMX = e.offsetX; self.lastMY = e.offsetY;
      cv.classList.add('dragging');
    });
    window.addEventListener('mousemove', function (e) {
      if (self.dragging) {
        var rect = cv.getBoundingClientRect();
        var mx = e.clientX - rect.left, my = e.clientY - rect.top;
        var dx = mx - self.lastMX, dy = my - self.lastMY;
        self.dragMoved += Math.abs(dx) + Math.abs(dy);
        self.renderer.panBy(dx, dy);
        self.lastMX = mx; self.lastMY = my;
      }
    });
    window.addEventListener('mouseup', function (e) {
      if (!self.dragging) return;
      self.dragging = false;
      cv.classList.remove('dragging');
      if (self.dragMoved < 5) {
        var rect = cv.getBoundingClientRect();
        var mx = e.clientX - rect.left, my = e.clientY - rect.top;
        if (mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height) self.handleMapClick(mx, my);
      }
    });
    cv.addEventListener('mousemove', function (e) {
      if (self.dragging) return;
      var alpha = self.currentAlpha();
      var idx = self.tool === 'select' ? self.renderer.pickRobot(e.offsetX, e.offsetY, alpha) : -1;
      self.hoverIdx = idx;
      self.renderer.hoverIdx = idx;
    });
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      self.renderer.zoomAt(e.offsetX, e.offsetY, factor);
    }, { passive: false });
  };

  App.prototype.handleMapClick = function (mx, my) {
    var eng = this.engine;
    var cell = this.renderer.screenToCell(mx, my);
    if (eng.mode === 'free' && this.tool === 'obstacle-add') {
      if (!cell) return;
      var r = eng.addObstacle(cell.x, cell.y);
      if (!r.ok) this.toast(r.msg); else this.toast('已添加障碍 (' + cell.x + ', ' + cell.y + ')');
      this.refreshUI(true);
      return;
    }
    if (eng.mode === 'free' && this.tool === 'obstacle-remove') {
      if (!cell) return;
      var r2 = eng.removeObstacle(cell.x, cell.y);
      if (!r2.ok) this.toast(r2.msg); else this.toast('已移除障碍 (' + cell.x + ', ' + cell.y + ')');
      this.refreshUI(true);
      return;
    }
    var idx = this.renderer.pickRobot(mx, my, this.currentAlpha());
    if (idx >= 0) {
      this.selectedIdx = idx;
      this.renderer.selectedIdx = idx;
    } else {
      this.selectedIdx = -1;
      this.renderer.selectedIdx = -1;
    }
    this.refreshInspector();
  };

  // ---------------- 自由实验操作 ----------------
  App.prototype.freeAddOrder = function (n) {
    if (!this.engine.canEdit()) { this.toast('标准压力测试期间禁止修改订单'); return; }
    var ok = 0;
    for (var i = 0; i < n; i++) if (this.engine.addManualOrder().ok) ok++;
    this.toast('已追加 ' + ok + ' 份订单到待分配队列');
    this.refreshUI(true);
  };

  App.prototype.freeToggleRobot = function () {
    if (!this.engine.canEdit()) { this.toast('标准压力测试期间禁止修改机器人状态'); return; }
    if (this.selectedIdx < 0) { this.toast('请先在地图上点击选中一台机器人'); return; }
    var r = this.engine.robots[this.selectedIdx];
    if (r.faulted) {
      var res = this.engine.enableRobot(this.selectedIdx);
      this.toast(res.ok ? '已恢复机器人 ' + r.id : res.msg);
    } else {
      var res2 = this.engine.disableRobot(this.selectedIdx);
      this.toast(res2.ok ? '已停用机器人 ' + r.id + '（作为动态障碍物）' : res2.msg);
    }
    this.refreshUI(true);
  };

  // ---------------- 主循环 ----------------
  App.prototype.currentAlpha = function () {
    if (!this.running || this.engine.finished) return 1;
    return Math.max(0, Math.min(1, this.acc / STEP));
  };

  App.prototype.tick = function (ts) {
    var dt = Math.min(1.0, Math.max(0, (ts - this.lastTs) / 1000));
    this.lastTs = ts;
    if (this.running && !this.engine.finished && !this.fastRunning) {
      this.acc += dt * this.speed;
      var steps = 0, maxSteps = Math.ceil(this.speed * dt / STEP) + 4;
      while (this.acc >= STEP && !this.engine.finished && steps < maxSteps) {
        this.engine.step();
        this.acc -= STEP;
        steps++;
      }
      if (this.engine.finished) { this.acc = 0; this.onFinished(); }
    }
    var alpha = this.currentAlpha();
    this.renderer.draw(alpha);
    if (ts - this.lastUI > 90) {
      this.lastUI = ts;
      this.refreshUI(false);
    }
  };

  // ---------------- UI 刷新 ----------------
  App.prototype.refreshUI = function (force) {
    var eng = this.engine;
    var snap = eng.getSnapshot();
    var app = this;

    // 顶栏
    $('simTime').textContent = ('000.00').slice(0, Math.max(0, 6 - fmt(snap.time, 2).length)) + fmt(snap.time, 2);
    $('simStep').textContent = String(eng.stepIndex);
    $('simSpeedLabel').textContent = this.speed + '×';
    var pct = Math.min(100, snap.time / 300 * 100);
    $('simProgress').style.width = pct.toFixed(1) + '%';
    $('simStatus').textContent = eng.finished ? '已完成' : (this.running ? '运行中' : (eng.stepIndex === 0 ? '已就绪' : '已暂停'));
    var pb = $('btnPlay');
    pb.textContent = eng.finished ? '↺ 重新运行' : (this.running ? '⏸ 暂停' : '▶ 开始');
    pb.classList.toggle('running', this.running);

    // KPI
    for (var i = 0; i < KPI_DEFS.length; i++) {
      var d = KPI_DEFS[i];
      var el = $(d.id);
      if (el) el.textContent = d.fmt(snap, app);
      var wrap = $(d.id + 'Wrap');
      if (wrap && d.zeroCls) wrap.classList.toggle(d.zeroCls, snap.collisions === 0);
      if (wrap && (d.id === 'kColl' || d.id === 'kIllegal' || d.id === 'kDepl')) {
        var isZero = snap[d.id === 'kColl' ? 'collisions' : (d.id === 'kIllegal' ? 'illegalMoves' : 'depletions')] === 0;
        wrap.className = 'kpi ' + (isZero ? d.zeroCls : 'bad');
      }
    }

    // 图表（timeline 有更新时重绘）
    var tl = eng.timeline;
    if (tl.length !== this.lastTimelineLen) {
      this.lastTimelineLen = tl.length;
      this.drawCharts(tl);
    } else if (force) {
      this.drawCharts(tl);
    }

    // 检查面板
    if (force || (this.selectedIdx >= 0 && (Math.floor(eng.stepIndex / 2) !== this._lastInspStep))) {
      this._lastInspStep = Math.floor(eng.stepIndex / 2);
      this.refreshInspector();
    }

    // 工具按钮可用性
    if (force) {
      var free = eng.mode === 'free';
      var ids = ['btnAddOrder', 'btnAddOrder10', 'btnToggleRobot', 'btnClearObstacles'];
      for (i = 0; i < ids.length; i++) $(ids[i]).disabled = !free;
    }
  };

  App.prototype.drawCharts = function (tl) {
    var s1 = [], s2 = [], s3 = [];
    for (var i = 0; i < tl.length; i++) {
      s1.push({ t: tl[i].t, v: tl[i].throughput });
      s2.push({ t: tl[i].t, v: tl[i].pending + tl[i].executing });
      s3.push({ t: tl[i].t, v: tl[i].utilization });
    }
    var last = tl.length ? tl[tl.length - 1] : { throughput: 0, pending: 0, executing: 0, utilization: 0 };
    this.charts.throughput.draw({
      title: '订单吞吐量（近 60 秒完成单数）', unit: '单/分', color: '#22d3ee',
      series: s1, xMax: 300, currentLabel: last.throughput + ' 单/分'
    });
    this.charts.backlog.draw({
      title: '订单积压量（待分配 + 执行中）', unit: '单', color: '#f59e0b',
      series: s2, xMax: 300, currentLabel: (last.pending + last.executing) + ' 单',
      fillTop: 'rgba(245, 158, 11, 0.30)', fillBottom: 'rgba(245, 158, 11, 0.02)'
    });
    this.charts.util.draw({
      title: '机器人利用率（工作机器人占比）', unit: '%', color: '#a3e635',
      series: s3, xMax: 300, yMax: 100, currentLabel: fmt(last.utilization, 1) + ' %',
      fillTop: 'rgba(163, 230, 53, 0.26)', fillBottom: 'rgba(163, 230, 53, 0.02)'
    });
  };

  App.prototype.refreshInspector = function () {
    var box = $('inspector');
    if (this.selectedIdx < 0 || !this.engine.robots[this.selectedIdx]) {
      box.className = 'inspector empty';
      box.innerHTML = '点击地图中的任意机器人，查看编号、电量、当前任务、目标位置、规划路径、累计移动距离及等待时间。';
      return;
    }
    var info = this.engine.getRobotInfo(this.selectedIdx);
    if (!info) return;
    box.className = 'inspector';
    var color = NS.STATE_COLOR[info.logState] || '#94a3b8';
    var battColor = info.battery > 45 ? '#34d399' : (info.battery > 20 ? '#fbbf24' : '#f87171');
    var orderHtml;
    if (info.order) {
      orderHtml = '<b>' + info.order.id + '</b> → 货架 ' + info.order.shelfId + ' · 出货口 ' + info.order.portId + (info.order.picked ? ' · 已取货' : ' · 待取货');
    } else {
      orderHtml = info.faulted ? '（停用/故障）' : '无';
    }
    var pathStr = info.path.length ? info.path.slice(0, 22).map(function (p) { return '(' + p[0] + ',' + p[1] + ')'; }).join(' → ') + (info.path.length > 22 ? ' … 共 ' + info.path.length + ' 格' : '') : '—';
    var free = this.engine.mode === 'free';
    var html = '' +
      '<div class="insp-head">' +
        '<span class="insp-id">' + info.id + '</span>' +
        '<span class="insp-state" style="background:' + color + '22;color:' + color + ';border:1px solid ' + color + '88">' + info.stateName + '</span>' +
        '<span class="insp-batt"><span class="batt-bar"><i style="width:' + info.battery + '%;background:' + battColor + '"></i></span>' + fmt(info.battery, 1) + '%</span>' +
      '</div>' +
      '<div class="insp-grid">' +
        '<div>当前位置：<b>(' + info.x + ', ' + info.y + ')</b></div>' +
        '<div>目标位置：<b>' + (info.goal || '—') + '</b></div>' +
        '<div style="grid-column:1/3">当前任务：' + orderHtml + '</div>' +
        '<div>累计移动距离：<b>' + info.moves + ' 格</b></div>' +
        '<div>累计等待时间：<b>' + fmt(info.waitTime, 2) + ' s</b></div>' +
        '<div>已完成订单：<b>' + info.ordersDone + ' 单</b></div>' +
        '<div>充电次数：<b>' + info.chargeCount + ' 次</b></div>' +
        '<div>连续等待：<b>' + info.waitStreak + ' 步</b></div>' +
        '<div>规划路径：<b>' + (info.pathLength ? info.pathLength + ' 格' : '—') + '</b></div>' +
      '</div>' +
      '<div class="insp-path"><b>路径：</b>' + pathStr + '</div>' +
      (free ? '<div class="insp-actions"><button class="btn small" id="inspToggle">' + (info.faulted ? '恢复该机器人' : '停用该机器人') + '</button></div>' : '');
    box.innerHTML = html;
    var self = this;
    var btn = $('inspToggle');
    if (btn) btn.addEventListener('click', function () { self.freeToggleRobot(); });
  };

  // ---------------- 报告与导出 ----------------
  App.prototype.openReport = function () {
    var eng = this.engine;
    var sum = eng.finalSummary || eng.buildFinalSummary();
    var k = sum.kpis;
    $('reportTitle').textContent = (eng.mode === 'standard' ? '300 秒标准压力测试' : '自由实验模式') + ' · 最终统计报告' + (eng.finished ? '' : '（当前快照）');
    var h = '';
    h += '<div class="rep-section"><h4>核心指标</h4><div class="rep-kpis">';
    var cards = [
      ['累计生成订单数', k.generatedOrders, '单', ''],
      ['累计完成订单数', k.completedOrders, '单', 'ok'],
      ['订单完成率', fmt(k.completionRatePct, 2), '%', 'ok'],
      ['待分配 / 执行中 / 未完成', k.pendingOrders + ' / ' + k.executingOrders + ' / ' + k.incompleteOrders, '单', ''],
      ['平均订单完成时间', fmt(k.avgCompletionTimeSec, 2), 's', ''],
      ['P95 订单完成时间', fmt(k.p95CompletionTimeSec, 2), 's', ''],
      ['最长未完成订单等待', fmt(k.maxIncompleteWaitSec, 2), 's', ''],
      ['近 60 秒吞吐量', k.throughputLast60s, '单', ''],
      ['机器人累计移动距离', k.totalRobotMoves, '格', ''],
      ['机器人累计等待时间', fmt(k.totalRobotWaitTimeSec, 2), 's', ''],
      ['机器人平均电量', fmt(k.avgBatteryPct, 2), '%', ''],
      ['充电次数 / 重新分配订单', k.chargeCount + ' / ' + k.reassignedOrders, '次', ''],
      ['碰撞次数', k.collisions, '', k.collisions === 0 ? 'ok' : 'bad'],
      ['非法移动次数', k.illegalMoves, '', k.illegalMoves === 0 ? 'ok' : 'bad'],
      ['电量耗尽次数', k.batteryDepletions, '', k.batteryDepletions === 0 ? 'ok' : 'bad'],
      ['结束状态 空闲/工作/等待/充电/故障', k.idleRobots + ' / ' + k.workingRobots + ' / ' + k.waitingRobots + ' / ' + k.chargingRobots + ' / ' + k.faultedRobots, '', '']
    ];
    for (var i = 0; i < cards.length; i++) {
      h += '<div class="rep-kpi ' + cards[i][3] + '"><div class="l">' + cards[i][0] + '</div><div class="v">' + cards[i][1] + ' <small>' + cards[i][2] + '</small></div></div>';
    }
    h += '</div>';
    h += '<div class="rep-note">校验结论：碰撞次数 ' + (k.collisions === 0 ? '<span class="rep-ok">0（通过）</span>' : '<span class="rep-bad">' + k.collisions + '</span>') +
      ' · 非法移动 ' + (k.illegalMoves === 0 ? '<span class="rep-ok">0（通过）</span>' : '<span class="rep-bad">' + k.illegalMoves + '</span>') +
      ' · 电量耗尽 ' + (k.batteryDepletions === 0 ? '<span class="rep-ok">0（通过）</span>' : '<span class="rep-bad">' + k.batteryDepletions + '</span>') +
      ' · 时间步 ' + sum.meta.steps + '（' + fmt(sum.meta.durationSec, 2) + ' s）</div>';
    h += '</div>';

    h += '<div class="rep-section"><h4>机器人统计（共 50 台）</h4><div style="max-height:260px;overflow:auto"><table class="rep-table"><thead><tr><th>编号</th><th>状态</th><th class="num">电量 %</th><th class="num">移动距离（格）</th><th class="num">等待时间 s</th><th class="num">完成订单</th><th class="num">充电次数</th><th>最终位置</th></tr></thead><tbody>';
    for (i = 0; i < sum.robots.length; i++) {
      var r = sum.robots[i];
      h += '<tr><td>' + r.id + '</td><td>' + (r.faulted ? '故障/停用' : (NS.CONST.STATE_NAME[NS.CONST.STATE_CODE[r.mode] || 0] || r.mode)) + '</td><td class="num">' + fmt(r.battery, 2) + '</td><td class="num">' + r.moves + '</td><td class="num">' + fmt(r.waitTime, 2) + '</td><td class="num">' + r.ordersDone + '</td><td class="num">' + r.chargeCount + '</td><td>(' + r.x + ', ' + r.y + ')</td></tr>';
    }
    h += '</tbody></table></div></div>';

    h += '<div class="rep-section"><h4>未完成订单（' + sum.uncompletedOrders.length + ' 单）</h4><div style="max-height:160px;overflow:auto"><table class="rep-table"><thead><tr><th>订单</th><th>状态</th><th>执行机器人</th><th>货架</th><th>出货口</th><th class="num">生成时间 s</th><th class="num">已等待 s</th></tr></thead><tbody>';
    for (i = 0; i < Math.min(200, sum.uncompletedOrders.length); i++) {
      var u = sum.uncompletedOrders[i];
      h += '<tr><td>' + u.id + '</td><td>' + (u.status === 'pending' ? '待分配' : (u.picked ? '运输中' : '前往取货')) + '</td><td>' + (u.robotId || '—') + '</td><td>' + u.shelf + '</td><td>' + u.port + '</td><td class="num">' + fmt(u.createdAt, 2) + '</td><td class="num">' + fmt(u.waitTime, 2) + '</td></tr>';
    }
    h += '</tbody></table></div></div>';
    $('reportBody').innerHTML = h;
    $('reportModal').classList.remove('hidden');
  };

  App.prototype.download = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { if (a.parentNode) document.body.removeChild(a); URL.revokeObjectURL(url); }, 60000);
  };

  App.prototype.exportFull = function () {
    var rec = NS.Exporter.buildFullRecord(this.engine);
    this.download('warehouse-full-record.json', JSON.stringify(rec), 'application/json;charset=utf-8');
    this.toast('已导出完整记录 JSON（报告 + 订单 + 逐时间步轨迹）');
  };
  App.prototype.exportSummaryJSON = function () {
    var rep = NS.Exporter.buildReport(this.engine);
    this.download('warehouse-report.json', JSON.stringify(rep, null, 2), 'application/json;charset=utf-8');
    this.toast('已导出统计报告 JSON');
  };
  App.prototype.exportOrdersCSV = function () {
    var csv = NS.Exporter.ordersToCSV(NS.Exporter.buildOrders(this.engine));
    this.download('warehouse-orders.csv', '\ufeff' + csv, 'text/csv;charset=utf-8');
    this.toast('已导出订单记录 CSV（' + this.engine.orders.length + ' 行）');
  };
  App.prototype.exportTraceCSV = function () {
    var csv = NS.Exporter.traceToCSV(this.engine.trace, this.engine.robots);
    this.download('warehouse-trace.csv', csv, 'text/csv;charset=utf-8');
    this.toast('已导出逐时间步轨迹 CSV（' + this.engine.trace.length + ' 步 × 50 台）');
  };
  App.prototype.exportEventsCSV = function () {
    var csv = NS.Exporter.eventsToCSV(this.engine.events);
    this.download('warehouse-events.csv', '\ufeff' + csv, 'text/csv;charset=utf-8');
    this.toast('已导出事件日志 CSV（' + this.engine.events.length + ' 条）');
  };

  window.addEventListener('DOMContentLoaded', function () {
    try {
      root.__app = new App();
    } catch (err) {
      root.__appError = (err && err.stack) || String(err);
      var t = document.getElementById('toast');
      if (t) { t.textContent = '初始化错误：' + err.message; t.classList.add('show'); }
      if (root.console) console.error(err);
    }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);