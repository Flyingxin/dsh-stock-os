# Stock OS · Codex 投资决策账本

在 Codex 对话里使用的投资账本插件。**把买卖规则写在交易之前，把每一个动作记成一条流水。**

它不预测涨跌，也不替你下单。它解决的是另一件事——大多数人亏钱不是因为没有观点，而是因为观点随时改：买的时候没有规则，跌的时候临时找理由，赚的时候忘了当初为什么买。这个插件把决策过程变成可以回溯的账本，让"当时怎么想的"有据可查。

---

## 一、它装进来什么

| 能力 | 作用 |
| --- | --- |
| `stock_workbench` | 打开投资账本界面，同时返回当前 MCP 进程提供的本地浏览器链接 |
| `stock_status` | **导航（只读）**：阶段、就绪度、硬拦；不传代码则列全部档案摘要 |
| `stock_next` | **导航（只读）**：唯一主路径——该读哪本手册、建议调用序列、`chatPrompt`（面板与 Agent 共用） |
| `stock_os` | 读写一只股票的档案：初始化、写结论、立宪法、定回撤预案、记交易、风控告警、追加流水、列档案、删档案、出报告 |
| `stock_playbook` | 按阶段取出手册：`conductor` / `research` / `plan` / `entry` / `add` / `hold` / `reduce` / `exit` / `review` |
| `stock_filings` | 近五年年报底稿：`check` / `fetch`（A巨潮 / H披露易 / 美SEC）/ `convert` / `prepare` / `read`；PDF·HTML→TXT 后才允许分析 |
| `stock_data` | 近五年财报数据集：`set` 写入、`check` 看还缺什么（会告诉你每个科目去报表哪一行拿）、`get` 取回 |
| `stock_notes` | 8 章 132 节财报笔记当检索器：`search` 定位到具体节号与原句、`toc` 看目录、`emit` 生成带调研水印的 HTML |
| `stock_insiders` | 董事会、高管与大股东行为：`refresh` 拉取增减持与回购，`get` 看时间线，`add` 手工补记。区分回购注销与回购用于激励。工作台默认展示股价对照图、相关程度和结论，行为记录点击后展开 |
| `stock_charts` | 用数据集直接出图表概览 HTML：收入/利润/现金流/应收/存货/杠杆/ROE/PE/PB/股东回报/季度，只画有数据的图 |
| `stock_report` | 把调研结论做成结论报告 HTML：报告头 / 结论带 / 五维打分 / 12 项排雷检查 / 图表 / 证据链 / 下一步。缺数据的项写"无法判断"，不猜 |
| `stock_ttm` | 独立生成 A/H/美股周频 TTM PE 估值带 HTML |

涉及个股时先 `stock_status` / `stock_next`，再按返回的 `suggestedCalls` 执行写操作。代码支持 A/H 股（`600519.SH` / `00700.HK`）与美股（`AAPL` / `AAPL.US` / `TSLA.NASDAQ`；裸美股代码会归一成 `*.US`）。

调研有先后顺序，而且是硬性的：

```
stock_next ──▶ stock_filings prepare（近五年年报 TXT）──▶ stock_data（从 TXT 摘数，check 通过）
        ──▶ stock_insiders refresh（增减持与回购用途）──▶ stock_notes（找依据）──▶ stock_charts（出图，可选）──▶ stock_os verdict（自动出结论报告 HTML）
```

年报底稿或数据集任一未齐，`verdict`（非 `na`）会被拒绝；底稿自动收集失败时**停止分析**，提示把文字型完整年报放到 `filings/<代码>/pdf/`（命名 `YYYY_公司_年报.pdf`）。确实拿不到时，唯一允许的结论是 `na`。写入 `verdict` 后会自动生成 `reports/<代码>-report.html`（A/H/美相同），不必再单独调 `stock_report`。

阶段是一条状态机，不是任务清单：

```
idea ──▶ research ──▶ plan ──▶ open ──▶ hold ──▶ closed
          ▲              │        │        │
          └──────────────┘        └────────┘（可退回研究，也可直接清仓）
```

`plan` 可以退回 `research`（研究完发现不够格）；`open`/`hold` 可以直接 `closed`（触红线就走）。交易只有四种：`open` / `add` / `reduce` / `close`。

---

## 二、安装

先安装 Node.js 18 或以上版本，并确认 Codex 能在 PATH 中找到 `node`。

### Codex CLI

```powershell
codex plugin marketplace add Flyingxin/dsh-stock-os --ref codex
codex plugin add stock-os@stock-os-marketplace
```

从本地开发目录安装时，克隆 `codex` 分支，在仓库根目录执行 `codex plugin marketplace add .`，再执行上面的插件安装命令。

### Codex 桌面端

克隆并打开 `codex` 分支所在项目，在插件目录选择 **Stock OS** 来源，安装 **投资账本**。添加来源后如未显示，重启桌面端。

```powershell
git clone --branch codex https://github.com/Flyingxin/dsh-stock-os.git
```

### 更新插件

通过 Git 安装的用户需要刷新插件来源，再安装新版本。仅拉取仓库代码不会更新 Codex 已安装的副本。

```powershell
codex plugin marketplace upgrade stock-os-marketplace
codex plugin add stock-os@stock-os-marketplace
```

使用本地仓库作为来源时，在 `codex` 分支拉取最新代码，再从插件目录重新安装。

更新后完全退出并重新打开 Codex，在新会话中打开投资账本。确认顶部链接显示 `v0.6.1` 或更高版本。旧面板可能仍在使用原来的插件进程，打开政策日历等页面时会提示“该内容被屏蔽了”。

### 打开工作台

- 在支持 MCP Apps 入口的桌面端，从全局侧栏或对话的内容标签页选择「投资账本」。[入口规范](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#mcp-app-entrypoints)
- 在对话中输入「打开投资账本工作台」，助手会调用 `stock_workbench`。也可以点击返回的本地链接。MCP 进程退出后链接失效，再次调用可获取新链接。
- 在项目根目录运行 `npm run workbench`，可以独立使用浏览器版。打开终端输出的地址，按 Ctrl+C 停止服务。服务仅监听本机回环地址，使用随机端口和临时路径。

侧栏按用途分为三组。窄屏下点击左上角的导航按钮即可展开。

| 分组 | 页面 |
| --- | --- |
| 投资管理 | 工作台、投资组合、决策流水 |
| 研究工具 | TTM 估值、政策日历、美元潮汐 |
| 知识与学习 | 投资手册、提示词库、财报笔记、慢慢学、可支配时间 |

首次使用时，直接在工作台填写调研表单。已有档案时，点击右上角的「开始调研」打开表单。调研、估值和组合分析都可先预览提示词。支持发送消息的面板可把提示词发到对话，浏览器版可复制后粘贴到 Codex。

Codex 面板通过 MCP 按需读取政策日历、美元潮汐、财报笔记、慢慢学和可支配时间，无需面板连接本机端口。政策和宏观数据仍由插件后端刷新。若面板不允许持久化存储，慢慢学的进度仅在本次工作台打开期间保留。需要下载文件或在浏览器里查看报告时，可使用顶部链接。

### 验证与 PDF 转换

新建 Codex 会话，输入「用投资账本列出已有档案」，确认 `stock_status` 返回档案列表与数据目录。

PDF 年报转 TXT 需要在实际运行 MCP 的插件安装目录执行一次 `npm ci`。目录通常为 `~/.codex/plugins/cache/stock-os-marketplace/stock-os/<版本号>/` 或同级的 `local/`。插件更新后若依赖被清理，在该目录重新执行。工作台自带 React 和 Chart.js。实时行情、宏观数据刷新及部分报告图表需要联网。

---

## 三、数据放在哪

默认 `~/.stock-os`：

```
~/.stock-os/
  600519.SH.json        一只股票一份档案（结论、宪法、预案、持仓、来源会话）
  journal.jsonl         只追加的流水，一行一个动作
  filings/600519.SH/    年报底稿：pdf/YYYY_公司_年报.pdf + txt/同名.txt + manifest.json
  data/600519.SH.json   近五年财报数据集（stock_data 写入）
  insiders/600519.SH.json  董事会/高管/大股东增减持与回购记录（stock_insiders 写入）
  reports/              生成的图表概览与结论报告 HTML
  _deleted/             被删档案的归档（文件名带时间戳）
```

`journal.jsonl` 是**只追加**的：写错了不删，追加一条 `correction`。删除档案也只是把它移到 `_deleted/`，流水一行不动。这是刻意的——账本的价值在于留痕，不在好看。

Codex 和 DSH 默认读取同一个数据目录，可以读取已有账本。为同一账本记录交易时，安排一个会话写入。单独运行 `node mcp-server.js` 时可用 `STOCK_OS_DATA_DIR` 指定目录。

打开侧栏底部的「数据管理」可查看本地目录。点击「导出数据」会把该目录打成 ZIP 文件。在另一台电脑上点击「导入数据」并选择这个 ZIP 文件，即可追加本机还没有的数据。已有档案保留本机内容，流水、内部人记录和投资组合只合并尚未出现的条目。

想把数据放到别处，**不要改仓库里的 `cordis.patch.yml`**，改你自己的 profile 补丁层：

```yaml
- id: stock-os
  name: dsh-stock-os
  config:
    dataDir: 'D:\my-data\stock-os'
```

---

## 四、一次完整的使用

```
帮我看看 600519.SH 现在能不能买
```

第一步不是画图，也不是下结论，而是**问导航**：

```
stock_next symbol=600519.SH
```

（没有档案时先 `stock_os init`，或让 agent 从 `stock_status` 列表现状。）`stock_next` 会给出当前阶段、就绪度缺口，以及建议调用序列。典型调研路径是**先齐五年年报 TXT，再摊开结构化数据**：

```
stock_filings action=prepare symbol=600519.SH
stock_filings action=read symbol=600519.SH year=2024 query=营业收入
stock_data action=set symbol=600519.SH dataset={ years:[...], series:{ revenue:[...], netProfit:[...], opCash:[...], ... } }
stock_data action=check symbol=600519.SH
stock_insiders action=refresh symbol=600519.SH
```

`stock_data check` 会逐项告诉你缺什么、去报表哪一行拿。数据完整之后，agent 会按 `research` 手册做九项核查，中途用 `stock_notes` 检索依据、用 `stock_charts` 出图，最后把结论写成 `verdict`：`pass` / `watch` / `fail` / `suspect` / `na`。只有 `pass` 和 `watch` 才允许往下走。

调研收尾时用 `stock_report` 出一份报告，把结论、12 项排雷检查、证据出处放在一页里：

```
stock_report action=emit symbol=600519.SH
```

接着立宪法（`plan` 阶段），至少写清：单只上限、分几批、首笔比例、止损线、止盈线、回撤预案、复盘周期。没有宪法，交易工具会直接拒绝执行——**这是设计，不是故障**。

再往后：记首笔、记加仓、跑风控、减仓、清仓、复盘。每一步都可以只做一半就停，档案会记住停在哪；不确定时再调一次 `stock_next`。

### 网页与离线资料

- Codex 通过会话调用账本工具。图表、调研结论和估值工具返回生成的 HTML 本地路径。
- 旧档案中的 DSH 会话 ID 仅用于留痕。点击「按此继续对话」可在 Codex 中预览当前档案的下一步提示词。
- 工作台「政策日历」打开政策罗盘，看国家方向、领域政策与会议节奏；「慢慢学」打开价值投资手记。
- 离线提示词见 `docs/PROMPTS.md`。

---

## 五、边界（读一下，能省掉很多误会）

- **不下单。** 插件不接券商，只记账和拦截。买卖还是要你自己点。
- **不推荐。** 手册里给的是检查项与判定口径，不是"该买什么"。
- **不是投资建议。** 结论是给你自己复核用的，出了错算你的。
- **拦截是硬拦。** 超仓位、亏损加仓、无预案交易，都会被拒绝；确实要破例，得写明 `overrideReason`，并且会被记进流水。
- **报告不补数据。** 12 项检查里没有数据集支持的（利息收入、商誉、非经常性损益、关联方、客户集中度、审计意见）就写"无法判断"，不用行业均值或上年外推。

---

## 六、目录

```
.agents/plugins/   Codex 本地插件目录配置
plugin.json        Codex 插件清单
mcp.json           MCP 启动配置
mcp-server.js      将账本工具注册为本地 MCP 工具
client.js          面板和浏览器共用的 React 工作台
workbench/         MCP Apps 通信、本地服务、样式与前端运行库
skills/stock-os/   Codex 调研与交易记录工作流
index.js           账本与调研工具
lib/guidance.js     Agent 与面板共用的阶段路由（status / next）
lib/dataset.js      近五年数据集的存储与完整性检查（verdict 的准入门槛）
lib/notes.js        132 节笔记的解析、检索、带水印导出
lib/insiders.js     董事会/高管/大股东增减持与回购：拉取、分类、摘要
lib/insider-study.js 内部人行为与股价对照：三张图、相关系数与结论
lib/backup.js       本地数据目录的 zip 导出与追加导入
lib/charts.js       数据集 → 图表概览 HTML（ECharts，缺数据不画）
lib/report.js       结论报告 HTML：12 项排雷检查、五维打分、证据链
lib/prompts.js      八个阶段的提示词（面板与 docs/PROMPTS.md 同源）
lab/fin-notes.html  交互式笔记
lab/life-time.html  独立人生账本页面
lab/policy-calendar.html  政策日历：政策罗盘（工作台「政策日历」标签打开）
lab/value-learn.html  慢慢学：价值投资手记（工作台「慢慢学」标签打开）
playbooks/          九本阶段手册（按需读取，不常驻上下文）
locale/             zh / en 展示文本
icon.svg            插件图标
docs/DETAIL.md      设计说明：状态机、数据契约、为什么这么拆
docs/PROMPTS.md     每个阶段的提示词（可直接复制）
```

---

## License

MIT © Flyingxin
