/* ============================================================
 * renderer.js —— Canvas 2D 地图渲染器（屏幕空间绘制，支持缩放/拖动）
 *  - 深色工业科技风：网格、货架、道路、出货口、充电站、封闭区、障碍物
 *  - 机器人：按状态着色、朝向箭头、载货标识、电量条、ID 标签
 *  - 可选叠加：规划路径、网格、交通拥堵热力图、选中高亮
 *  - 平滑动画：按时间步内进度 alpha 在上一格与当前格之间插值
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};
  var G = NS.GRID, PATH = NS.PATH;
  var COLS = G.COLS, ROWS = G.ROWS, CELLS = G.CELLS;

  var STATE_COLOR = {
    idle: '#64748b', toPick: '#22d3ee', picking: '#38bdf8', carrying: '#a3e635',
    unloading: '#f59e0b', toCharger: '#c084fc', charging: '#a855f7', waiting: '#fb7185', faulted: '#ef4444'
  };

  function Renderer(canvas, engine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.engine = engine;
    this.cam = { x: 0, y: 0, scale: 22 };
    this.dpr = window.devicePixelRatio || 1;
    this.showPaths = true;
    this.showGrid = true;
    this.showHeat = false;
    this.selectedIdx = -1;
    this.hoverIdx = -1;
    this.fitted = false;
    this.userInteracted = false;
    this.cw = 0; this.ch = 0;
    this.resize();
  }

  Renderer.prototype.setEngine = function (engine) {
    this.engine = engine;
    this.selectedIdx = -1;
  };

  Renderer.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.cw = Math.max(100, rect.width);
    this.ch = Math.max(100, rect.height);
    this.canvas.width = Math.round(this.cw * this.dpr);
    this.canvas.height = Math.round(this.ch * this.dpr);
    if (!this.fitted || !this.userInteracted) { this.fit(); this.fitted = true; }
  };

  Renderer.prototype.fit = function () {
    var pad = 26;
    var s = Math.min((this.cw - pad * 2) / COLS, (this.ch - pad * 2 - 16) / ROWS);
    s = Math.max(8, Math.min(64, s));
    this.cam.scale = s;
    this.cam.x = (this.cw - COLS * s) / 2;
    this.cam.y = (this.ch - ROWS * s) / 2 + 6;
  };

  Renderer.prototype.zoomAt = function (px, py, factor) {
    this.userInteracted = true;
    var cam = this.cam;
    var ns = Math.max(9, Math.min(72, cam.scale * factor));
    var wx = (px - cam.x) / cam.scale, wy = (py - cam.y) / cam.scale;
    cam.scale = ns;
    cam.x = px - wx * ns;
    cam.y = py - wy * ns;
  };

  Renderer.prototype.panBy = function (dx, dy) {
    this.userInteracted = true;
    this.cam.x += dx; this.cam.y += dy;
  };

  /** 屏幕坐标 → 网格坐标 */
  Renderer.prototype.screenToCell = function (px, py) {
    var wx = Math.floor((px - this.cam.x) / this.cam.scale);
    var wy = Math.floor((py - this.cam.y) / this.cam.scale);
    if (wx < 0 || wx >= COLS || wy < 0 || wy >= ROWS) return null;
    return { x: wx, y: wy, cell: wy * COLS + wx };
  };

  /** 屏幕坐标 → 最近的机器人（用于点选，容差 0.7 格） */
  Renderer.prototype.pickRobot = function (px, py, alpha) {
    var cam = this.cam, best = -1, bestD = 0.75 * 0.75;
    var robots = this.engine.robots;
    for (var i = 0; i < robots.length; i++) {
      var r = robots[i];
      var rx = r.prevX + (r.x - r.prevX) * alpha;
      var ry = r.prevY + (r.y - r.prevY) * alpha;
      var sx = cam.x + (rx + 0.5) * cam.scale, sy = cam.y + (ry + 0.5) * cam.scale;
      var d = ((px - sx) * (px - sx) + (py - sy) * (py - sy)) / (cam.scale * cam.scale);
      if (d <= bestD) { bestD = d; best = i; }
    }
    return best;
  };

  Renderer.prototype.draw = function (alpha) {
    var ctx = this.ctx, cam = this.cam, eng = this.engine, S = cam.scale;
    var cw = this.cw, ch = this.ch;
    var self = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    function X(wx) { return cam.x + wx * S; }
    function Y(wy) { return cam.y + wy * S; }

    // ---- 地图底板 ----
    var mapX = X(0), mapY = Y(0), mapW = COLS * S, mapH = ROWS * S;
    ctx.save();
    this.roundRect(mapX - 4, mapY - 4, mapW + 8, mapH + 8, 6);
    var bg = ctx.createLinearGradient(mapX, mapY, mapX, mapY + mapH);
    bg.addColorStop(0, '#0b1728');
    bg.addColorStop(1, '#081120');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 114, 178, .55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // 可见范围
    var vx0 = Math.max(0, Math.floor(-cam.x / S) - 1), vx1 = Math.min(COLS - 1, Math.ceil((cw - cam.x) / S) + 1);
    var vy0 = Math.max(0, Math.floor(-cam.y / S) - 1), vy1 = Math.min(ROWS - 1, Math.ceil((ch - cam.y) / S) + 1);

    // ---- 道路 / 地面底色（走廊稍亮，形成通道感） ----
    for (var y = vy0; y <= vy1; y++) {
      for (var x = vx0; x <= vx1; x++) {
        var c = y * COLS + x;
        if (G.shelfAt[c] >= 0) continue;
        var shade = ((x + y) & 1) ? 'rgba(255,255,255,0.012)' : 'rgba(255,255,255,0.028)';
        ctx.fillStyle = shade;
        ctx.fillRect(X(x), Y(y), S + 0.5, S + 0.5);
      }
    }

    // ---- 网格线 ----
    if (this.showGrid && S >= 9) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(70, 120, 180, 0.10)';
      ctx.beginPath();
      for (x = vx0; x <= vx1 + 1; x++) { ctx.moveTo(X(x) + 0.5, Y(vy0)); ctx.lineTo(X(x) + 0.5, Y(vy1 + 1)); }
      for (y = vy0; y <= vy1 + 1; y++) { ctx.moveTo(X(vx0), Y(y) + 0.5); ctx.lineTo(X(vx1 + 1), Y(y) + 0.5); }
      ctx.stroke();
    }

    // ---- 热力图 ----
    if (this.showHeat) {
      var heat = eng.heat, maxH = 1;
      for (var h = 0; h < CELLS; h++) if (heat[h] > maxH) maxH = heat[h];
      for (y = vy0; y <= vy1; y++) {
        for (x = vx0; x <= vx1; x++) {
          c = y * COLS + x;
          var v = heat[c] / maxH;
          if (v < 0.06) continue;
          var hue = 220 - 220 * Math.min(1, v * 1.25); // 蓝→绿→黄→红
          ctx.fillStyle = 'hsla(' + hue + ', 95%, 55%, ' + (0.12 + v * 0.55).toFixed(3) + ')';
          ctx.fillRect(X(x), Y(y), S + 0.5, S + 0.5);
        }
      }
    }

    // ---- 货架 ----
    for (var si = 0; si < G.shelves.length; si++) {
      var sh = G.shelves[si];
      if (sh.x < vx0 || sh.x > vx1 || sh.y < vy0 || sh.y > vy1) continue;
      var sx = X(sh.x), sy = Y(sh.y);
      ctx.fillStyle = '#16304f';
      ctx.fillRect(sx + 1.2, sy + 1.2, S - 2.4, S - 2.4);
      ctx.strokeStyle = '#3b7bc0';
      ctx.lineWidth = Math.max(1, S * 0.045);
      ctx.strokeRect(sx + 1.8, sy + 1.8, S - 3.6, S - 3.6);
      // 货架格栅纹理
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + 3, sy + S * 0.36); ctx.lineTo(sx + S - 3, sy + S * 0.36);
      ctx.moveTo(sx + 3, sy + S * 0.64); ctx.lineTo(sx + S - 3, sy + S * 0.64);
      ctx.stroke();
      if (S >= 25) {
        ctx.fillStyle = 'rgba(191, 229, 255, 0.85)';
        ctx.font = '600 ' + Math.max(8, Math.round(S * 0.28)) + 'px "DIN Alternate", "Segoe UI", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(sh.id, sx + S / 2, sy + S / 2 + 0.5);
      }
    }

    // ---- 充电站 ----
    for (var ci = 0; ci < G.chargers.length; ci++) {
      var chg = G.chargers[ci];
      if (chg.x < vx0 || chg.x > vx1 || chg.y < vy0 || chg.y > vy1) continue;
      var cx = X(chg.x), cy = Y(chg.y);
      var occupied = eng.chargerReserved[ci] >= 0;
      ctx.fillStyle = occupied ? 'rgba(168, 85, 247, 0.30)' : 'rgba(139, 92, 246, 0.16)';
      ctx.fillRect(cx + 1, cy + 1, S - 2, S - 2);
      ctx.strokeStyle = occupied ? '#c084fc' : 'rgba(167, 139, 250, 0.75)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(cx + 1.5, cy + 1.5, S - 3, S - 3);
      // 闪电图标
      ctx.fillStyle = occupied ? '#f0abfc' : '#a78bfa';
      ctx.beginPath();
      ctx.moveTo(cx + S * 0.58, cy + S * 0.16);
      ctx.lineTo(cx + S * 0.34, cy + S * 0.54);
      ctx.lineTo(cx + S * 0.52, cy + S * 0.54);
      ctx.lineTo(cx + S * 0.42, cy + S * 0.86);
      ctx.lineTo(cx + S * 0.68, cy + S * 0.44);
      ctx.lineTo(cx + S * 0.50, cy + S * 0.44);
      ctx.closePath();
      ctx.fill();
      if (S >= 20) {
        ctx.fillStyle = 'rgba(216, 180, 254, 0.9)';
        ctx.font = '600 ' + Math.max(8, Math.round(S * 0.26)) + 'px "Segoe UI", monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(chg.id, cx + 3, cy + 2);
      }
    }

    // ---- 出货口 ----
    for (var pi = 0; pi < G.ports.length; pi++) {
      var port = G.ports[pi];
      if (port.x < vx0 || port.x > vx1 || port.y < vy0 || port.y > vy1) continue;
      var px = X(port.x), py = Y(port.y);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.20)';
      ctx.fillRect(px + 1, py + 1, S - 2, S - 2);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(px + 1.5, py + 1.5, S - 3, S - 3);
      // 出货箭头
      ctx.fillStyle = '#fcd34d';
      ctx.beginPath();
      ctx.moveTo(px + S * 0.26, py + S * 0.42);
      ctx.lineTo(px + S * 0.52, py + S * 0.42);
      ctx.lineTo(px + S * 0.52, py + S * 0.26);
      ctx.lineTo(px + S * 0.78, py + S * 0.5);
      ctx.lineTo(px + S * 0.52, py + S * 0.74);
      ctx.lineTo(px + S * 0.52, py + S * 0.58);
      ctx.lineTo(px + S * 0.26, py + S * 0.58);
      ctx.closePath();
      ctx.fill();
      if (S >= 16) {
        ctx.fillStyle = '#ffe4a3';
        ctx.font = '700 ' + Math.max(8, Math.round(S * 0.27)) + 'px "Segoe UI", monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(port.id, px + 2, py + 2);
      }
      // 在途订单数徽标
      var q = eng.portEnRoute[pi];
      if (q > 0 && S >= 14) {
        var bx = px + S - 1, by = py + 1;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(6, S * 0.24), 0, Math.PI * 2);
        ctx.fillStyle = q >= 6 ? '#dc2626' : (q >= 3 ? '#d97706' : '#0e7490');
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '700 ' + Math.max(8, Math.round(S * 0.25)) + 'px "Segoe UI", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(q), bx, by + 0.5);
      }
    }

    // ---- 中央通道封闭区域 ----
    if (eng.closureActive) {
      var rx0 = X(24), ry0 = Y(11), rw = 12 * S, rh = 2 * S;
      ctx.save();
      ctx.beginPath(); ctx.rect(rx0, ry0, rw, rh); ctx.clip();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.20)';
      ctx.fillRect(rx0, ry0, rw, rh);
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.55)';
      ctx.lineWidth = Math.max(2, S * 0.12);
      ctx.beginPath();
      for (var k = -rh; k < rw + rh; k += Math.max(8, S * 0.55)) {
        ctx.moveTo(rx0 + k, ry0 + rh); ctx.lineTo(rx0 + k + rh, ry0);
      }
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(rx0, ry0, rw, rh);
      ctx.setLineDash([]);
      if (S >= 12) {
        ctx.fillStyle = '#fecaca';
        ctx.font = '700 ' + Math.max(10, Math.round(S * 0.42)) + 'px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⚠ 中央通道封闭区  X=24~35, Y=11~12', rx0 + rw / 2, ry0 + rh / 2);
      }
    }

    // ---- 自由实验模式障碍物 ----
    for (y = vy0; y <= vy1; y++) {
      for (x = vx0; x <= vx1; x++) {
        c = y * COLS + x;
        if (!eng.obstacles[c]) continue;
        var ox = X(x), oy = Y(y);
        ctx.fillStyle = '#3b1d24';
        ctx.fillRect(ox + 1, oy + 1, S - 2, S - 2);
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(ox + 1.5, oy + 1.5, S - 3, S - 3);
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.65)';
        ctx.beginPath();
        ctx.moveTo(ox + 4, oy + 4); ctx.lineTo(ox + S - 4, oy + S - 4);
        ctx.moveTo(ox + S - 4, oy + 4); ctx.lineTo(ox + 4, oy + S - 4);
        ctx.stroke();
      }
    }

    // ---- 规划路径 ----
    if (this.showPaths) {
      var robots = eng.robots;
      for (var ri = 0; ri < robots.length; ri++) {
        var rb = robots[ri];
        if (rb === undefined) continue;
        if (!(rb.mode === 'toPick' || rb.mode === 'carrying' || rb.mode === 'toCharger' || rb.mode === 'toPark')) continue;
        if (!rb.field || rb.noPath) continue;
        if (ri !== this.selectedIdx && S < 11) continue;
        var pathCells = PATH.extractPath(rb.field, rb.cell, rb.insideClosure ? eng.blockedIC : eng.blockedNormal);
        if (pathCells.length < 2) continue;
        var isSel = ri === this.selectedIdx;
        ctx.beginPath();
        for (var q2 = 0; q2 < pathCells.length; q2++) {
          var pc = pathCells[q2];
          var ppx = X((pc % COLS) + 0.5), ppy = Y(((pc / COLS) | 0) + 0.5);
          if (q2 === 0) ctx.moveTo(ppx, ppy); else ctx.lineTo(ppx, ppy);
        }
        if (isSel) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.lineWidth = 2.4;
          ctx.setLineDash([6, 4]);
        } else {
          ctx.strokeStyle = 'rgba(34, 211, 238, ' + (rb.mode === 'carrying' ? 0.34 : 0.20) + ')';
          ctx.lineWidth = 1.4;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // ---- 机器人 ----
    var robots2 = eng.robots;
    for (var i2 = 0; i2 < robots2.length; i2++) {
      var r = robots2[i2];
      var ax = r.prevX + (r.x - r.prevX) * alpha;
      var ay = r.prevY + (r.y - r.prevY) * alpha;
      if (ax < vx0 - 1 || ax > vx1 + 1 || ay < vy0 - 1 || ay > vy1 + 1) continue;
      var gx = X(ax + 0.5), gy = Y(ay + 0.5);
      var color = STATE_COLOR[r.logState] || '#94a3b8';
      var size = S * 0.64;
      if (i2 === this.selectedIdx) size = S * 0.72;

      // 光晕
      if (r.logState === 'faulted' || r.logState === 'charging' || r.logState === 'picking' || r.logState === 'unloading') {
        ctx.beginPath();
        ctx.arc(gx, gy, S * 0.52, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(color, 0.18);
        ctx.fill();
      }

      // 选中环
      if (i2 === this.selectedIdx) {
        ctx.beginPath();
        ctx.arc(gx, gy, S * 0.60, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(gx, gy, S * 0.68, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (i2 === this.hoverIdx) {
        ctx.beginPath();
        ctx.arc(gx, gy, S * 0.58, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // 机身
      this.roundRect(gx - size / 2, gy - size / 2, size, size, size * 0.22);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // 高光
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      this.roundRect(gx - size / 2 + 1.5, gy - size / 2 + 1.5, size - 3, (size - 3) * 0.34, size * 0.14);
      ctx.fill();

      // 朝向箭头
      var dx = r.dirX, dy = r.dirY;
      if (dx === 0 && dy === 0) { dx = 0; dy = 1; }
      var nx = dx, ny = dy, tx = -dy, ty = dx;
      ctx.beginPath();
      var tip = size * 0.52, base = size * 0.10, half = size * 0.20;
      ctx.moveTo(gx + nx * tip, gy + ny * tip);
      ctx.lineTo(gx + nx * base + tx * half, gy + ny * base + ty * half);
      ctx.lineTo(gx + nx * base - tx * half, gy + ny * base - ty * half);
      ctx.closePath();
      ctx.fillStyle = 'rgba(6, 12, 22, 0.82)';
      ctx.fill();

      // 载货标识（右上角小货箱）
      if (r.orderIdx >= 0 && (r.mode === 'carrying' || r.mode === 'unloading' || r.mode === 'picking' || r.mode === 'toPick')) {
        var o = eng.orders[r.orderIdx];
        if (o && o.picked) {
          var bx2 = gx + size * 0.34, by2 = gy - size * 0.46;
          ctx.fillStyle = '#fde68a';
          ctx.fillRect(bx2 - 3.5, by2 - 3.5, 7, 7);
          ctx.strokeStyle = '#92400e';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx2 - 3.5, by2 - 3.5, 7, 7);
          ctx.beginPath(); ctx.moveTo(bx2 - 3.5, by2); ctx.lineTo(bx2 + 3.5, by2); ctx.moveTo(bx2, by2 - 3.5); ctx.lineTo(bx2, by2 + 3.5); ctx.stroke();
        }
      }
      // 故障标识
      if (r.logState === 'faulted') {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2.2;
        var fs = size * 0.26;
        ctx.beginPath();
        ctx.moveTo(gx - fs, gy - fs); ctx.lineTo(gx + fs, gy + fs);
        ctx.moveTo(gx + fs, gy - fs); ctx.lineTo(gx - fs, gy + fs);
        ctx.stroke();
      }
      // 充电标识
      if (r.logState === 'charging' && S >= 14) {
        ctx.fillStyle = '#fff';
        ctx.font = '700 ' + Math.max(8, Math.round(S * 0.30)) + 'px sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⚡', gx, gy + 0.5);
      }

      // 电量条
      if (S >= 15) {
        var bw = S * 0.56, bh = Math.max(2.4, S * 0.085);
        var bxx = gx - bw / 2, byy = gy + size / 2 + Math.max(1.5, S * 0.06);
        ctx.fillStyle = 'rgba(8, 14, 24, 0.85)';
        ctx.fillRect(bxx, byy, bw, bh);
        var pct = Math.max(0, Math.min(1, r.battery / 100));
        ctx.fillStyle = r.battery > 45 ? '#34d399' : (r.battery > 20 ? '#fbbf24' : '#f87171');
        ctx.fillRect(bxx, byy, bw * pct, bh);
      }

      // ID 标签
      if (S >= 22 || i2 === this.selectedIdx) {
        ctx.fillStyle = i2 === this.selectedIdx ? '#ffffff' : 'rgba(226, 242, 255, 0.92)';
        ctx.font = (i2 === this.selectedIdx ? '700 ' : '600 ') + Math.max(8, Math.round(S * 0.28)) + 'px "DIN Alternate", "Segoe UI", monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillText(r.id, gx, gy - size / 2 - 1.5);
      }
    }

    // ---- 坐标刻度（边缘） ----
    if (S >= 16) {
      ctx.fillStyle = 'rgba(120, 150, 190, 0.6)';
      ctx.font = '9px "Segoe UI", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (x = Math.max(0, Math.floor(vx0 / 10) * 10); x <= vx1; x += 10) ctx.fillText(String(x), X(x + 0.5), mapY + mapH + 3);
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      for (y = Math.max(0, Math.floor(vy0 / 5) * 5); y <= vy1; y += 5) ctx.fillText(String(y), mapX - 4, Y(y + 0.5));
    }
  };

  Renderer.prototype.roundRect = function (x, y, w, h, r) {
    var ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  function hexToRgba(hex, a) {
    var h = hex.replace('#', '');
    var r = parseInt(h.substring(0, 2), 16), g = parseInt(h.substring(2, 4), 16), b = parseInt(h.substring(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  NS.Renderer = Renderer;
  NS.STATE_COLOR = STATE_COLOR;
})(typeof globalThis !== 'undefined' ? globalThis : this);