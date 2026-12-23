# Kimi K3.2 Flash 公开跑分与定价
核对时间：2026-12-23（北京时间）。厂商跑分、第三方跑分和0xAI原五项与新增多米诺实测分开列述。

## 1. Artificial Analysis Intelligence Index v5.1

统一 Max 思考强度（Claude Opus 5.6 是 Max, Default Fallback）。与上代旗舰和同价格档比较，再与当代旗舰对照。

| 模型 | AA v5.1 | 输入/输出（USD/百万 Token） | 每任务输出 Token（约） |
|---|---:|---:|---:|
| Kimi K3.2 Flash Max | 43 | 0.30 / 1.20（公布、未开放） | 277K |
| DeepSeek V4.1 Flash 1214 Max | 38 | 0.30 / 1.20 | 235K |
| Kimi K3.1 Pro Max | 43 | 2.00 / 10.00 | 81K |
| MiniMax M4 Max | 43 | — | — |
| Claude Sonnet 5.6 Max | 59 | — | — |
| GPT-6.3 Astra Max | 61 | 8.00 / 40.00 | 52.6K |
| Claude Opus 5.6 Max | 65 | 4.00 / 20.00 | 199K |

同一 AA 模型页逐项读数（Elo 非百分数，其余为%），不同于 Kimi 厂商使用的测试环境：

| AA 独立评测 | K3.2 Flash | DS1214 | GPT-6.3 Astra | Claude Opus 5.6 |
|---|---:|---:|---:|---:|
| Intelligence Index v5.1 | 43 | 38 | 61 | 65 |
| AA-Briefcase v1.1（Elo） | 1747 | 1632 | 1748 | 1757 |
| Terminal-Bench 4.1 | 57.1 | 53.0 | 66.2 | 73.2 |
| FrontierCode-AA 2.0 | 30.3 | 28.4 | 48.4 | 50.9 |
| AutomationBench-AA v1.5 | 75.7 | 75.8 | 82.4 | 91.8 |
| GDP.pdf v1.1 | 49.0 | 38.8 | 47.6 | 42.0 |
| HLE-Diamond | 39.3 | 33.1 | 73.9 | 75.9 |
| FrontierPhysics | 10.4 | 3.1 | 35.2 | 34.4 |
| Terminal-Bench-Science 0.1 | 33.3 | 30.5 | 82.9 | 77.6 |
| AA-Omniscience v1.1 Accuracy | 35.80 | 38.77 | 65.37 | 76.20 |

最强的亮点是知识工作和 PDF 任务，不能说整体能力等于 GPT-6.3 Astra。AA 发布文章给出的 GPT-6.3 Astra AA-Briefcase 为1750，最新模型详情页为1748，本文统一用查询日模型页数字；Elo 随参评群体更新可略变动。Kimi 相对 DS1214 综合领先5分、Terminal-Bench 领先4.1个百分点；相对 GPT/Opus 总分分别低18/22分。相对上代 K3.1 Pro 综合持平，但高难度任务不能只看总分，Flash 的高输出量也意味着低单价不等于低总成本。

AA 公布 Kimi 在该基准每任务平均输出277K token（加权评测统计，不是单次聊天输出上限），约为 K3.1 Pro 的3.4倍。AA 当前尚未显示 K3.2 Flash 公共 API 实际吞吐量，不能凭名称推断速度领先。价格为每百万 token 的美元标价，不是用户测试消耗或订阅费用。Kimi 1M上下文、原生图像与视频输入、文本输出；计划后续开放 API 和权重。官方尚未公开参数量/许可证，不能将其写成已开源或猜测参数。

来源：
- [AA Kimi 独立评测文章](https://artificialanalysis.ai/articles/kimi-k3-2-flash)
- [AA Kimi 模型详情](https://artificialanalysis.ai/models/kimi-k3-2-flash)
- [AA DeepSeek 1214](https://artificialanalysis.ai/models/deepseek-v4-1-flash)
- [AA GPT-6.3 Astra](https://artificialanalysis.ai/models/gpt-6-3-astra)
- [AA Claude Opus 5.6](https://artificialanalysis.ai/models/claude-opus-5-6)
- [AA Claude Sonnet 5.6](https://artificialanalysis.ai/models/claude-sonnet-5-6)
- [AA 全模型发布列表](https://artificialanalysis.ai/models/releases)

## 2. Kimi 官方评测
以下选取同厂商公开表里与本轮有关系的项目；原表 Max 思考强度。Kimi 编程测试使用 Claude Code harness，温度1.0、top-p 0.95。注意厂商表的对照是 **GPT 6.2 Sol、Claude Opus 5.5**，不是当代 GPT-6.3 Astra / Claude 5.6。

| 指标 | K3.2 Flash | DS1214 | MiniMax M4 | GPT 6.2 Sol | Opus 5.5 |
|---|---:|---:|---:|---:|---:|
| Terminal-Bench 4.1 | 60.6 | 61.1 | 56.6 | 61.5 | 66.4 |
| FrontierSWE v2 | 46.2 | 39.7 | 38.8 | 48.8 | 62.3 |
| SWE-Marathon v1.2 | 48.3 | 46.7 | 44.0 | 69.2 | 72.5 |
| ProgramBench | 54.5 | 52.0 | 40.0 | 66.0 | 65.0 |
| BenchCAD 2.1 | 42.3 | 35.6 | 32.1 | 73.1 | 65.3 |
| APEX-Agents | 76.2 | 74.0 | — | 66.6 | 73.5 |
| APEX-Agents Pro（公开题） | 42.9 | 29.0 | — | 47.7 | 47.5 |
| AutomationBench-AA | 76.0 | 75.8 | 71.4 | 68.9 | 64.7 |
| OSWorld v2.1 | 82.1 | 83.3 | 80.0 | 77.1 | 81.8 |
| MMMU-Pro | 83.9 | 82.3 | 81.3 | 87.6 | 87.7 |
| GPQA-Diamond | 93.2 | 92.2 | 91.0 | 96.2 | 94.1 |
| HLE-Diamond | 39.0 | 33.1 | 43.7 | 64.0 | 67.9 |
| Kimi Finance Bench-Research（内部） | 61.7 | 37.0 | — | 49.1 | — |

官方成绩与 AA 的 Terminal-Bench 方向相反（官方60.6 vs 61.1；AA 57.1 vs 53.0），并列解释而不取平均。官方内部金融题不能充当第三方独立结论；SWE-sweep 等有不同测试条件，不建议作为主图。
来源：[Kimi 官方发布稿](https://www.kimi.ai/blog/kimi-k3-2-flash)；[官方原始跑分长图](https://kimi-img.kimi.ai/pub/slides/kimi-fs/managed-assets/83d3cb46-f214-4f02-9a2a-1e798fa53f31.webp)。

## 3. Arena 应用偏好及真实 Agent 任务
截至核对时，Arena Code WebDev 的 K3.2 Flash (Max) 为 1776±19、排名5/176、1323票，排名区间4–13；3D子类1833、8/107；React 1816、5/160；HTML 1717、15/175。GPT-6.3 Astra Max WebDev 1939，DeepSeek 1214 Max 1705。不同子榜分数不能直接相减作为性能差距。Arena 当前把 Kimi 标为 proprietary、权重尚未开放，因此不称其为“现有开源模型第一”。Agent Arena Index 1245 排14/79；任务完成子项6/79；另一个 Task Outcome Index 1303 排11/79，两榜方法不同。
来源：[WebDev Kimi](https://arena.ai/leaderboard/code/webdev/models/kimi-k3.2-flash-max-fgpl)、[3D Kimi](https://arena.ai/leaderboard/code/webdev/3d/models/kimi-k3.2-flash-max-fgpl)、[WebDev榜](https://arena.ai/leaderboard/code/webdev?rankBy=labs)、[Agent Arena](https://arena.ai/leaderboard/agent/models/kimi-k3.2-flash-max-yywb)、[Task Outcome](https://arena.ai/leaderboard/agent/task-feedback/models/kimi-k3.2-flash-max-yywb)。

## 4. 公众号与视频用提炼
建议把 AA 综合、Agent 知识工作、编程差距三点放在文章开头，扫一眼就知道 Kimi 所处水平；其后再展开实测作品，其中仓库独立实测承担最有区分度的工程能力证据。题目与官方和 AA 测评不同，不把模型榜单当作自身测试成绩。
