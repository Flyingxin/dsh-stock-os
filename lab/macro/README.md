# 宏观数据 · 美联储 / 美元潮汐

插件标签页 iframe 入口：`/stock-os/macro/forecast-charts.html`

## 目录

```
lab/macro/
  forecast-charts.html   # 主页面（图表 + 刷新 + 潮汐弹窗）
  fomc-timeline.html     # 议息时间线 / 美元潮汐说明
  cache/                 # 接口缓存与 payload
  scripts/
    fetch.js             # 拉取接口并重建页面
    build-payload.js
    build-html.js
    server.js            # 本地预览 http://127.0.0.1:8787/
```

## 刷新数据

```bash
node lab/macro/scripts/fetch.js
```

插件内点「手动刷新」会打 `/stock-os/api/macro/refresh`（服务端跑同一脚本）。
