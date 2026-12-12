# 外部接口契约、数据模型与配置清单

> 本文档梳理主力雷达调用的全部外部 JSONP 接口契约、前端内存与本地存储数据模型、URL 参数解析规则及脱敏配置项。返回 [文档总览](../README.md)。

---

## 1. 外部接口契约（东方财富公开 JSONP）

**当前实现**：所有外部数据均由浏览器直接通过动态 `<script>` 标签发起 JSONP 请求，并在 [`index.html`](../../index.html#L5) 设置 `<meta name="referrer" content="no-referrer">` 以隐藏来源头。

### 1.1 接口总览

| 接口用途 | 方法与端点 | 域名与回退策略 | 超时与缓存 | 源码位置 |
| --- | --- | --- | --- | --- |
| 分时走势（1 分钟） | `GET /api/qt/stock/trends2/get` | `Radar.CONF.HOSTS` 双节点轮询回退（`push2delay.eastmoney.com` ↔ `push2.eastmoney.com`），记录最近成功节点 `state.hostIdx` | 单节点 `6500ms`；非强制刷新时 25s 内存节流（`lastTrendsAt`） | [`js/api.js`](../../js/api.js#L14-L89) |
| 逐笔成交明细 | `GET /api/qt/stock/details/get` | 同上双节点回退 | 单节点 `6500ms`；按原始行字符串去重存入 `state.seen` | [`js/api.js`](../../js/api.js#L92-L123) |
| 历史日 K 线 | `GET /api/qt/stock/kline/get` | 单节点 `https://push2his.eastmoney.com`（无回退） | `5000ms`；按 `secid` 永久内存缓存于 `klineCache`（页面刷新清空） | [`js/api.js`](../../js/api.js#L158-L205) |
| 股票搜索建议 | `GET /api/suggest/get` | 单节点 `https://searchapi.eastmoney.com`（无回退） | `5000ms`；前端输入防抖 `280ms` | [`js/api.js`](../../js/api.js#L208-L223)、[`js/app.js`](../../js/app.js#L499) |

> **鉴权与隐私说明**：上述接口为东方财富公开行情端点，未涉及用户账号登录或个人凭据。固定查询参数 `ut` 与 `token` 定义在 `js/config.js`，本文档遵循安全规范不展示其字面值。

---

### 1.2 接口详细契约

#### (1) 分时走势：`loadTrends(force, done)`

- **请求参数**（[`js/api.js`](../../js/api.js#L63-L65)）：
  - `secid`：东方财富证券代码（如 `1.600519`、`0.300750`）
  - `fields1`：`f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13`
  - `fields2`：`f51,f52,f53,f54,f55,f56,f57,f58`
  - `ndays`：`1`（当日）
  - `iscr`：`0`
  - `ut`：读取 `Radar.CONF.UT`（`<配置项，已脱敏>`）
  - `cb`：自动生成的全局回调函数名 `cb<自增序号>`
- **响应消费字段**（[`js/api.js`](../../js/api.js#L68-L85)）：
  - `data.name` → `state.name`；`data.code` → `state.code`
  - `data.preClose` → `state.preClose`（昨收价）
  - `data.decimal` → `state.decimal`（价格小数位，默认 `2`）
  - `data.trends[]`：逗号分隔字符串，按顺序映射为 8 元组写入 `state.trends[minuteIdx]`：

| 下标 | 对应字段 | 转换类型 | 语义（代码实际使用） | 使用位置示例 |
| :---: | --- | --- | --- | --- |
| `0` | `p[0]` | `string` | 时间戳 `YYYY-MM-DD HH:MM`，`slice(0, 10)` 作 `state.date`，`slice(11, 16)` 算槽位 | [`js/api.js`](../../js/api.js#L74-L80) |
| `1` | `+p[1]` | `number` | 分钟开盘价（集合竞价合流时填 `g2.v`） | [`js/api.js`](../../js/api.js#L76)、[`js/api.js`](../../js/api.js#L153) |
| `2` | `+p[2]` | `number` | 分钟收盘价 / 当前价（用于分时曲线、现价展示、评分与止损目标计算） | [`js/chart.js`](../../js/chart.js#L164)、[`js/ai.js`](../../js/ai.js#L213) |
| `3` | `+p[3]` | `number` | 分钟最高价（用于主图纵轴上界、日内最高 `dayHi`） | [`js/chart.js`](../../js/chart.js#L62)、[`js/ai.js`](../../js/ai.js#L219) |
| `4` | `+p[4]` | `number` | 分钟最低价（用于主图纵轴下界、日内最低 `dayLo`） | [`js/chart.js`](../../js/chart.js#L61)、[`js/ai.js`](../../js/ai.js#L220) |
| `5` | `+p[5]` | `number` | 分钟成交量（手），用于成交量柱与悬浮提示 | [`js/chart.js`](../../js/chart.js#L63)、[`js/app.js`](../../js/app.js#L99) |
| `6` | `+p[6]` | `number` | 分钟成交额（元），用于尾段量比 `volRatio` 与悬浮提示 | [`js/ai.js`](../../js/ai.js#L238)、[`js/app.js`](../../js/app.js#L99) |
| `7` | `+p[7]` | `number` | 分钟分时均价（VWAP），用于均价线、`vwapDev` 与支撑/阻力判断 | [`js/chart.js`](../../js/chart.js#L150)、[`js/ai.js`](../../js/ai.js#L213) |

- **失败行为**：双节点均报错或超时时 `done(new Error('all hosts failed'))`，上层累加 `errs` 并在 `errs >= 2` 且无数据时展示错误横幅（[`js/app.js`](../../js/app.js#L350-L352)）。

#### (2) 逐笔成交：`loadTicks(first, done)`

- **请求参数**（[`js/api.js`](../../js/api.js#L93-L96)）：
  - `secid`、`fields1=f1,f2,f3,f4,f5,f6`、`fields2=f51..f61`、`ut=<已脱敏>`、`cb=cb<序号>`
  - `pos`：`first === true` 时为 `0`（从头取）；`first === false` 时为 `-2000`（从尾部倒数取）
  - `lmt`：`2000`
- **清洗与过滤规则**（[`js/api.js`](../../js/api.js#L103-L119)）：
  1. 若原始行字符串 `s` 已存在于 `state.seen`，跳过；否则置 `state.seen[s] = 1` 且 `state.seenN++`。
  2. 按逗号拆分，长度 `< 5` 跳过；字段提取：`t = p[0]`（`HH:MM:SS`）、`price = +p[1]`、`vol = +p[2]`（手）、`bs = p[4]`（方向码）。
  3. 若 `t < '09:15:00'` 或 `!(price > 0)`，跳过。
  4. 若 `bs === '4'`：仅在 `t < '09:30:00'` 时推入 `state.auction`（`amt: 0`），不计入买卖金额统计。
  5. 仅保留 `bs === '1'`（主动卖 / S）与 `bs === '2'`（主动买 / B），其余方向码丢弃；按 `amt = vol * 100 * price`（元）推入 `state.ticks`。
- **集合竞价合流（`mergeAuction()`）**（[`js/api.js`](../../js/api.js#L126-L155)）：
  - 前置条件：`state.trends` 非空。
  - 遍历 `09:15:00 <= t < 09:30:00` 的 `state.ticks` 与 `state.auction` 按分钟汇总价格/量/额，仅对 `state.trends[idx]` 尚未存在的槽位补写 8 元组（`open = close = avg = 最后一笔价格`）。

#### (3) 近 30 日日 K 线：`loadKlines(secid, done)`

- **请求参数**（[`js/api.js`](../../js/api.js#L216-L217)）：
  - `secid`、`fields1=f1..f6`、`fields2=f51..f57`、`klt=101`（日 K）、`fqt=1`（前复权）、`lmt=30`、`end=20500101`、`ut=<已脱敏>`、`cb=kl<序号>`
- **响应清洗**（[`js/api.js`](../../js/api.js#L198-L211)）：
  - 每条逗号分隔：`date = p[0]`、`open = +p[1]`、`close = +p[2]`、`hi = +p[3]`、`lo = +p[4]`、`vol = +(p[5] || 0)`、`amt = +(p[6] || 0)`（缺失时按 `vol * 100 * close` 估算）；过滤 `!(close > 0)`。
  - 写入内存缓存 `klineCache[secid]`；若 `state.secid === secid` 同步赋值 `state.klines`（供 `computeRR` 与大单阈值推荐 `recommendThreshold` 使用）。
- **失败行为**：超时（`5000ms`）或加载失败时静默降级，`computeRR` 自动切换为纯盘中估算模式（[`js/ai.js`](../../js/ai.js#L51)、[`js/ai.js`](../../js/ai.js#L149-L159)）。

#### (4) 股票搜索建议：`searchSuggest(q, cb)`

- **请求参数**（[`js/api.js`](../../js/api.js#L219)）：
  - `input=encodeURIComponent(q)`、`type=14`、`token=<已脱敏>`、`count=8`、`cb=sug<序号>`
- **响应消费**（[`js/api.js`](../../js/api.js#L377-L379)、[`js/app.js`](../../js/app.js#L481-L490)）：
  - 读取 `QuotationCodeTable.Data[]`，每项使用 `QuoteID`（即 `secid`）、`Name`、`Code`、`SecurityTypeName`；渲染到下拉框前统一经过 `U.escHtml()` 防 XSS。

---

## 2. 内存数据模型与本地缓存结构

### 2.1 全局运行时状态 `Radar.state`（[`js/config.js`](../../js/config.js#L26-L50)）

| 字段 | 类型 | 初始值 | 生命周期与语义 |
| --- | --- | --- | --- |
| `secid` / `code` / `name` | `string` | `'1.600519'` / `'600519'` / `'贵州茅台'` | 当前标的标识与名称；切股时重置 |
| `preClose` / `decimal` / `date` | `number` / `number` / `string` | `0` / `2` / `''` | 昨收价、价格小数位、交易日 `YYYY-MM-DD` |
| `trends` | `Array<Array \| undefined>` | `[]` | 稀疏数组，下标 `0..255` 对应 `09:15..15:00` 分钟 8 元组 |
| `klines` | `Array<Kline>` | `[]` | 近 30 日前复权日 K 线对象 `{date, open, close, hi, lo, vol, amt}` |
| `ticks` | `Array<Tick>` | `[]` | 全量去重后的有效主动买卖逐笔 `{t, price, vol, amt, bs, mIdx}` |
| `bigTicks` | `Array<Tick>` | `[]` | 当前阈值下预过滤并按时间 `t` 升序排列的大单列表（`aggregate()` 生成） |
| `auction` | `Array<Tick>` | `[]` | `09:15–09:29` 期间 `bs==='4'` 的竞价撮合记录（仅用于 `mergeAuction`） |
| `seen` / `seenN` | `Object` / `number` | `{}` / `0` | 逐笔原始行去重字典与去重累计条数 |
| `threshold` | `number` | `500000`（50万） | 当前单笔大单金额门槛（元），可选 `50万 / 100万 / 200万 / 500万 / 1000万` |
| `minuteAgg` | `Object<number, MinAgg>` | `{}` | 按分钟槽位聚合对象：`{buyAll, sellAll, buyBig, sellBig, cntAll, bigCnt, buyBigCnt, sellBigCnt, buyBigVol}` |
| `totals` | `Totals \| null` | `null` | 全天汇总：`{buyBig, sellBig, netBig, buyAll, sellAll, netAll, buyBigCnt, sellBigCnt, buyBigVol}` |
| `paused` / `busy` / `loaded` / `fromCache` | `boolean` | 均 `false` | 暂停标记、轮询互斥锁、数据是否已成功定格、当前是否来自本地缓存 |
| `hostIdx` / `lastTrendsAt` / `hover` / `reqToken` | `number` | `0` / `0` / `-1` / `0` | 最近成功节点索引、上次分时拉取毫秒时间戳、当前悬停分钟槽位（`-1` 为实时全天）、递增切股请求令牌（用于丢弃过期的在途 JSONP 回调） |

### 2.2 `localStorage` 本地复盘缓存（[`js/app.js`](../../js/app.js#L284-L330)）

| 存储键 | 格式与内容 | 淘汰与校验规则 |
| --- | --- | --- |
| `mfr_snap_idx` | JSON 字符串数组，如 `["1.600519", "0.300750", "0.002594"]` | 按最近写入置顶，最多保留 **3 只** 标的；超出的旧 `secid` 自动 `removeItem('mfr_snap_' + oldSecid)` |
| `mfr_snap_<secid>` | JSON 对象：`{secid, code, name, date, preClose, decimal, trends, ticks}` | **写入限制**：要求 `secid`、`ticks.length`、`trends.length`、`date` 均非空，且序列化字符串长度 `<= 900000` 字符（超限静默放弃写入）。<br>**恢复条件**：仅在 `state.ticks.length === 0` 且 `emDataPhase() === 'clear'` 时尝试恢复；若网络已返回 `state.trends` 且带 `state.date`，要求 `c.date === state.date` 才允许恢复，防止跨交易日拼接错乱。 |

> **代码推断**：`state.auction` 未被持久化到 `localStorage`，但缓存中保存的 `trends` 在写入前已经过或后续由 `ticks` 合成，因此在清库复盘时 `09:15–09:29` 仅凭 `bs='4'` 补出的无成交槽位不会从 `auction` 重建（但若首次写入前已合流入 `trends` 则随 `trends` 保留）。

---

## 3. URL 参数解析与股票代码路由规则

### 3.1 参数提取优先级：`parseStockParam()`（[`js/api.js`](../../js/api.js#L328-L353)）

按 **first-match** 顺序提取 `raw`（及可选 `name`）：

| 优先级 | 来源与正则规则 | 示例 |
| :---: | --- | --- |
| 1 | `location.hash` 匹配 `/code=([^&#]+)/i` | `index.html#code=600519`、`#code=1.600519` |
| 2 | `location.search` 匹配 `/[?&]code=([^&#]+)/i` | `index.html?code=sz002594` |
| 3 | `location.hash` 匹配 `/#([0-9]{6})/` | `index.html#300750` |
| 4 | `location.search` 匹配 `/[?&]stock=([^&#]+)/i` | `index.html?stock=sh600519` |
| 5 | `decodeURI(location.href)` 含 `##` 时按 `##` 分段扫描（通达信占位符兼容）：依次匹配 6 位数字、`(sh\|sz\|bj)\d{6}`、`[01]\.\d{6}`，前两类同时取下一段作 `name` | `index.html?##600519##贵州茅台##` |

- **过滤规则**：`decodeURIComponent(raw.trim())` 后，若仍包含 `##` 或等于 `'xxxxxx'`，返回 `null`（回落默认标的 `1.600519`）。

### 3.2 市场前缀归属：`resolveCode(code, cb)`（[`js/api.js`](../../js/api.js#L369-L397)）

| 优先级 | 输入形态 | 推导出的 `secid` | 备注 |
| :---: | --- | --- | --- |
| 1 | 符合 `/^[01]\.[0-9]{6}$/` | 原样使用 | 如 `1.600519`、`0.002594` |
| 2 | 带 `sh` 前缀 + 6 位数字 | `1.<6位代码>` | 不区分大小写 |
| 3 | 带 `sz` 或 `bj` 前缀 + 6 位数字 | `0.<6位代码>` | 东方财富深市与北交所市场号均为 `0.` |
| 4 | 纯 6 位数字，以 `92` 开头 | `0.<6位代码>` | 北交所 `92xxxx` 新号段优先归属 `0.`，避免被首字符 `9` 误归沪市 |
| 5 | 纯 6 位数字，首字符为 `6` / `9` / `5` | `1.<6位代码>` | 沪市主板/科创板/沪市 B 股（如 `900xxx`）/沪市基金 |
| 6 | 纯 6 位数字，首字符为 `0` / `2` / `3` | `0.<6位代码>` | 深市主板/中小/创业板 |
| 7 | 其他（如 `8xxxxx`、`4xxxxx`、中文名称或拼音） | 调用 `searchSuggest(c)` 取第 1 条 `QuoteID` | 无结果返回 `Error('no match')` |

---

## 4. 配置项清单（脱敏）

**当前实现**：项目无 `.env` 或后端配置文件，所有运行期配置均声明于 [`js/config.js`](../../js/config.js#L7-L24) 的 `Radar.CONF` 及 [`index.html`](../../index.html#L45-L50) 的默认选项。

| 配置键 | 含义 | 类型 / 单位 | 默认值 / 脱敏状态 | 覆盖来源与优先级 | 是否敏感 | 来源 |
| --- | --- | --- | --- | --- | :---: | --- |
| `Radar.CONF.UT` | 东方财富行情接口客户端标识参数 | `string` | `<已在前端源码配置，已脱敏>` | 无运行时覆盖 | 视作接口令牌（脱敏） | [`js/config.js`](../../js/config.js#L8) |
| `Radar.CONF.HOSTS` | 分时/逐笔 JSONP 双节点主机列表 | `string[]` | `['https://push2delay.eastmoney.com', 'https://push2.eastmoney.com']` | 失败时按 `state.hostIdx` 自动轮询切换 | 否 | [`js/config.js`](../../js/config.js#L9-L12) |
| `Radar.CONF.KLINE_HOST` | 日 K 线 JSONP 主机 | `string` | `'https://push2his.eastmoney.com'` | 无运行时覆盖 | 否 | [`js/config.js`](../../js/config.js#L13) |
| `Radar.CONF.SEARCH_URL` | 股票搜索建议 JSONP 接口地址 | `string` | `'https://searchapi.eastmoney.com/api/suggest/get'` | 无运行时覆盖 | 否 | [`js/config.js`](../../js/config.js#L14) |
| `Radar.CONF.SEARCH_TOKEN` | 东方财富搜索建议接口客户端 Token | `string` | `<已在前端源码配置，已脱敏>` | 无运行时覆盖 | 视作接口令牌（脱敏） | [`js/config.js`](../../js/config.js#L15) |
| `Radar.CONF.DEF_SECID` | URL 未指定标的时的默认证券代码 | `string` | `'1.600519'`（贵州茅台） | URL 参数（Hash/Query/`##sc##`）> 搜索切换 > 默认值 | 否 | [`js/config.js`](../../js/config.js#L16)、[`js/app.js`](../../js/app.js#L764-L777) |
| `Radar.CONF.SCORE_LEVELS` | AI 评分评级与仪表盘颜色统一阈值表 | `Array<Object>` | `75 / 60 / 40 / 25 / -Infinity` | 供 `ai.js:scoreLevel` 与 `chart.js:scoreColor` 共享 | 否 | [`js/config.js`](../../js/config.js#L17-L23) |
| `Radar.CONF.CHIPS` | 大单金额阈值选项列表 | `Array<[string, number]>`（元） | `50万 / 100万 / 200万 / 500万 / 1000万`，默认 `500000` | 用户点击胶囊按钮即时修改 `state.threshold`（不持久化）；`recommendThreshold()` 按近 10 日均额（`<3亿/3~12亿/12~35亿/35~80亿/>=80亿`）在对应胶囊高亮「荐」角标，不强制覆盖用户手选 | 否 | [`js/config.js`](../../js/config.js#L24-L30)、[`js/app.js`](../../js/app.js#L264-L319) |
| `#iv`（DOM `<select>`） | 自动轮询刷新周期 | `number`（毫秒） | `10000`（可选 `5000 / 10000 / 15000 / 30000`） | 用户在界面下拉选择（不持久化） | 否 | [`index.html`](../../index.html#L45-L50)、[`js/app.js`](../../js/app.js#L758) |
