/* ============================================================
 * grid.js —— 仓库地图定义（60 x 30 网格）
 *  - 200 个货架：Y = 4,9,14,19,24 五行；每行 5 组（X = 5~12,15~22,25~32,35~42,45~52）
 *    按从上到下、从左到右编号 S001~S200
 *  - 50 台机器人初始位置 (5,1) ~ (54,1)
 *  - 6 个出货口：(58,4),(58,8),(58,12),(58,16),(58,20),(58,24)
 *  - 10 个充电站：Y=28，X=4,10,16,22,28,34,40,46,52,58
 *  - 中央通道封闭区域：X=24~35，Y=11~12
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};

  var COLS = 60, ROWS = 30, CELLS = COLS * ROWS;
  var INF = 30000;

  function cellIndex(x, y) { return y * COLS + x; }
  function cellX(c) { return c % COLS; }
  function cellY(c) { return (c / COLS) | 0; }

  // ---- 货架 ----
  var shelves = [];            // [{idx, id, x, y, cell, adj:[cell,...]}]
  var shelfAt = new Int16Array(CELLS).fill(-1); // cell -> shelf idx
  var rowYs = [4, 9, 14, 19, 24];
  var blockStarts = [5, 15, 25, 35, 45];
  for (var r = 0; r < 5; r++) {
    for (var b = 0; b < 5; b++) {
      for (var o = 0; o < 8; o++) {
        var x = blockStarts[b] + o, y = rowYs[r];
        var idx = r * 40 + b * 8 + o;
        var id = 'S' + String(idx + 1).padStart(3, '0');
        shelves.push({ idx: idx, id: id, x: x, y: y, cell: cellIndex(x, y), adj: null });
        shelfAt[cellIndex(x, y)] = idx;
      }
    }
  }
  // 货架相邻可通行格（上下左右）
  var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (var si = 0; si < shelves.length; si++) {
    var s = shelves[si], adj = [];
    for (var d = 0; d < 4; d++) {
      var ax = s.x + DIRS[d][0], ay = s.y + DIRS[d][1];
      if (ax < 0 || ax >= COLS || ay < 0 || ay >= ROWS) continue;
      if (shelfAt[cellIndex(ax, ay)] >= 0) continue;
      adj.push(cellIndex(ax, ay));
    }
    s.adj = adj;
  }

  // ---- 出货口 ----
  var ports = [];
  var portYs = [4, 8, 12, 16, 20, 24];
  for (var p = 0; p < 6; p++) {
    ports.push({ idx: p, id: 'P' + (p + 1), name: '出货口 ' + (p + 1), x: 58, y: portYs[p], cell: cellIndex(58, portYs[p]) });
  }
  var portAt = new Int16Array(CELLS).fill(-1);
  for (p = 0; p < 6; p++) portAt[ports[p].cell] = p;

  // ---- 充电站 ----
  var chargers = [];
  var chargerXs = [4, 10, 16, 22, 28, 34, 40, 46, 52, 58];
  for (var c = 0; c < 10; c++) {
    chargers.push({ idx: c, id: 'C' + (c + 1), x: chargerXs[c], y: 28, cell: cellIndex(chargerXs[c], 28) });
  }
  var chargerAt = new Int16Array(CELLS).fill(-1);
  for (c = 0; c < 10; c++) chargerAt[chargers[c].cell] = c;

  // ---- 初始机器人位置 ----
  var robotStarts = [];
  for (var i = 0; i < 50; i++) {
    var rx = 5 + i, ry = 1;
    robotStarts.push({ idx: i, id: 'R' + String(i + 1).padStart(2, '0'), x: rx, y: ry, cell: cellIndex(rx, ry) });
  }

  // ---- 中央通道封闭区域 ----
  var closureActive = new Uint8Array(CELLS); // 静态标记哪些格属于封闭区域定义
  for (var cy = 11; cy <= 12; cy++) for (var cx = 24; cx <= 35; cx++) closureActive[cellIndex(cx, cy)] = 1;

  // ---- 四邻域表（仅边界内的格子；货架/封闭/障碍由运行时 passable 判定）----
  var neighbors = new Array(CELLS);
  for (var cc = 0; cc < CELLS; cc++) {
    var x0 = cellX(cc), y0 = cellY(cc), arr = [];
    if (y0 > 0 && shelfAt[cc - COLS] < 0) arr.push(cc - COLS);
    if (x0 < COLS - 1 && shelfAt[cc + 1] < 0) arr.push(cc + 1);
    if (y0 < ROWS - 1 && shelfAt[cc + COLS] < 0) arr.push(cc + COLS);
    if (x0 > 0 && shelfAt[cc - 1] < 0) arr.push(cc - 1);
    neighbors[cc] = arr;
  }

  // ---- 停车/待命格：最底行 y=29 与最右列 x=59 ----
  var parkCells = [];
  for (var px = 0; px < COLS; px++) parkCells.push(cellIndex(px, ROWS - 1));
  for (var py = 0; py < ROWS; py++) parkCells.push(cellIndex(COLS - 1, py));
  var isParkCell = new Uint8Array(CELLS);
  for (i = 0; i < parkCells.length; i++) isParkCell[parkCells[i]] = 1;

  NS.GRID = {
    COLS: COLS, ROWS: ROWS, CELLS: CELLS, INF: INF,
    cellIndex: cellIndex, cellX: cellX, cellY: cellY,
    shelves: shelves, shelfAt: shelfAt,
    ports: ports, portAt: portAt,
    chargers: chargers, chargerAt: chargerAt,
    robotStarts: robotStarts,
    closureMask: closureActive,
    neighbors: neighbors,
    parkCells: parkCells, isParkCell: isParkCell,
    DIRS: DIRS
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);