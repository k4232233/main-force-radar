/* ==========================================================================
   api.js — 东方财富 JSONP 数据引擎（独立节点防冲突 + 错峰防限流 + 分钟快照缓存）
   ========================================================================== */
(function (global) {
  var Radar = global.Radar = global.Radar || {};
  var CONF = Radar.CONF;
  var state = Radar.state;
  var U = Radar.util;

  var jpSeq = 0;
  var snapCache = {};

  /* JSONP 工具（独立脚本 ID、超时与双主机回退） */
  function jsonp(path, params, cb, timeoutMs) {
    var tried = 0;
    function attempt() {
      if (tried >= CONF.HOSTS.length) {
        cb(new Error('all hosts failed'), null);
        return;
      }
      var h = CONF.HOSTS[(state.hostIdx + tried) % CONF.HOSTS.length];
      tried++;
      var cbn = 'cb' + (++jpSeq);
      var done = false, wt = null;

      function cleanup() {
        try { delete global[cbn]; } catch (e) { global[cbn] = undefined; }
        var s = document.getElementById('_' + cbn);
        if (s && s.parentNode) s.parentNode.removeChild(s);
        if (wt) clearTimeout(wt);
      }
      function ok(d) {
        if (done) return;
        done = true;
        cleanup();
        state.hostIdx = (state.hostIdx + tried - 1) % CONF.HOSTS.length;
        cb(null, d);
      }
      function fail() {
        if (done) return;
        done = true;
        cleanup();
        attempt();
      }

      global[cbn] = function (d) { ok(d); };
      var s = document.createElement('script');
      s.id = '_' + cbn;
      s.referrerPolicy = 'no-referrer';
      s.src = h + path + '?' + params + '&cb=' + cbn;
      s.onerror = fail;
      wt = setTimeout(fail, timeoutMs || 6500);
      document.head.appendChild(s);
    }
    attempt();
  }

  /* 分时走势加载 */
  function loadTrends(force, done) {
    if (!force && Date.now() - state.lastTrendsAt < 25000 && state.trends.length) {
      done(null);
      return;
    }
    var reqSecid = state.secid, reqToken = state.reqToken;
    jsonp(
      '/api/qt/stock/trends2/get',
      'secid=' + reqSecid + '&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0&ut=' + CONF.UT,
      function (err, j) {
        if (state.secid !== reqSecid || state.reqToken !== reqToken) {
          var staleErr = new Error('stale');
          staleErr.stale = true;
          done(staleErr);
          return;
        }
        if (err) { done(err); return; }
        var d = (j && j.data) || {}, arr = [], i;
        if (d.name) state.name = d.name;
        if (d.code) state.code = d.code;
        if (d.trends && d.trends.length) {
          for (i = 0; i < d.trends.length; i++) {
            var p = d.trends[i].split(',');
            var tm = (p[0] || '').slice(11, 16);
            var idx = U.minuteIdx(tm);
            arr[idx] = [p[0], +p[1], +p[2], +p[3], +p[4], +p[5], +p[6], +p[7]];
          }
          state.trends = arr;
          for (i = 0; i < arr.length; i++) {
            if (arr[i]) { state.date = arr[i][0].slice(0, 10); break; }
          }
          if (d.preClose) state.preClose = d.preClose;
          if (d.decimal != null) state.decimal = d.decimal;
          state.lastTrendsAt = Date.now();
        }
        done(null);
      }
    );
  }

  /* 逐笔成交明细加载 */
  function loadTicks(first, done) {
    var pos = first ? 0 : -2000;
    var reqSecid = state.secid, reqToken = state.reqToken;
    jsonp(
      '/api/qt/stock/details/get',
      'secid=' + reqSecid + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&pos=' + pos + '&lmt=2000&ut=' + CONF.UT,
      function (err, j) {
        if (state.secid !== reqSecid || state.reqToken !== reqToken) {
          var staleErr = new Error('stale');
          staleErr.stale = true;
          done(staleErr);
          return;
        }
        if (err) { done(err); return; }
        if (j && j.data) {
          if (j.data.name) state.name = j.data.name;
          if (j.data.code) state.code = j.data.code;
        }
        var rows = (j && j.data && j.data.details) || [];
        for (var i = 0; i < rows.length; i++) {
          var s = rows[i];
          if (state.seen[s]) continue;
          state.seen[s] = 1;
          state.seenN++;
          var p = s.split(',');
          if (p.length < 5) continue;
          var t = p[0], bs = p[4], price = +p[1], vol = +p[2];
          if (t < '09:15:00' || !(price > 0)) continue;
          if (bs === '4') {
            if (t < '09:30:00') state.auction.push({ t: t, price: price, vol: vol, amt: 0, bs: '4' });
            continue;
          }
          if (bs !== '1' && bs !== '2') continue;
          state.ticks.push({ t: t, price: price, vol: vol, amt: vol * 100 * price, bs: bs, mIdx: U.minuteIdx(t) });
        }
        done(null);
      }
    );
  }

  /* 把集合竞价（9:15-9:25）合成进分时序列 */
  function mergeAuction() {
    if (!state.trends || !state.trends.length) return;
    var byMin = {}, i, t;
    for (i = 0; i < state.ticks.length; i++) {
      t = state.ticks[i];
      if (t.t >= '09:15:00' && t.t < '09:30:00') {
        var idx = t.mIdx != null ? t.mIdx : U.minuteIdx(t.t);
        var g = byMin[idx] || (byMin[idx] = { v: 0, vol: 0, amt: 0, hi: 0, lo: 1e18 });
        g.v = t.price;
        g.vol += t.vol;
        g.amt += t.amt;
        if (t.price > g.hi) g.hi = t.price;
        if (t.price < g.lo) g.lo = t.price;
      }
    }
    for (i = 0; i < state.auction.length; i++) {
      t = state.auction[i];
      if (t.t >= '09:15:00' && t.t < '09:30:00') {
        var idx2 = U.minuteIdx(t.t);
        if (!byMin[idx2]) byMin[idx2] = { v: t.price, vol: 0, amt: 0, hi: t.price, lo: t.price };
      }
    }
    for (var k in byMin) {
      var g2 = byMin[k];
      if (state.trends[+k]) continue;
      var total = (+k <= 135 ? 555 + (+k) : 780 + (+k - 135));
      var h = Math.floor(total / 60), m = total % 60;
      state.trends[+k] = [state.date + ' ' + U.pad2(h) + ':' + U.pad2(m), g2.v, g2.v, g2.hi, g2.lo, g2.vol, g2.amt, g2.v];
    }
  }

  /* 日K线加载（push2his 独立域名，仅切股拉取一次并内存缓存，不参与定时轮询） */
  var klineCache = {};
  function loadKlines(secid, done) {
    if (!secid) { if (done) done(null); return; }
    if (klineCache[secid]) {
      if (state.secid === secid) state.klines = klineCache[secid];
      if (done) done(null);
      return;
    }
    var cbn = 'kl' + (++jpSeq), completed = false, wt = null;
    function cleanup() {
      try { delete global[cbn]; } catch (e) { global[cbn] = undefined; }
      var s = document.getElementById('_' + cbn);
      if (s && s.parentNode) s.parentNode.removeChild(s);
      if (wt) clearTimeout(wt);
    }
    function fail() {
      if (completed) return;
      completed = true;
      cleanup();
      if (done) done(new Error('kline failed'));
    }
    global[cbn] = function (j) {
      if (completed) return;
      completed = true;
      cleanup();
      var raw = (j && j.data && j.data.klines) || [];
      var out = [], i;
      for (i = 0; i < raw.length; i++) {
        var p = ('' + raw[i]).split(',');
        if (p.length < 5) continue;
        var o = +p[1], c = +p[2], h = +p[3], l = +p[4], v = +(p[5] || 0);
        if (!(c > 0)) continue;
        var a = +(p[6] || 0);
        if (!(a > 0) && v > 0) a = v * 100 * c;
        out.push({ date: p[0], open: o, close: c, hi: h, lo: l, vol: v, amt: a });
      }
      if (out.length) {
        klineCache[secid] = out;
        if (state.secid === secid) state.klines = out;
      }
      if (done) done(null);
    };
    var s = document.createElement('script');
    s.id = '_' + cbn;
    s.referrerPolicy = 'no-referrer';
    s.src = CONF.KLINE_HOST + '/api/qt/stock/kline/get?secid=' + secid +
      '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&lmt=30&end=20500101&ut=' + CONF.UT + '&cb=' + cbn;
    s.onerror = fail;
    wt = setTimeout(fail, 5000);
    document.head.appendChild(s);
  }

  /* 股票代码/名称搜索建议 */
  function searchSuggest(q, cb) {
    var cbn = 'sug' + (++jpSeq), done = false, wt = null;
    function cleanup() {
      try { delete global[cbn]; } catch (e) { global[cbn] = undefined; }
      var s = document.getElementById('_' + cbn);
      if (s && s.parentNode) s.parentNode.removeChild(s);
      if (wt) clearTimeout(wt);
    }
    global[cbn] = function (d) { if (done) return; done = true; cleanup(); cb(d); };
    var s = document.createElement('script');
    s.id = '_' + cbn;
    s.referrerPolicy = 'no-referrer';
    s.src = CONF.SEARCH_URL + '?input=' + encodeURIComponent(q) + '&type=14&token=' + CONF.SEARCH_TOKEN + '&count=8&cb=' + cbn;
    s.onerror = function () { if (done) return; done = true; cleanup(); cb(null); };
    wt = setTimeout(function () { if (done) return; done = true; cleanup(); cb(null); }, 5000);
    document.head.appendChild(s);
  }

  /* 全天大单聚合（按分钟预聚合 + 预过滤排序 bigTicks，悬浮快照 O(256) 不再扫描全量 ticks） */
  function aggregate() {
    var agg = {}, bigTicks = [], i, t, a, idx;
    var thr = state.threshold;
    for (i = 0; i < state.ticks.length; i++) {
      t = state.ticks[i];
      idx = t.mIdx != null ? t.mIdx : (t.mIdx = U.minuteIdx(t.t));
      a = agg[idx];
      if (!a) {
        a = agg[idx] = {
          buyAll: 0, sellAll: 0, buyBig: 0, sellBig: 0,
          cntAll: 0, bigCnt: 0, buyBigCnt: 0, sellBigCnt: 0, buyBigVol: 0
        };
      }
      a.cntAll++;
      if (t.bs === '2') {
        a.buyAll += t.amt;
        if (t.amt >= thr) {
          a.buyBig += t.amt;
          a.bigCnt++;
          a.buyBigCnt++;
          a.buyBigVol += t.vol;
          bigTicks.push(t);
        }
      } else {
        a.sellAll += t.amt;
        if (t.amt >= thr) {
          a.sellBig += t.amt;
          a.bigCnt++;
          a.sellBigCnt++;
          bigTicks.push(t);
        }
      }
    }
    bigTicks.sort(function (x, y) { return x.t < y.t ? -1 : (x.t > y.t ? 1 : 0); });
    state.bigTicks = bigTicks;
    state.minuteAgg = agg;
    snapCache = {};

    var bb = 0, sb = 0, ba = 0, sa = 0, bc = 0, sc = 0, bv = 0;
    for (var k in agg) {
      var g = agg[k];
      bb += g.buyBig;
      sb += g.sellBig;
      ba += g.buyAll;
      sa += g.sellAll;
      bc += g.buyBigCnt;
      sc += g.sellBigCnt;
      bv += g.buyBigVol;
    }
    state.totals = {
      buyBig: bb, sellBig: sb, netBig: bb - sb,
      buyAll: ba, sellAll: sa, netAll: ba - sa,
      buyBigCnt: bc, sellBigCnt: sc, buyBigVol: bv
    };
  }

  /* 截至 cutoff 分钟的大单快照聚合（O(256) + 内存缓存，cutoff < 0 则全天） */
  function snapshotAt(cutoff) {
    var key = cutoff < 0 ? 'all' : cutoff;
    if (snapCache[key]) return snapCache[key];

    if (cutoff < 0) {
      var full = {
        agg: state.minuteAgg,
        totals: state.totals || {
          buyBig: 0, sellBig: 0, netBig: 0,
          buyAll: 0, sellAll: 0, netAll: 0,
          buyBigCnt: 0, sellBigCnt: 0, buyBigVol: 0
        }
      };
      snapCache[key] = full;
      return full;
    }

    var src = state.minuteAgg || {};
    var agg = {}, i, g;
    var bb = 0, sb = 0, ba = 0, sa = 0, bc = 0, sc = 0, bv = 0;
    for (i = 0; i <= cutoff; i++) {
      g = src[i];
      if (!g) continue;
      agg[i] = g;
      bb += g.buyBig;
      sb += g.sellBig;
      ba += g.buyAll;
      sa += g.sellAll;
      bc += g.buyBigCnt;
      sc += g.sellBigCnt;
      bv += g.buyBigVol;
    }
    var res = {
      agg: agg,
      totals: {
        buyBig: bb, sellBig: sb, netBig: bb - sb,
        buyAll: ba, sellAll: sa, netAll: ba - sa,
        buyBigCnt: bc, sellBigCnt: sc, buyBigVol: bv
      }
    };
    snapCache[key] = res;
    return res;
  }

  /* 从链接读取股票参数（兼容通达信 ##sc## 占位符） */
  function parseStockParam() {
    var h = location.hash || '', q = location.search || '', raw = '', name = '', m;
    if ((m = h.match(/code=([^&#]+)/i))) raw = m[1];
    else if ((m = q.match(/[?&]code=([^&#]+)/i))) raw = m[1];
    else if ((m = h.match(/#([0-9]{6})/))) raw = m[1];
    else if ((m = q.match(/[?&]stock=([^&#]+)/i))) raw = m[1];
    if (!raw) {
      var full = '';
      try { full = decodeURI(location.href); } catch (e) { full = location.href || ''; }
      if (full.indexOf('##') > -1) {
        var parts = full.split('##'), i, p, mm;
        for (i = 0; i < parts.length; i++) {
          p = parts[i].replace(/^[?&#]/g, '');
          if (/^[0-9]{6}$/.test(p)) { raw = p; if (parts[i + 1]) name = parts[i + 1]; break; }
          mm = p.match(/^(sh|sz|bj)([0-9]{6})$/i);
          if (mm) { raw = mm[1].toLowerCase() + mm[2]; if (parts[i + 1]) name = parts[i + 1]; break; }
          mm = p.match(/^[01]\.[0-9]{6}$/);
          if (mm) { raw = mm[0]; break; }
        }
      }
    }
    if (!raw) return null;
    try { raw = decodeURIComponent(raw.replace(/^\s+|\s+$/g, '')); } catch (e) {}
    if (raw.indexOf('##') >= 0 || raw === 'xxxxxx') return null;
    return { code: raw, name: name };
  }

  function resolveCode(code, cb) {
    var c = code;
    if (/^[01]\.[0-9]{6}$/.test(c)) {
      cb(null, { secid: c, name: '', code: c.slice(2) });
      return;
    }
    var lower = c.toLowerCase(), market = '';
    if (lower.indexOf('sh') === 0) { market = '1.'; c = c.slice(2); }
    else if (lower.indexOf('sz') === 0) { market = '0.'; c = c.slice(2); }
    else if (lower.indexOf('bj') === 0) { market = '0.'; c = c.slice(2); }
    if (/^[0-9]{6}$/.test(c)) {
      if (!market) {
        var ch = c.charAt(0);
        if (c.indexOf('92') === 0) market = '0.';
        else if (ch === '6' || ch === '9' || ch === '5') market = '1.';
        else if (ch === '0' || ch === '2' || ch === '3') market = '0.';
      }
      if (market) {
        cb(null, { secid: market + c, name: '', code: c });
        return;
      }
    }
    searchSuggest(c, function (j) {
      var list = (j && j.QuotationCodeTable && j.QuotationCodeTable.Data) || [];
      var s = list[0];
      if (s) cb(null, { secid: s.QuoteID, name: s.Name, code: s.Code });
      else cb(new Error('no match'));
    });
  }

  Radar.api = {
    jsonp: jsonp,
    loadTrends: loadTrends,
    loadKlines: loadKlines,
    loadTicks: loadTicks,
    mergeAuction: mergeAuction,
    searchSuggest: searchSuggest,
    aggregate: aggregate,
    snapshotAt: snapshotAt,
    parseStockParam: parseStockParam,
    resolveCode: resolveCode
  };
})(window);
