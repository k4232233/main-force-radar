/* ==========================================================================
   ai.js — 五维 AI 量化评分引擎（贝叶斯收缩 + 非线性归一 + 因子归因）
   ========================================================================== */
(function (global) {
  var Radar = global.Radar = global.Radar || {};
  var state = Radar.state;
  var U = Radar.util;
  var API = Radar.api;
  var Chart = Radar.chart;

  /* ES5 兼容双曲正切，平滑压缩极值避免线性截断失真 */
  function tanh(x) {
    if (x > 10) return 1;
    if (x < -10) return -1;
    var e = Math.exp(2 * x);
    return (e - 1) / (e + 1);
  }

  /* 根据代码识别板块涨跌幅限制（2026-07-06 新规后主板 ST 亦为 ±10%，全市场按板块统一） */
  function boardLimit(code) {
    if (!code) return 10;
    if (code.indexOf('688') === 0 || code.indexOf('300') === 0 || code.indexOf('301') === 0) return 20;
    var ch = code.charAt(0);
    if (ch === '8' || ch === '4' || code.indexOf('92') === 0) return 30;
    return 10;
  }

  function scoreLevel(s) {
    if (s == null) return { t: '暂无数据', c: '' };
    var levels = Radar.CONF && Radar.CONF.SCORE_LEVELS;
    if (levels && levels.length) {
      for (var i = 0; i < levels.length; i++) {
        if (s >= levels[i].min) return { t: levels[i].text, c: levels[i].cls };
      }
    }
    if (s >= 75) return { t: '强烈看多', c: 'bull' };
    if (s >= 60) return { t: '偏多', c: 'bull' };
    if (s >= 40) return { t: '中性震荡', c: 'mid' };
    if (s >= 25) return { t: '偏空', c: 'bear' };
    return { t: '强烈看空', c: 'bear' };
  }

  /* 方案A：日线结构(ATR14 + 前高/均线支撑) + 盘中分时均线/主力大单成本融合盈亏比引擎
     日K未加载或失败时自动降级为纯盘中估算 */
  function computeRR(ctx) {
    var price = ctx.price, avg = ctx.avg, dayLo = ctx.dayLo;
    var limitPct = ctx.limitPct, pricePct = ctx.pricePct, vol = ctx.vol;
    var bigBuyAvg = ctx.bigBuyAvg || 0, score = ctx.score != null ? ctx.score : 50;
    var klines = ctx.klines || [], curDate = ctx.date || '';

    /* 1) 提取日K结构（排除当日未走完K线，保证盘中/回放口径稳定） */
    var hist = [], i;
    for (i = 0; i < klines.length; i++) {
      if (klines[i] && klines[i].date !== curDate) hist.push(klines[i]);
    }
    var hasKline = hist.length >= 5;
    var atr = 0, atrPct = 0, ma5 = 0, ma10 = 0, ma20 = 0, high20 = 0, low5 = 1e18;
    if (hasKline) {
      var n = hist.length;
      var trStart = Math.max(0, n - 14), trSum = 0, trCnt = 0;
      for (i = trStart; i < n; i++) {
        var k = hist[i], prevC = i > 0 ? hist[i - 1].close : k.open;
        var tr = Math.max(k.hi - k.lo, Math.abs(k.hi - prevC), Math.abs(k.lo - prevC));
        if (tr > 0) { trSum += tr; trCnt++; }
      }
      atr = trCnt > 0 ? (trSum / trCnt) : (price * 0.03);
      atrPct = price > 0 ? (atr / price * 100) : 3.0;

      /* 实时动态均线（前N-1日收盘 + 现价） */
      function calcMA(len) {
        if (n < len - 1) return 0;
        var s = price, j;
        for (j = n - (len - 1); j < n; j++) s += hist[j].close;
        return s / len;
      }
      ma5 = calcMA(5);
      ma10 = calcMA(10);
      ma20 = calcMA(20);

      for (i = Math.max(0, n - 20); i < n; i++) {
        if (hist[i].hi > high20) high20 = hist[i].hi;
      }
      for (i = Math.max(0, n - 5); i < n; i++) {
        if (hist[i].lo < low5) low5 = hist[i].lo;
      }
      if (low5 > 1e17) low5 = 0;
    }

    /* 2) 防守止损位 S：综合盘中均线/主力买均价/日内低点与日线均线/近5日低点 */
    var minRiskFloor = hasKline ? U.clamp(atrPct * 0.6, 1.5, limitPct * 0.35) : 1.8;
    var maxStopDist = hasKline ? U.clamp(atrPct * 1.8, 3.2, limitPct * 0.72) : Math.min(6.5, limitPct * 0.6);
    var cands = [];
    function pushSup(label, val) {
      if (!(val > 0) || !(val < price)) return;
      var dist = (price - val) / price * 100;
      if (dist >= 0.4 && dist <= maxStopDist) cands.push({ label: label, price: val, dist: dist });
    }
    pushSup('分时均线', avg);
    if (bigBuyAvg > 0 && bigBuyAvg >= price * 0.85 && bigBuyAvg <= price * 1.15) {
      pushSup('主力大单成本', bigBuyAvg);
    }
    pushSup('日内低点', dayLo);
    if (hasKline) {
      pushSup('5日均线', ma5);
      pushSup('10日均线', ma10);
      pushSup('20日均线', ma20);
      pushSup('近5日低点', low5);
    }
    cands.sort(function (a, b) { return a.dist - b.dist; });

    var pickedSup = null;
    for (i = 0; i < cands.length; i++) {
      if (cands[i].dist >= 0.6) { pickedSup = cands[i]; break; }
    }
    if (!pickedSup && cands.length) pickedSup = cands[0];

    var stopPrice, stopLabel;
    if (pickedSup) {
      stopPrice = pickedSup.price;
      stopLabel = pickedSup.label;
    } else {
      var fbPct = hasKline ? U.clamp(atrPct * 0.85, 1.8, limitPct * 0.45) : U.clamp(limitPct * 0.25, 2.0, 4.0);
      stopPrice = price * (1 - fbPct / 100);
      stopLabel = hasKline ? 'ATR波动止损' : '日内风控止损';
    }
    var stopDistPct = price > 0 ? Math.max(0, (price - stopPrice) / price * 100) : minRiskFloor;
    var riskPct = Math.max(stopDistPct + 0.5, minRiskFloor);

    /* 3) 预期目标位 T：尊重个股 ATR 股性与近20日前高/均线压制，逼近涨停防追高折价 */
    var roomToLimit = Math.max(0.5, limitPct - pricePct);
    var targetPrice, targetLabel;
    if (hasKline) {
      var atrTarget = price + atr * 1.5;
      if (high20 > price * 1.015 && high20 <= price + atr * 2.3) {
        targetPrice = high20;
        targetLabel = '近20日前高';
      } else if (ma20 > 0 && price < ma20 * 0.985 && ma20 <= atrTarget) {
        targetPrice = ma20;
        targetLabel = '20日均线压制';
      } else {
        targetPrice = atrTarget;
        targetLabel = (high20 > 0 && price >= high20 * 0.992) ? '突破前高 · 1.5×ATR' : '1.5×ATR波段';
      }
      if (pricePct >= limitPct - 0.6) {
        targetPrice = Math.min(targetPrice, price * 1.012);
        targetLabel = '逼近涨停空间窄';
      } else if (pricePct > limitPct * 0.65) {
        var maxUp = Math.max(roomToLimit, atrPct * 0.85);
        if ((targetPrice - price) / price * 100 > maxUp) {
          targetPrice = price * (1 + maxUp / 100);
          targetLabel = '高位冲涨停受限';
        }
      }
    } else {
      var estSwing = U.clamp(Math.max(vol * 1.15, limitPct * 0.45), 2.5, limitPct * 0.85);
      var rewPct = Math.min(roomToLimit, estSwing);
      if (avg > 0 && price < avg * 0.99 && (avg - price) / price * 100 >= 1.0) {
        targetPrice = avg;
        targetLabel = '分时均线阻力';
      } else {
        targetPrice = price * (1 + rewPct / 100);
        targetLabel = '日内波段估算';
      }
    }

    var rewardPct = price > 0 ? Math.max(0, (targetPrice - price) / price * 100) : 0;
    var rr = riskPct > 0 ? (rewardPct / riskPct) : 0;

    var grade;
    if (rr >= 2.2) grade = { t: '高性价比', c: 'good' };
    else if (rr >= 1.5) grade = { t: '盈亏比良好', c: 'ok' };
    else if (rr >= 1.0) grade = { t: '中性一般', c: 'mid' };
    else grade = { t: '性价比偏低', c: 'bad' };

    var winProb = U.clamp(0.25 + score / 100 * 0.50, 0.25, 0.75);
    var ev = winProb * rr - (1 - winProb);

    return {
      hasKline: hasKline,
      rr: rr,
      grade: grade,
      ev: ev,
      atrPct: atrPct,
      price: price,
      stopPrice: stopPrice,
      stopLabel: stopLabel,
      stopDistPct: stopDistPct,
      riskPct: riskPct,
      targetPrice: targetPrice,
      targetLabel: targetLabel,
      rewardPct: rewardPct,
      avg: avg,
      bigBuyAvg: bigBuyAvg,
      ma5: ma5,
      high20: high20
    };
  }

  function computeAI(cutoff, preSnap) {
    var snap = preSnap || API.snapshotAt(cutoff);
    var tr = state.trends, agg = snap.agg, t = snap.totals;
    var ai = { ok: false, score: null, conf: '', signals: [], metrics: [], factors: [], rr: null, texts: [] };
    if (!t) return ai;

    var i, bb = t.buyBig, sb = t.sellBig, ba = t.buyAll, sa = t.sellAll;
    var bigTotal = bb + sb, allTotal = ba + sa;
    var first = -1, last = -1, cnt = 0;

    for (i = 0; i <= 255; i++) {
      if (!agg[i] || !tr[i]) continue;
      if (first < 0) first = i;
      last = i;
      cnt++;
    }
    if (last < 0 || !tr[last]) return ai;

    ai.ok = true;
    var price = tr[last][2], avg = tr[last][7], pre = state.preClose;
    var limitPct = boardLimit(state.code, state.name);

    var dayHi = -1e18, dayLo = 1e18;
    for (i = first; i <= last; i++) {
      if (!tr[i]) continue;
      if (tr[i][3] > dayHi) dayHi = tr[i][3];
      if (tr[i][4] < dayLo) dayLo = tr[i][4];
    }

    var bCnt = t.buyBigCnt || 0;
    var sCnt = t.sellBigCnt || 0;
    var bigCnt = bCnt + sCnt;
    var bigBuyVol = t.buyBigVol || 0;
    var bigBuyAvg = bigBuyVol > 0 ? (bb / (bigBuyVol * 100)) : 0;

    /* 有效分时窗口、时段净流入、大单持续性统计（早盘 <=30 分钟自适应短窗与平滑阻尼） */
    var trIdxs = [];
    for (i = first; i <= last; i++) {
      if (tr[i]) trIdxs.push(i);
    }
    var trCnt = trIdxs.length;
    var winLen = trCnt > 30 ? 30 : (trCnt >= 10 ? Math.floor(trCnt / 2) : trCnt);
    var wStart = trCnt > 0 ? trIdxs[Math.max(0, trCnt - winLen)] : first;
    var rbb = 0, rsb = 0, rAll = 0, allAmt = 0, wCnt = 0;
    var segE = 0, segM = 0, segT = 0;
    var posMin = 0, negMin = 0, rPosMin = 0, rNegMin = 0;

    for (i = first; i <= last; i++) {
      if (!tr[i]) continue;
      var g = agg[i] || { buyBig: 0, sellBig: 0, buyAll: 0, sellAll: 0 };
      var amt = tr[i][6] || 0;
      var mNet = (g.buyBig || 0) - (g.sellBig || 0);
      allAmt += amt;
      if (mNet > 0) posMin++;
      else if (mNet < 0) negMin++;

      if (i >= wStart) {
        rbb += g.buyBig;
        rsb += g.sellBig;
        rAll += amt;
        wCnt++;
        if (mNet > 0) rPosMin++;
        else if (mNet < 0) rNegMin++;
      }
      if (i <= 75) segE += mNet;
      else if (i <= 180) segM += mNet;
      else segT += mNet;
    }

    var dayNet = bb - sb, recentNet = rbb - rsb, recentBig = rbb + rsb;
    var netRatio = bigTotal > 0 ? dayNet / bigTotal : 0;
    var part = allTotal > 0 ? bigTotal / allTotal : 0;
    var allFlowRatio = allTotal > 0 ? (ba - sa) / allTotal : 0;
    var pricePct = pre > 0 ? (price - pre) / pre * 100 : 0;
    var vwapDev = avg > 0 ? (price - avg) / avg * 100 : 0;
    var rawVolRatio = (wCnt > 0 && trCnt > 0 && allAmt > 0) ? ((rAll / wCnt) / (allAmt / trCnt)) : 1;
    var volRatio = trCnt < 10 ? 1 : (trCnt <= 30 ? (1 + (rawVolRatio - 1) * ((trCnt - 10) / 20)) : rawVolRatio);
    var vol = pre > 0 ? (dayHi - dayLo) / pre * 100 : 0;

    /* 日内价格分位（0=日内最低，1=日内最高）及高位回撤比 */
    var rangeSpan = dayHi - dayLo;
    var rangePos = rangeSpan > 1e-6 ? (price - dayLo) / rangeSpan : 0.5;
    var pullback = (rangeSpan > 1e-6 && pre > 0) ? (dayHi - price) / pre * 100 : 0;

    /* 涨跌停封板态检测（按最小变动价位四舍五入计算精确涨跌停价，识别封板稳定性） */
    var dec = state.decimal != null ? state.decimal : 2;
    var mult = Math.pow(10, dec);
    var limitState = 0, sealRatio = 0;
    if (pre > 0) {
      var upLimit = Math.round(pre * (1 + limitPct / 100) * mult) / mult;
      var downLimit = Math.round(pre * (1 - limitPct / 100) * mult) / mult;
      var eps = 0.5 / mult + 1e-6;
      if (price >= upLimit - eps) limitState = 1;
      else if (price <= downLimit + eps) limitState = -1;
      if (limitState !== 0 && trCnt > 0) {
        var sealWin = Math.min(trCnt, 10), sealHits = 0;
        for (i = trCnt - sealWin; i < trCnt; i++) {
          var cp = tr[trIdxs[i]][2];
          if (limitState > 0 ? (cp >= upLimit - eps) : (cp <= downLimit + eps)) sealHits++;
        }
        sealRatio = sealHits / sealWin;
      }
    }

    /* 近30分钟价量配合 */
    var p0 = tr[wStart] ? tr[wStart][2] : price;
    var recentPricePct = p0 > 0 ? (price - p0) / p0 * 100 : 0;
    var pvDir = recentPricePct > 0.12 ? 1 : (recentPricePct < -0.12 ? -1 : 0);
    var rvDir = recentBig > 0 ? (recentNet > recentBig * 0.08 ? 1 : (recentNet < -recentBig * 0.08 ? -1 : 0)) : 0;

    var pvFit;
    if (pvDir === 0 || rvDir === 0) pvFit = '中性';
    else if (pvDir > 0 && rvDir > 0) pvFit = '共振向上';
    else if (pvDir < 0 && rvDir < 0) pvFit = '共振向下';
    else if (pvDir > 0) pvFit = '价升资金流出（背离）';
    else pvFit = '价跌资金流入（吸筹）';

    /* 资金节奏判断 */
    var earlier = dayNet - recentNet, rhythm;
    if (recentBig <= 0) rhythm = '大单清淡';
    else if (recentNet > 0 && recentNet > Math.abs(earlier) * 0.5) rhythm = '尾段资金加速流入';
    else if (recentNet < 0 && Math.abs(recentNet) > Math.abs(earlier) * 0.5) rhythm = '尾段资金加速流出';
    else if (recentNet > 0 && earlier < 0) rhythm = '尾段资金转流入';
    else if (recentNet < 0 && earlier > 0) rhythm = '尾段资金转流出';
    else if (dayNet > 0) rhythm = '全天净流入为主';
    else if (dayNet < 0) rhythm = '全天净流出为主';
    else rhythm = '多空基本均衡';

    var tickCoverage = (allAmt > 0) ? U.clamp(allTotal / allAmt, 0, 1) : 1;
    var tickTruncated = (state.seenN >= 3600 && allAmt > 0 && tickCoverage < 0.85);
    var trueTotal = Math.max(allAmt, allTotal);

    /* 五维量化评分模型（严格归一至 50 ± 50 = [0, 100]） */
    var priorAmt = Math.max(state.threshold * 3, trueTotal * 0.06);
    var shrunkNetRatio = bigTotal > 0 ? dayNet / (bigTotal + priorAmt) : 0;
    var impactRatio = allTotal > 0 ? tanh((dayNet / allTotal) / 0.14) : 0;
    if (tickTruncated) impactRatio = impactRatio * (0.5 + 0.5 * tickCoverage);
    var fMain = (shrunkNetRatio * 0.65 + impactRatio * 0.35) * 18;

    var fOrder = tanh(allFlowRatio / 0.28) * 8;

    var rPrior = Math.max(state.threshold * 2, rAll * 0.08);
    var shrunkRecent = recentBig > 0 ? recentNet / (recentBig + rPrior) : 0;
    var activeMin = posMin + negMin;
    var persist = activeMin > 0 ? (posMin - negMin) / (activeMin + 3) : 0;
    var rActive = rPosMin + rNegMin;
    var rPersist = rActive > 0 ? (rPosMin - rNegMin) / (rActive + 2) : 0;
    var fMom = (shrunkRecent * 0.55 + persist * 0.25 + rPersist * 0.20) * 10;

    var trendSig = tanh(pricePct / (limitPct * 0.45));
    var vwapSig = tanh(vwapDev / (limitPct * 0.15));
    var posSig = (rangePos * 2 - 1) * U.clamp(vol / 1.2, 0.2, 1);
    if (limitState > 0) {
      posSig = Math.max(posSig, 0.85 * sealRatio);
      if (vwapDev >= -0.05) vwapSig = Math.max(vwapSig, 0.65 * sealRatio);
    } else if (limitState < 0) {
      posSig = Math.min(posSig, -0.85 * sealRatio);
      if (vwapDev <= 0.05) vwapSig = Math.min(vwapSig, -0.65 * sealRatio);
    }
    var fPrice = (trendSig * 0.45 + vwapSig * 0.30 + posSig * 0.25) * 9;

    /* 涨跌停封板反失真：封死涨停时卖单多为封单被动承接，按封板稳定性抑制反向失真；跌停镜像处理 */
    var limitAdjusted = false;
    if (limitState > 0 && sealRatio > 0) {
      var attUp = 1 - 0.75 * sealRatio;
      if (fMain < 6.0 * sealRatio) { fMain = fMain * attUp + 6.0 * sealRatio; limitAdjusted = true; }
      if (fOrder < 2.5 * sealRatio) { fOrder = fOrder * attUp + 2.5 * sealRatio; limitAdjusted = true; }
      if (fMom < 3.0 * sealRatio) { fMom = fMom * attUp + 3.0 * sealRatio; limitAdjusted = true; }
    } else if (limitState < 0 && sealRatio > 0) {
      var attDn = 1 - 0.75 * sealRatio;
      if (fMain > -6.0 * sealRatio) { fMain = fMain * attDn - 6.0 * sealRatio; limitAdjusted = true; }
      if (fOrder > -2.5 * sealRatio) { fOrder = fOrder * attDn - 2.5 * sealRatio; limitAdjusted = true; }
      if (fMom > -3.0 * sealRatio) { fMom = fMom * attDn - 3.0 * sealRatio; limitAdjusted = true; }
    }

    var fAdj = 0;
    var volAmp = U.clamp(volRatio, 0.6, 1.8);
    if (pvFit === '共振向上') fAdj += 2.6 * U.clamp((volAmp - 0.5), 0.5, 1.3);
    else if (pvFit === '共振向下') fAdj -= 2.6 * U.clamp((volAmp - 0.5), 0.5, 1.3);
    else if (pvFit.indexOf('背离') >= 0 && limitState <= 0) fAdj -= 2.8;
    else if (pvFit.indexOf('吸筹') >= 0 && limitState >= 0) fAdj += 1.8;

    if (vol >= limitPct * 0.25 && rangePos < 0.38 && pullback >= limitPct * 0.15 && recentNet <= 0) {
      fAdj -= 2.2;
    }
    if (vol >= limitPct * 0.25 && rangePos > 0.72 && recentNet > 0) {
      fAdj += 1.6;
    }
    if (limitState > 0) fAdj += 1.5 + 2.5 * sealRatio;
    else if (limitState < 0) fAdj -= 1.5 + 2.5 * sealRatio;
    fAdj = U.clamp(fAdj, -5, 5);

    var rawScore = 50 + fMain + fOrder + fMom + fPrice + fAdj;
    var score = Math.round(U.clamp(rawScore, 0, 100));
    var lv = scoreLevel(score);

    var confScore = U.clamp(bigCnt / 12, 0, 1) * 0.5 + U.clamp(part / 0.22, 0, 1) * 0.3 + U.clamp(cnt / 45, 0, 1) * 0.2;
    if (tickTruncated) confScore = confScore * (0.4 + 0.6 * tickCoverage);
    var confText = confScore >= 0.68 ? '高（大单样本充足）' : (confScore >= 0.35 ? '中（样本适中）' : '低（大单偏少，侧重全量与量价）');

    var factors = [
      { name: '主力资金', val: fMain, max: 18 },
      { name: '全量买盘', val: fOrder, max: 8 },
      { name: '动量持续', val: fMom, max: 10 },
      { name: '量价分位', val: fPrice, max: 9 },
      { name: '共振修正', val: fAdj, max: 5 }
    ];

    var signals = [];
    function addSig(txt, c) { signals.push({ t: txt, c: c }); }
    if (limitState > 0) addSig(sealRatio >= 0.7 ? '封死涨停' : '触及涨停', 'bull');
    else if (limitState < 0) addSig(sealRatio >= 0.7 ? '封死跌停' : '触及跌停', 'bear');
    if (bigTotal <= 0) {
      addSig('当前阈值下暂无大单', 'mid');
    } else {
      if (shrunkNetRatio > 0.2) addSig('主力净流入 ' + U.fmtMoney(dayNet), 'bull');
      else if (shrunkNetRatio < -0.2) addSig('主力净流出 ' + U.fmtMoney(-dayNet), 'bear');
      if (part > 0.25) addSig('大单主导盘面', 'bull');
      else if (part > 0.1) addSig('大单较活跃', 'mid');
    }
    var costDev = 0, hasCostDev = false;
    if (bigBuyAvg > 0 && bCnt >= 2 && bigBuyAvg >= price * 0.85 && bigBuyAvg <= price * 1.15) {
      costDev = (price - bigBuyAvg) / bigBuyAvg * 100;
      hasCostDev = true;
      if (costDev >= 1.2) addSig('站稳主力成本 +' + costDev.toFixed(1) + '%', 'bull');
      else if (costDev <= -1.2) addSig('跌破主力成本 ' + costDev.toFixed(1) + '%', 'bear');
    }
    if (activeMin >= 5 && persist > 0.35) addSig('买盘持续性高', 'bull');
    else if (activeMin >= 5 && persist < -0.35) addSig('卖压持续性强', 'bear');
    if (volRatio > 1.25) addSig('尾段放量', 'warn');
    else if (trCnt >= 20 && volRatio < 0.75) addSig('尾段缩量', 'mid');
    if (pvFit === '共振向上') addSig('量价共振向上', 'bull');
    else if (pvFit === '共振向下') addSig('量价共振向下', 'bear');
    else if (pvFit.indexOf('背离') >= 0 && limitState <= 0) addSig('警惕价升背离', 'warn');
    else if (pvFit.indexOf('吸筹') >= 0 && limitState >= 0) addSig('低位承接吸筹', 'warn');
    if (vol >= limitPct * 0.25 && rangePos < 0.38 && pullback >= limitPct * 0.15) addSig('冲高回落', 'warn');
    else if (vol >= limitPct * 0.25 && rangePos > 0.8 && pricePct > 0) addSig('强势逼近高点', 'bull');
    if (rhythm.indexOf('流入') >= 0) addSig(rhythm, 'bull');
    else if (rhythm.indexOf('流出') >= 0) addSig(rhythm, 'bear');
    if (tickTruncated) addSig('活跃股逐笔部分截断', 'warn');

    var metrics = [];
    metrics.push({
      k: '主力净流入率',
      v: bigTotal > 0 ? (netRatio > 0 ? '+' : (netRatio < 0 ? '-' : '')) + U.pct(Math.abs(netRatio)) : '--',
      s: '大单净额 / 大单总额',
      c: netRatio > 0 ? 'up' : (netRatio < 0 ? 'down' : '')
    });
    metrics.push({
      k: '大单参与度',
      v: U.pct(part),
      s: '大单金额 / 全天成交',
      c: part > 0.25 ? 'up' : ''
    });
    metrics.push({
      k: '日内价格分位',
      v: (rangePos * 100).toFixed(0) + '%',
      s: '距高点回撤 ' + pullback.toFixed(2) + '%',
      c: rangePos >= 0.7 ? 'up' : (rangePos <= 0.3 ? 'down' : '')
    });
    var vq = (volRatio - 1) * 100;
    var winDesc = trCnt <= 30 ? ('近' + wCnt + '分钟') : '近30分钟';
    metrics.push({
      k: '尾段量能',
      v: trCnt < 10 ? '累积中' : (Math.abs(vq) < 0.5 ? '持平' : (vq > 0 ? '+' : '') + vq.toFixed(0) + '%'),
      s: trCnt < 10 ? '早盘样本累积中' : (winDesc + '均量 / 全天均量'),
      c: trCnt < 10 ? '' : (volRatio > 1.1 ? 'up' : (trCnt >= 20 && volRatio < 0.9 ? 'down' : ''))
    });
    metrics.push({
      k: '价量配合',
      v: pvFit.split('（')[0],
      s: pvFit,
      c: pvFit === '共振向上' ? 'up' : (pvFit === '共振向下' ? 'down' : '')
    });
    metrics.push({
      k: '资金节奏',
      v: rhythm,
      s: activeMin > 0 ? ('净买分钟 ' + posMin + ' / 净卖 ' + negMin) : '近30分钟动向',
      c: rhythm.indexOf('流入') >= 0 ? 'up' : (rhythm.indexOf('流出') >= 0 ? 'down' : '')
    });

    var texts = [];
    var segS = '早盘 ' + (segE > 0 ? '+' : '') + U.fmtMoney(segE) +
      ' / 午盘 ' + (segM > 0 ? '+' : '') + U.fmtMoney(segM) +
      ' / 尾盘 ' + (segT > 0 ? '+' : '') + U.fmtMoney(segT);

    var sealTxt = limitAdjusted
      ? (limitState > 0 ? '当前处于涨停封板态，盘口主动卖单多为封单被动承接，模型已启用封板反失真修正。' : '当前处于跌停封板态，盘口买单多为封单被动成交，模型已启用跌停反失真修正。')
      : '';

    if (bigTotal <= 0) {
      texts.push('<b>资金面：</b>当前阈值（' + U.fmtMoney(state.threshold) + '）下暂无单笔大单，模型已自动降低主力权重，结合全量主动买盘（净比 ' + (allFlowRatio >= 0 ? '+' : '') + (allFlowRatio * 100).toFixed(1) + '%）与量价分位给出综合评分 ' + score + '（' + lv.t + '）。' + (sealTxt || '可调低大单阈值获取更细粒度主力信号。'));
      texts.push('<b>盘面提示：</b>日内价格处于全天振幅的 ' + (rangePos * 100).toFixed(0) + '% 分位，均价偏离 ' + (vwapDev >= 0 ? '+' : '') + vwapDev.toFixed(2) + '%，建议持续关注放量方向。');
    } else {
      var costTxt = hasCostDev
        ? ('；主力大单买均价 ' + bigBuyAvg.toFixed(dec) + '（现价偏离 ' + (costDev >= 0 ? '+' : '') + costDev.toFixed(2) + '%）')
        : '';
      texts.push('<b>资金面：</b>大单买入 ' + U.fmtMoney(bb) + '（' + bCnt + ' 笔）、卖出 ' + U.fmtMoney(sb) + '（' + sCnt + ' 笔），主力净' + (dayNet >= 0 ? '流入 ' : '流出 ') + U.fmtMoney(Math.abs(dayNet)) + '（原始净比 ' + (netRatio >= 0 ? '+' : '') + (netRatio * 100).toFixed(1) + '%，收缩后有效强度 ' + (shrunkNetRatio >= 0 ? '+' : '') + (shrunkNetRatio * 100).toFixed(1) + '%）；大单占全天成交 ' + U.pct(part) + '，主力参与度' + (part > 0.25 ? '较高，盘面由大单主导' : (part > 0.1 ? '中等' : '偏低，以中小单博弈为主')) + costTxt + '。' + sealTxt);
      texts.push('<b>盘面节奏：</b>' + rhythm + '，大单活跃分钟中净流入 ' + posMin + ' 分钟 / 净流出 ' + negMin + ' 分钟。各时段净额：' + segS + '。');
      texts.push('<b>价量与分位：</b>' + winDesc + '量能为全天均量的 ' + volRatio.toFixed(2) + ' 倍，判定为「' + pvFit + '」' + (pvFit.indexOf('背离') >= 0 ? '（已触发背离风险扣分）' : (pvFit.indexOf('吸筹') >= 0 ? '（存在低位承接迹象）' : '')) + '；当前价格位于日内 ' + (rangePos * 100).toFixed(0) + '% 分位，距日内高点回撤 ' + pullback.toFixed(2) + '%。');
      texts.push('<b>量化提示：</b>上方阻力参考日内高点 ' + dayHi.toFixed(state.decimal) + '，中轴看均价 ' + avg.toFixed(state.decimal) + '，下方支撑看日内低点 ' + dayLo.toFixed(state.decimal) + '（振幅 ' + vol.toFixed(2) + '%，板块涨跌幅基数 ±' + limitPct + '%）。综合评分 ' + score + '（' + lv.t + '），置信度「' + confText.split('（')[0] + '」，仅供参考不构成投资建议。');
    }

    var rr = computeRR({
      price: price, avg: avg, pre: pre, dayHi: dayHi, dayLo: dayLo,
      limitPct: limitPct, pricePct: pricePct, vol: vol,
      bigBuyAvg: bigBuyAvg, score: score, klines: state.klines, date: state.date, decimal: state.decimal
    });

    ai.score = score;
    ai.conf = confText;
    ai.tickCoverage = tickCoverage;
    ai.tickTruncated = tickTruncated;
    ai.limitState = limitState;
    ai.sealRatio = sealRatio;
    ai.signals = signals;
    ai.metrics = metrics;
    ai.factors = factors;
    ai.rr = rr;
    ai.texts = texts;
    return ai;
  }

  function renderRRStrip(rr) {
    var box = U.$('aiRR');
    if (!box) return;
    if (!rr) {
      box.innerHTML = '<div class="rr-empty">等待行情数据加载后自动计算 T+1 盈亏比…</div>';
      return;
    }
    var dec = state.decimal != null ? state.decimal : 2;
    var totSpan = rr.riskPct + rr.rewardPct;
    var curPos = totSpan > 1e-6 ? U.clamp(rr.riskPct / totSpan * 100, 14, 86) : 50;
    var evTxt = (rr.ev >= 0 ? '+' : '') + rr.ev.toFixed(2);
    var evCls = rr.ev >= 0.2 ? 'up' : (rr.ev < 0 ? 'down' : 'flat');
    var modeTxt = rr.hasKline ? ('日线ATR ' + rr.atrPct.toFixed(1) + '%') : '盘中估算';

    var anchors = [];
    anchors.push('<span class="rr-chip"><i>分时均线</i><b>' + rr.avg.toFixed(dec) + '</b></span>');
    if (rr.bigBuyAvg > 0) anchors.push('<span class="rr-chip"><i>主力买均</i><b>' + rr.bigBuyAvg.toFixed(dec) + '</b></span>');
    if (rr.hasKline && rr.ma5 > 0) anchors.push('<span class="rr-chip"><i>5日线</i><b>' + rr.ma5.toFixed(dec) + '</b></span>');
    if (rr.hasKline && rr.high20 > 0) anchors.push('<span class="rr-chip"><i>20日前高</i><b>' + rr.high20.toFixed(dec) + '</b></span>');

    box.innerHTML =
      '<div class="rr-left">' +
        '<div class="rr-head">' +
          '<span class="rr-title">T+1 盈亏比</span>' +
          '<span class="rr-mode">' + modeTxt + '</span>' +
        '</div>' +
        '<div class="rr-main">' +
          '<span class="rr-val num ' + rr.grade.c + '">' + rr.rr.toFixed(2) + ' : 1</span>' +
          '<span class="rr-badge ' + rr.grade.c + '">' + rr.grade.t + '</span>' +
        '</div>' +
        '<div class="rr-meta">综合期望 <b class="num ' + evCls + '">' + evTxt + '</b> · 含T+1缓冲风险 -' + rr.riskPct.toFixed(1) + '%</div>' +
      '</div>' +
      '<div class="rr-mid">' +
        '<div class="rr-ends">' +
          '<span class="rr-end-l">止损 <b class="num down">' + rr.stopPrice.toFixed(dec) + '</b> <i class="num">(-' + rr.stopDistPct.toFixed(1) + '%)</i></span>' +
          '<span class="rr-end-c">现价 <b class="num">' + rr.price.toFixed(dec) + '</b></span>' +
          '<span class="rr-end-r">目标 <b class="num up">' + rr.targetPrice.toFixed(dec) + '</b> <i class="num">(+' + rr.rewardPct.toFixed(1) + '%)</i></span>' +
        '</div>' +
        '<div class="rr-track">' +
          '<span class="rr-risk-fill" style="width:' + curPos.toFixed(1) + '%"></span>' +
          '<span class="rr-rew-fill" style="left:' + curPos.toFixed(1) + '%;width:' + (100 - curPos).toFixed(1) + '%"></span>' +
          '<span class="rr-pin" style="left:' + curPos.toFixed(1) + '%"></span>' +
        '</div>' +
        '<div class="rr-subs">' +
          '<span>防守：' + rr.stopLabel + '</span>' +
          '<span>阻力：' + rr.targetLabel + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="rr-right">' + anchors.join('') + '</div>';
  }

  function renderAI(cutoff, preSnap) {
    var ai = computeAI(cutoff, preSnap);
    var badge = U.$('aiBadge'), scoreEl = U.$('aiScore'), levelEl = U.$('aiLevel'), confEl = U.$('aiConf');
    var thr = U.$('aiThr');
    if (thr) thr.textContent = U.fmtMoney(state.threshold);

    if (!ai.ok) {
      badge.textContent = '暂无数据';
      badge.className = 'ai-badge';
      scoreEl.textContent = '--';
      levelEl.textContent = '休市或数据未加载';
      levelEl.style.color = '';
      if (confEl) confEl.textContent = '置信度：--';
      U.$('aiSignals').innerHTML = '';
      U.$('aiMetrics').innerHTML = '';
      renderRRStrip(null);
      if (U.$('aiFactors')) U.$('aiFactors').innerHTML = '';
      U.$('aiText').innerHTML = '<div class="seg">暂无足够行情数据，等待行情加载后自动生成量化分析。</div>';
      Chart.drawGauge(null);
      Chart.drawFlow(cutoff);
      return;
    }

    var lv = scoreLevel(ai.score);
    badge.textContent = lv.t;
    badge.className = 'ai-badge ' + lv.c;
    scoreEl.textContent = ai.score;
    levelEl.textContent = lv.t + (state.hover >= 0 ? ('（截至 ' + U.fmtMin(state.hover) + '）') : '');
    levelEl.style.color = Chart.scoreColor(ai.score);
    if (confEl) confEl.textContent = '置信度：' + ai.conf.split('（')[0] + (ai.tickTruncated ? (' · 覆盖' + (ai.tickCoverage * 100).toFixed(0) + '%') : '');

    var i, sig = '';
    for (i = 0; i < ai.signals.length; i++) {
      sig += '<span class="sig ' + ai.signals[i].c + '">' + ai.signals[i].t + '</span>';
    }
    U.$('aiSignals').innerHTML = sig || '<span class="sig">信号不足</span>';

    var m = '';
    for (i = 0; i < ai.metrics.length; i++) {
      m += '<div class="cell"><div class="k">' + ai.metrics[i].k + '</div><div class="v num ' + ai.metrics[i].c + '">' + ai.metrics[i].v + '</div><div class="s">' + ai.metrics[i].s + '</div></div>';
    }
    U.$('aiMetrics').innerHTML = m;

    renderRRStrip(ai.rr);

    var fBox = U.$('aiFactors');
    if (fBox) {
      var fh = '<div class="factor-title"><span>五维评分因子拆解（基准 50 分）</span><span class="num">净贡献 ' + (ai.score - 50 >= 0 ? '+' : '') + (ai.score - 50) + '</span></div>';
      for (i = 0; i < ai.factors.length; i++) {
        var f = ai.factors[i];
        var pctW = Math.min(50, Math.abs(f.val) / f.max * 50);
        var fCls = f.val > 0.05 ? 'up' : (f.val < -0.05 ? 'down' : 'flat');
        var barCls = f.val >= 0 ? 'pos' : 'neg';
        var valStr = (f.val > 0 ? '+' : '') + f.val.toFixed(1);
        fh += '<div class="factor-row">' +
          '<span class="factor-name">' + f.name + '</span>' +
          '<span class="factor-track"><span class="factor-mid"></span><span class="factor-fill ' + barCls + '" style="width:' + pctW.toFixed(1) + '%"></span></span>' +
          '<span class="factor-val num ' + fCls + '">' + valStr + '</span>' +
        '</div>';
      }
      fBox.innerHTML = fh;
    }

    var tx = '';
    for (i = 0; i < ai.texts.length; i++) {
      tx += '<div class="seg">' + ai.texts[i] + '</div>';
    }
    U.$('aiText').innerHTML = tx;

    Chart.drawGauge(ai.score);
    Chart.drawFlow(cutoff);
  }

  Radar.ai = {
    scoreLevel: scoreLevel,
    computeRR: computeRR,
    computeAI: computeAI,
    renderAI: renderAI
  };
})(window);
