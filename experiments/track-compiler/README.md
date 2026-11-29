# track-compiler（E2 + E3 + E6 最小版）

L1 剧本 IR + L2 调度 IR → **L3 演员状态轨** → `sample(l3, t)`；附带连续性检查。零依赖，纯 ES 模块，不依赖 DOM。

```
play/last-bus.l1.json   L1：布景锚点 / 障碍 / 道具 / 角色 / 11 拍
play/last-bus.l2.json   L2：手写调度（封闭动词表，只写语义，不写时间和坐标）
src/rules.js            规则版 L2（E2 基线，不用 LLM）
src/compile.js          L2 → L3：估时、并行/串行、提前开口、词对齐、听者规则、站位、绕障、坐位、递物、防冻结
src/sample.js           sample(l3, t)：纯函数，可任意跳转
src/check.js            30fps 采样检查：跳变、坐着走、穿插、冻结、台下说话、道具、拍衔接
gantt.html              甘特图 + 俯视图 + 当前帧状态（拖动红线）
```

## 运行

```bash
cd experiments/track-compiler
node cli.mjs            # 手写 L2：打印拍表、身体动作、warning、检查结果
node cli.mjs --rules    # 规则版 L2
node --test test/*.test.mjs
```

甘特图要用静态服务器打开（ES 模块不能走 file://）：

```bash
cd <仓库根> && python3 -m http.server 8765
# http://localhost:8765/experiments/track-compiler/gantt.html
```

## L2 动词（当前实现）

身体（占用身体时间，同一演员串行）：`enter / exit / cross_to / approach / retreat / sit / stand / give / turn_to / hold`
非身体（叠加层）：`gesture / look / react`
`when`：`before_line / with_line / on:<词> / react / after_line`
