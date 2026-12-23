/* ============================================================
 * charts.js —— 实时趋势图（订单吞吐量 / 订单积压量 / 机器人利用率）
 *  Canvas 2D 轻量折线面积图，数据全部来自引擎每秒采样（engine.timeline）
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};

  function Chart(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = window.devicePixelRatio || 1;
    this.resize();
  }

  Chart.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(100, rect.width || 460);
    this.h = Math.max(40, rect.height || 78);
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  };

  /**
   * opts = { title, unit, color, fillTop, fillBottom, xMax, yMax, yMin, currentLabel, series: [{t, v}] }
   */
  Chart.prototype.draw = function (opts) {
    var ctx = this.ctx, w = this.w, h = this.h;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var padL = 8, padR = 10, padT = 18, padB = 8;
    var plotW = w - padL - padR, plotH = h - padT - padB;
    var xMax = opts.xMax || 300;

    // 标题
    ctx.fillStyle = '#9fb3cc';
    ctx.font = '600 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(opts.title, padL, 3);
    ctx.textAlign = 'right';
    ctx.fillStyle = opts.color;
    ctx.font = '700 11px "DIN Alternate", "Segoe UI", sans-serif';
    ctx.fillText(opts.currentLabel || '', w - padR, 3);

    // 计算 y 范围
    var data = opts.series || [];
    var maxV = 0;
    for (var i = 0; i < data.length; i++) if (data[i].v > maxV) maxV = data[i].v;
    var yMax = opts.yMax !== undefined ? opts.yMax : Math.max(1, niceCeil(maxV * 1.15));
    if (opts.yMin !== undefined) yMax = Math.max(yMax, opts.yMin);
    if (yMax <= 0) yMax = 1;

    // 网格线
    ctx.strokeStyle = 'rgba(70, 110, 160, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var g = 0; g <= 2; g++) {
      var gy = padT + plotH * g / 2;
      ctx.moveTo(padL, gy + 0.5); ctx.lineTo(w - padR, gy + 0.5);
    }
    ctx.stroke();

    // y 轴刻度
    ctx.fillStyle = 'rgba(120, 150, 190, 0.75)';
    ctx.font = '9px "Segoe UI", monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(String(yMax), padL + 2, padT + 8);
    ctx.textBaseline = 'top';
    ctx.fillText('0', padL + 2, padT + plotH - 9);
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('t=0', padL + 30, h - 1);
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('t=' + xMax + 's', w - padR, h - 1);

    if (data.length < 2) return;

    function px(t) { return padL + Math.max(0, Math.min(1, t / xMax)) * plotW; }
    function py(v) { return padT + plotH - Math.max(0, Math.min(1, v / yMax)) * plotH; }

    // 面积填充
    var grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, opts.fillTop || 'rgba(34, 211, 238, 0.35)');
    grad.addColorStop(1, opts.fillBottom || 'rgba(34, 211, 238, 0.02)');
    ctx.beginPath();
    ctx.moveTo(px(data[0].t), padT + plotH);
    for (i = 0; i < data.length; i++) ctx.lineTo(px(data[i].t), py(data[i].v));
    ctx.lineTo(px(data[data.length - 1].t), padT + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // 折线
    ctx.beginPath();
    for (i = 0; i < data.length; i++) {
      var x = px(data[i].t), y = py(data[i].v);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = opts.color || '#22d3ee';
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // 末端亮点
    var last = data[data.length - 1];
    ctx.beginPath();
    ctx.arc(px(last.t), py(last.v), 2.6, 0, Math.PI * 2);
    ctx.fillStyle = opts.color || '#22d3ee';
    ctx.fill();
  };

  function niceCeil(v) {
    if (v <= 1) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / p;
    var step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * p;
  }

  NS.Chart = Chart;
})(typeof globalThis !== 'undefined' ? globalThis : this);