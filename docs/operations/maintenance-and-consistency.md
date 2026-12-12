# 运维排障、前端渲染规范与代码-文档一致性审查

> 本文档面向日常运行维护、前端 UI 迭代与既有文档治理，包含启动/托管方式、异常排障手册、Design Tokens 与 Canvas 渲染约束，以及仓库既有文档（`README.md`、`doc/`）与当前源码的核对结果。返回 [文档总览](../README.md)。

---

## 1. 运行与部署说明（当前实现）

本项目为纯静态站点，无编译、构建或后端服务进程。

- **直接本地打开**：双击 [`index.html`](../../index.html)（`file://` 协议）。因为外部行情使用 JSONP（`<script>` 注入）而非 XHR/Fetch，不受同源 CORS 限制；但部分浏览器在 `file://` 下对 `localStorage` 存在作用域隔离或受限行为（代码已用 `try/catch` 兜底，见 [`js/app.js`](../../js/app.js#L286-L329)）。
- **静态 HTTP 托管**：可使用任意静态服务器（如 `python -m http.server 8080`、Nginx、GitHub Pages、Cloudflare Pages 等）直接托管仓库根目录，并将 404 错误页指向 [`404.html`](../../404.html)。
- **关键运行前提**：
  - 浏览器需可访问 `https://push2delay.eastmoney.com`、`https://push2.eastmoney.com`、`https://push2his.eastmoney.com`、`https://searchapi.eastmoney.com`。
  - [`index.html`](../../index.html#L5) 包含 `<meta name="referrer" content="no-referrer">`，[`js/api.js`](../../js/api.js#L49) 对全部动态 JSONP `<script>` 显式设置 `referrerPolicy = 'no-referrer'`，根目录 [`_headers`](../../_headers) 为 Cloudflare Pages 下发 `Referrer-Policy: no-referrer` 与 `Cache-Control` 协商缓存策略，避免托管域名防盗链拦截及发版后命中旧缓存。
  - 脚本严格遵循 ES5 语法（`var`、`function`、`indexOf`、无箭头函数/模板字符串/Fetch），并提供了 `dashLine()` 的 `setLineDash` 回退与 `requestAnimationFrame` 的 `setTimeout` 回退（[`js/config.js`](../../js/config.js#L163-L187)、[`js/app.js`](../../js/app.js#L21-L22)）。

---

## 2. 常见异常与排障手册（当前实现）

| 现象 / 横幅提示 | 触发条件与源码定位 | 根因与排查方向 |
| --- | --- | --- |
| 横幅：「东方财富接口连接超时，正在自动重试…」且红点亮起 | `errs >= 2 && !hasTrends && !hasTicks`（[`js/app.js`](../../js/app.js#L350-L352)） | `loadTrends` 与 `loadTicks` 在双节点（`push2delay` 与 `push2`，各 `6500ms` 超时）均失败。检查本机网络、代理/防火墙或浏览器拦截插件是否阻断 `eastmoney.com` 脚本加载。 |
| 横幅：「东财逐笔大单在夜间/盘前清库时段…当前仅展示分时走势」 | `hasTrends && !hasTicks && emDataPhase() === 'clear'`（[`js/app.js`](../../js/app.js#L353-L358)） | 工作日 `20:00–次日 09:14` 或周末，东财服务端清库且本地 `localStorage` 无该标的同交易日缓存。属上游数据源限制；仅盘中/盘后浏览过且体积 `<= 900000` 字符的最近 3 只标的会命中缓存。 |
| 状态栏显示「已收盘（收盘数据已定格）」且不再自动刷新 | `emDataPhase() !== 'live' && state.loaded`（[`js/app.js`](../../js/app.js#L339)、[`js/app.js`](../../js/app.js#L375-L378)） | 正常节流保护：午休与盘后完成首次拉取后停用定时轮询；点击「刷新」按钮（`cycle(true)`）可强制再次拉取。 |
| T+1 盈亏比模式显示「盘中估算」而非「日线ATR x.x%」 | `hist.length < 5`（[`js/ai.js`](../../js/ai.js#L51)、[`js/ai.js`](../../js/ai.js#L451)） | `push2his.eastmoney.com` 请求超时（`5000ms`）/失败，或标的为上市不足 5 个交易日的新股。 |
| 链接传参打开后提示「链接中的股票代码无法识别」 | `API.resolveCode()` 返回 `no match`（[`js/app.js`](../../js/app.js#L783-L788)） | 参数无法匹配 6 位代码规则且搜索接口无返回（北交所 `92xxxx` 裸代码已支持直接映射至 `0.92xxxx`）。 |
| 某分钟有大单但分时图上未画红/绿球 | `drawChart()` 中 `net === 0`（`buyBig === sellBig`）或 `!tr[i]`（[`js/chart.js`](../../js/chart.js#L199-L204)） | 正常过滤逻辑：当该分钟大单买额与大单卖额完全相等导致净额为 0 时不绘制气泡；若气泡半径 `< 8px` 则仅画圆不绘制内部 `B`/`S` 字符（[`js/chart.js`](../../js/chart.js#L216-L222)）。 |
| 404 页面点击配图无晃动动画 | 浏览器启用了 `prefers-reduced-motion: reduce`（[`404.html`](../../404.html#L91-L106)、[`css/404.css`](../../css/404.css#L372-L392)） | 正常无障碍行为：减弱动效模式下改为 350ms 边框高亮 `.ping` 反馈并关闭持续闪烁动画。 |

---

## 3. 前端设计令牌、Canvas 渲染与安全规范（当前实现）

### 3.1 单一令牌源与 Canvas 同步

- [`css/tokens.css`](../../css/tokens.css#L5-L99) 定义全部颜色、图表半透明令牌、字体栈、圆角、阴影与动效时长。
- [`js/config.js`](../../js/config.js#L68-L111) 的 `Radar.theme()` 通过 `getComputedStyle(document.documentElement)` 读取 CSS 变量并带内置十六进制回退值，供 [`js/chart.js`](../../js/chart.js) 统一绘制网格、曲线、量柱、气泡与净流入填充。
- **气泡半径计算规则（当前实现，[`js/chart.js`](../../js/chart.js#L205-L207)）**：
  - 窄屏（`W < 480px`）：$r = \min\!\big(22,\ 5 + 13 \cdot (\text{side}/\text{maxSide})^{0.55}\big)$
  - 宽屏（`W >= 480px`）：$r = \min\!\big(30,\ 6 + 18 \cdot (\text{side}/\text{maxSide})^{0.55}\big)$
  - 仅在 `r >= 8` 时绘制深墨色 `B`/`S` 居中字符（`--up-ink` / `--down-ink`）。
- **Canvas 防重建优化**：`prepareCanvas()` 仅在 `cv.width !== Math.round(W * dpr)` 或高度变化时重设位图缓冲区，悬停重绘仅 `setTransform` + `clearRect`（[`js/chart.js`](../../js/chart.js#L20-L31)）。

### 3.2 响应式断点与无障碍实现核验

| 断点 / 媒体特性 | 实现效果 | 源码位置 |
| --- | --- | --- |
| `@media (max-width: 1100px)` | 主工作区左图右单转为纵向堆叠；累计净流入、因子拆解与解读全宽堆叠 | [`css/style.css`](../../css/style.css#L598-L608) |
| `@media (max-width: 820px)` | 头部控制区与搜索框全宽；KPI 胶囊与 AI 指标卡 2 列网格；主图高度降至 `400px` | [`css/style.css`](../../css/style.css#L610-L626) |
| `@media (max-width: 600px)` | 主图 `330px`；搜索框字号升至 `1rem`（防 iOS 自动缩放）；阈值胶囊横向滚动加右侧渐隐提示；分钟明细转为底部抽屉 + `.detail-backdrop` 真实遮罩；适配 `env(safe-area-inset-bottom)` | [`css/style.css`](../../css/style.css#L629-L804) |
| `@media (pointer: coarse)` | 按钮、下拉框、搜索项、胶囊与关闭按钮统一 `min-height: 44px` | [`css/style.css`](../../css/style.css#L579-L595) |
| `@media (prefers-reduced-motion: reduce)` | 禁用按钮/图标过渡动画与 404 脉冲/晃动位移 | [`css/style.css`](../../css/style.css#L807-L818)、[`css/404.css`](../../css/404.css#L372-L392) |
| **XSS 防护** | 来自外部接口的 `state.name`、`sugList[].Name/Code/SecurityTypeName` 与逐笔时间在拼入 `innerHTML` 前均通过 `U.escHtml()` 转义；`404.html` 的请求路径使用 `textContent` 写入 | [`js/config.js`](../../js/config.js#L116-L124)、[`js/app.js`](../../js/app.js#L96)、[`js/app.js`](../../js/app.js#L487-L488)、[`404.html`](../../404.html#L71) |

---

## 4. 现有文档与当前实现一致性审查

对仓库根目录 [`README.md`](../../README.md) 及 [`docs/PRODUCT.md`](../PRODUCT.md)、[`docs/DESIGN.md`](../DESIGN.md) 对照当前源码核查结果如下：

| 文档位置 | 文档声明 | 当前源码实际实现 | 差异性质与建议 |
| --- | --- | --- | --- |
| [`README.md`](../../README.md#L83-L90)、[`README.md`](../../README.md#L110-L114) | 统一指向 `docs/` 下各文档 | 全部相对链接目标文件均存在 | **已同步收敛**。 |
| [`README.md`](../../README.md#L99-L102)、[`docs/PRODUCT.md`](../PRODUCT.md#L25-L27) | `README.md` 与 `js/app.js` 横幅已统一为 `11:33–12:58`、`15:03–19:59` 及 `20:00–次日 09:14`；`docs/PRODUCT.md` 仍写作 `11:32–12:59`、`15:02–20:00` | `emDataPhase()` 中 `live` 含端点 `09:15–11:32` 与 `12:59–15:02`，`after` 为 `11:33–12:58` 与 `15:03–19:59`，`clear` 为 `< 09:15` 或 `>= 20:00` 或周末（[`js/config.js`](../../js/config.js#L222-L229)） | `README.md` 与横幅已对齐；`docs/PRODUCT.md` 差 1 分钟端点开闭区间，属微小表述差异。 |
| [`docs/PRODUCT.md`](../PRODUCT.md#L39) | 提及 `ST ±5%` 涨跌幅限制 | 代码已按 `2026-07-06` 沪深交易所新规将主板（含 ST）统一为 `±10%`（[`js/ai.js`](../../js/ai.js#L20-L26)） | 后续更新产品文档时可同步移除 `ST ±5%` 旧表述。 |
| [`docs/DESIGN.md`](../DESIGN.md#L239) | Don't 规则要求避免在 JS 渲染字符串中硬编码内联颜色或样式 | JS 渲染仅使用了语义类名及动态布局百分比（`width`/`left`/`transform`）和 `levelEl.style.color = Chart.scoreColor(ai.score)`（来自令牌）（[`js/ai.js`](../../js/ai.js#L540)） | **已核对一致**：未发现 JS 内硬编码 Ad-hoc 十六进制色值。 |
| [`docs/PRODUCT.md`](../PRODUCT.md#L42-L43) | 标注「零构建、ES5、file:// 与 IE 内核兼容」为待确认技术约束 | 当前代码确严格保持 ES5 兼容与 `file://` 可打开特性，但保留范围需产品/用户决策 | **待确认事项**：未来如需引入现代语法、构建链或模块化测试框架，须先向用户确认兼容性底线。 |

---

## 5. 仍待确认事项汇总

1. **兼容性底线**：[`docs/PRODUCT.md`](../PRODUCT.md#L42-L43) 提及的通达信内嵌 IE 内核与 `file://` 直开约束是否继续严格保留——**待确认**。
