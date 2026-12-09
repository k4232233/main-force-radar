/* ==========================================================================
   config.js — 全局配置、状态与通用工具函数（ES5 兼容）
   ========================================================================== */
(function (global) {
  var Radar = global.Radar = global.Radar || {};

  Radar.CONF = {
    UT: 'b2884a393a59ad64002292a3e90d46a5',
    HOSTS: [
      'https://push2delay.eastmoney.com',
      'https://push2.eastmoney.com'
    ],
    KLINE_HOST: 'https://push2his.eastmoney.com',
    SEARCH_URL: 'https://searchapi.eastmoney.com/api/suggest/get',
    SEARCH_TOKEN: 'D43BF722C8E33BDC906FB84D85E326E8',
    DEF_SECID: '1.600519',
    CHIPS: [
      ['50万', 50e4],
      ['100万', 100e4],
      ['200万', 200e4],
      ['500万', 500e4],
      ['1000万', 1000e4]
    ]
  };

  Radar.state = {
    secid: Radar.CONF.DEF_SECID,
    code: '600519',
    name: '贵州茅台',
    preClose: 0,
    decimal: 2,
    date: '',
    trends: [],
    klines: [],
    ticks: [],
    auction: [],
    seen: {},
    seenN: 0,
    threshold: 50e4,
    paused: false,
    hostIdx: 0,
    totals: null,
    minuteAgg: {},
    lastTrendsAt: 0,
    busy: false,
    loaded: false,
    fromCache: false,
    hover: -1
  };

  Radar.plot = {
    padL: 58, padR: 14, padT: 14, padB: 24,
    plotW: 1, plotH: 1, priceH: 1, volH: 1,
    lo: 0, hi: 0, first: 0, span: 255
  };

  function $(id) { return document.getElementById(id); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /* 时间轴：9:15集合竞价起 → 11:30（0..135），13:01 → 15:00（136..255） */
  function fmtMin(i) {
    var total = (i <= 135 ? 555 + i : 780 + (i - 135));
    return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
  }

  function minuteIdx(t) {
    var h = +t.slice(0, 2), m = +t.slice(3, 5);
    var idx = h < 13 ? ((h - 9) * 60 + (m - 15)) : (135 + (h - 13) * 60 + m);
    if (idx < 0) idx = 0;
    if (idx > 255) idx = 255;
    return idx;
  }

  function fmtMoney(y) {
    if (y == null || isNaN(y)) return '--';
    var a = Math.abs(y);
    if (a >= 1e8) return (y / 1e8).toFixed(2) + '亿';
    if (a >= 1e4) return (y / 1e4).toFixed(1) + '万';
    return y.toFixed(0);
  }

  function cls(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : 'flat'); }
  function sign(v) { return v > 0 ? '+' : ''; }
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function pct(x) { return (x * 100).toFixed(1) + '%'; }

  function marketLabel(secid, code) {
    if (secid && secid.indexOf('1.') === 0) return 'SH';
    if (code) {
      var ch = code.charAt(0);
      if (ch === '8' || ch === '4' || code.indexOf('92') === 0) return 'BJ';
    }
    return 'SZ';
  }

  /* 虚线绘制：IE11 不支持 setLineDash 时提供手动绘制回退 */
  function dashLine(ctx, x1, y1, x2, y2, dash, gap) {
    if (ctx.setLineDash) {
      ctx.setLineDash([dash, gap]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy);
      if (len === 0) return;
      var ux = dx / len, uy = dy / len, d = 0, on = true;
      ctx.beginPath();
      while (d < len) {
        var e = Math.min(d + (on ? dash : gap), len);
        if (on) {
          ctx.moveTo(x1 + ux * d, y1 + uy * d);
          ctx.lineTo(x1 + ux * e, y1 + uy * e);
        }
        d = e;
        on = !on;
      }
      ctx.stroke();
    }
  }

  function evtPos(e) {
    var r = e.target.getBoundingClientRect();
    return { x: (e.clientX - r.left), y: (e.clientY - r.top) };
  }

  function tradingStatus() {
    var now = new Date(), d = now.getDay();
    if (d === 0 || d === 6) return '休市';
    var hm = now.getHours() * 60 + now.getMinutes();
    if (hm >= 555 && hm < 570) return '集合竞价中';
    if (hm >= 570 && hm < 690) return '交易中';
    if (hm >= 690 && hm < 780) return '午间休市';
    if (hm >= 780 && hm < 900) return '交易中';
    return '已收盘';
  }

  /* 东财数据时段：live(09:15-11:32/12:59-15:02实时推送) | after(午休/15:02-20:00盘后定格) | clear(20:00-次日09:14或周末，逐笔大单可能清库) */
  function emDataPhase(nowDate) {
    var now = nowDate || new Date(), d = now.getDay();
    if (d === 0 || d === 6) return 'clear';
    var hm = now.getHours() * 60 + now.getMinutes();
    if ((hm >= 555 && hm <= 692) || (hm >= 779 && hm <= 902)) return 'live';
    if ((hm > 692 && hm < 779) || (hm > 902 && hm < 1200)) return 'after';
    return 'clear';
  }

  function nowTime() {
    var d = new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  Radar.util = {
    $: $,
    pad2: pad2,
    fmtMin: fmtMin,
    minuteIdx: minuteIdx,
    fmtMoney: fmtMoney,
    cls: cls,
    sign: sign,
    clamp: clamp,
    pct: pct,
    marketLabel: marketLabel,
    dashLine: dashLine,
    evtPos: evtPos,
    tradingStatus: tradingStatus,
    emDataPhase: emDataPhase,
    nowTime: nowTime
  };
})(window);
