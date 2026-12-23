/* ============================================================
 * rng.js —— 伪随机数生成器（LCG）
 * 订单专用 PRNG 严格按照题目给定公式实现，仅用于订单生成。
 * 另提供独立的自由实验模式 PRNG（独立种子），与订单 PRNG 互不影响。
 * 使用经典脚本 + 全局命名空间，浏览器与 Node 均可直接加载。
 * ============================================================ */
(function (root) {
  'use strict';
  var NS = root.WRS = root.WRS || {};

  /**
   * 创建题目规定的订单专用随机数生成器
   * let seed = 20261222;
   * seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
   * return seed / 4294967296;
   */
  function createLCG(seed) {
    var s = seed >>> 0;
    return {
      next: function () {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        return s / 4294967296;
      },
      getState: function () { return s; }
    };
  }

  NS.ORDER_SEED = 20261222;
  NS.FREE_SEED = 20261223;

  NS.createOrderRng = function () { return createLCG(NS.ORDER_SEED); };
  NS.createFreeRng = function () { return createLCG(NS.FREE_SEED); };
  NS.createLCG = createLCG;
})(typeof globalThis !== 'undefined' ? globalThis : this);