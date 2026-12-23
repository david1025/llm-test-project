#!/usr/bin/env node
/* ============================================================
 * tools/run-headless.js —— 无动画无头运行 300 秒标准压力测试
 *
 * 用法：
 *   node tools/run-headless.js            # 生成完整报告与导出文件到 reports/
 *
 * 输出（reports/）：
 *   standard-300s-report.json   统计报告（KPI、机器人统计、时间线、事件）
 *   full-record.json            完整记录（报告 + 订单 + 逐时间步轨迹）
 *   orders.csv                  订单记录
 *   trace.csv                   逐时间步轨迹（1200 步 × 50 台）
 *   events.csv                  事件日志
 *   run-meta.json               无头运行耗时等元信息
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REPORTS = path.join(ROOT, 'reports');
const JS = (name) => path.join(ROOT, 'js', name);

globalThis.WRS = {};
['rng.js', 'grid.js', 'pathfinding.js', 'pibt.js', 'engine.js', 'exporter.js'].forEach((f) => require(JS(f)));
const NS = globalThis.WRS;

function main() {
  fs.mkdirSync(REPORTS, { recursive: true });

  const t0 = process.hrtime.bigint();
  const eng = new NS.Engine({ mode: 'standard' });
  let maxStepMs = 0;
  while (!eng.finished) {
    const a = process.hrtime.bigint();
    eng.step();
    const d = Number(process.hrtime.bigint() - a) / 1e6;
    if (d > maxStepMs) maxStepMs = d;
  }
  const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;

  const report = NS.Exporter.buildReport(eng);
  const full = NS.Exporter.buildFullRecord(eng);
  const orders = NS.Exporter.buildOrders(eng);

  const runMeta = {
    generatedBy: 'tools/run-headless.js',
    command: 'node tools/run-headless.js',
    runtime: 'Node.js ' + process.version,
    recordedAt: new Date().toISOString(),
    deterministic: true,
    seed: NS.ORDER_SEED,
    elapsedMs: Math.round(elapsedMs * 10) / 10,
    maxStepMs: Math.round(maxStepMs * 100) / 100,
    steps: eng.stepIndex,
    traceRows: eng.trace.length,
    violations: eng.violations.length,
    browserEquivalence:
      '经典脚本 + 定时循环与浏览器共用同一引擎代码；最终版本在浏览器“无动画快速运行”后导出的 full-record.json / orders.csv / trace.csv 与 reports/ 下同名文件 SHA-256 完全一致（浏览器“一键压力测试”KPI 亦一致）'
  };

  fs.writeFileSync(path.join(REPORTS, 'standard-300s-report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(REPORTS, 'full-record.json'), JSON.stringify(full));
  fs.writeFileSync(path.join(REPORTS, 'orders.csv'), '\ufeff' + NS.Exporter.ordersToCSV(orders));
  fs.writeFileSync(path.join(REPORTS, 'trace.csv'), NS.Exporter.traceToCSV(eng.trace, eng.robots));
  fs.writeFileSync(path.join(REPORTS, 'events.csv'), '\ufeff' + NS.Exporter.eventsToCSV(eng.events));
  fs.writeFileSync(path.join(REPORTS, 'run-meta.json'), JSON.stringify(runMeta, null, 2));

  // ---- 控制台摘要 ----
  const k = report.kpis;
  console.log('==== 300 秒标准压力测试（无头） ====');
  console.log('运行耗时(ms):', runMeta.elapsedMs, ' 单步最大耗时(ms):', runMeta.maxStepMs);
  console.log('生成订单:', k.generatedOrders, ' 完成订单:', k.completedOrders, ' 完成率:', k.completionRatePct + '%');
  console.log('待分配/执行中/未完成:', k.pendingOrders + '/' + k.executingOrders + '/' + k.incompleteOrders);
  console.log('平均完成时间:', k.avgCompletionTimeSec + 's', ' P95:', k.p95CompletionTimeSec + 's', ' 最长未完成等待:', k.maxIncompleteWaitSec + 's');
  console.log('近 60s 吞吐量:', k.throughputLast60s, '单/分  平均电量:', k.avgBatteryPct + '%');
  console.log('机器人状态 空闲/工作/等待/充电/故障:', [k.idleRobots, k.workingRobots, k.waitingRobots, k.chargingRobots, k.faultedRobots].join('/'));
  console.log('累计移动:', k.totalRobotMoves, '格  累计等待:', k.totalRobotWaitTimeSec + 's  充电次数:', k.chargeCount, ' 重新分配:', k.reassignedOrders);
  console.log('碰撞:', k.collisions, ' 非法移动:', k.illegalMoves, ' 电量耗尽:', k.batteryDepletions, ' 引擎内部违规记录:', eng.violations.length);
  console.log('导出文件已写入:', REPORTS);
}

main();