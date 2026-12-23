/* ============================================================
 * pathfinding.js —— 网格距离场（BFS）与单源 BFS
 *  - bfsField(goals, blocked)：多源 BFS，返回长度 1800 的距离数组（INF 表示不可达）
 *  - bfsFrom(cell, blocked)：从单一格子出发的 BFS（任务分配时估算机器人到各货架距离）
 *  - 复用队列缓冲区，避免频繁分配内存
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};
  var G = NS.GRID;
  var COLS = G.COLS, ROWS = G.ROWS, CELLS = G.CELLS, INF = G.INF;

  var queue = new Int32Array(CELLS);

  /** 多源 BFS 距离场：goals 为格子下标数组；blocked 为 Uint8Array，1 表示不可通行 */
  function bfsField(goals, blocked) {
    var dist = new Int16Array(CELLS);
    dist.fill(INF);
    var head = 0, tail = 0, i, g;
    for (i = 0; i < goals.length; i++) {
      g = goals[i];
      if (blocked[g]) continue;
      if (dist[g] === INF) { dist[g] = 0; queue[tail++] = g; }
    }
    while (head < tail) {
      var c = queue[head++];
      var nd = dist[c] + 1;
      var x = c % COLS, y = (c / COLS) | 0;
      var n;
      if (y > 0) { n = c - COLS; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
      if (y < ROWS - 1) { n = c + COLS; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
      if (x > 0) { n = c - 1; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
      if (x < COLS - 1) { n = c + 1; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
    }
    return dist;
  }

  /** 单源 BFS：返回从 start 出发到所有格子的距离数组 */
  function bfsFrom(start, blocked) {
    var dist = new Int16Array(CELLS);
    dist.fill(INF);
    if (blocked[start]) return dist;
    var head = 0, tail = 0;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      var c = queue[head++];
      var nd = dist[c] + 1;
      var x = c % COLS, y = (c / COLS) | 0;
      var n;
      if (y > 0) { n = c - COLS; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
      if (y < ROWS - 1) { n = c + COLS; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
      if (x > 0) { n = c - 1; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
      if (x < COLS - 1) { n = c + 1; if (!blocked[n] && dist[n] === INF) { dist[n] = nd; queue[tail++] = n; } }
    }
    return dist;
  }

  /** 沿距离场下降，重建从 start 到某个 0 值目标格的最短路径（返回格子下标数组，含起点与终点） */
  function extractPath(field, start, blocked) {
    if (!field || field[start] >= INF) return [];
    var path = [start];
    var c = start, guard = 0;
    while (field[c] > 0 && guard++ < CELLS) {
      var nb = G.neighbors[c];
      var best = -1, bc = field[c] - 1;
      for (var i = 0; i < nb.length; i++) {
        var n = nb[i];
        if (blocked && blocked[n]) continue;
        if (field[n] === bc) { best = n; break; }
      }
      if (best < 0) break;
      path.push(best);
      c = best;
    }
    return path;
  }

  NS.PATH = { bfsField: bfsField, bfsFrom: bfsFrom, extractPath: extractPath };
})(typeof globalThis !== 'undefined' ? globalThis : this);