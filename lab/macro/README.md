# 宏观数据 · 美联储 / 美元潮汐

插件标签页：`/stock-os/macro/forecast-charts.html`  
美债新发/到期：`/stock-os/macro/treasury-issuance.html`

## 数据存放（重要）

运行时缓存与 payload **不在插件包内**，而在安装数据目录：

```
C:\Users\<you>\.stock-os\macro\
  macro-payload.json
  treasury-issuance.json
  cpi.json / pce.json / nfp.json / ...
```

可用环境变量覆盖根目录：`STOCK_OS_DIR`.

## 目录（插件包内只放页面与脚本）

```
lab/macro/
  forecast-charts.html
  fomc-timeline.html
  treasury-issuance.html
  seed/                  # 首次构建用的空快照（可选）
  scripts/
    fetch.js             # 拉取并写入 ~/.stock-os/macro
    fetch-treasury.js    # 拉取美债发行/兑付
    build-payload.js     # 仅从本地缓存重建 payload
    build-html.js        # 重建静态 HTML（嵌入最新快照）
    server.js            # 本地预览
```

## 刷新

插件内点「手动刷新」→ `POST /stock-os/api/macro/refresh` → 写入 `~/.stock-os/macro`。

美债页「手动刷新」→ `POST /stock-os/api/macro/treasury/refresh` → 写入 `treasury-issuance.json`
（含债务/GDP、利息/收入、Bills 存量占比、净融资/GDP，以及五巨头 CapEx 旁证）。

命令行：

```bash
node lab/macro/scripts/fetch.js
node lab/macro/scripts/fetch-treasury.js
```
