/* ==========================================================================
   chart.js — Canvas 图表渲染（设计令牌驱动 + 尺寸缓存避免重建 + 无障碍摘要）
   ========================================================================== */
(function (global) {
  var Radar = global.Radar = global.Radar || {};
  var state = Radar.state;
  var plot = Radar.plot;
  var U = Radar.util;

  function scoreColor(s) {
    var T = Radar.theme();
    var levels = Radar.CONF && Radar.CONF.SCORE_LEVELS;
    if (levels && levels.length) {
      for (var i = 0; i < levels.length; i++) {
        if (s >= levels[i].min) return T[levels[i].colorKey] || T.down;
      }
    }
    if (s >= 75) return T.up;
    if (s >= 60) return T.upSoft;
    if (s >= 40) return T.warn;
    if (s >= 25) return T.downSoft;
    return T.down;
  }

  /* 仅在物理像素尺寸变化时重设 canvas 宽高，避免悬浮重绘反复重建缓冲区 */
  function prepareCanvas(cv, W, H) {
    var dpr = global.devicePixelRatio || 1;
    var tw = Math.round(W * dpr), th = Math.round(H * dpr);
    if (cv.width !== tw || cv.height !== th) {
      cv.width = tw;
      cv.height = th;
    }
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    return ctx;
  }

  /* 分时大单主图 */
  function drawChart() {
    var cv = U.$('chart');
    if (!cv) return;
    var T = Radar.theme();
    var W = cv.clientWidth || cv.parentNode.clientWidth || 800;
    var H = cv.clientHeight || 500;
    var ctx = prepareCanvas(cv, W, H);

    var tr = state.trends;
    if (!tr || !tr.length) {
      plot.balls = [];
      cv.setAttribute('aria-label', (state.name || state.code || '个股') + ' 分时大单主力图，暂无分时行情数据');
      return;
    }

    var compact = W < 480;
    var padL = compact ? 46 : 58, padR = compact ? 8 : 14, padT = 12, padB = 22;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var volH = Math.max(36, Math.round(plotH * 0.20));
    var priceH = plotH - volH - 18;
    var lo = state.preClose, hi = state.preClose, maxVol = 0, i, r, first = 256, lastBar = null;

    for (i = 0; i < tr.length; i++) {
      r = tr[i];
      if (!r) continue;
      if (i < first) first = i;
      lastBar = r;
      if (r[4] < lo) lo = r[4];
      if (r[3] > hi) hi = r[3];
      if (r[5] > maxVol) maxVol = r[5];
    }
    if (first > 255) first = 255;
    var span = 255 - first;
    if (span < 1) span = 1;
    var pad = (hi - lo) * 0.10;
    if (pad < 0.01) pad = 0.01;
    lo -= pad;
    hi += pad;

    plot.padL = padL; plot.plotW = plotW; plot.plotH = plotH;
    plot.priceH = priceH; plot.volH = volH;
    plot.lo = lo; plot.hi = hi; plot.first = first; plot.span = span;

    function X(idx) { return padL + ((idx - first) / span) * plotW; }
    function Y(p) { return padT + priceH - ((p - lo) / (hi - lo)) * priceH; }
    var agg = state.minuteAgg || {};

    /* 网格与价格刻度 */
    ctx.strokeStyle = T.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = T.textMuted;
    ctx.font = (compact ? '10px' : '11px') + ' Consolas,sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var s = 0; s <= 4; s++) {
      var v = lo + (hi - lo) * s / 4, y = Y(v);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(v.toFixed(state.decimal), padL - 5, y);
    }

    /* 昨收虚线 */
    ctx.strokeStyle = T.pre;
    U.dashLine(ctx, padL, Y(state.preClose), padL + plotW, Y(state.preClose), 4, 3);

    /* 成交量柱 */
    var vx = plotW / span, yb0 = padT + priceH + 18 + volH;
    for (i = 0; i < tr.length; i++) {
      r = tr[i];
      if (!r) continue;
      var hbar = (maxVol > 0 ? r[5] / maxVol : 0) * volH;
      var dc = r[2] - state.preClose;
      ctx.fillStyle = dc > 0 ? T.volUp : (dc < 0 ? T.volDown : T.volFlat);
      ctx.fillRect(X(i) - vx * 0.28, yb0 - hbar, vx * 0.56, hbar);
    }

    /* 分区分隔线 */
    ctx.strokeStyle = T.sep;
    ctx.beginPath();
    ctx.moveTo(padL, padT + priceH + 18);
    ctx.lineTo(padL + plotW, padT + priceH + 18);
    ctx.stroke();

    /* 分时价下方柔光渐变填充 */
    var firstX = -1, lastX = -1;
    var areaGrad = ctx.createLinearGradient(0, padT, 0, padT + priceH);
    areaGrad.addColorStop(0, T.areaTop);
    areaGrad.addColorStop(1, T.areaBot);
    ctx.beginPath();
    var started = false;
    for (i = 0; i < tr.length; i++) {
      r = tr[i];
      if (!r) continue;
      var ax = X(i), ay = Y(r[2]);
      if (!started) { ctx.moveTo(ax, ay); firstX = ax; started = true; }
      else ctx.lineTo(ax, ay);
      lastX = ax;
    }
    if (started && lastX >= firstX) {
      ctx.lineTo(lastX, padT + priceH);
      ctx.lineTo(firstX, padT + priceH);
      ctx.closePath();
      ctx.fillStyle = areaGrad;
      ctx.fill();
    }

    /* 均价线 */
    ctx.strokeStyle = T.warn;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    started = false;
    for (i = 0; i < tr.length; i++) {
      r = tr[i];
      if (!r) continue;
      var px = X(i), py = Y(r[7]);
      if (!started) { ctx.moveTo(px, py); started = true; }
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    /* 分时价线 */
    ctx.strokeStyle = T.brandViolet;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    started = false;
    for (i = 0; i < tr.length; i++) {
      r = tr[i];
      if (!r) continue;
      var qx = X(i), qy = Y(r[2]);
      if (!started) { ctx.moveTo(qx, qy); started = true; }
      else ctx.lineTo(qx, qy);
    }
    ctx.stroke();

    /* 午间分隔线 */
    ctx.strokeStyle = T.sep;
    U.dashLine(ctx, X(135.5), padT, X(135.5), padT + priceH, 3, 3);

    /* 时间刻度（手机窄屏自动精简避免重叠） */
    var LBL = compact ? [15, 75, 135, 195, 255] : [0, 15, 75, 135, 165, 225, 255];
    ctx.fillStyle = T.textMuted;
    ctx.font = (compact ? '10px' : '11px') + ' Consolas,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var k = 0; k < LBL.length; k++) {
      var lx = X(LBL[k]);
      if (lx < padL - 1) continue;
      if (compact && lx > padL + plotW - 14) ctx.textAlign = 'right';
      else if (compact && lx < padL + 14) ctx.textAlign = 'left';
      else ctx.textAlign = 'center';
      ctx.fillText(U.fmtMin(LBL[k]), lx, padT + priceH + volH + 20);
    }

    /* 大单红绿球（气泡内 B/S 文字使用深色高对比墨色，均通过 WCAG AA/AAA） */
    var balls = [], maxSide = 1;
    for (i = 0; i <= 255; i++) {
      var a2 = agg[i];
      if (!a2 || !tr[i]) continue;
      var side = Math.max(a2.buyBig, a2.sellBig);
      if (side < state.threshold) continue;
      if (side > maxSide) maxSide = side;
    }
    for (i = 0; i <= 255; i++) {
      var a3 = agg[i];
      if (!a3 || !tr[i]) continue;
      var buy = a3.buyBig, sell = a3.sellBig, side2 = Math.max(buy, sell);
      if (side2 < state.threshold) continue;
      var net = buy - sell;
      if (net === 0) continue;
      var rr = compact
        ? Math.min(22, 5 + 13 * Math.pow(side2 / maxSide, 0.55))
        : Math.min(30, 6 + 18 * Math.pow(side2 / maxSide, 0.55));
      var cx = X(i), cy = Y(tr[i][2]);
      ctx.fillStyle = net > 0 ? T.bubbleUp : T.bubbleDown;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = net > 0 ? T.bubbleUpStroke : T.bubbleDownStroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (rr >= 8) {
        ctx.fillStyle = net > 0 ? T.upInk : T.downInk;
        ctx.font = 'bold 10.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(net > 0 ? 'B' : 'S', cx, cy + 0.5);
      }
      balls.push({ i: i, x: cx, y: cy, r: rr });
    }
    plot.balls = balls;

    /* 十字光标 */
    if (state.hover >= 0 && state.hover < tr.length && tr[state.hover]) {
      var hx = X(state.hover), hr = tr[state.hover], hy = Y(hr[2]);
      ctx.strokeStyle = T.crosshair;
      ctx.lineWidth = 1;
      U.dashLine(ctx, hx, padT, hx, yb0, 2, 2);
      U.dashLine(ctx, padL, hy, padL + plotW, hy, 2, 2);
      ctx.fillStyle = T.brandRose;
      ctx.beginPath();
      ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
      ctx.fill();

      var ptxt = hr[2].toFixed(state.decimal);
      ctx.font = '10.5px Consolas,sans-serif';
      var ptw = ctx.measureText(ptxt).width + 10;
      ctx.fillStyle = T.bgPopover;
      ctx.fillRect(padL - ptw - 1, hy - 9, ptw, 18);
      ctx.strokeStyle = T.brandRose;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL - ptw - 1, hy - 9, ptw, 18);
      ctx.fillStyle = T.brandRoseSoft;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(ptxt, padL - 5, hy);

      var ttxt = U.fmtMin(state.hover);
      ctx.font = '10.5px Consolas,sans-serif';
      var ttw = ctx.measureText(ttxt).width + 10;
      ctx.fillStyle = T.bgPopover;
      ctx.fillRect(hx - ttw / 2, yb0 + 1, ttw, 18);
      ctx.strokeStyle = T.brandRose;
      ctx.lineWidth = 1;
      ctx.strokeRect(hx - ttw / 2, yb0 + 1, ttw, 18);
      ctx.fillStyle = T.brandRoseSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ttxt, hx, yb0 + 10);
    }

    var summary = (state.name || state.code) + ' 分时大单主力图';
    if (lastBar) summary += '，最新价 ' + lastBar[2].toFixed(state.decimal);
    summary += '，共 ' + balls.length + ' 个分钟大单气泡';
    cv.setAttribute('aria-label', summary);
  }

  /* AI 综合评分仪表盘 */
  function drawGauge(score) {
    var cv = U.$('gauge');
    if (!cv) return;
    var T = Radar.theme();
    var W = 200, H = 114;
    var ctx = prepareCanvas(cv, W, H);

    var cx = 100, cy = 96, r = 68, a0 = Math.PI, a1 = 2 * Math.PI;
    ctx.lineCap = 'round';
    ctx.lineWidth = 12;
    ctx.strokeStyle = T.bgTrack;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();

    ctx.fillStyle = T.textMuted;
    ctx.font = '10.5px Consolas,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('0', cx - r - 2, cy + 7);
    ctx.fillText('100', cx + r + 2, cy + 7);
    ctx.textBaseline = 'bottom';
    ctx.fillText('50', cx, cy - r - 9);

    if (score == null) {
      ctx.fillStyle = T.textMuted;
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('--', cx, cy - 26);
      cv.setAttribute('aria-label', 'AI 综合量化评分仪表盘，暂无数据');
    } else {
      var frac = U.clamp(score / 100, 0, 1), col = scoreColor(score);
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a0 + (a1 - a0) * frac);
      ctx.stroke();

      var ang = a0 + (a1 - a0) * frac;
      ctx.strokeStyle = T.textBright;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * (r - 22), cy + Math.sin(ang) * (r - 22));
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx, cy, 4.6, 0, Math.PI * 2);
      ctx.fill();
      cv.setAttribute('aria-label', 'AI 综合量化评分 ' + score + ' 分（满分 100）');
    }
  }

  /* 累计大单净流入曲线 */
  function drawFlow(cutoff) {
    var cv = U.$('flow');
    if (!cv) return;
    var T = Radar.theme();
    var W = cv.parentNode.clientWidth || cv.clientWidth || 600;
    var H = cv.parentNode.clientHeight || cv.clientHeight || 186;
    var ctx = prepareCanvas(cv, W, H);

    var limit = cutoff < 0 ? 255 : cutoff;
    var first = 255, last = -1, i;
    for (i = 0; i <= limit; i++) {
      if (state.minuteAgg[i] && state.trends[i]) {
        if (i < first) first = i;
        last = i;
      }
    }
    if (last < first) {
      ctx.fillStyle = T.textMuted;
      ctx.font = '11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('暂无数据', W / 2, H / 2);
      cv.setAttribute('aria-label', '累计大单净流入曲线，暂无数据');
      return;
    }

    var arr = [], cum = 0, minC = 0, maxC = 0;
    for (i = first; i <= last; i++) {
      var g = state.minuteAgg[i] || { buyBig: 0, sellBig: 0 };
      cum += ((g.buyBig || 0) - (g.sellBig || 0)) / 1e4;
      arr.push(cum);
      if (cum < minC) minC = cum;
      if (cum > maxC) maxC = cum;
    }

    var padL = W < 420 ? 54 : 62, padR = 14, padT = 12, padB = 22;
    var pw = W - padL - padR, ph = H - padT - padB;
    var lo = Math.min(minC, 0), hi = Math.max(maxC, 0);
    if (hi - lo < 1e-6) hi = lo + 1;

    function X(k) { return padL + (arr.length > 1 ? (k / (arr.length - 1)) * pw : 0); }
    function Y(v) { return padT + ph - ((v - lo) / (hi - lo)) * ph; }

    ctx.strokeStyle = T.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = T.textMuted;
    ctx.font = '10px Consolas,sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var s = 0; s <= 4; s++) {
      var v = lo + (hi - lo) * s / 4, y = Y(v);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + pw, y);
      ctx.stroke();
      ctx.fillText(U.fmtMoney(v * 1e4), padL - 5, y);
    }

    if (lo < 0 && hi > 0) {
      var yz = Y(0);
      ctx.strokeStyle = T.pre;
      U.dashLine(ctx, padL, yz, padL + pw, yz, 4, 3);
    }

    var pts = [{ x: X(0), y: Y(arr[0]), v: arr[0] }];
    for (i = 1; i < arr.length; i++) {
      var pv = arr[i - 1], v2 = arr[i];
      if ((pv > 0 && v2 < 0) || (pv < 0 && v2 > 0)) {
        var f = pv / (pv - v2);
        pts.push({ x: X(i - 1) + (X(i) - X(i - 1)) * f, y: Y(0), v: 0 });
      }
      pts.push({ x: X(i), y: Y(v2), v: v2 });
    }

    function fillSign(sg) {
      ctx.beginPath();
      var started = false;
      for (var k = 0; k < pts.length; k++) {
        var p = pts[k], on = sg > 0 ? p.v >= 0 : p.v < 0;
        if (on) {
          if (!started) { ctx.moveTo(p.x, Y(0)); ctx.lineTo(p.x, p.y); started = true; }
          else ctx.lineTo(p.x, p.y);
        } else if (started) {
          ctx.lineTo(p.x, Y(0));
          ctx.closePath();
          ctx.fill();
          started = false;
        }
      }
      if (started) {
        ctx.lineTo(pts[pts.length - 1].x, Y(0));
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.fillStyle = T.flowUp; fillSign(1);
    ctx.fillStyle = T.flowDown; fillSign(-1);

    ctx.strokeStyle = T.brandViolet;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
      else ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();

    var lastV = arr[arr.length - 1];
    ctx.fillStyle = lastV >= 0 ? T.up : T.down;
    ctx.font = 'bold 10.5px Consolas,sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    var endTxt = (lastV >= 0 ? '+' : '') + U.fmtMoney(lastV * 1e4);
    ctx.fillText(
      endTxt,
      Math.min(pts[pts.length - 1].x + 4, W - 74),
      Math.max(Y(lastV) - 4, padT + 10)
    );

    ctx.fillStyle = T.textMuted;
    ctx.font = '10px Consolas,sans-serif';
    ctx.textBaseline = 'top';
    var mid = Math.round((first + last) / 2);
    var labs = [first, mid, last];
    var aligns = ['left', 'center', 'right'];
    for (i = 0; i < labs.length; i++) {
      ctx.textAlign = aligns[i];
      ctx.fillText(U.fmtMin(labs[i]), X(labs[i] - first), padT + ph + 5);
    }

    cv.setAttribute('aria-label', '累计大单净流入曲线，截至 ' + U.fmtMin(last) + ' 累计净额 ' + endTxt);
  }

  Radar.chart = {
    scoreColor: scoreColor,
    drawChart: drawChart,
    drawGauge: drawGauge,
    drawFlow: drawFlow
  };
})(window);
