---
name: 主力雷达 · 分时大单监控 (KURUMI)
description: Dark amethyst A-share intraday big-order radar with WCAG AA calibrated Kurumi rose-violet accents and tabular trading typography.
colors:
  brand-rose: "#ff66b2"
  brand-rose-soft: "#ff9ed2"
  brand-cta-start: "#b81d66"
  brand-cta-end: "#7226c9"
  brand-violet: "#c084fc"
  market-up: "#ff4d7d"
  market-up-ink: "#180610"
  market-down: "#34e8b4"
  market-down-ink: "#07221a"
  market-warn: "#fbbf24"
  bg-page: "#120d1b"
  bg-inset: "#150f22"
  bg-card: "#1c152a"
  bg-elevated: "#241a38"
  border-subtle: "#352752"
  border-default: "#413061"
  text-bright: "#fff5fb"
  text-primary: "#f5efff"
  text-secondary: "#c2b4dc"
  text-muted: "#9b8cc0"
typography:
  display:
    fontFamily: "Consolas, Liberation Mono, SFMono-Regular, Menlo, monospace"
    fontSize: "1.625rem"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "0.01em"
    fontFeature: "tnum"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, Segoe UI, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1.25
    letterSpacing: "0.02em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "0.01em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: "0em"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.02em"
rounded:
  xs: "8px"
  sm: "10px"
  md: "12px"
  lg: "16px"
  xl: "22px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.brand-cta-start}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  button-secondary:
    backgroundColor: "{colors.bg-inset}"
    textColor: "{colors.text-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  chip-default:
    backgroundColor: "{colors.bg-inset}"
    textColor: "{colors.text-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "4px 11px"
  chip-active:
    backgroundColor: "{colors.brand-cta-start}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "4px 11px"
  input-search:
    backgroundColor: "{colors.bg-inset}"
    textColor: "{colors.text-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  card-surface:
    backgroundColor: "{colors.bg-card}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "13px 15px"
---

# Design System: 主力雷达 · 分时大单监控 (KURUMI)

## Overview

**Creative North Star: "The Twilight Trading Desk"**

主力雷达 pairs the scannable discipline of an A-share intraday terminal with a signature dark-amethyst Kurumi (久留美) atmosphere. Deep plum surfaces absorb ambient screen glare during long trading sessions while calibrated rose-pink, mint-green, and amber signals cut cleanly through the canvas so price action and big-order dominance read in a single glance.

Every visual choice serves real-time tape reading first and personal companionship second. Numbers stay locked to monospace tabular columns, semantic A-share red/green conventions remain untouched, and the playful Kurumi mascot identity lives in brand marks, subtle rose borders, and non-trading recovery screens like 404 rather than competing with chart clarity.

**Key Characteristics:**
- Four-step obsidian-amethyst surface stack (`#120d1b` to `#241a38`) separating page canvas, recessed data wells, elevated panels, and interactive states.
- Strict A-share semantic polarity: rose-red for buy/up (`B`), mint-green for sell/down (`S`), amber for VWAP average and neutral signals.
- Full WCAG 2.1 AA contrast compliance across text tiers, primary gradients, and Canvas bubble glyphs (`>= 5.55:1`).
- Shared CSS custom property source of truth in `css/tokens.css`, read directly by Canvas charts via `Radar.theme()`.

## Colors

A dark-amethyst neutral foundation anchors high-contrast A-share market signals and a restrained Kurumi rose-violet accent pair.

### Primary
- **Kurumi Rose** (`brand-rose`): Structural accent used for hero left edge, active focus rings, hover borders, crosshair highlights, and T+1 price pins.
- **Deep Berry CTA** (`brand-cta-start` -> `brand-cta-end`): High-contrast primary button and selected threshold chip gradient, tuned so white labels stay above 6:1 contrast across the full gradient span.
- **Soft Rose** (`brand-rose-soft`): Stock code badges, tag pills, crosshair readouts, and highlighted commentary labels on dark surfaces.

### Secondary
- **Intraday Violet** (`brand-violet`): Primary intraday price curve and cumulative big-order net flow line, keeping price trajectories visually distinct from red/green order bubbles.

### Tertiary
- **Market Up / Buy** (`market-up` with `market-up-ink` on filled bubbles): Rising prices, big-order buys (`B`), positive factor contributions, and bullish ratings.
- **Market Down / Sell** (`market-down` with `market-down-ink` on filled bubbles): Falling prices, big-order sells (`S`), negative factor contributions, and bearish ratings.
- **VWAP Amber** (`market-warn`): Intraday average price curve, neutral score band, and warning tags (divergence, pullback).

### Neutral
- **Obsidian Page** (`bg-page`): Base viewport background with faint rose/violet corner ambient washes.
- **Deep Plum Inset** (`bg-inset`): Recessed wells for inputs, KPI pills, metric cells, ticks table body, and AI sub-panels.
- **Twilight Card** (`bg-card`): Primary elevated panels (header, chart card, ticks panel, AI panel, 404 card).
- **Lifted Plum** (`bg-elevated`): Hover states, active search options, and close button surfaces.
- **Text Hierarchy** (`text-bright` / `text-primary` / `text-secondary` / `text-muted`): Four strictly audited foreground levels replacing 14 prior drifted lavender grays; even muted captions and footers exceed 5.7:1 contrast.

### Named Rules
**The A-Share Polarity Rule.** Never invert red and green semantics: rose-red always signals rising prices or buyer-led big orders (`B`), and mint-green always signals falling prices or seller-led big orders (`S`).

**The Dark-Ink Bubble Rule.** Filled bright market bubbles (`#ff4d7d` and `#34e8b4`) always carry dark ink glyphs (`#180610` and `#07221a`) rather than white text so `B`/`S` markers remain legible at 10px radius.

**The Single-Token Source Rule.** Every stylesheet and Canvas renderer consumes semantic tokens defined in `css/tokens.css`; never introduce new ad-hoc lavender-gray or dark-plum hex literals.

## Typography

**Display / Numeric Font:** Consolas, Liberation Mono, SFMono-Regular, Menlo, monospace (`tabular-nums`)
**Body Font:** -apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, Segoe UI, sans-serif
**Label / UI Font:** Same system CJK sans stack with `600–700` weight separation

**Character:** Zero-network-latency system CJK sans paired with strict tabular monospace numerals so live prices, tick timestamps, and factor scores never jitter horizontally as market ticks stream in.

### Hierarchy
- **Display** (`800`, `1.625rem`, `1.15`): Hero live quote price and AI composite score readout.
- **Headline** (`800`, `1.5rem`, `1.25`): Stock name in the hero ticker bar and 404 error headline.
- **Title** (`700`, `0.9375rem`, `1.35`): Panel section headers paired with the rose-violet accent dot.
- **Body** (`400`, `0.875rem`, `1.7`): AI multi-paragraph commentary, 404 descriptions, and banner notices.
- **Label** (`600`, `0.75rem`, `1.4`): KPI captions, legend items, table headers, methodology notes, and badges (floor `0.75rem` / `12px` at default root scaling).

### Named Rules
**The Tabular Lock Rule.** Every dynamic numeric figure—prices, percentages, volumes, timestamps, scores, and risk/reward ratios—carries `.num` (`font-variant-numeric: tabular-nums`) and `rem` sizing so browser text scaling works cleanly without column jitter.

## Layout

Desktop uses a `1520px` max-width centered workspace (`14px 18px 28px` padding) organized vertically into four scannable tiers: utility header, full-width stock hero ticker bar, a 2-column main workspace (`flex: 1` intraday chart + `385px` fixed big-order ticks list, `12px` gap), and a full-width AI quantitative analysis card.

Responsive collapse follows three content-driven breakpoints:
- **`<= 1100px`**: Main chart and ticks list stack vertically; AI cumulative flow chart wraps full-width; factor attribution and commentary stack.
- **`<= 820px`**: Controls expand full-width; KPI pills and AI metric grid snap to 2-column grids; chart height steps from `500px` to `400px`.
- **`<= 600px`**: Single-column mobile trading view with `env(safe-area-inset-bottom)` clearance, `330px` chart height, horizontally scrollable threshold chips with a right-edge fade hint, `1rem` (`16px`) search input to prevent iOS zoom, and a bottom-sheet minute detail drawer backed by a real scrim.

## Elevation & Depth

Depth uses a hybrid of tonal surface stepping (`bg-page` -> `bg-card` -> `bg-inset` recesses) and grounded dark drop shadows with a subtle `1px` top-edge rose highlight. Interactive popovers and drawers step up in contrast border (`brand-rose`) and shadow spread rather than relying on heavy blur filters.

### Shadow Vocabulary
- **Card Elevation** (`box-shadow: 0 8px 26px rgba(8, 4, 18, 0.45), inset 0 1px 0 rgba(255, 179, 217, 0.09)`): Default resting lift for top-level panels and header.
- **Popover / Drawer** (`box-shadow: 0 14px 36px rgba(6, 2, 16, 0.76), 0 0 18px rgba(255, 102, 178, 0.20)`): Floating chart tooltip, search listbox, and minute detail dialog.
- **CTA Lift** (`box-shadow: 0 6px 18px rgba(184, 29, 102, 0.36)`): Active threshold chips and primary action buttons.

### Named Rules
**The Real-Scrim Rule.** Mobile modal drawers always pair with a real `.detail-backdrop` overlay to capture outside taps cleanly; never fake modal backdrops with oversized `100vmax` box-shadows.

## Shapes

Generously rounded panels (`16px` cards, `22px` hero 404 frame) contrast with tighter internal data containers (`10px–12px` metric cells, table wells, buttons) and full pills (`999px`) for status badges, threshold filter chips, and signal tags.

## Components

### Buttons
Tactile recessed controls with crisp rose hover borders and high-contrast berry-violet primary emphasis.
- **Shape:** Gently rounded rectangle (`10px` radius; `12px` on 404 hero CTAs).
- **Primary:** Deep berry-to-violet gradient (`#b81d66` -> `#7226c9`), `#ffffff` bold text, `1px` soft rose border (`#ff85c0`), `6px 12px` desktop padding (`min-height: 44px` on touch/mobile).
- **Secondary:** Recessed plum (`#150f22`), `1px` default border (`#413061`), `#f5efff` text; hovers to lifted plum (`#241a38`) with rose border.
- **Hover / Focus:** Explicit `2px` page-gap + `2px` rose `:focus-visible` ring; smooth `150ms` border/background transitions disabled under `prefers-reduced-motion`.

### Chips
Compact pill toggles for filtering big-order amount thresholds (`50万`–`1000万`).
- **Style:** Pill (`999px`), recessed plum background, muted-secondary label, `min-height: 28px` desktop / `44px` coarse-pointer & mobile.
- **State:** Active chip adopts the primary berry-violet gradient with white bold text and `aria-pressed="true"`.

### Cards / Containers
- **Corner Style:** `16px` outer cards, `12px` nested data cells.
- **Background:** Semi-opaque twilight card (`rgba(28, 21, 42, 0.94)`) over obsidian page; recessed `#150f22` wells for charts, gauges, and tables.
- **Shadow Strategy:** Card Elevation token.
- **Border:** `1px solid #352752` (`#413061` on hero bar with `4px` Kurumi rose left accent).
- **Internal Padding:** `13px 15px` desktop, `11px 10px` mobile.

### Inputs / Fields
- **Style:** Recessed `#150f22` background, `1px solid #413061`, `10px` radius, `236px` desktop width (`100%` below `820px`), `1rem` font size on mobile.
- **Focus:** Rose border (`#ff66b2`) with `2px` translucent rose halo and rose text caret; paired with ARIA `combobox`/`listbox` suggestion panel.

### Navigation
Single-bar utility header carrying the Kurumi logo lockup on the left and live market status + search/interval/pause/refresh controls on the right; wraps cleanly into full-width stacked controls below `820px`.

### Signature Component: Intraday Bubble & T+1 Risk/Reward Strip
The centerpiece Canvas chart overlays radius-scaled `B`/`S` big-order bubbles on the 9:15–15:00 intraday curve (`touch-action: pan-y`, `rAF`-throttled crosshair scrubbing, 44px touch hit tolerance). Beneath the AI gauge, the T+1 Risk/Reward strip maps stop-loss risk (mint fill) and target upside (rose fill) around a glowing white/rose current-price pin alongside key moving-average and big-order cost anchor chips.

## Do's and Don'ts

### Do:
- **Do** declare and consume all colors, radii, borders, and typography through `css/tokens.css` and `Radar.theme()`.
- **Do** enforce `>= 4.5:1` WCAG AA contrast on every text label, button gradient stop, and Canvas glyph.
- **Do** keep every interactive control `>= 44×44px` on coarse pointers / mobile viewports and fully reachable via keyboard (`Tab`, `Enter`/`Space`, `Escape`).
- **Do** respect `prefers-reduced-motion: reduce` by replacing continuous pulses or shakes with calm state borders.
- **Do** preserve `tabular-nums` (`.num`) on all streaming stock prices, timestamps, amounts, and scores.

### Don't:
- **Don't** hard-code ad-hoc hex or `rgba()` colors in HTML inline `style` attributes or JS rendering strings.
- **Don't** place white text on bright mint-green (`#34e8b4`) or bright rose (`#ff4d7d` / `#ff5ca8`) fills.
- **Don't** interpolate unescaped URL parameters or third-party API strings into `innerHTML`.
- **Don't** reallocate Canvas backing stores (`canvas.width = ...`) or perform alternating DOM reads/writes inside unthrottled `mousemove`/`touchmove` handlers.
- **Don't** invent backtest returns, win rates, or investment promises—preserve the neutral technical-observation disclaimer.
