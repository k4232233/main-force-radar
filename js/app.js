/* ==========================================================================
   app.js — 页面渲染、交互控制、无障碍键盘与触控生命周期、主循环入口（ES5 兼容）
   ========================================================================== */
(function (global) {
  var Radar = global.Radar = global.Radar || {};
  var CONF = Radar.CONF;
  var state = Radar.state;
  var plot = Radar.plot;
  var U = Radar.util;
  var API = Radar.api;
  var Chart = Radar.chart;
  var AI = Radar.ai;

  var timer = null;
  var sugTimer = null, sugIdx = -1, sugList = [];
  var resizeTimer = null;
  var moveRaf = null, pendingMove = null;
  var lastTipIdx = -1, tipW = 230, tipH = 110, wrapW = 800;
  var detailOpen = false, lastDetailTrigger = null;

  var raf = global.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
  var caf = global.cancelAnimationFrame || function (id) { clearTimeout(id); };

  function isCoarsePointer() {
    return !!(global.matchMedia && global.matchMedia('(pointer: coarse)').matches);
  }

  function setBanner(msg) {
    var b = U.$('banner');
    if (!b) return;
    if (msg) {
      b.textContent = msg;
      b.className = 'banner show';
    } else {
      b.textContent = '';
      b.className = 'banner';
    }
  }

  /* 股票名称与实时概览栏 */
  function renderStockHeader(cutoff, preSnap) {
    var nm = state.name || state.code || '加载中…';
    var mk = U.marketLabel(state.secid, state.code);
    U.$('stockName').textContent = nm;
    U.$('stockCode').textContent = mk + ' ' + (state.code || '');
    document.title = (state.name ? state.name + ' (' + state.code + ') · ' : '') + '主力雷达 · 分时大单监控';

    var tr = state.trends, bar = null, i;
    if (cutoff >= 0 && tr[cutoff]) {
      bar = tr[cutoff];
      U.$('stockTimeTag').textContent = '快照 ' + U.fmtMin(cutoff);
    } else {
      for (i = tr.length - 1; i >= 0; i--) {
        if (tr[i]) { bar = tr[i]; break; }
      }
      U.$('stockTimeTag').textContent = '实时';
    }

    var pEl = U.$('stockPrice'), cEl = U.$('stockChg');
    if (bar && state.preClose > 0) {
      var p = bar[2], chg = p - state.preClose, pPct = chg / state.preClose * 100, cl = U.cls(chg);
      pEl.textContent = p.toFixed(state.decimal);
      pEl.className = 'stock-price num ' + cl;
      cEl.textContent = U.sign(chg) + chg.toFixed(state.decimal) + ' (' + U.sign(pPct) + pPct.toFixed(2) + '%)';
      cEl.className = 'stock-chg num ' + cl;
    } else {
      pEl.textContent = '--'; pEl.className = 'stock-price num flat';
      cEl.textContent = '-- (--)'; cEl.className = 'stock-chg num flat';
    }

    var snap = preSnap || (cutoff >= 0 ? API.snapshotAt(cutoff) : null);
    var tot = snap ? snap.totals : state.totals;
    if (tot) {
      var bigAll = tot.buyBig + tot.sellBig, allTot = tot.buyAll + tot.sellAll;
      U.$('kpiBuy').textContent = U.fmtMoney(tot.buyBig);
      U.$('kpiSell').textContent = U.fmtMoney(tot.sellBig);
      var netEl = U.$('kpiNet');
      netEl.textContent = (tot.netBig > 0 ? '+' : '') + U.fmtMoney(tot.netBig);
      netEl.className = 'v num ' + U.cls(tot.netBig);
      U.$('kpiRatio').textContent = allTot > 0 ? (bigAll / allTot * 100).toFixed(1) + '%' : '0.0%';
    } else {
      U.$('kpiBuy').textContent = '--';
      U.$('kpiSell').textContent = '--';
      U.$('kpiNet').textContent = '--';
      U.$('kpiNet').className = 'v num flat';
      U.$('kpiRatio').textContent = '--';
    }
  }

  /* 悬浮提示（仅在分钟变化时更新 innerHTML 并缓存尺寸，使用 transform 定位消除逐像素回流） */
  function tipHTML(i) {
    var tr = state.trends[i];
    if (!tr) return '';
    var agg = state.minuteAgg || {}, a = agg[i];
    var chg = tr[2] - state.preClose, pPct = state.preClose ? chg / state.preClose * 100 : 0;
    var safeTitle = U.escHtml(state.name || state.code);
    var h = '<b>' + safeTitle + ' · ' + U.fmtMin(i) + '</b><br/>价格 <b>' + tr[2].toFixed(state.decimal) + '</b>　均价 ' + tr[7].toFixed(state.decimal);
    h += '<br/>涨跌 <span class="' + U.cls(chg) + '">' + U.sign(chg) + chg.toFixed(state.decimal) + ' (' + U.sign(pPct) + pPct.toFixed(2) + '%)</span>';
    h += '<br/>成交 ' + tr[5].toFixed(0) + '手 / ' + U.fmtMoney(tr[6]);
    if (a) {
      h += '<br/>大单买 <span class="up">' + U.fmtMoney(a.buyBig) + '</span>　卖 <span class="down">' + U.fmtMoney(a.sellBig) + '</span><br/>净额 <span class="' + U.cls(a.buyBig - a.sellBig) + '">' + U.fmtMoney(a.buyBig - a.sellBig) + '</span>（' + a.bigCnt + ' 笔）';
    }
    return h;
  }

  function showTip(i, px, py) {
    var tip = U.$('tip');
    if (lastTipIdx !== i) {
      tip.innerHTML = tipHTML(i);
      tip.className = 'tip show';
      tip.setAttribute('aria-hidden', 'false');
      var wrap = U.$('chart').parentNode;
      wrapW = wrap.clientWidth || 800;
      tipW = tip.offsetWidth || 230;
      tipH = tip.offsetHeight || 110;
      lastTipIdx = i;
    } else if (tip.className.indexOf('show') < 0) {
      tip.className = 'tip show';
      tip.setAttribute('aria-hidden', 'false');
    }

    var left = px + 14, top = py + 10;
    if (wrapW < 520) {
      left = Math.min(Math.max(8, px - tipW / 2), Math.max(8, wrapW - tipW - 8));
      top = py - tipH - 20;
      if (top < 42) top = py + 24;
    } else {
      if (left + tipW + 8 > wrapW) left = px - tipW - 14;
    }
    var tx = Math.round(Math.max(4, left));
    var ty = Math.round(Math.max(4, top));
    tip.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0)';
  }

  function hideTip() {
    var tip = U.$('tip');
    if (!tip) return;
    tip.className = 'tip';
    tip.setAttribute('aria-hidden', 'true');
    lastTipIdx = -1;
  }

  function updateDetailBackdrop(show) {
    var bd = U.$('detailBackdrop');
    if (!bd) return;
    var isMobile = (global.innerWidth || 1024) <= 600;
    if (show && isMobile) {
      bd.className = 'detail-backdrop show';
      bd.setAttribute('aria-hidden', 'false');
    } else {
      bd.className = 'detail-backdrop';
      bd.setAttribute('aria-hidden', 'true');
    }
  }

  function showMinute(i, triggerEl) {
    var tr = state.trends[i];
    if (!tr) return;
    var agg = state.minuteAgg[i] || { buyBig: 0, sellBig: 0, bigCnt: 0 };
    var rows = [], src = state.bigTicks || [], k, t;
    for (k = 0; k < src.length; k++) {
      t = src[k];
      if ((t.mIdx != null ? t.mIdx : U.minuteIdx(t.t)) === i) rows.push(t);
    }
    rows.sort(function (a, b) { return b.amt - a.amt; });

    var chg = tr[2] - state.preClose;
    var list = '';
    if (rows.length) {
      for (var m = 0; m < rows.length; m++) {
        var t2 = rows[m];
        list += '<tr><td>' + U.escHtml(t2.t.slice(0, 5)) + '</td><td class="num">' + t2.price.toFixed(state.decimal) + '</td><td class="num">' + t2.vol + '</td><td class="num">' + U.fmtMoney(t2.amt) + '</td><td><span class="tag' + (t2.bs === '2' ? 'B' : 'S') + '">' + (t2.bs === '2' ? 'B' : 'S') + '</span></td></tr>';
      }
    } else {
      list = '<tr><td colspan="5" class="empty">该分钟无 ≥ ' + U.fmtMoney(state.threshold) + ' 的单笔大单</td></tr>';
    }

    var safeTitle = U.escHtml(state.name || state.code);
    var detailEl = U.$('detail');
    detailEl.innerHTML =
      '<div class="detail-head">' +
        '<h3 id="detailTitle">' + safeTitle + ' · ' + U.fmtMin(i) + ' 分钟明细</h3>' +
        '<button type="button" class="x" id="dx" aria-label="关闭分钟明细">✕</button>' +
      '</div>' +
      '<div class="mstats">' +
        '<div><div class="k">收盘价</div><div class="v num">' + tr[2].toFixed(state.decimal) + '</div></div>' +
        '<div><div class="k">涨跌</div><div class="v ' + U.cls(chg) + '">' + U.sign(chg) + chg.toFixed(state.decimal) + '</div></div>' +
        '<div><div class="k">大单净额</div><div class="v ' + U.cls(agg.buyBig - agg.sellBig) + '">' + U.fmtMoney(agg.buyBig - agg.sellBig) + '</div></div>' +
        '<div><div class="k">买额</div><div class="v up">' + U.fmtMoney(agg.buyBig) + '</div></div>' +
        '<div><div class="k">卖额</div><div class="v down">' + U.fmtMoney(agg.sellBig) + '</div></div>' +
        '<div><div class="k">大单笔数</div><div class="v num">' + (agg.bigCnt || 0) + '</div></div>' +
      '</div>' +
      '<table><colgroup><col style="width:24%"><col style="width:22%"><col style="width:18%"><col style="width:22%"><col style="width:14%"></colgroup>' +
      '<thead><tr><th>时间</th><th>价格</th><th>手数</th><th>金额</th><th>方向</th></tr></thead><tbody>' + list + '</tbody></table>';

    lastDetailTrigger = triggerEl || document.activeElement;
    detailOpen = true;
    detailEl.className = 'detail show';
    updateDetailBackdrop(true);

    var dx = U.$('dx');
    if (dx) {
      dx.onclick = function () { hideDetail(true); };
      try { dx.focus(); } catch (e) {}
    }
  }

  function hideDetail(restoreFocus) {
    var detailEl = U.$('detail');
    if (!detailEl) return;
    detailEl.className = 'detail';
    updateDetailBackdrop(false);
    var wasOpen = detailOpen;
    detailOpen = false;
    if (wasOpen && restoreFocus && lastDetailTrigger && lastDetailTrigger.focus) {
      try { lastDetailTrigger.focus(); } catch (e) {}
    }
    lastDetailTrigger = null;
  }

  /* 右侧大单明细列表（直接读取已排序的 state.bigTicks，支持键盘 Enter/Space 打开明细） */
  function renderTicks(cutoff) {
    var src = state.bigTicks || [], big = [], i, t;
    if (cutoff < 0) {
      big = src;
    } else {
      for (i = 0; i < src.length; i++) {
        t = src[i];
        if ((t.mIdx != null ? t.mIdx : U.minuteIdx(t.t)) <= cutoff) big.push(t);
      }
    }
    U.$('bigcount').textContent = '共 ' + big.length + ' 笔 ≥ ' + U.fmtMoney(state.threshold) + (state.hover >= 0 ? ('（截至 ' + U.fmtMin(state.hover) + '）') : '');
    var rows = big.slice(-30).reverse();
    var html = '';
    if (rows.length) {
      for (i = 0; i < rows.length; i++) {
        t = rows[i];
        var mIdx = t.mIdx != null ? t.mIdx : U.minuteIdx(t.t);
        var dirTxt = t.bs === '2' ? '买入' : '卖出';
        var label = U.escHtml(t.t + '，价格 ' + t.price.toFixed(state.decimal) + '，' + t.vol + '手，金额 ' + U.fmtMoney(t.amt) + '，' + dirTxt + '，点击查看该分钟明细');
        html += '<tr data-i="' + mIdx + '" tabindex="0" role="button" aria-label="' + label + '">' +
          '<td class="num">' + U.escHtml(t.t) + '</td>' +
          '<td class="num">' + t.price.toFixed(state.decimal) + '</td>' +
          '<td class="num">' + t.vol + '</td>' +
          '<td class="num">' + U.fmtMoney(t.amt) + '</td>' +
          '<td><span class="tag' + (t.bs === '2' ? 'B' : 'S') + '">' + (t.bs === '2' ? 'B' : 'S') + '</span></td>' +
        '</tr>';
      }
    } else {
      html = '<tr><td colspan="5" class="empty-cell">当前阈值下暂无大单记录（可调低阈值）</td></tr>';
    }
    U.$('tlist').innerHTML = html;
  }

  function renderAt(cutoff) {
    var snap = API.snapshotAt(cutoff);
    renderStockHeader(cutoff, snap);
    Chart.drawChart();
    renderTicks(cutoff);
    AI.renderAI(cutoff, snap);
  }

  /* 根据近10日日均成交额（无日K时降级用盘中推算全天额）推荐合适的大单阈值档位 */
  function recommendThreshold() {
    var klines = state.klines || [], curDate = state.date || '';
    var hist = [], i;
    for (i = 0; i < klines.length; i++) {
      if (klines[i] && klines[i].date !== curDate && klines[i].amt > 0) hist.push(klines[i]);
    }
    var avgAmt = 0, srcLabel = '';
    if (hist.length >= 3) {
      var n = Math.min(hist.length, 10), sum = 0;
      for (i = hist.length - n; i < hist.length; i++) sum += hist[i].amt;
      avgAmt = sum / n;
      srcLabel = '近' + n + '日均额 ' + U.fmtMoney(avgAmt);
    } else if (state.trends && state.trends.length) {
      var trAmt = 0, trN = 0;
      for (i = 0; i < state.trends.length; i++) {
        if (state.trends[i]) { trAmt += state.trends[i][6] || 0; trN++; }
      }
      if (trN >= 15 && trAmt > 0) {
        avgAmt = trAmt * (240 / trN);
        srcLabel = '盘中预估全天额 ' + U.fmtMoney(avgAmt);
      }
    }
    if (!(avgAmt > 0)) return null;
    var thr;
    if (avgAmt >= 80e8) thr = 1000e4;
    else if (avgAmt >= 35e8) thr = 500e4;
    else if (avgAmt >= 12e8) thr = 200e4;
    else if (avgAmt >= 3e8) thr = 100e4;
    else thr = 50e4;
    return { threshold: thr, reason: srcLabel };
  }

  function updateChipRec() {
    var box = U.$('chips');
    if (!box) return;
    var rec = recommendThreshold();
    var btns = box.getElementsByTagName('button');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var val = +b.getAttribute('data-v');
      var baseTxt = b.getAttribute('data-label') || b.textContent;
      var isOn = val === state.threshold;
      var isRec = !!(rec && rec.threshold === val);
      b.className = (isOn ? 'on' : '') + (isRec ? (isOn ? ' rec' : 'rec') : '');
      if (isRec) {
        b.innerHTML = U.escHtml(baseTxt) + '<span class="rec-tag" aria-hidden="true">荐</span>';
        b.title = '按' + rec.reason + '推荐此大单阈值';
        b.setAttribute('aria-label', baseTxt + '（推荐：按' + rec.reason + '）');
      } else {
        b.textContent = baseTxt;
        b.title = '';
        b.removeAttribute('aria-label');
      }
    }
  }

  function renderAll() {
    var cutoff = state.hover >= 0 ? state.hover : -1;
    U.$('tradedate').textContent = state.date ? ('交易日 ' + state.date) : '';
    updateChipRec();
    renderAt(cutoff);
    U.$('q').placeholder = (state.name ? state.name + ' ' : '') + state.code + '，输入代码/名称切换';
  }

  function clearHover() {
    if (moveRaf) {
      caf(moveRaf);
      moveRaf = null;
    }
    pendingMove = null;
    hideTip();
    if (state.hover !== -1) {
      state.hover = -1;
      renderAt(-1);
    }
  }

  /* 本地快照缓存（最多保留最近3只标的，供东财夜间/盘前清库及周末复盘大单兜底） */
  function saveSnapCache() {
    if (!state.secid || !state.ticks.length || !state.trends.length || !state.date) return;
    try {
      if (!global.localStorage) return;
      var key = 'mfr_snap_' + state.secid;
      var payload = JSON.stringify({
        secid: state.secid, code: state.code, name: state.name, date: state.date,
        preClose: state.preClose, decimal: state.decimal,
        trends: state.trends, ticks: state.ticks
      });
      if (payload.length > 900000) return;
      var rawIdx = global.localStorage.getItem('mfr_snap_idx');
      var idx = rawIdx ? JSON.parse(rawIdx) : [];
      var next = [state.secid], i;
      for (i = 0; i < idx.length && next.length < 3; i++) {
        if (idx[i] && idx[i] !== state.secid) next.push(idx[i]);
      }
      for (i = 0; i < idx.length; i++) {
        if (next.indexOf(idx[i]) < 0) global.localStorage.removeItem('mfr_snap_' + idx[i]);
      }
      global.localStorage.setItem(key, payload);
      global.localStorage.setItem('mfr_snap_idx', JSON.stringify(next));
    } catch (e) {}
  }

  function restoreSnapCache(secid) {
    try {
      if (!global.localStorage) return false;
      var raw = global.localStorage.getItem('mfr_snap_' + secid);
      if (!raw) return false;
      var c = JSON.parse(raw);
      if (!c || !c.ticks || !c.ticks.length) return false;
      if (state.trends.length && state.date && c.date && c.date !== state.date) return false;
      if (!state.trends.length && c.trends && c.trends.length) {
        state.trends = c.trends;
        state.preClose = c.preClose || state.preClose;
        state.decimal = c.decimal != null ? c.decimal : state.decimal;
        state.date = c.date || state.date;
        if (!state.name && c.name) state.name = c.name;
      }
      state.ticks = c.ticks;
      state.seen = {};
      state.seenN = c.ticks.length;
      state.fromCache = true;
      return true;
    } catch (e) { return false; }
  }

  function setStatus(ok) {
    var dot = U.$('dot');
    if (ok) {
      dot.className = 'dot live';
      var st = U.tradingStatus(), ph = U.emDataPhase();
      if (state.paused) U.$('status').textContent = '已暂停（' + st + '）';
      else if (state.fromCache) U.$('status').textContent = st + '（本地大单复盘）';
      else if (ph !== 'live' && state.loaded) U.$('status').textContent = st + '（收盘数据已定格）';
      else U.$('status').textContent = st;
    } else {
      dot.className = 'dot err';
      U.$('status').textContent = '连接异常，重试中';
    }
  }

  function updateBanner(errs) {
    var ph = U.emDataPhase();
    var hasTrends = state.trends.length > 0, hasTicks = state.ticks.length > 0;
    if (errs >= 2 && !hasTrends && !hasTicks) {
      setBanner('东方财富接口连接超时，正在自动重试…（可稍后点击“刷新”）');
      setStatus(false);
    } else if (hasTrends && !hasTicks) {
      var tip = ph === 'clear'
        ? '东财逐笔大单在夜间/盘前清库时段（工作日 20:00–次日 09:14）及周末可能被服务端清空，当前仅展示分时走势（盘中/盘后浏览过的标的会自动缓存本地复盘；交易日 09:15 自动恢复）。'
        : '当前暂未获取到逐笔大单明细，可稍后点击“刷新”重试。';
      setBanner(tip);
      setStatus(true);
    } else if (!hasTrends && !hasTicks) {
      setBanner(ph === 'clear'
        ? '当前处于东财盘前/夜间清库或周末休市时段，暂无当日数据；交易日 09:15 集合竞价起自动恢复。'
        : '接口已连通，但当前时段暂无成交数据（可稍后点击“刷新”）。');
      setStatus(true);
    } else {
      setBanner('');
      setStatus(true);
    }
  }

  /* 定时刷新主循环 */
  function cycle(manual) {
    if (state.busy) return;
    if (!manual && state.paused) return;
    var ph = U.emDataPhase();
    if (!manual && ph !== 'live' && state.loaded) {
      setStatus(true);
      return;
    }
    state.busy = true;
    var reqToken = state.reqToken;
    var errs = 0;
    API.loadTrends(!!manual, function (e1) {
      if (reqToken !== state.reqToken) return;
      if (e1) errs++;
      API.loadTicks(false, function (e2) {
        if (reqToken !== state.reqToken) return;
        if (e2) errs++;
        if (state.ticks.length > 0) {
          state.fromCache = false;
          saveSnapCache();
        } else if (ph === 'clear') {
          restoreSnapCache(state.secid);
        }
        if (errs === 0 && (state.trends.length > 0 || state.ticks.length > 0)) state.loaded = true;
        API.mergeAuction();
        API.aggregate();
        renderAll();
        U.$('updtime').textContent = U.nowTime();
        updateBanner(errs);
        state.busy = false;
      });
    });
  }

  function loadStock(secid, name, code, cb) {
    hideDetail(false);
    clearHover();
    state.reqToken = (state.reqToken || 0) + 1;
    var reqToken = state.reqToken;
    state.secid = secid;
    state.name = name || '';
    state.code = code || secid.replace(/^[01]\./, '');
    state.preClose = 0;
    state.ticks = [];
    state.bigTicks = [];
    state.auction = [];
    state.seen = {};
    state.seenN = 0;
    state.trends = [];
    state.klines = [];
    state.minuteAgg = {};
    state.totals = null;
    state.loaded = false;
    state.fromCache = false;
    state.hover = -1;

    U.$('q').value = state.code || '';
    U.$('updtime').textContent = '加载中…';
    renderStockHeader(-1);

    API.loadKlines(secid, function () {
      if (reqToken !== state.reqToken || state.secid !== secid) return;
      updateChipRec();
      if (state.trends.length || state.ticks.length) {
        var cutoff = state.hover >= 0 ? state.hover : -1;
        AI.renderAI(cutoff, API.snapshotAt(cutoff));
      }
    });

    state.busy = true;
    var errs = 0;
    function finishLoad() {
      if (reqToken !== state.reqToken) return;
      if (state.ticks.length > 0) {
        state.fromCache = false;
        saveSnapCache();
      } else if (U.emDataPhase() === 'clear') {
        restoreSnapCache(state.secid);
      }
      if (errs === 0 && (state.trends.length > 0 || state.ticks.length > 0)) state.loaded = true;
      API.mergeAuction();
      API.aggregate();
      renderAll();
      U.$('updtime').textContent = U.nowTime();
      updateBanner(errs);
      state.busy = false;
      if (cb) cb();
    }
    API.loadTrends(true, function (e1) {
      if (reqToken !== state.reqToken) return;
      if (e1) errs++;
      API.loadTicks(true, function (e2) {
        if (reqToken !== state.reqToken) return;
        if (e2) errs++;
        if (state.seenN >= 1800) {
          API.loadTicks(false, function () {
            if (reqToken !== state.reqToken) return;
            finishLoad();
          });
        } else {
          finishLoad();
        }
      });
    });
  }

  /* 搜索建议绑定（完整 Combobox ARIA + XSS 转义 + Escape 关闭） */
  function closeSug() {
    var sug = U.$('sug'), q = U.$('q');
    sug.className = 'sug';
    q.setAttribute('aria-expanded', 'false');
    q.removeAttribute('aria-activedescendant');
    sugIdx = -1;
  }

  function bindSearch() {
    var qEl = U.$('q'), sugEl = U.$('sug');
    qEl.oninput = function () {
      var v = this.value.replace(/^\s+|\s+$/g, '');
      if (sugTimer) clearTimeout(sugTimer);
      if (!v) { closeSug(); return; }
      sugTimer = setTimeout(function () {
        API.searchSuggest(v, function (j) {
          sugList = (j && j.QuotationCodeTable && j.QuotationCodeTable.Data) || [];
          sugIdx = -1;
          var html = '';
          if (sugList.length) {
            for (var i = 0; i < sugList.length; i++) {
              html += '<span class="it" id="sug-opt-' + i + '" role="option" aria-selected="false" data-i="' + i + '">' +
                '<span class="nm">' + U.escHtml(sugList[i].Name) + '</span>' +
                '<span class="cd">' + U.escHtml(sugList[i].Code) + ' · ' + U.escHtml(sugList[i].SecurityTypeName || '') + '</span>' +
              '</span>';
            }
          } else {
            html = '<span class="it empty-it" role="option" aria-disabled="true"><span class="nm">无匹配结果</span></span>';
          }
          sugEl.innerHTML = html;
          sugEl.className = 'sug show';
          qEl.setAttribute('aria-expanded', 'true');
          qEl.removeAttribute('aria-activedescendant');
        });
      }, 280);
    };

    sugEl.onclick = function (e) {
      var el = e.target;
      while (el && el !== sugEl && !el.getAttribute('data-i')) el = el.parentNode;
      if (!el || el === sugEl) return;
      var s = sugList[+el.getAttribute('data-i')];
      if (!s) return;
      closeSug();
      loadStock(s.QuoteID, s.Name, s.Code);
    };

    qEl.onkeydown = function (e) {
      if (e.keyCode === 27) {
        closeSug();
        return;
      }
      var items = sugEl.getElementsByTagName('span');
      var arr = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].getAttribute('data-i') != null) arr.push(items[i]);
      }
      if (e.keyCode === 40) {
        e.preventDefault();
        sugIdx = Math.min(sugIdx + 1, arr.length - 1);
      } else if (e.keyCode === 38) {
        e.preventDefault();
        sugIdx = Math.max(sugIdx - 1, -1);
      } else if (e.keyCode === 13) {
        var s = sugList[sugIdx >= 0 ? sugIdx : 0];
        if (s) { closeSug(); loadStock(s.QuoteID, s.Name, s.Code); }
        return;
      } else return;

      for (i = 0; i < arr.length; i++) {
        var active = (i === sugIdx);
        arr[i].className = arr[i].className.replace(/\s*act/g, '') + (active ? ' act' : '');
        arr[i].setAttribute('aria-selected', active ? 'true' : 'false');
      }
      if (sugIdx >= 0 && arr[sugIdx]) {
        qEl.setAttribute('aria-activedescendant', arr[sugIdx].id);
      } else {
        qEl.removeAttribute('aria-activedescendant');
      }
    };

    document.addEventListener('click', function (e) {
      var n = e.target;
      while (n && n !== document.body && !(n.className && ('' + n.className).indexOf('searchwrap') >= 0)) {
        n = n.parentNode;
      }
      if (!n || n === document.body) closeSug();
    });
  }

  /* 控件与图表交互绑定 */
  function bindCtrl() {
    U.$('iv').onchange = start;
    U.$('pause').onclick = function () {
      state.paused = !state.paused;
      this.textContent = state.paused ? '继续' : '暂停';
      this.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
      setStatus(true);
      if (!state.paused) cycle(true);
    };
    U.$('refresh').onclick = function () { cycle(true); };

    var ar = U.$('aiRecalc');
    if (ar) {
      ar.onclick = function () {
        var cutoff = state.hover >= 0 ? state.hover : -1;
        AI.renderAI(cutoff, API.snapshotAt(cutoff));
      };
    }

    var html = '';
    for (var i = 0; i < CONF.CHIPS.length; i++) {
      var isOn = CONF.CHIPS[i][1] === state.threshold;
      html += '<button type="button" data-v="' + CONF.CHIPS[i][1] + '" data-label="' + CONF.CHIPS[i][0] + '" class="' + (isOn ? 'on' : '') + '" aria-pressed="' + (isOn ? 'true' : 'false') + '">' + CONF.CHIPS[i][0] + '</button>';
    }
    U.$('chips').innerHTML = html;
    U.$('chips').onclick = function (e) {
      var b = e.target;
      while (b && b !== U.$('chips') && b.tagName !== 'BUTTON') b = b.parentNode;
      if (!b || b.tagName !== 'BUTTON') return;
      state.threshold = +b.getAttribute('data-v');
      var btns = U.$('chips').getElementsByTagName('button');
      for (var k = 0; k < btns.length; k++) {
        var on = (btns[k] === b);
        btns[k].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      API.aggregate();
      renderAll();
    };

    function activateTickRow(target) {
      var tr = target;
      while (tr && tr.tagName !== 'TR' && tr !== U.$('tlist')) tr = tr.parentNode;
      if (tr && tr.getAttribute && tr.getAttribute('data-i')) {
        showMinute(+tr.getAttribute('data-i'), tr);
      }
    }

    U.$('tlist').onclick = function (e) { activateTickRow(e.target); };
    U.$('tlist').onkeydown = function (e) {
      if (e.keyCode === 13 || e.keyCode === 32) {
        var tr = e.target;
        while (tr && tr.tagName !== 'TR' && tr !== U.$('tlist')) tr = tr.parentNode;
        if (tr && tr.getAttribute && tr.getAttribute('data-i')) {
          e.preventDefault();
          showMinute(+tr.getAttribute('data-i'), tr);
        }
      }
    };

    var bd = U.$('detailBackdrop');
    if (bd) {
      bd.onclick = function () { hideDetail(true); };
    }

    document.addEventListener('keydown', function (e) {
      if (e.keyCode === 27 && detailOpen) {
        e.preventDefault();
        hideDetail(true);
      }
    });

    var cv = U.$('chart');

    function flushMove() {
      moveRaf = null;
      if (!pendingMove) return;
      var pt = pendingMove;
      pendingMove = null;
      var idx = plot.first + Math.round((pt.x - plot.padL) / plot.plotW * plot.span);
      if (idx < plot.first) idx = plot.first;
      if (idx > 255) idx = 255;
      if (!state.trends[idx]) {
        if (state.hover !== -1) {
          state.hover = -1;
          renderAt(-1);
        }
        hideTip();
        return;
      }
      if (state.hover !== idx) {
        state.hover = idx;
        renderAt(idx);
      }
      showTip(idx, pt.x, pt.y);
    }

    function scheduleMove(clientX, clientY) {
      var r = cv.getBoundingClientRect();
      pendingMove = { x: clientX - r.left, y: clientY - r.top };
      if (!moveRaf) moveRaf = raf(flushMove);
    }

    cv.addEventListener('mousemove', function (e) {
      scheduleMove(e.clientX, e.clientY);
    });

    cv.addEventListener('mouseleave', function () {
      clearHover();
    });

    /* 触控手势生命周期：锁定单指 identifier + 支持横向拖动/纵向翻页 + touchcancel/blur 安全清理 */
    var touchStartX = 0, touchStartY = 0, touchScrub = false, activeTouchId = null;

    function findTouch(list, id) {
      if (!list) return null;
      for (var k = 0; k < list.length; k++) {
        if (list[k].identifier === id) return list[k];
      }
      return null;
    }

    function resetTouch() {
      activeTouchId = null;
      touchScrub = false;
      clearHover();
    }

    cv.addEventListener('touchstart', function (e) {
      if (!e.touches || !e.touches.length) return;
      /* 若已有活跃拖动指，忽略新落下的第二指避免跳变 */
      if (activeTouchId !== null) return;
      var t0 = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0] : e.touches[0];
      activeTouchId = t0.identifier;
      touchStartX = t0.clientX;
      touchStartY = t0.clientY;
      touchScrub = false;
    }, { passive: true });

    cv.addEventListener('touchmove', function (e) {
      if (activeTouchId === null) return;
      var t = findTouch(e.touches, activeTouchId);
      if (!t) return;
      var dx = Math.abs(t.clientX - touchStartX);
      var dy = Math.abs(t.clientY - touchStartY);
      if (touchScrub || (dx > 8 && dx > dy + 4)) {
        touchScrub = true;
        if (e.cancelable) e.preventDefault();
        scheduleMove(t.clientX, t.clientY);
      }
    }, { passive: false });

    cv.addEventListener('touchend', function (e) {
      if (activeTouchId === null) return;
      if (!findTouch(e.changedTouches, activeTouchId)) return;
      resetTouch();
    }, { passive: true });

    cv.addEventListener('touchcancel', function () {
      resetTouch();
    }, { passive: true });

    global.addEventListener('blur', function () {
      if (activeTouchId !== null || state.hover !== -1) {
        resetTouch();
      }
    });

    /* 点击/轻点大单气泡：按最近邻匹配并扩大触控容差（>= 44px 直径命中区） */
    cv.addEventListener('click', function (e) {
      var p = U.evtPos(e, cv), bs = plot.balls || [];
      var minHit = isCoarsePointer() ? 22 : 12;
      var best = null, bestDist = 1e9;
      for (var k = bs.length - 1; k >= 0; k--) {
        var b = bs[k];
        var dx = p.x - b.x, dy = p.y - b.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var hitR = Math.max(b.r + 6, minHit);
        if (dist <= hitR && dist < bestDist) {
          best = b;
          bestDist = dist;
        }
      }
      if (best) {
        showMinute(best.i, cv);
        return;
      }
      hideDetail(false);
    });

    global.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var cutoff = state.hover >= 0 ? state.hover : -1;
        Chart.drawChart();
        Chart.drawFlow(cutoff);
        if (detailOpen) updateDetailBackdrop(true);
      }, 120);
    });
  }

  function start() {
    if (timer) clearInterval(timer);
    timer = setInterval(function () { cycle(false); }, +U.$('iv').value);
  }

  function boot() {
    bindSearch();
    bindCtrl();
    var pr = API.parseStockParam();
    if (pr) {
      API.resolveCode(pr.code, function (err, r) {
        if (!err && r) {
          var nm = pr.name || r.name || '';
          loadStock(r.secid, nm, r.code, start);
        } else {
          loadStock(state.secid, state.name, state.code, start);
          setBanner('链接中的股票代码无法识别（' + pr.code + '），已显示默认标的。可把链接末尾的 xxxxxx 换成 6 位代码（如 #code=600519）。');
        }
      });
    } else {
      loadStock(state.secid, state.name, state.code, start);
    }
  }

  Radar.app = {
    renderStockHeader: renderStockHeader,
    recommendThreshold: recommendThreshold,
    renderAll: renderAll,
    loadStock: loadStock,
    start: start,
    boot: boot
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
