/* ============================================================
 * exporter.js —— 统计报告 / 订单记录 / 逐时间步轨迹 / 事件日志 导出
 * 纯函数，浏览器与 Node 通用。输出 JSON 或 CSV 字符串。
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};
  var G = NS.GRID, C = NS.CONST;
  var STATE_NAMES = C.STATE_NAME; // 0..8

  function csvEscape(v) {
    if (v === null || v === undefined) return '';
    var s = String(v);
    if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /** 统计报告（JSON 对象，不含明细轨迹与订单明细） */
  function buildReport(engine) {
    var summary = engine.finalSummary || engine.buildFinalSummary();
    return {
      generatedBy: 'warehouse-robot-sim',
      meta: summary.meta,
      kpis: summary.kpis,
      robots: summary.robots,
      uncompletedOrders: summary.uncompletedOrders,
      timeline: engine.timeline,
      events: engine.events
    };
  }

  /** 完整订单记录数组 */
  function buildOrders(engine) {
    return engine.orders.map(function (o) {
      return {
        id: o.id, seq: o.seq,
        createdAt: o.createdAt,
        shelf: o.shelfId, shelfIdx: o.shelfIdx + 1,
        port: o.portId, portIdx: o.portIdx + 1,
        status: o.status,
        picked: o.picked,
        robotId: o.robotId,
        assignedAt: o.assignedAt,
        pickedAt: o.pickedAt,
        completedAt: o.completedAt,
        flowTimeSec: o.flowTime !== null ? Math.round(o.flowTime * 100) / 100 : null,
        source: o.source
      };
    });
  }

  /** 逐时间步记录（JSON 数组） */
  function buildTrace(engine) {
    return engine.trace.map(function (row) {
      var robots = new Array(50);
      for (var i = 0; i < 50; i++) {
        var d = row.r[i];
        robots[i] = {
          id: engine.robots[i].id,
          x: d[0], y: d[1],
          battery: d[2],
          state: STATE_NAMES[d[3]] || 'unknown',
          stateCode: d[3],
          orderId: d[4] > 0 ? 'O' + String(d[4]).padStart(4, '0') : null
        };
      }
      return { step: row.s, time: row.t, robots: robots };
    });
  }

  /** 完整记录（报告 + 订单 + 轨迹） */
  function buildFullRecord(engine) {
    var rep = buildReport(engine);
    rep.orders = buildOrders(engine);
    rep.trace = buildTrace(engine);
    return rep;
  }

  function ordersToCSV(orders) {
    var head = 'id,createdAt,shelf,port,status,picked,robotId,assignedAt,pickedAt,completedAt,flowTimeSec,source';
    var lines = [head];
    for (var i = 0; i < orders.length; i++) {
      var o = orders[i];
      lines.push([o.id, o.createdAt, o.shelf, o.port, o.status, o.picked, o.robotId, o.assignedAt, o.pickedAt, o.completedAt, o.flowTimeSec, o.source].map(csvEscape).join(','));
    }
    return lines.join('\n');
  }

  function eventsToCSV(events) {
    var lines = ['time,type,alert,message'];
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      lines.push([e.t, e.type, e.alert, e.message].map(csvEscape).join(','));
    }
    return lines.join('\n');
  }

  function traceToCSV(trace, robots) {
    var lines = ['step,time,robot,x,y,battery,state,orderId'];
    for (var s = 0; s < trace.length; s++) {
      var row = trace[s];
      var time = row.t;
      for (var i = 0; i < 50; i++) {
        var d = row.r[i];
        lines.push([row.s, time, robots[i].id, d[0], d[1], d[2], STATE_NAMES[d[3]], d[4] > 0 ? 'O' + String(d[4]).padStart(4, '0') : ''].join(','));
      }
    }
    return lines.join('\n');
  }

  NS.Exporter = {
    buildReport: buildReport,
    buildOrders: buildOrders,
    buildTrace: buildTrace,
    buildFullRecord: buildFullRecord,
    ordersToCSV: ordersToCSV,
    eventsToCSV: eventsToCSV,
    traceToCSV: traceToCSV
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);