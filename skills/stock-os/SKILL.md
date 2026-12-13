---
name: stock-os
description: Use the investment decision ledger to research A/H/US stocks, check readiness, set trading rules, record actual trades, review positions, or generate valuation and research reports.
---

# 投资账本

- 用户要打开工作台、投资组合、政策日历、美元潮汐、流水界面、财报笔记页面或人生账本时，调用 `stock_workbench`，展示返回的本地链接，便于在浏览器中打开。每次使用本次调用返回的地址。

- 有股票代码先调用 `stock_next`，查看阶段、硬拦和建议调用。需要概览时调用 `stock_status`。按导航用 `stock_playbook` 读取相应手册。
- 买前调研依次执行 `stock_filings prepare`、从近五年年报 TXT 摘数写入 `stock_data` 并通过 `check`、用 `stock_notes` 查依据、按需用 `stock_charts` 出图，再用 `stock_os verdict` 写结论并生成报告。
- 年报底稿不齐时停止分析，说明缺少的年份和放置目录。需要手动补底稿时，把文字型完整年报放到 `filings/<代码>/pdf/`，命名为 `YYYY_公司_年报.pdf`（也支持 HTML），再运行 `prepare`。证据不足的检查项写「无法判断」。
- 建仓前按手册写策略宪法与回撤预案。根据用户提供的实际成交信息记流水。遇到风控硬拦时向用户说明规则，且仅在用户明确说明要破例并给出理由后填写覆写参数。
- 独立 TTM 估值用 `stock_ttm`。对于工具生成的 HTML，使用结果中的本地 `path`。独立的可支配时间人生账本页面位于插件目录的 `lab/life-time.html`。
