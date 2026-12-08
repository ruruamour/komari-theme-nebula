# Nebula · 星云

> 深空玻璃质感暗色监控主题：点阵世界地图、实时带宽曲线、环形仪表与完整历史图表 / Deep-space glass dark dashboard with dot-matrix world map, live bandwidth and ring gauges.

![Preview](./preview.png)

## 特性 / Features

- 深空玻璃质感暗色界面，支持 4 套强调色（Aurora / Sunset / Emerald / Mono）与自定义背景图
- 点阵世界地图 + 节点分布与航线动画，悬停显示地区节点详情（边缘自动防裁切）
- 近 1 小时实时带宽双线面积图、6 项集群 KPI 与渐变环形仪表
- 支持分组筛选、`/` 快捷搜索、多维度排序、卡片 / 列表视图切换
- 完整节点详情页：左侧节点切换栏、硬件规格卡、6 张交互式历史图表与多线路延迟统计

<details>
<summary>English Features</summary>

- Deep-space glass dark dashboard with 4 accent palettes (Aurora, Sunset, Emerald, Mono) & custom background
- Dot-matrix world map with live region pins, animated arcs and edge-aware hover tooltips
- 1-hour fleet bandwidth chart, 6 KPI summary tiles and gradient ring gauges
- Group tabs, `/` quick search, sorting and card/list view toggle
- Full instance detail view with node sidebar, hardware cards, 6 interactive history charts and ping latency stats

</details>

## 安装 / Installation

1. 前往 [Releases](https://github.com/ruruamour/komari-theme-nebula/releases/latest) 下载 `komari-nebula.zip`（或直接在 Komari 主题市场一键安装）。
2. 在 Komari 后台 → **主题管理** → 上传并启用。

## 主题设置 / Theme Settings

| Key | 名称 / Label | 可选值 / Type | 默认值 / Default |
| --- | --- | --- | --- |
| `accent` | 强调色 / Accent palette | `Aurora,Sunset,Emerald,Mono` | `Aurora` |
| `showMap` | 显示世界地图 / Show world map | `switch` | `true` |
| `defaultView` | 默认视图 / Default view | `grid,list` | `grid` |
| `showPrice` | 显示价格与到期标签 / Show price & expiry tags | `switch` | `true` |
| `backgroundImage` | 背景图片 URL / Background image URL | `string` | — |

## 本地构建 / Build from Source

```bash
npm install
npm run build
# Output: komari-nebula.zip
```

## License

[MIT](./LICENSE)
