# 五维量化评分模型与 T+1 盈亏比引擎规格

> 本文档按代码实际实现逐项核验 [`js/ai.js`](../../js/ai.js) 及上游聚合逻辑（[`js/api.js`](../../js/api.js)、[`js/config.js`](../../js/config.js)、[`js/chart.js`](../../js/chart.js)）的输入口径、数学公式、执行顺序、比较边界、决策表与可复算示意案例。返回 [文档总览](../README.md)。

> **重要性质声明（当前实现）**：本模型输出的所有评分（`0–100`）、信号标签、经验胜率（`winProb`）与综合期望（`ev`）均为**纯规则/启发式量化信号**，仓库中**不存在**历史样本外回测校准或统计胜率验证数据，不得将其解读为真实上涨概率或收益承诺。

---

## 1. 上游口径、时间窗口与基础函数

### 1.1 时间轴与有效窗口（当前实现）

- **分钟槽位**：`minuteIdx(t)` 将上午 `09:15–11:30` 映射到 `0..135`（`h < 13` 时上限钳位至 `135`，防止 `11:31+` 跨过午间分隔线），将下午 `13:00–15:00` 映射到 `136..255`（`h >= 13` 时下限钳位至 `136`，`13:00:xx` 归入下午首分钟 `13:01` 不与 `11:30` 碰撞）（[`js/config.js`](../../js/config.js#L140-L152)）。
- **快照截断**：`computeAI(cutoff, preSnap)` 当 `cutoff < 0` 时取全天汇总，当 `cutoff >= 0` 时取 `0..cutoff` 闭区间聚合（[`js/api.js`](../../js/api.js#L283-L325)）。
- **有效分钟范围 `[first, last]`**：扫描 `i = 0..255`，仅当 `agg[i]` 与 `tr[i]` **同时存在**时计入有效分钟（计数 `cnt`），记录首尾索引 `first`、`last`。若 `last < 0` 或 `!tr[last]`，返回 `ai.ok = false`（[`js/ai.js`](../../js/ai.js#L204-L210)）。
- **近阶段短窗（自适应早盘）**：收集 `[first, last]` 内全部非空 `tr[i]` 索引记为 `trIdxs`（长度 `trCnt`），窗口长度 `winLen = trCnt > 30 ? 30 : (trCnt >= 10 ? Math.floor(trCnt / 2) : trCnt)`，起点 `wStart = trIdxs[max(0, trCnt - winLen)]`（[`js/ai.js`](../../js/ai.js#L235-L241)）。开盘 10–30 分钟自动取后半段，超过 30 分钟取近 30 根分时。

### 1.2 板块涨跌幅基数 `boardLimit(code)`（[`js/ai.js`](../../js/ai.js#L20-L26)）

按 **first-match** 优先级返回板块涨跌幅百分比基数 `limitPct`（单位：`%`）。沪深交易所自 `2026-07-06` 起已将主板风险警示股票（ST / \*ST）涨跌幅限制统一调整为 ±10%，故各板块均不再对 ST 单独降档：

| 优先级 | 条件 | 返回 `limitPct` | 后续是否继续 |
| :---: | --- | :---: | :---: |
| 1 | `code` 以 `688`、`300` 或 `301` 开头（科创板 / 创业板，含 ST） | `20` | 否 |
| 2 | `code` 首字符为 `8`、`4` 或以 `92` 开头（北交所，含 ST） | `30` | 否 |
| 3 | 兜底（沪深主板，含主板 ST / \*ST） | `10` | 否 |

### 1.3 平滑函数 `tanh(x)`（[`js/ai.js`](../../js/ai.js#L12-L17)）

$$\tanh(x) = \begin{cases} 1, & x > 10 \\ -1, & x < -10 \\ \dfrac{e^{2x} - 1}{e^{2x} + 1}, & -10 \le x \le 10 \end{cases}$$

---

## 2. 中间统计变量定义（[`js/ai.js`](../../js/ai.js#L200-L293)）

| 变量 | 公式 / 规则 | 单位 | 零值/缺失边界处理 |
| --- | --- | --- | --- |
| `bb`, `sb`, `bigTotal`, `dayNet` | `t.buyBig`, `t.sellBig`, `bb + sb`, `bb - sb` | 元 | 来自 `snapshotAt(cutoff).totals` |
| `ba`, `sa`, `allTotal` | `t.buyAll`, `t.sellAll`, `ba + sa` | 元 | 仅包含 `bs ∈ {'1','2'}` 的逐笔 |
| `bigCnt`, `bigBuyAvg` | `buyBigCnt + sellBigCnt`；`buyBigVol > 0 ? bb / (buyBigVol * 100) : 0` | 笔 / 元/股 | `buyBigVol === 0` 时 `bigBuyAvg = 0` |
| `netRatio` | `bigTotal > 0 ? dayNet / bigTotal : 0` | 无量纲 `[-1, 1]` | `bigTotal === 0` 取 `0` |
| `part` | `allTotal > 0 ? bigTotal / allTotal : 0` | 无量纲 `[0, 1]` | `allTotal === 0` 取 `0` |
| `allFlowRatio` | `allTotal > 0 ? (ba - sa) / allTotal : 0` | 无量纲 `[-1, 1]` | `allTotal === 0` 取 `0` |
| `price`, `avg`, `pre` | `tr[last][2]`, `tr[last][7]`, `state.preClose` | 元/股 | — |
| `dayHi`, `dayLo` | `[first, last]` 内所有非空 `tr[i]` 的 `max(tr[i][3])` / `min(tr[i][4])` | 元/股 | — |
| `pricePct` | `pre > 0 ? (price - pre) / pre * 100 : 0` | `%` | `pre <= 0` 取 `0` |
| `vwapDev` | `avg > 0 ? (price - avg) / avg * 100 : 0` | `%` | `avg <= 0` 取 `0` |
| `volRatio` | 设 `raw = (wCnt > 0 && trCnt > 0 && allAmt > 0) ? (rAll / wCnt) / (allAmt / trCnt) : 1`；`trCnt < 10` 取 `1`；`10 <= trCnt <= 30` 取 `1 + (raw - 1) * ((trCnt - 10) / 20)`；`trCnt > 30` 取 `raw` | 倍数 | 早盘不足 10 分钟界面展示「累积中」；10–30 分钟按线性阻尼抑制开盘 U 型量能噪声，且 `trCnt < 20` 时不触发「尾段缩量」警示（[`js/ai.js`](../../js/ai.js#L274-L275)、[`js/ai.js`](../../js/ai.js#L377)） |
| `vol`（日内振幅） | `pre > 0 ? (dayHi - dayLo) / pre * 100 : 0` | `%` | `pre <= 0` 取 `0` |
| `rangePos` | `rangeSpan > 1e-6 ? (price - dayLo) / rangeSpan : 0.5` | 无量纲 `[0, 1]` | `rangeSpan = dayHi - dayLo <= 1e-6` 取 `0.5` |
| `pullback` | `(rangeSpan > 1e-6 && pre > 0) ? (dayHi - price) / pre * 100 : 0` | `%` | 平盘或无昨收取 `0` |
| `rbb`, `rsb`, `recentNet`, `recentBig` | `i >= wStart` 内 `agg[i]` 大单买卖累计及净额/总额 | 元 | `agg[i]` 缺失按 `0` 计 |
| `posMin`, `negMin`, `rPosMin`, `rNegMin` | 全天与近 30 分钟内满足 `mNet > 0` / `mNet < 0` 的分钟数 | 分钟 | `mNet === 0` 两者均不计 |
| `segE`, `segM`, `segT` | `i <= 75`（`09:15–10:30`）、`76 <= i <= 180`（`10:31–13:45`）、`i > 180`（`13:46–15:00`）的 `mNet` 合计 | 元 | 仅用于文字解读，不参与计分 |

### 2.1 近 30 分钟价量配合 `pvFit` 决策表（[`js/ai.js`](../../js/ai.js#L272-L282)）

设 `p0 = tr[wStart] ? tr[wStart][2] : price`，`recentPricePct = p0 > 0 ? (price - p0) / p0 * 100 : 0`：
- `pvDir`：`recentPricePct > 0.12` → `+1`；`recentPricePct < -0.12` → `-1`；否则 `0`。
- `rvDir`：`recentBig > 0` 且 `recentNet > recentBig * 0.08` → `+1`；`recentBig > 0` 且 `recentNet < -recentBig * 0.08` → `-1`；否则 `0`。

| `pvDir` | `rvDir` | `pvFit` 结果 |
| :---: | :---: | --- |
| `0` 或任意 | 任意或 `0` | `中性` |
| `+1` | `+1` | `共振向上` |
| `-1` | `-1` | `共振向下` |
| `+1` | `-1` | `价升资金流出（背离）` |
| `-1` | `+1` | `价跌资金流入（吸筹）` |

### 2.2 资金节奏 `rhythm` 决策表（[`js/ai.js`](../../js/ai.js#L285-L293)）

设 `earlier = dayNet - recentNet`，按 **first-match** 依次判定：

| 优先级 | 条件 | `rhythm` 结果 |
| :---: | --- | --- |
| 1 | `recentBig <= 0` | `大单清淡` |
| 2 | `recentNet > 0 && recentNet > Math.abs(earlier) * 0.5` | `尾段资金加速流入` |
| 3 | `recentNet < 0 && Math.abs(recentNet) > Math.abs(earlier) * 0.5` | `尾段资金加速流出` |
| 4 | `recentNet > 0 && earlier < 0` | `尾段资金转流入` |
| 5 | `recentNet < 0 && earlier > 0` | `尾段资金转流出` |
| 6 | `dayNet > 0` | `全天净流入为主` |
| 7 | `dayNet < 0` | `全天净流出为主` |
| 8 | 兜底 | `多空基本均衡` |

---

## 3. 五维综合评分公式（[`js/ai.js`](../../js/ai.js#L295-L333)）

### 3.1 总分汇总与舍入规则

$$\text{rawScore} = 50 + f_{\text{Main}} + f_{\text{Order}} + f_{\text{Mom}} + f_{\text{Price}} + f_{\text{Adj}}$$

$$\text{score} = \text{Math.round}\big(\text{clamp}(\text{rawScore},\ 0,\ 100)\big)$$

- **汇总次序**：五个因子均独立按浮点计算并相加（除 `fAdj` 外不单独 clamp，因各因子由比率与 `tanh` 构成，理论范围已自然有界）；全部加总后再统一 `clamp(rawScore, 0, 100)` 并用 JavaScript `Math.round` 四舍五入为整数。
- **缺失大单处理**：当 `bigTotal === 0` 时，不重新分配权重；`shrunkNetRatio = 0`、`shrunkRecent = 0`，`fMain` 和 `fMom` 相应部分自然退化为 `0`（基准仍为 50 分）。

### 3.2 五维因子规格表

| 因子 | 输入变量 | 核心公式（与代码严格等价） | 单因子理论上下限 | 源码行号 |
| --- | --- | --- | :---: | --- |
| **1. 主力资金** `fMain` | `dayNet`, `bigTotal`, `allTotal`, `allAmt`, `state.threshold`, `tickTruncated`, `tickCoverage` | $\text{trueTotal} = \max(\text{allAmt},\ \text{allTotal})$<br>$\text{priorAmt} = \max(3\cdot\text{threshold},\ 0.06\cdot\text{trueTotal})$<br>$\text{shrunkNetRatio} = \mathbb{I}(\text{bigTotal}>0)\cdot\dfrac{\text{dayNet}}{\text{bigTotal}+\text{priorAmt}}$<br>$\text{impactRatio}_0 = \mathbb{I}(\text{allTotal}>0)\cdot\tanh\!\left(\dfrac{\text{dayNet}/\text{allTotal}}{0.14}\right)$；若 `tickTruncated` 则乘 $(0.5 + 0.5\cdot\text{tickCoverage})$<br>$f_{\text{Main}} = (0.65\cdot\text{shrunkNetRatio} + 0.35\cdot\text{impactRatio}) \times 18$ | `(-18, +18)` | [`js/ai.js`](../../js/ai.js#L307-L316) |
| **2. 全量买盘** `fOrder` | `allFlowRatio` | $f_{\text{Order}} = \tanh\!\left(\dfrac{\text{allFlowRatio}}{0.28}\right) \times 8$ | `(-8, +8)` | [`js/ai.js`](../../js/ai.js#L301) |
| **3. 动量持续** `fMom` | `recentNet`, `recentBig`, `rAll`, `posMin`, `negMin`, `rPosMin`, `rNegMin`, `state.threshold` | $\text{rPrior} = \max(2\cdot\text{threshold},\ 0.08\cdot\text{rAll})$<br>$\text{shrunkRecent} = \mathbb{I}(\text{recentBig}>0)\cdot\dfrac{\text{recentNet}}{\text{recentBig}+\text{rPrior}}$<br>$\text{persist} = \mathbb{I}(\text{activeMin}>0)\cdot\dfrac{\text{posMin}-\text{negMin}}{\text{activeMin}+3}$<br>$\text{rPersist} = \mathbb{I}(\text{rActive}>0)\cdot\dfrac{\text{rPosMin}-\text{rNegMin}}{\text{rActive}+2}$<br>$f_{\text{Mom}} = (0.55\cdot\text{shrunkRecent} + 0.25\cdot\text{persist} + 0.20\cdot\text{rPersist}) \times 10$ | `(-10, +10)` | [`js/ai.js`](../../js/ai.js#L303-L309) |
| **4. 量价分位** `fPrice` | `pricePct`, `vwapDev`, `rangePos`, `vol`, `limitPct` | $\text{trendSig} = \tanh\!\left(\dfrac{\text{pricePct}}{0.45\cdot\text{limitPct}}\right)$<br>$\text{vwapSig} = \tanh\!\left(\dfrac{\text{vwapDev}}{0.15\cdot\text{limitPct}}\right)$<br>$\text{posSig} = (2\cdot\text{rangePos} - 1)\cdot\text{clamp}(\text{vol}/1.2,\ 0.2,\ 1)$<br>$f_{\text{Price}} = (0.45\cdot\text{trendSig} + 0.30\cdot\text{vwapSig} + 0.25\cdot\text{posSig}) \times 9$ | `(-9, +9)` | [`js/ai.js`](../../js/ai.js#L311-L314) |
| **5. 共振修正** `fAdj` | `pvFit`, `volRatio`, `vol`, `limitPct`, `rangePos`, `pullback`, `recentNet` | 见下方叠加决策表，最终 `clamp(fAdj, -5, 5)` | `[-5, +5]` | [`js/ai.js`](../../js/ai.js#L316-L329) |

#### 共振修正 `fAdj` 叠加规则（先互斥项、再叠加形态项、最后钳位）

| 步骤 | 条件（精确边界） | 增量 | 互斥/叠加 |
| :---: | --- | :---: | --- |
| A1 | `pvFit === '共振向上'` | `+2.6 * clamp(clamp(volRatio, 0.6, 1.8) - 0.5, 0.5, 1.3)`（范围 `+1.30 ~ +3.38`） | A1–A4 互斥 |
| A2 | `pvFit === '共振向下'` | `-2.6 * clamp(clamp(volRatio, 0.6, 1.8) - 0.5, 0.5, 1.3)`（范围 `-3.38 ~ -1.30`） | A1–A4 互斥 |
| A3 | `pvFit` 包含 `'背离'` 且 `limitState <= 0` | `-2.8` | A1–A4 互斥（涨停封板态不误扣背离） |
| A4 | `pvFit` 包含 `'吸筹'` 且 `limitState >= 0` | `+1.8` | A1–A4 互斥（跌停封板态不误加吸筹） |
| B1 | `vol >= limitPct * 0.25 && rangePos < 0.38 && pullback >= limitPct * 0.15 && recentNet <= 0` | `-2.2` | 与 A 叠加 |
| B2 | `vol >= limitPct * 0.25 && rangePos > 0.72 && recentNet > 0` | `+1.6` | 与 A 叠加（与 B1 自然互斥） |
| B3 | `limitState > 0`（涨停封板态）/ `limitState < 0`（跌停封板态） | `±(1.5 + 2.5 * sealRatio)` | 与 A、B 叠加 |
| C | 钳位 | `fAdj = clamp(fAdj, -5, 5)` | 终值 |

### 3.3 涨跌停封板反失真与主力成本信号（[`js/ai.js`](../../js/ai.js#L283-L301)、[`js/ai.js`](../../js/ai.js#L351-L389)、[`js/ai.js`](../../js/ai.js#L419-L426)）

- **涨跌停封板识别**：按 `decimal` 四舍五入计算精确涨跌停价 `upLimit` / `downLimit`（容差半个最小变动价位 `eps = 0.5 / 10^dec + 1e-6`），在最近 `min(trCnt, 10)` 根有效分时中统计贴板比例 `sealRatio ∈ [0, 1]`。
- **反失真修正（解决封板被动成交被记为反向主动单的问题）**：
  - 涨停封板（`limitState = 1`）：① 一字板/贴板时将 `posSig` 托底至 `0.85 * sealRatio`，`vwapDev >= -0.05` 时将 `vwapSig` 托底至 `0.65 * sealRatio`；② 当 `fMain < 6 * sealRatio`、`fOrder < 2.5 * sealRatio`、`fMom < 3 * sealRatio` 时按 `f = f * (1 - 0.75 * sealRatio) + floor * sealRatio` 抑制被动卖单负向拉低（若封板前本身强净流入则完全保留，反复炸板低 `sealRatio` 仍会反映派发风险）；③ 屏蔽误判背离并叠加封板稳定性修正，输出「`封死涨停` / `触及涨停`」信号并在解读中披露修正已启用。
  - 跌停封板（`limitState = -1`）：完全镜像对称处理。
- **主力大单成本位置信号（纯日内，不参与总分以避免日线异步跳变）**：当 `bigBuyAvg > 0 && bCnt >= 2` 且位于现价 `±15%` 合理区间内时，计算 `costDev = (price - bigBuyAvg) / bigBuyAvg * 100`；`>= +1.2%` 输出「`站稳主力成本 +X.X%`」，`<= -1.2%` 输出「`跌破主力成本 -X.X%`」，并在资金面解读展示具体买均价与偏离度。

---

## 4. 评分等级、颜色映射与样本置信度

### 4.1 统一评分等级与颜色映射

`scoreLevel()`（[`js/ai.js`](../../js/ai.js#L30-L43)）与 `scoreColor()`（[`js/chart.js`](../../js/chart.js#L10-L23)）共用 [`js/config.js`](../../js/config.js#L17-L23) 中定义的 `Radar.CONF.SCORE_LEVELS`，两者边界完全一致：

| `score` 区间 | 评级文案与样式类 | 仪表盘颜色令牌 |
| :---: | --- | :---: |
| `75 .. 100` | `强烈看多`（`bull`） | `--up` |
| `60 .. 74` | `偏多`（`bull`） | `--up-soft` |
| `40 .. 59` | `中性震荡`（`mid`） | `--warn` |
| `25 .. 39` | `偏空`（`bear`） | `--down-soft` |
| `0 .. 24` | `强烈看空`（`bear`） | `--down` |

### 4.2 样本置信度 `confScore` 与逐笔截断折减（[`js/ai.js`](../../js/ai.js#L307-L315)、[`js/ai.js`](../../js/ai.js#L352-L354)）

$$\text{confScore}_0 = 0.5\cdot\text{clamp}\!\left(\frac{\text{bigCnt}}{12},0,1\right) + 0.3\cdot\text{clamp}\!\left(\frac{\text{part}}{0.22},0,1\right) + 0.2\cdot\text{clamp}\!\left(\frac{\text{cnt}}{45},0,1\right)$$

- **活跃股逐笔截断监测与保守校准**：记 `tickCoverage = allAmt > 0 ? clamp(allTotal / allAmt, 0, 1) : 1`。当 `state.seenN >= 3600`（首尾两批逐笔均接近满载）且 `allAmt > 0 && tickCoverage < 0.85` 时，判定 `tickTruncated = true`：
  - 先验 `priorAmt` 基于 `trueTotal = max(allAmt, allTotal)` 自动按真实盘子规模保守收缩 `shrunkNetRatio`；
  - `impactRatio` 乘以 $(0.5 + 0.5\cdot\text{tickCoverage})$ 阻尼，`part` 与 `allFlowRatio` 保持样本内无偏；
  - `confScore` 折减为 `confScore_0 * (0.4 + 0.6 * tickCoverage)`，输出警示信号「`活跃股逐笔部分截断`」（[`js/ai.js`](../../js/ai.js#L386)）并在置信度徽章追加 `· 覆盖XX%`（[`js/ai.js`](../../js/ai.js#L541)）。
- **分档**：`confScore >= 0.68` → `高（大单样本充足）`；`0.35 <= confScore < 0.68` → `中（样本适中）`；`confScore < 0.35` → `低（大单偏少，侧重全量与量价）`。

> **说明**：此指标仅衡量**大单笔数、大单占比与交易分钟覆盖的样本量充裕程度**，并非统计意义上的置信区间或模型准确率。

---

## 5. T+1 盈亏比引擎 `computeRR(ctx)`（[`js/ai.js`](../../js/ai.js#L40-L192)）

### 5.1 日线结构提取与自动降级

1. 从 `state.klines` 过滤掉 `kline.date === state.date`（排除当日未走完 K 线），得到历史序列 `hist`。
2. **`hasKline = hist.length >= 5`**（[`js/ai.js`](../../js/ai.js#L51)）。若不足 5 根（或拉取失败），自动降级为纯盘中估算。
3. 当 `hasKline === true`（`n = hist.length`）：
   - **真实波幅均值 `ATR(14)`**：在 `[max(0, n-14), n-1]` 上计算 $\text{TR}_i = \max(H_i - L_i,\ |H_i - C_{i-1}|,\ |L_i - C_{i-1}|)$（`i=0` 时用 $O_0$ 代 $C_{-1}$），对 `TR > 0` 求算术平均（全为 0 回退 `0.03 * price`），`atrPct = price > 0 ? atr / price * 100 : 3.0`（[`js/ai.js`](../../js/ai.js#L55-L62)）。
   - **实时动态均线**：`MA_L = (price + 近 L-1 日收盘之和) / L`（`L ∈ {5, 10, 20}`，`n < L - 1` 时返回 `0`）（[`js/ai.js`](../../js/ai.js#L65-L73)）。
   - **区间极值**：`high20 = 近 20 根 hist 最高价`，`low5 = 近 5 根 hist 最低价`（[`js/ai.js`](../../js/ai.js#L75-L81)）。

### 5.2 防守止损位 `stopPrice` 与 T+1 风险 `riskPct`（[`js/ai.js`](../../js/ai.js#L85-L122)）

1. **上下界参数**：
   - `minRiskFloor = hasKline ? clamp(atrPct * 0.6, 1.5, limitPct * 0.35) : 1.8`（单位：`%`）
   - `maxStopDist = hasKline ? clamp(atrPct * 1.8, 3.2, limitPct * 0.72) : min(6.5, limitPct * 0.6)`（单位：`%`）
2. **候选支撑位收集**：仅接受满足 `0 < val < price` 且距离 `dist = (price - val) / price * 100 ∈ [0.4, maxStopDist]` 的点位：
   - 始终评估：`分时均线(avg)`、`主力大单成本(bigBuyAvg，额外要求 0.85*price <= bigBuyAvg <= 1.15*price)`、`日内低点(dayLo)`；
   - `hasKline` 时追加：`5日均线(ma5)`、`10日均线(ma10)`、`20日均线(ma20)`、`近5日低点(low5)`。
3. **择优与回退**：按 `dist` 升序排列，取首个 `dist >= 0.6%` 的候选；若全部 `< 0.6%` 则取 `cands[0]`；若 `cands` 为空，回退 `fbPct = hasKline ? clamp(atrPct * 0.85, 1.8, limitPct * 0.45) : clamp(limitPct * 0.25, 2.0, 4.0)`，设 `stopPrice = price * (1 - fbPct / 100)`（标签 `ATR波动止损` / `日内风控止损`）。
4. **计入 T+1 隔夜跳空缓冲**：
   $$\text{stopDistPct} = \max\!\left(0,\ \frac{\text{price} - \text{stopPrice}}{\text{price}}\times 100\right),\qquad \text{riskPct} = \max(\text{stopDistPct} + 0.5,\ \text{minRiskFloor})$$

### 5.3 目标阻力位 `targetPrice` 与空间 `rewardPct`（[`js/ai.js`](../../js/ai.js#L125-L162)）

设 `roomToLimit = Math.max(0.5, limitPct - pricePct)`：

| 模式 | 优先级与条件 | 目标位 `targetPrice` | 标签 `targetLabel` |
| --- | --- | --- | --- |
| **有日 K** | 1. `high20 > price * 1.015 && high20 <= price + atr * 2.3` | `high20` | `近20日前高` |
| **有日 K** | 2. `ma20 > 0 && price < ma20 * 0.985 && ma20 <= price + atr * 1.5` | `ma20` | `20日均线压制` |
| **有日 K** | 3. 否则 | `price + atr * 1.5` | `high20 > 0 && price >= high20 * 0.992` 时为 `突破前高 · 1.5×ATR`，否则 `1.5×ATR波段` |
| **有日 K 追高折价覆盖** | 若 `pricePct >= limitPct - 0.6` | `min(targetPrice, price * 1.012)` | `逼近涨停空间窄` |
| **有日 K 追高折价覆盖** | 否则若 `pricePct > limitPct * 0.65` 且 `(targetPrice - price)/price*100 > max(roomToLimit, atrPct*0.85)` | `price * (1 + max(roomToLimit, atrPct*0.85)/100)` | `高位冲涨停受限` |
| **无日 K 降级** | 1. `avg > 0 && price < avg * 0.99 && (avg - price)/price*100 >= 1.0` | `avg` | `分时均线阻力` |
| **无日 K 降级** | 2. 否则，`estSwing = clamp(max(vol * 1.15, limitPct * 0.45), 2.5, limitPct * 0.85)`，`rewPct = min(roomToLimit, estSwing)` | `price * (1 + rewPct / 100)` | `日内波段估算` |

### 5.4 盈亏比 `rr` 与启发式综合期望 `ev`（[`js/ai.js`](../../js/ai.js#L161-L171)）

$$\text{rewardPct} = \max\!\left(0,\ \frac{\text{targetPrice} - \text{price}}{\text{price}}\times 100\right),\qquad \text{rr} = \frac{\text{rewardPct}}{\text{riskPct}}$$

- **分档**：`rr >= 2.2` → `高性价比`（`good`）；`>= 1.5` → `盈亏比良好`（`ok`）；`>= 1.0` → `中性一般`（`mid`）；`< 1.0` → `性价比偏低`（`bad`）。
- **经验胜率与期望（启发式线性映射，未经回测校准）**：
  $$\text{winProb} = \text{clamp}\!\left(0.25 + \frac{\text{score}}{100}\times 0.50,\ 0.25,\ 0.75\right),\qquad \text{ev} = \text{winProb}\cdot\text{rr} - (1 - \text{winProb})$$

---

## 6. 端到端可复算案例（示意数据）

> 以下为**人为构造的示意数据**，经独立 Python 脚本按源码精确逻辑复算验证，展示全链路中间值与边界触发过程。

### 6.1 示意输入（主板标的，默认大单阈值 `50万`）

- 板块与价格：`limitPct = 10%`，`preClose = 100.00`，`price = 103.50`，`avg = 102.00`，`dayHi = 104.20`，`dayLo = 99.80`，`p0 (wStart 收盘) = 102.10`
- 资金与笔数：`bb = 1800万`（`16` 笔，买量 `1760` 手 → `bigBuyAvg = 102.2727`），`sb = 600万`（`6` 笔），`ba = 4800万`，`sa = 3200万`；近 30 分钟 `rbb = 550万`、`rsb = 150万`
- 分钟与量能：`cnt = 120`，`wCnt = 30`，`allAmt = 8000万`，`rAll = 2600万`；`posMin = 15`，`negMin = 5`，`rPosMin = 6`，`rNegMin = 1`
- 历史日线（`hasKline = true`）：`atr = 3.10`、`ma5 = 101.80`、`ma10 = 100.50`、`ma20 = 99.20`、`high20 = 109.50`、`low5 = 98.60`

### 6.2 中间变量与五维评分复算

1. **基础统计**：
   - `bigTotal = 2400万`，`dayNet = +1200万`，`netRatio = +50.0%`，`allTotal = 8000万`，`part = 30.0%`，`allFlowRatio = +20.0%`
   - `pricePct = +3.50%`，`vwapDev = +1.4706%`，`vol = 4.40%`，`rangePos = (103.50 - 99.80) / 4.40 = 0.8409`，`pullback = 0.70%`
   - `volRatio = (2600万 / 30) / (8000万 / 120) = 1.30`
   - `recentPricePct = (103.50 - 102.10) / 102.10 * 100 = +1.3712%`（`pvDir = +1`）；`recentNet = +400万 > 700万 * 0.08 = 56万`（`rvDir = +1`）→ `pvFit = 共振向上`
2. **五维因子**：
   - `fMain`：`priorAmt = max(150万, 480万) = 480万`；`shrunkNetRatio = 1200 / (2400 + 480) = 0.4167`；`impactRatio = tanh((1200 / 8000) / 0.14) = tanh(1.0714) = 0.7900` → **`fMain = (0.4167*0.65 + 0.7900*0.35) * 18 = +9.85`**
   - `fOrder`：`tanh(0.20 / 0.28) * 8 = tanh(0.7143) * 8` → **`fOrder = +4.91`**
   - `fMom`：`rPrior = max(100万, 208万) = 208万`；`shrunkRecent = 400 / (700 + 208) = 0.4405`；`persist = (15 - 5) / (20 + 3) = 0.4348`；`rPersist = (6 - 1) / (7 + 2) = 0.5556` → **`fMom = (0.4405*0.55 + 0.4348*0.25 + 0.5556*0.20) * 10 = +4.62`**
   - `fPrice`：`trendSig = tanh(3.5 / 4.5) = 0.6514`；`vwapSig = tanh(1.4706 / 1.5) = 0.7532`；`posSig = (0.8409*2 - 1) * clamp(4.4 / 1.2, 0.2, 1) = 0.6818` → **`fPrice = (0.6514*0.45 + 0.7532*0.30 + 0.6818*0.25) * 9 = +6.21`**
   - `fAdj`：共振向上 `+2.6 * clamp(1.30 - 0.5, 0.5, 1.3) = +2.08`；高位强势（`vol=4.4 >= 2.5`, `rangePos=0.841 > 0.72`, `recentNet > 0`）`+1.60` → **`fAdj = clamp(3.68, -5, 5) = +3.68`**
3. **总分与置信度**：
   - `rawScore = 50 + 9.852 + 4.907 + 4.621 + 6.206 + 3.680 = 79.266` → **`score = 79`**（`强烈看多`）
   - `confScore = clamp(22/12, 0, 1)*0.5 + clamp(0.30/0.22, 0, 1)*0.3 + clamp(120/45, 0, 1)*0.2 = 1.00` → **`高（大单样本充足）`**

### 6.3 T+1 盈亏比复算

1. **风控上下界**：`atrPct = 3.10 / 103.50 * 100 = 2.995%`；`minRiskFloor = clamp(2.995 * 0.6, 1.5, 3.5) = 1.797%`；`maxStopDist = clamp(2.995 * 1.8, 3.2, 7.2) = 5.391%`。
2. **支撑位择优**：全部 7 个候选均落入 `[0.4%, 5.391%]`，最近且 `>= 0.6%` 者为 **`主力大单成本 = 102.27`**（`stopDistPct = 1.186%`）。
3. **T+1 缓冲下限生效**：`stopDistPct + 0.5% = 1.686% < minRiskFloor (1.797%)`，因此 **`riskPct = 1.797%`**（界面展示 `-1.8%`）。
4. **目标位与期望**：`high20 = 109.50` 位于 `(103.50*1.015=105.05, 103.50+3.10*2.3=110.63]`，锚定 **`近20日前高 = 109.50`**，`rewardPct = (109.50 - 103.50) / 103.50 * 100 = 5.797%`。
   - **`rr = 5.797 / 1.797 = 3.23 : 1`**（`高性价比`）
   - `winProb = 0.25 + 79/100 * 0.50 = 0.645`，**`ev = 0.645 * 3.2258 - 0.355 = +1.73`**。
