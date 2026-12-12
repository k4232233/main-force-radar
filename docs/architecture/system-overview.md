# 系统架构、模块职责与核心数据流

> 本文档说明主力雷达的运行时模块边界、端到端数据与交互链路、时段控制状态机以及源码静态分析发现的并发与边界风险。返回 [文档总览](../README.md)。

---

## 1. 运行时架构与模块依赖

**当前实现**：项目不依赖任何打包工具、前端框架或后端中间层。所有逻辑通过 5 个 ES5 IIFE 脚本按固定顺序加载并共享单一全局命名空间 `window.Radar`（[`index.html`](../../index.html#L188-L192)）。

```mermaid
flowchart TD
    HTML["index.html（DOM 结构与 ARIA 语义）"]
    Tokens["css/tokens.css（Design Tokens）"]
    Style["css/style.css（布局 / 响应式 / 动效）"]

    Config["js/config.js\nRadar.CONF / state / plot / theme / util"]
    API["js/api.js\nRadar.api（JSONP / 聚合 / 快照 / 参数解析）"]
    Chart["js/chart.js\nRadar.chart（Canvas 2D 渲染）"]
    AI["js/ai.js\nRadar.ai（五维评分 / T+1 盈亏比）"]
    App["js/app.js\nRadar.app（生命周期 / 交互 / 缓存）"]

    EM1["push2delay / push2.eastmoney.com\n（分时 trends2 + 逐笔 details）"]
    EM2["push2his.eastmoney.com\n（近 30 日日 K 线）"]
    EM3["searchapi.eastmoney.com\n（股票搜索建议）"]
    LS["window.localStorage\n（最近 3 只标的本地复盘快照）"]

    Tokens --> Style
    Tokens -. "getComputedStyle 读取" .-> Config
    Config --> API
    Config --> Chart
    Config --> AI
    Config --> App
    API --> AI
    Chart --> AI
    API --> App
    Chart --> App
    AI --> App
    App --> HTML

    API <-->|"JSONP (双节点回退)"| EM1
    API <-->|"JSONP (单节点 + 内存缓存)"| EM2
    API <-->|"JSONP (单节点)"| EM3
    App <-->|"读写 mfr_snap_*"| LS
```

### 各模块职责边界（当前实现）

| 模块 | 负责范围 | 明确不负责 | 状态持有与副作用 | 源码证据 |
| --- | --- | --- | --- | --- |
| `js/config.js` | 定义全局配置 `CONF`、共享可变状态 `state`、主图坐标缓存 `plot`；读取并缓存 CSS 变量；提供转义、时间轴映射、格式化与交易时段判定 | 不发网络请求、不操作业务 DOM（仅提供 `$` 选择器与 `getComputedStyle` 读取） | 持有 `themeCache`（首次调用 `Radar.theme()` 后永久缓存）；初始化全局 `Radar.state` 与 `Radar.plot` | [`js/config.js`](../../js/config.js#L4-L238) |
| `js/api.js` | JSONP 请求管理与双节点回退；分时/逐笔/日 K/搜索拉取与字段清洗；集合竞价补全；按分钟聚合与 `O(256)` 快照缓存；URL 股票参数解析与市场归属推导 | 不操作页面可见 DOM（仅临时向 `document.head` 插入/移除 `<script>`）；不管理定时轮询 | 模块私有 `jpSeq`、`snapCache`、`klineCache`；直接写入全局 `state.trends` / `ticks` / `auction` / `klines` / `minuteAgg` / `totals` / `hostIdx` | [`js/api.js`](../../js/api.js#L10-L395) |
| `js/chart.js` | 分时大单主图、AI 评分仪表盘、累计净流入曲线的 Canvas 2D 绘制；物理像素尺寸缓存；更新 Canvas `aria-label` | 不计算业务聚合与 AI 评分；不绑定鼠标/触控事件 | 写入 `Radar.plot`（坐标参数与 `plot.balls` 命中数组）；修改 `#chart`/`#gauge`/`#flow` 位图与 `aria-label` | [`js/chart.js`](../../js/chart.js#L10-L467) |
| `js/ai.js` | 板块涨跌幅识别、五维量化评分、样本置信度、信号标签、多段解读文案、T+1 盈亏比及综合期望计算与 AI 面板渲染 | 不拉取 K 线或行情数据；不触发轮询 | 无独立持久状态；直接写入 `#aiBadge`/`#aiScore`/`#aiLevel`/`#aiConf`/`#aiSignals`/`#aiMetrics`/`#aiRR`/`#aiFactors`/`#aiText`/`#aiThr` 并调用 `Chart.drawGauge`/`drawFlow` | [`js/ai.js`](../../js/ai.js#L12-L568) |
| `js/app.js` | 页面启动 `boot()`、切股 `loadStock()`、定时轮询 `cycle()`、`localStorage` 复盘缓存、搜索建议、阈值切换、rAF 悬浮/触控时间轴回放、分钟明细弹窗与键盘/焦点无障碍控制 | 不实现 JSONP 底层或评分数学逻辑 | 持有定时器（`timer`/`sugTimer`/`resizeTimer`/`moveRaf`）、搜索态、弹窗态与触控指态；读写 `localStorage`、修改 `document.title` 与页面 DOM | [`js/app.js`](../../js/app.js#L14-L792) |

---

## 2. 端到端核心流程

### 2.1 页面启动与切股加载流程

**当前实现**（[`js/app.js`](../../js/app.js#L761-L792)、[`js/app.js`](../../js/app.js#L402-L462)）：

```mermaid
flowchart TD
    Start["脚本加载完成 / DOMContentLoaded"] --> Boot["boot()：bindSearch() + bindCtrl()"]
    Boot --> Parse["API.parseStockParam() 解析 Hash / Query / 通达信 ##sc##"]
    Parse -->|"有参数"| Resolve["API.resolveCode(code)"]
    Parse -->|"无参数"| DefaultLoad["loadStock(默认 1.600519 贵州茅台, cb=start)"]
    Resolve -->|"解析成功"| ParamLoad["loadStock(secid, name, code, cb=start)"]
    Resolve -->|"解析失败"| FallbackLoad["loadStock(默认标的, cb=start) + setBanner 提示无法识别"]

    ParamLoad --> Reset["重置 Radar.state / 清空 hover 与弹窗 / 渲染占位头部"]
    DefaultLoad --> Reset
    FallbackLoad --> Reset

    Reset --> Kline["异步并行：API.loadKlines(secid)\n（命中 klineCache 则同步返回）"]
    Reset --> Trends["串行主链路：API.loadTrends(force=true)"]

    Kline -->|"完成后检查 state.secid === secid"| ReAI["AI.renderAI(cutoff) 升级为日线 ATR 盈亏比"]

    Trends --> Ticks1["API.loadTicks(first=true, pos=0, lmt=2000)"]
    Ticks1 --> CheckMore{"state.seenN >= 1800 ?"}
    CheckMore -->|"是（活跃股可能超 2000 笔）"| Ticks2["追加 API.loadTicks(first=false, pos=-2000, lmt=2000)"]
    CheckMore -->|"否"| Finish["finishLoad()"]
    Ticks2 --> Finish

    Finish --> CacheCheck{"state.ticks.length > 0 ?"}
    CacheCheck -->|"是"| SaveCache["fromCache=false; saveSnapCache()"]
    CacheCheck -->|"否且 emDataPhase==='clear'"| RestoreCache["restoreSnapCache(secid)"]
    CacheCheck -->|"否且非 clear"| Merge
    SaveCache --> Merge["API.mergeAuction() -> API.aggregate()"]
    RestoreCache --> Merge

    Merge --> Render["renderAll() + 更新时间 + updateBanner(errs) + busy=false"]
    Render --> StartTimer["回调 start() 启动 setInterval 轮询"]
```

**关键实现细节（当前实现）**：
- `loadKlines` 与 `loadTrends -> loadTicks` 并发执行，不会阻塞首屏分时渲染；每次 `loadStock` 递增 `state.reqToken`，所有 `loadKlines` / `loadTrends` / `loadTicks` 与 `cycle` 回调均校验 `reqToken` 与 `secid`，快速切股时自动丢弃过期的在途 JSONP 响应（[`js/api.js`](../../js/api.js#L63-L73)、[`js/api.js`](../../js/api.js#L101-L111)、[`js/app.js`](../../js/app.js#L408-L471)）。
- 首次拉取逐笔后仅当 `state.seenN >= 1800` 时才自动补拉一次 `pos=-2000` 尾部逐笔（[`js/app.js`](../../js/app.js#L464-L470)）。

---

### 2.2 定时轮询与东财时段控制状态机

**当前实现**（[`js/config.js`](../../js/config.js#L195-L214)、[`js/app.js`](../../js/app.js#L332-L400)、[`js/app.js`](../../js/app.js#L557-L565)、[`js/app.js`](../../js/app.js#L756-L759)）：

系统维护两套基于**浏览器本地时间（`new Date()`）**的时段判断函数：
1. `tradingStatus()`：仅用于顶部状态栏文案显示。
2. `emDataPhase()`：直接决定是否跳过自动轮询、是否允许触发 `localStorage` 复盘缓存以及横幅提示内容。

#### 时段判定边界表（当前实现）

| 函数 | 返回值 | 精确触发条件（`d = getDay()`, `hm = hours*60 + minutes`） | 对应本地时钟范围 | 来源 |
| --- | --- | --- | --- | --- |
| `tradingStatus()` | `休市` | `d === 0 \|\| d === 6` | 周六、周日全天 | [`js/config.js`](../../js/config.js#L195-L204) |
| `tradingStatus()` | `集合竞价中` | 工作日 `555 <= hm < 570` | `09:15–09:29` | 同上 |
| `tradingStatus()` | `交易中` | 工作日 `570 <= hm < 690` 或 `780 <= hm < 900` | `09:30–11:29`、`13:00–14:59` | 同上 |
| `tradingStatus()` | `午间休市` | 工作日 `690 <= hm < 780` | `11:30–12:59` | 同上 |
| `tradingStatus()` | `已收盘` | 工作日其余时段 | `00:00–09:14`、`15:00–23:59` | 同上 |
| `emDataPhase()` | `live` | 工作日 `(555 <= hm <= 692) \|\| (779 <= hm <= 902)` | `09:15–11:32`、`12:59–15:02`（含端点） | [`js/config.js`](../../js/config.js#L207-L214) |
| `emDataPhase()` | `after` | 工作日 `(692 < hm < 779) \|\| (902 < hm < 1200)` | `11:33–12:58`、`15:03–19:59`（含端点） | 同上 |
| `emDataPhase()` | `clear` | 周末，或工作日 `hm < 555` 或 `hm >= 1200` | 周末、工作日 `00:00–09:14` 与 `20:00–23:59` | 同上 |

#### 轮询状态转换表（当前实现）

| 当前状态 | 触发事件 / 条件 | 下一行为 | 副作用 / UI 反馈 | 来源 |
| --- | --- | --- | --- | --- |
| 任意 | `cycle(manual)` 被调用且 `state.busy === true` | 直接返回（丢弃本次触发） | 无网络请求，防重入 | [`js/app.js`](../../js/app.js#L372) |
| 已暂停（`state.paused === true`） | 定时器触发 `cycle(false)` | 直接返回 | 保持暂停状态 | [`js/app.js`](../../js/app.js#L373) |
| 非实时时段且已加载（`ph !== 'live' && state.loaded`） | 定时器触发 `cycle(false)` | 跳过网络请求，仅 `setStatus(true)` | 状态栏显示「收盘数据已定格」或「本地大单复盘」，避免午休/盘后无效请求 | [`js/app.js`](../../js/app.js#L375-L378) |
| 运行中 / 手动触发 | `cycle(true)` 或满足条件的 `cycle(false)` | `busy=true` → `loadTrends(!!manual)` → `loadTicks(false)` → 缓存读写 → `mergeAuction` → `aggregate` → `renderAll` → `updateBanner` → `busy=false` | 若 `!manual` 且距上次拉取分时 `< 25000ms` 且已有分时，则跳过 `trends2` 请求，仅拉取逐笔 `details` | [`js/app.js`](../../js/app.js#L379-L399)、[`js/api.js`](../../js/api.js#L59-L62) |
| 暂停按钮点击 | 切换 `state.paused` | 恢复时立即执行 `cycle(true)` | 切换按钮文案（`暂停` / `继续`）及 `aria-pressed` | [`js/app.js`](../../js/app.js#L558-L564) |
| 刷新间隔下拉框变更 | `#iv` `onchange` | 调用 `start()` 重建 `setInterval` | 可选 `5000 / 10000(默认) / 15000 / 30000 ms` | [`js/app.js`](../../js/app.js#L557)、[`index.html`](../../index.html#L45-L50) |

---

### 2.3 时间轴全界面联动快照与交互生命周期

**当前实现**（[`js/app.js`](../../js/app.js#L255-L281)、[`js/app.js`](../../js/app.js#L629-L753)）：

1. **输入节流（rAF）**：桌面端 `mousemove` 与移动端横向 `touchmove` 将坐标存入 `pendingMove`，通过 `requestAnimationFrame`（降级 `setTimeout(..., 16)`）合并到每帧执行一次 `flushMove()`，避免高频回流（[`js/app.js`](../../js/app.js#L629-L660)）。
2. **分钟索引映射**：`idx = clamp(plot.first + Math.round((pt.x - plot.padL) / plot.plotW * plot.span), plot.first, 255)`（[`js/app.js`](../../js/app.js#L634-L636)）。
3. **单次快照全界面刷新**：仅当 `state.hover !== idx` 时调用 `renderAt(idx)`，一次性通过 `API.snapshotAt(idx)`（`O(256)` 且带内存缓存 `snapCache`）同步刷新：
   - 顶部报价与大单 KPI（`renderStockHeader(idx, snap)`，标签切换为 `快照 HH:MM`）；
   - 分时主图与十字光标（`Chart.drawChart()`）；
   - 右侧大单明细列表（`renderTicks(idx)`，筛选 `mIdx <= idx` 的最后 30 笔倒序展示）；
   - AI 评分仪表盘、五维因子、累计净流入曲线、T+1 盈亏比与解读文案（`AI.renderAI(idx, snap)`）。
4. **悬浮提示性能优化**：`showTip()` 仅在 `lastTipIdx !== i` 时重写 `innerHTML` 并测量 `offsetWidth/offsetHeight`，同分钟内移动仅更新 GPU 合成属性 `transform: translate3d(tx, ty, 0)`（[`js/app.js`](../../js/app.js#L106-L133)）。
5. **移动端单指触控手势生命周期**：
   - `touchstart` 锁定首个触点 `activeTouchId`；已有活跃指时忽略后续多指落点防止光标跳变（[`js/app.js`](../../js/app.js#L683-L692)）。
   - `touchmove` 在满足 `dx > 8 && dx > dy + 4` 后进入横向回放态（`touchScrub = true`）并调用 `e.preventDefault()`；纵向滑动不拦截，配合 `#chart { touch-action: pan-y }` 保持页面上下滚动顺畅（[`js/app.js`](../../js/app.js#L694-L705)、[`css/style.css`](../../css/style.css#L253)）。
   - `touchend`（匹配 `activeTouchId`）、`touchcancel` 及窗口 `blur` 均调用 `resetTouch()` 清理状态并恢复全天实时视图（[`js/app.js`](../../js/app.js#L707-L721)）。
6. **气泡点击与分钟明细弹窗**：
   - 点击 `#chart` 时在 `plot.balls` 中按欧氏距离找最近邻气泡，命中半径 `hitR = Math.max(b.r + 6, isCoarsePointer() ? 22 : 12)`（粗指针保证 ≥ 44px 直径命中区）（[`js/app.js`](../../js/app.js#L724-L743)）。
   - 点击右侧大单表格行或在行上按 `Enter`/`Space` 同样调用 `showMinute(mIdx, tr)` 打开明细对话框（[`js/app.js`](../../js/app.js#L595-L613)）。
   - 弹窗打开时记录触发元素 `lastDetailTrigger` 并将焦点移至关闭按钮 `#dx`；关闭（点 `✕`、点移动端遮罩 `#detailBackdrop` 或按 `Escape`）时恢复原触发元素焦点（[`js/app.js`](../../js/app.js#L196-L219)、[`js/app.js`](../../js/app.js#L620-L625)）。
   - 视口宽度 `<= 600px` 时，`updateDetailBackdrop(true)` 激活真实遮罩 `.detail-backdrop` 并将弹窗呈现为底部抽屉（[`js/app.js`](../../js/app.js#L143-L154)、[`css/style.css`](../../css/style.css#L731-L744)）。

---

## 3. 已知架构局限与潜在风险

| 类别 | 现象与代码证据 | 影响范围 |
| --- | --- | --- |
| **潜在风险**：活跃股中段逐笔缺失（已增加覆盖率监测） | `loadStock` 先拉 `pos=0, lmt=2000`，仅当 `state.seenN >= 1800` 时补拉一次 `pos=-2000, lmt=2000`（[`js/app.js`](../../js/app.js#L464-L470)）。若高成交活跃股全天逐笔超过 4000 笔，中途打开页面仍会漏掉中间段逐笔；当前已在 `computeAI` 中基于 `seenN >= 3600` 且 `allTotal / allAmt < 0.85` 触发覆盖率折减与「活跃股逐笔部分截断」风险标签（[`js/ai.js`](../../js/ai.js#L343-L347)、[`js/ai.js`](../../js/ai.js#L379)）。 | 热门高换手股盘中/盘后打开页面 |
| **潜在风险**：客户端时钟与节假日盲区 | `tradingStatus()` 与 `emDataPhase()` 仅读取浏览器本地时间并仅按周六/周日判断是否休市（[`js/config.js`](../../js/config.js#L210-L229)）。非东八区设备、本机时间不准或法定节假日（如春节/国庆工作日休市）会导致时段状态与缓存触发策略偏差。 | 跨时区用户、法定节假日 |
| **潜在风险**：主题缓存静态化 | `themeCache` 一经读取永不失效（[`js/config.js`](../../js/config.js#L74-L84)）；当前项目仅有单一暗黑主题，若未来支持动态换肤需增加清缓存机制。 | 未来主题扩展 |
| **测试覆盖缺口** | 仓库内未内置持久化自动化测试套件或 CI 流水线（本次修复已通过临时 Node.js 沙盒脚本验证核心修复项，详见交付记录）。 | 整体可维护性 |
