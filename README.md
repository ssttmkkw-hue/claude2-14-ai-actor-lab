# claude2-14-ai-actor-lab

审视已有「文字 → AI 演戏」实验，并试错更合理的演员方向。偏 3D 演员状态管理，不追求一次做成最终产品，也不做公开部署。

目标链路：

1. 一串文字描述
2. AI 扩展成剧本 / 分镜 / 角色
3. 变成演员状态（走位、动作、表情、台词、情绪、镜头）
4. 把一部戏完整演下来

观众怎么看不重要。本仓库只做实验室：审阅、方向比较、小原型。

## 已有项目（只读，见本地 `src/` 软链）

| 仓库 | 一句话 |
| --- | --- |
| [c-c-5-ai-theater](https://github.com/ssttmkkw-hue/c-c-5-ai-theater) | 贴剧本，程序演员在 3D 舞台演出（离线规则解析） |
| [c-c-6-live-theater](https://github.com/ssttmkkw-hue/c-c-6-live-theater) | 输入想法即开演，可中途导演 |
| [c-c-7-codex-live-theater](https://github.com/ssttmkkw-hue/c-c-7-codex-live-theater) | Codex 版现场戏剧 |
| [c-c-8-wansuishan](https://github.com/ssttmkkw-hue/c-c-8-wansuishan) | 万岁山：走着逛、角落都在演 |
| [c-c-9-wansuishan-open](https://github.com/ssttmkkw-hue/c-c-9-wansuishan-open) | 万岁山开源研究版（无 API） |
| [c-c-11-wansuishan-online](https://github.com/ssttmkkw-hue/c-c-11-wansuishan-online) | 万岁山联机：同园同戏 |
| [c-c-12-ai-actor](https://github.com/ssttmkkw-hue/c-c-12-ai-actor) | 高表现力程序演员（表情、注视、口型、肢体） |
| [c-c-13-ai-beauty-actor](https://github.com/ssttmkkw-hue/c-c-13-ai-beauty-actor) | 漫剧风颜值演员（VRM / MToon） |
| [c-c-14-codex-ai-actor](https://github.com/ssttmkkw-hue/c-c-14-codex-ai-actor) | Codex 版表现力演员 |
| [c-c-15-codex-beauty-actor](https://github.com/ssttmkkw-hue/c-c-15-codex-beauty-actor) | Codex 版漫剧短片演员 |
| [ryotei-dori](https://github.com/ssttmkkw-hue/ryotei-dori) | 料亭通り：可走的 3D 日式夜街（日语学习，不是演戏主线） |
| [duanju-11-20-1-gwen](https://github.com/ssttmkkw-hue/duanju-11-20-1-gwen) | 格温 2D 角色试演室 |

本地审阅用的克隆在 `/workspace/ai-actor-review/src/`，本仓库用 `src/` 软链过去，不把那些仓库整份提交进来。

## 本仓库文档

- [docs/REVIEW.md](docs/REVIEW.md) — 已有项目审视
- [docs/DIRECTION.md](docs/DIRECTION.md) — 更合理的方向比较
- [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md) — 试错记录与结论

## 本地运行实验

各个实验在 `experiments/` 下，各自有 README：`track-compiler/`（L2→L3 编译器、`sample(t)`、连续性检查，`node cli.mjs`）、`three-actor-sm/`（three.js 胶囊演员，需在仓库根 `python3 -m http.server`）。不要提交 `.env` 或密钥。
