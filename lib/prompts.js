/**
 * 每个阶段该用什么提示词推进——面板"提示词"标签页与 docs/PROMPTS.md 共用一份数据。
 * 占位符 {{symbol}} / {{name}} 由前端替换成当前选中的档案。
 * stage=ttm 为独立模块，不绑定调研状态机。
 */
export const STAGE_PROMPTS = [
  {
    stage: 'ttm',
    label: 'TTM估值（独立）',
    when: '只想看自身 PE 估值带，不走调研档案',
    prompts: [
      {
        title: '生成 TTM 估值图',
        text: '对 {{symbol}}{{namePart}} 做 TTM 估值：直接调用 stock_ttm action=run symbol={{symbol}} years={{years}}（years 为 1–10，默认 8），根据返回的 HTML 链接解读当前相对自身均值±1σ的位置，并对照低估/正常/高估对应股价。同一标的只保留一份 HTML；换时间范围或更新行情在报告页里操作。不要走 stock_filings / stock_data / verdict 流程。',
      },
      {
        title: '强制刷新行情后再估值',
        text: '对 {{symbol}} 重新拉取行情并出 TTM 估值图：stock_ttm action=run symbol={{symbol}} years={{years}} force=true。解读最新 PE 落在 μ±σ 的哪一档，并对照各估值带对应股价。',
      },
    ],
  },
  {
    stage: 'research',
    label: '① 买前调研',
    when: '还没有结论，或者数据不齐',
    prompts: [
      {
        title: '从零调研一只票',
        text: '调研 {{symbol}}{{namePart}}。先 stock_filings action=prepare 凑齐近五年年报 TXT（失败则按提示人工投放 PDF 后再 prepare）；再用 stock_filings read 从 TXT 摘科目写入 stock_data，用 check 确认通过；再 stock_insiders action=refresh 核对董事会、高管与大股东的增减持，以及回购是注销还是用于激励；然后 stock_notes 检索依据、stock_charts 出图；按 stock_playbook stage=research 给结论，用 stock_os verdict 写入（会自动生成结论报告 HTML）。底稿不齐禁止分析。',
      },
      {
        title: '只补数据',
        text: '{{symbol}} 先确认 stock_filings check 底稿齐套；再 stock_data action=check 看缺什么，缺的科目用 stock_filings read 从对应年报 TXT 里找，补完写回 stock_data。不要在没有通过 check 前写 verdict。',
      },
      {
        title: '看结论报告',
        text: '用 stock_report 给 {{symbol}} 生成结论报告（HTML），然后把结论带、12 项排雷检查里判成"异常"的条目逐条解释一遍。',
      },
    ],
  },
  {
    stage: 'plan',
    label: '② 策略宪法',
    when: '已经有 pass/watch 结论，准备定规则',
    prompts: [
      {
        title: '把结论翻成规则',
        text: '基于 {{symbol}} 的买前结论，跟我一起定策略宪法：仓位上限、分几批、首笔比例、止损、最大回撤、止盈、加仓条件、减仓条件、退出信号、失效条件、复盘周期。退出或失效条件里写上可观察的内部人条款，例如实控人或董事长净减持超过约定比例、承诺的回购注销到期未完成。不确定的地方先问我，定完用 stock_os action=constitution 写入，再写 plan（回撤预案 + 下次复盘日期）。',
      },
      {
        title: '检查现有宪法是否自相矛盾',
        text: '读 {{symbol}} 的档案，把 constitution 和 plans 摊开，指出互相矛盾或根本执行不了的地方（例如止损位在回撤预案的减半线之上、加仓条件与"不加仓"冲突），给出修改建议，我确认后再写入。',
      },
    ],
  },
  {
    stage: 'entry',
    label: '③ 建仓',
    when: '宪法与回撤预案都写好了，等信号',
    prompts: [
      {
        title: '评估现在能不能建首笔',
        text: '{{symbol}} 当前价 {{price}}。先用 stock_os action=guards 跑规则，再对照宪法看首笔仓位是否合规、风险预算是否够（(现价−止损价)×股数 ≤ 总资金×2%）。给出结论和具体股数，我确认后执行 trade=open。',
      },
      {
        title: '记录建仓',
        text: '按宪法建首笔：{{symbol}} {{qty}} 股 @ {{price}}，理由是……。用 stock_os action=trade trade=open 写入，附上估值与关键指标快照。',
      },
    ],
  },
  {
    stage: 'add',
    label: '④ 加仓',
    when: '已持仓，且满足宪法里的加仓条件',
    prompts: [
      {
        title: '检查加仓条件',
        text: '{{symbol}} 现在 {{price}}，成本 {{avgCost}}。逐条核对宪法里的加仓条件是否成立（触发的是哪一条、证据是什么），并算加仓后的仓位占比是否超限。不成立就明确说不加。',
      },
    ],
  },
  {
    stage: 'hold',
    label: '⑤ 持有 / 风控',
    when: '已建仓，进入日常跟踪',
    prompts: [
      {
        title: '盘后风控检查',
        text: '{{symbol}} 今日收盘 {{price}}。跑 stock_os action=guards，对照止损/止盈/失效条件，告诉我今天有没有触发；没触发就只回一句"无动作"。',
      },
      {
        title: '核对内部人行为',
        text: '{{symbol}} 先 stock_insiders action=refresh，列出近阶段董事会、高管与大股东的增减持，以及回购进度和用途（注销还是股权激励）。对照宪法里的退出与失效条件，判断是噪音、需要跟踪，还是已经触发条文。值得留下的结论写进 stock_os action=journal（kind=notice）。',
      },
      {
        title: '异常事件研判',
        text: '{{symbol}} 出了这件事：……。判断它属于"噪音/需要跟踪/触发失效条件"哪一类，依据是 stock_notes 里的哪一节，结论写进 stock_os action=journal（kind=notice）。',
      },
      {
        title: '定期复盘',
        text: '{{symbol}} 到了复盘日。按 stock_playbook stage=review 的四问过一遍：当初的买入理由还成立吗、有没有出现宪法没覆盖的情况、仓位还合适吗、要不要改规则。',
      },
    ],
  },
  {
    stage: 'reduce',
    label: '⑥ 减仓',
    when: '触发减仓条件，或仓位过重',
    prompts: [
      {
        title: '评估减仓',
        text: '{{symbol}} 触发了我宪法里的这一条：……。算出应减多少股（不超过单笔上限），确认减完后的仓位与成本，我确认后执行 trade=reduce。',
      },
    ],
  },
  {
    stage: 'exit',
    label: '⑦ 清仓',
    when: '触碰红线，或投资前提不成立',
    prompts: [
      {
        title: '执行清仓',
        text: '{{symbol}} 触发了退出信号：……。确认这是"事实触发"而不是"情绪触发"，用 trade=close 清掉全部 {{qty}} 股，并写明这次错在哪。',
      },
    ],
  },
  {
    stage: 'review',
    label: '⑧ 复盘总结',
    when: '清仓后，或回撤预案被触发',
    prompts: [
      {
        title: '写复盘',
        text: '对 {{symbol}} 这笔交易做复盘：按当时能看到的信息重放一遍，哪些是可预见的、哪些是运气；把结论写进 stock_os action=journal（kind=review），并给出要不要改宪法的建议。',
      },
      {
        title: '组合层面统计',
        text: '把我所有档案的流水统计一遍：胜率、平均盈亏比、最大回撤、最常见的违规动作（force 记录），指出我最该改的一个习惯。',
      },
    ],
  },
]

export const USAGE_HINT = '把 {{symbol}} 换成股票代码（如 600519.SH / AAPL.US）即可直接粘进对话。'
