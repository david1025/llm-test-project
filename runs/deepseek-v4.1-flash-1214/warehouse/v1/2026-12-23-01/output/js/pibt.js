/* ============================================================
 * pibt.js —— 基于 PIBT（Priority Inheritance with Backtracking）的
 *            多机器人单步协同移动求解器
 *
 * 输入当前占用与各机器人的"距目标距离场"，输出每个机器人的下一格。
 * 保证：
 *   1) 任意一步不会有两台机器人进入同一格；
 *   2) 不会发生两台机器人互换位置（swap）；
 *   3) 只会进入 passable 的格子；
 *   4) 不可移动机器人（取货/卸货/充电/故障/无路径）保持原地且不可被推动。
 *
 * 针对仓储场景的改进（抑制队列抖动 / 活锁）：
 *   - 候选格排序为：① 距离场下降的邻居（向前走）→ ② 原地等待 →
 *     ③ 距离场不降的邻居（绕行 / 让位）。只有当"向前走"被占用且无法
 *     推动或等待也不可行（被更高优先级机器人推走）时，才会选择绕行格；
 *   - 对"上一格"施加 0.5 格惩罚，避免两台机器人在窄通道内来回交换；
 *   - 全部平局规则均为确定性哈希，不使用随机数，保证结果可复现。
 *
 * 算法参考：Keisuke Okumura et al., "Priority Inheritance with Backtracking
 * for Iterative Multi-agent Path Finding" (IJCAI 2019)，本文件为独立实现。
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};

  /**
   * env = {
   *   nRobots, nCells,
   *   movers: Uint8Array(nRobots) 是否参与移动决策,
   *   order: number[] 按优先级从高到低排列的机器人下标（仅 movers）,
   *   curCell: Int32Array(nRobots) 当前格子,
   *   prevCell: Int32Array(nRobots) 上一步所在格子,
   *   occNow: Int16Array(nCells) 当前占用（机器人下标或 -1）,
   *   neighbors: Array<number[]> 静态四邻域表,
   *   passable: (robotIdx, cell) => boolean,
   *   fieldOf: (robotIdx) => Int16Array | null
   * }
   * 返回 Int32Array(nRobots)，每个机器人下一步所在格子。
   */
  function resolve(env) {
    var n = env.nRobots, nCells = env.nCells;
    var next = new Int32Array(n);
    next.fill(-1);
    var claimed = new Uint8Array(nCells);
    var blocked = new Uint16Array(nCells);
    var occ = env.occNow;
    var cur = env.curCell;
    var prev = env.prevCell;
    var neighbors = env.neighbors;
    var i;

    // 不可移动的机器人：预占当前格，作为不可推动障碍
    for (i = 0; i < n; i++) {
      if (!env.movers[i]) {
        var cc = cur[i];
        if (cc >= 0) { next[i] = cc; claimed[cc] = 1; }
      }
    }

    // 确定性平局扰动（不使用随机数，保证可复现）
    function tieHash(ri, cell) {
      var h = (Math.imul(cell + 1, 2654435761) ^ Math.imul(ri + 1, 40503)) >>> 0;
      h ^= h >>> 13;
      return (h % 97);
    }

    function tryCandidate(ri, u, c) {
      if (blocked[u] || claimed[u]) return false;
      var j = occ[u];
      if (j === -1) { next[ri] = u; claimed[u] = 1; return true; }
      var nj = next[j];
      if (nj === u) return false;              // 对方决定留在该格，不可推动
      if (nj !== -1) {
        if (nj === c) return false;            // 对方要进入我的当前格 → 交换位置，禁止
        next[ri] = u; claimed[u] = 1; return true;  // 对方将离开 u
      }
      // 对方尚未决策：继承优先级，尝试把它推走
      claimed[u] = 1; next[ri] = u;
      blocked[u]++; blocked[c]++;
      var ok = pibt(j, 1);
      blocked[u]--; blocked[c]--;
      if (ok) return true;
      next[ri] = -1; claimed[u] = 0;
      return false;
    }

    function pibt(ri, depth) {
      if (depth > 64) return false;
      var c = cur[ri];
      var field = env.fieldOf(ri);
      var nb = neighbors[c];
      var pv = prev ? prev[ri] : -1;
      var fc = field ? field[c] : 0;
      var progress = [], others = [];
      var k, u, dv, item;
      for (k = 0; k < nb.length; k++) {
        u = nb[k];
        if (!env.passable(ri, u)) continue;
        dv = field ? (field[u] >= 30000 ? 30000 : field[u]) : 0;
        item = { u: u, s: dv * 1000 + (u === pv ? 500 : 0) + tieHash(ri, u) };
        if (dv < fc) progress.push(item); else others.push(item);
      }
      progress.sort(byScore);
      others.sort(byScore);
      // ① 前进
      for (k = 0; k < progress.length; k++) {
        if (tryCandidate(ri, progress[k].u, c)) return true;
      }
      // ② 原地等待（未被别人预定该格时）
      if (!claimed[c]) { next[ri] = c; claimed[c] = 1; return true; }
      // ③ 绕行 / 让位（距离不降的邻居）
      for (k = 0; k < others.length; k++) {
        if (tryCandidate(ri, others[k].u, c)) return true;
      }
      return false;
    }

    function byScore(a, b) { return a.s - b.s; }

    var ord = env.order;
    for (var oi = 0; oi < ord.length; oi++) {
      var idx = ord[oi];
      if (!env.movers[idx] || next[idx] !== -1) continue;
      if (!pibt(idx, 0)) {
        var c0 = cur[idx];
        next[idx] = c0;
        if (!claimed[c0]) claimed[c0] = 1;
      }
    }
    return next;
  }

  NS.PIBT = { resolve: resolve };
})(typeof globalThis !== 'undefined' ? globalThis : this);