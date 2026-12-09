/* ==========================================================================
   app.js — 页面渲染、交互控制、搜索联动与主循环启动入口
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

  /* 股票名称与实时概览栏 */
  function renderStockHeader(cutoff) {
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

    var tot = (cutoff >= 0 ? API.snapshotAt(cutoff).totals : state.totals);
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

  /* 悬浮提示与分钟明细弹窗 */
  function tipHTML(i) {
    var tr = state.trends[i];
    if (!tr) return '';
    var agg = state.minuteAgg || {}, a = agg[i];
    var chg = tr[2] - state.preClose, pPct = state.preClose ? chg / state.preClose * 100 : 0;
    var h = '<b>' + (state.name || state.code) + ' · ' + U.fmtMin(i) + '</b><br/>价格 <b>' + tr[2].toFixed(state.decimal) + '</b>　均价 ' + tr[7].toFixed(state.decimal);
    h += '<br/>涨跌 <span class="' + U.cls(chg) + '">' + U.sign(chg) + chg.toFixed(state.decimal) + ' (' + U.sign(pPct) + pPct.toFixed(2) + '%)</span>';
    h += '<br/>成交 ' + tr[5].toFixed(0) + '手 / ' + U.fmtMoney(tr[6]);
    if (a) {
      h += '<br/>大单买 <span class="up">' + U.fmtMoney(a.buyBig) + '</span>　卖 <span class="down">' + U.fmtMoney(a.sellBig) + '</span><br/>净额 <span class="' + U.cls(a.buyBig - a.sellBig) + '">' + U.fmtMoney(a.buyBig - a.sellBig) + '</span>（' + a.bigCnt + ' 笔）';
    }
    return h;
  }

  function showTip(i, px, py) {
    var tip = U.$('tip');
    tip.innerHTML = tipHTML(i);
    tip.className = 'tip show';
    var wrap = U.$('chart').parentNode;
    var ww = wrap.clientWidth || 800;
    var tw = tip.offsetWidth || 230;
    var th = tip.offsetHeight || 110;
    var left = px + 14, top = py + 10;
    if (ww < 520) {
      /* 手机端优先显示在手指上方并左右居中防遮挡 */
      left = Math.min(Math.max(8, px - tw / 2), Math.max(8, ww - tw - 8));
      top = py - th - 20;
      if (top < 42) top = py + 24;
    } else {
      if (left + tw + 8 > ww) left = px - tw - 14;
    }
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = Math.max(4, top) + 'px';
  }

  function hideTip() { U.$('tip').className = 'tip'; }

  function showMinute(i) {
    var tr = state.trends[i];
    if (!tr) return;
    var agg = state.minuteAgg[i] || { buyBig: 0, sellBig: 0, bigCnt: 0 };
    var rows = [];
    for (var k = 0; k < state.ticks.length; k++) {
      var t = state.ticks[k];
      if (U.minuteIdx(t.t) === i && t.amt >= state.threshold) rows.push(t);
    }
    rows.sort(function (a, b) { return b.amt - a.amt; });

    var chg = tr[2] - state.preClose;
    var list = '';
    if (rows.length) {
      for (var m = 0; m < rows.length; m++) {
        var t2 = rows[m];
        list += '<tr><td>' + t2.t.slice(0, 5) + '</td><td class="num">' + t2.price.toFixed(state.decimal) + '</td><td class="num">' + t2.vol + '</td><td class="num">' + U.fmtMoney(t2.amt) + '</td><td><span class="tag' + (t2.bs === '2' ? 'B' : 'S') + '">' + (t2.bs === '2' ? 'B' : 'S') + '</span></td></tr>';
      }
    } else {
      list = '<tr><td colspan="5" class="empty">该分钟无 ≥ ' + U.fmtMoney(state.threshold) + ' 的单笔大单</td></tr>';
    }

    U.$('detail').innerHTML =
      '<h3>' + (state.name || state.code) + ' · ' + U.fmtMin(i) + ' 分钟明细<button class="x" id="dx">✕</button></h3>' +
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
    U.$('detail').className = 'detail show';
    var dx = U.$('dx');
    if (dx) dx.onclick = hideDetail;
  }

  function hideDetail() { U.$('detail').className = 'detail'; }

  /* 右侧大单明细列表 */
  function renderTicks(cutoff) {
    var big = [], i, t;
    for (i = 0; i < state.ticks.length; i++) {
      t = state.ticks[i];
      if (t.amt >= state.threshold && (cutoff < 0 || U.minuteIdx(t.t) <= cutoff)) big.push(t);
    }
    U.$('bigcount').textContent = '共 ' + big.length + ' 笔 ≥ ' + U.fmtMoney(state.threshold) + (state.hover >= 0 ? ('（截至 ' + U.fmtMin(state.hover) + '）') : '');
    big.sort(function (a, b) { return a.t < b.t ? -1 : 1; });
    var rows = big.slice(-30).reverse();
    var html = '';
    if (rows.length) {
      for (i = 0; i < rows.length; i++) {
        t = rows[i];
        html += '<tr data-i="' + U.minuteIdx(t.t) + '"><td class="num">' + t.t + '</td><td class="num">' + t.price.toFixed(state.decimal) + '</td><td class="num">' + t.vol + '</td><td class="num">' + U.fmtMoney(t.amt) + '</td><td><span class="tag' + (t.bs === '2' ? 'B' : 'S') + '">' + (t.bs === '2' ? 'B' : 'S') + '</span></td></tr>';
      }
    } else {
      html = '<tr><td colspan="5" style="text-align:center;color:#8e7db0;padding:24px 8px">当前阈值下暂无大单记录（可调低阈值）</td></tr>';
    }
    U.$('tlist').innerHTML = html;
  }

  function renderAll() {
    var cutoff = state.hover >= 0 ? state.hover : -1;
    U.$('tradedate').textContent = state.date ? ('交易日 ' + state.date) : '';
    renderStockHeader(cutoff);
    Chart.drawChart();
    renderTicks(cutoff);
    AI.renderAI(cutoff);
    U.$('q').placeholder = (state.name ? state.name + ' ' : '') + state.code + '，输入代码/名称切换';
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
      U.$('banner').innerHTML = '东方财富接口连接超时，正在自动重试…（可稍后点击“刷新”）';
      U.$('banner').className = 'banner show';
      setStatus(false);
    } else if (hasTrends && !hasTicks) {
      var tip = ph === 'clear'
        ? '东财逐笔大单在夜间/盘前清库时段（工作日 20:00–次日 09:15）及周末可能被服务端清空，当前仅展示分时走势（盘中/盘后浏览过的标的会自动缓存本地复盘；交易日 09:15 自动恢复）。'
        : '当前暂未获取到逐笔大单明细，可稍后点击“刷新”重试。';
      U.$('banner').innerHTML = tip;
      U.$('banner').className = 'banner show';
      setStatus(true);
    } else if (!hasTrends && !hasTicks) {
      U.$('banner').innerHTML = ph === 'clear'
        ? '当前处于东财盘前/夜间清库或周末休市时段，暂无当日数据；交易日 09:15 集合竞价起自动恢复。'
        : '接口已连通，但当前时段暂无成交数据（可稍后点击“刷新”）。';
      U.$('banner').className = 'banner show';
      setStatus(true);
    } else {
      U.$('banner').className = 'banner';
      setStatus(true);
    }
  }

  /* 定时刷新主循环（按东财数据时段运行：live 实时轮询；非交易时段首次/切股/手动均可看，完整拿到定格数据后停轮询防限流） */
  function cycle(manual) {
    if (state.busy) return;
    if (!manual && state.paused) return;
    var ph = U.emDataPhase();
    if (!manual && ph !== 'live' && state.loaded) {
      setStatus(true);
      return;
    }
    state.busy = true;
    var errs = 0;
    API.loadTrends(!!manual, function (e1) {
      if (e1) errs++;
      API.loadTicks(false, function (e2) {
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
    hideDetail();
    state.secid = secid;
    state.name = name || '';
    state.code = code || secid.replace(/^[01]\./, '');
    state.preClose = 0;
    state.ticks = [];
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

    /* 异步拉取近30日K线（push2his 独立域名，仅切股1次且内存缓存，完成后自动刷新盈亏比） */
    API.loadKlines(secid, function () {
      if (state.secid === secid && (state.trends.length || state.ticks.length)) {
        AI.renderAI(state.hover >= 0 ? state.hover : -1);
      }
    });

    state.busy = true;
    var errs = 0;
    function finishLoad() {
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
      if (e1) errs++;
      API.loadTicks(true, function (e2) {
        if (e2) errs++;
        /* 若早盘前2000笔已满，立即补拉尾盘2000笔，确保收盘后/盘中也能看到全天完整大单 */
        if (state.seenN >= 1800) {
          API.loadTicks(false, function () { finishLoad(); });
        } else {
          finishLoad();
        }
      });
    });
  }

  /* 搜索建议绑定 */
  function bindSearch() {
    U.$('q').oninput = function () {
      var v = this.value.replace(/^\s+|\s+$/g, '');
      if (sugTimer) clearTimeout(sugTimer);
      if (!v) { U.$('sug').className = 'sug'; return; }
      sugTimer = setTimeout(function () {
        API.searchSuggest(v, function (j) {
          sugList = (j && j.QuotationCodeTable && j.QuotationCodeTable.Data) || [];
          sugIdx = -1;
          var html = '';
          if (sugList.length) {
            for (var i = 0; i < sugList.length; i++) {
              html += '<span class="it" data-i="' + i + '"><span class="nm">' + sugList[i].Name + '</span><span class="cd">' + sugList[i].Code + ' · ' + (sugList[i].SecurityTypeName || '') + '</span></span>';
            }
          } else {
            html = '<span class="it"><span class="nm" style="color:#8e7db0">无匹配结果</span></span>';
          }
          U.$('sug').innerHTML = html;
          U.$('sug').className = 'sug show';
        });
      }, 280);
    };

    U.$('sug').onclick = function (e) {
      var el = e.target;
      while (el && el !== U.$('sug') && !el.getAttribute('data-i')) el = el.parentNode;
      if (!el || el === U.$('sug')) return;
      var s = sugList[+el.getAttribute('data-i')];
      if (!s) return;
      U.$('sug').className = 'sug';
      loadStock(s.QuoteID, s.Name, s.Code);
    };

    U.$('q').onkeydown = function (e) {
      var items = U.$('sug').getElementsByTagName('span');
      var arr = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].getAttribute('data-i') != null) arr.push(items[i]);
      }
      if (e.keyCode === 40) sugIdx = Math.min(sugIdx + 1, arr.length - 1);
      else if (e.keyCode === 38) sugIdx = Math.max(sugIdx - 1, -1);
      else if (e.keyCode === 13) {
        var s = sugList[sugIdx >= 0 ? sugIdx : 0];
        if (s) { U.$('sug').className = 'sug'; loadStock(s.QuoteID, s.Name, s.Code); }
        return;
      } else return;
      for (i = 0; i < arr.length; i++) {
        arr[i].className = arr[i].className.replace(/\s*act/g, '') + (i === sugIdx ? ' act' : '');
      }
    };

    document.onclick = function (e) {
      var n = e.target;
      while (n && n !== document.body && !(n.className && ('' + n.className).indexOf('searchwrap') >= 0)) {
        n = n.parentNode;
      }
      if (n === document.body) U.$('sug').className = 'sug';
    };
  }

  /* 控件与图表交互绑定 */
  function bindCtrl() {
    U.$('iv').onchange = start;
    U.$('pause').onclick = function () {
      state.paused = !state.paused;
      this.textContent = state.paused ? '继续' : '暂停';
      setStatus(true);
      if (!state.paused) cycle(true);
    };
    U.$('refresh').onclick = function () { cycle(true); };

    var ar = U.$('aiRecalc');
    if (ar) ar.onclick = function () { AI.renderAI(state.hover >= 0 ? state.hover : -1); };

    var html = '';
    for (var i = 0; i < CONF.CHIPS.length; i++) {
      html += '<button data-v="' + CONF.CHIPS[i][1] + '" class="' + (CONF.CHIPS[i][1] === state.threshold ? 'on' : '') + '">' + CONF.CHIPS[i][0] + '</button>';
    }
    U.$('chips').innerHTML = html;
    U.$('chips').onclick = function (e) {
      var b = e.target;
      if (!b || b.tagName !== 'BUTTON') return;
      state.threshold = +b.getAttribute('data-v');
      var btns = U.$('chips').getElementsByTagName('button');
      for (var k = 0; k < btns.length; k++) btns[k].className = (btns[k] === b ? 'on' : '');
      API.aggregate();
      renderAll();
    };

    U.$('tlist').onclick = function (e) {
      var tr = e.target;
      while (tr && tr.tagName !== 'TR' && tr !== U.$('tlist')) tr = tr.parentNode;
      if (tr && tr.getAttribute && tr.getAttribute('data-i')) showMinute(+tr.getAttribute('data-i'));
    };

    var cv = U.$('chart');
    function chartMove(e) {
      var src = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0] : e;
      var p = U.evtPos(src);
      var idx = plot.first + Math.round((p.x - plot.padL) / plot.plotW * plot.span);
      if (idx < plot.first) idx = plot.first;
      if (idx > 255) idx = 255;
      if (!state.trends[idx]) {
        if (state.hover !== -1) {
          state.hover = -1;
          renderStockHeader(-1);
          Chart.drawChart();
          renderTicks(-1);
          AI.renderAI(-1);
        }
        hideTip();
        return;
      }
      if (state.hover !== idx) {
        state.hover = idx;
        renderStockHeader(idx);
        Chart.drawChart();
        renderTicks(idx);
        AI.renderAI(idx);
      }
      showTip(idx, p.x, p.y);
    }

    var touchStartX = 0, touchStartY = 0, touchScrub = false;
    cv.addEventListener('mousemove', chartMove);
    cv.addEventListener('touchstart', function (e) {
      if (!e.touches || !e.touches[0]) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchScrub = false;
      chartMove(e);
    }, { passive: true });
    cv.addEventListener('touchmove', function (e) {
      if (!e.touches || !e.touches[0]) return;
      var dx = Math.abs(e.touches[0].clientX - touchStartX);
      var dy = Math.abs(e.touches[0].clientY - touchStartY);
      /* 横向滑动分时图时锁定页面滚动，纵向滑动仍允许正常翻页 */
      if (touchScrub || dx > dy + 4) {
        touchScrub = true;
        if (e.cancelable) e.preventDefault();
        chartMove(e);
      }
    }, { passive: false });
    cv.addEventListener('mouseleave', function () {
      state.hover = -1;
      hideTip();
      renderStockHeader(-1);
      Chart.drawChart();
      renderTicks(-1);
      AI.renderAI(-1);
    });
    cv.addEventListener('touchend', function () {
      touchScrub = false;
      state.hover = -1;
      hideTip();
      renderStockHeader(-1);
      Chart.drawChart();
      renderTicks(-1);
      AI.renderAI(-1);
    }, { passive: true });

    cv.addEventListener('click', function (e) {
      var p = U.evtPos(e), bs = global._balls || [];
      for (var k = bs.length - 1; k >= 0; k--) {
        var b = bs[k];
        if (Math.abs(p.x - b.x) <= b.r + 4 && Math.abs(p.y - b.y) <= b.r + 4) {
          showMinute(b.i);
          return;
        }
      }
      hideDetail();
    });

    global.addEventListener('resize', function () {
      var cutoff = state.hover >= 0 ? state.hover : -1;
      Chart.drawChart();
      Chart.drawFlow(cutoff);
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
          U.$('banner').innerHTML = '链接中的股票代码无法识别（' + pr.code + '），已显示默认标的。可把链接末尾的 xxxxxx 换成 6 位代码（如 #code=600519）。';
          U.$('banner').className = 'banner show';
        }
      });
    } else {
      loadStock(state.secid, state.name, state.code, start);
    }
  }

  Radar.app = {
    renderStockHeader: renderStockHeader,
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
