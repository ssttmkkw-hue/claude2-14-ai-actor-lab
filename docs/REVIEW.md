# 已有项目审视

审视对象：`src/` 下 12 个只读仓库（每个仓库都只有一次提交，是快照）。方法：读 README 和 docs，再读核心源码（解析器、导演/调度、演员/rig、时间线、镜头）。跳过了模型、图集、音频、vendor 和 lockfile。下文没有运行任何项目，凡是说到「看起来怎样」，依据都是源码，以及仓库里各轮自评（R1/R2/R3、ROUNDS）中记录的截图结论。

衡量标准来自 kk 的目标链路：

> 文字描述 → AI 扩展（剧本 / 分镜 / 角色）→ 演员状态（走位、动作、表情、台词、情绪、镜头）→ 把一部戏完整演下来（偏 3D）

## 总览

| # | 项目 | 输入 | 中间表示 | 演员实现 | 时间模型 | AI 实际参与 | 一句话 |
|---|---|---|---|---|---|---|---|
| 1 | c-c-5-ai-theater | 剧本 / 一句话 | Performance JSON v1 + NDJSON 事件流 | 程序化关节小人，另有 5 种外观 | `await` 链，由浏览器 TTS 推动 | 无（只有 prompt 模板和 fetch 占位） | 管线最完整，但演员是积木 |
| 2 | c-c-6-live-theater | 剧本 / 一句话 / 导演指令 | 事件流 `actor/beat/scene/end` | 程序化关节小人 | 帧驱动的状态机（say → pause） | 无（Anthropic NDJSON 解析器写好了，从未调用） | 导演调度最成熟 |
| 3 | c-c-7-codex-live-theater | 剧本 / 一句话 / 导演按钮 | 极简 beat（mark 只有 x） | 2 个程序化小人，一个大 `pose()` | 由 TTS 推动 | 无（stub） | 最小可用版本，空间只有一维 |
| 4 | c-c-8-wansuishan | 无（写死的台词） | 台词数组 + 秒数 | 沿用 c-c-5 的小人 | 绝对时钟取模 | 无 | 园子里到处在演，内容是循环 |
| 5 | c-c-9-wansuishan-open | 无（Score 乐谱） | `Score`：带时间戳和位置的 cue | `Puppet` + `Drive` 接口 | 绝对时钟取模 | 无 | 最像「演员状态时间线」的数据格式 |
| 6 | c-c-11-wansuishan-online | 同 c-c-9 | 同 c-c-9 | 同 c-c-9 | 服务器统一园区时钟 | 无 | 证明了「演出 = f(时钟)」，同步因此很简单 |
| 7 | c-c-12-ai-actor | `.acts` 带标签的剧本 | `LineTimeline` / `ActorPose`（FACS、视素、手势相位） | 程序化可变形脸 + 身体 | `await` 链（整场）+ 每句编译出的时间线 | 无 | 表现力引擎最强，但不会走位 |
| 8 | c-c-13-ai-beauty-actor | 写死的 `DEMO` 场景 | Beat：表情预设 + 镜头 | VRM / MToon 美颜模型 | 逐拍推进 | 无 | 外观好看，表演是切预设 |
| 9 | c-c-14-codex-ai-actor | `角色 [情绪 \| 动作]: 台词` | `compileScene` → `sampleScene(t)` | 程序化雕塑脸 + 身体 | 纯函数采样，可拖动 | 无 | 时间线设计最干净，可测试，最多两人 |
| 10 | c-c-15-codex-beauty-actor | 写死的 6 句 | cue 表 + 相对时间的 acting 表 | 2D 分层插画（ImageGen） | 以音轨为主时钟 | 只用在制作素材上（ImageGen、离线 TTS） | 好看，但本质是一段短片 |
| 11 | ryotei-dori | 无 | 无（场景 + NPC 例程） | VRM 坐姿（IK 摆出）+ 程序化路人 | 帧驱动 | 无 | 可走的场景，给出 VRM 摆姿和 LOD 的做法 |
| 12 | duanju-11-20-1-gwen | 写死的 takes | `actions[{type,start,hold,end,amount}]` | 2D SVG 部件 rig | 纯函数，以 `audio.currentTime` 为时钟 | 只用在制作素材上 | 动作片段和包络的 schema 最简洁 |

**最重要的一个事实：12 个项目里没有一个在运行时真正让 AI 参与「文字 → 表演」。** 「AI 扩展剧本/分镜/角色」这一步从来没被验证过。所有「一句话开演」都是正则加模板。

---

## 1. c-c-5-ai-theater

### 思路
- **数据流**：文本先经 `parse/premise.js` 判断是「一句话」还是「剧本」。
  - 一句话走 `premisePerformance`：按冲突、爱情、离别选一个固定的三拍双人模板。
  - 剧本走 `parse/scan.js` 规则扫描：认 `HAMLET.` / `Ophelia:` 这种拉丁字母的角色提示，舞台提示放在括号里。
  - 两条路都产出 **Performance JSON v1**，再进 `performance/director.js`。
- **中间表示**（这是它最大的资产）：
  - `characters[]`：id、name、aliases、color、costume、skin、hair、voice。
  - `marks`：`cs/dl/dr/ul/ur/sl/sr`，单位是米。
  - `scenes[].beats[]`：`speaker / line / emotion（12 种）/ gesture（16 种）/ moveTo / lookAt / enterFrom / exitTo / pauseMs`。
  - 同一结构还有 NDJSON 流式形态（`meta / character / beat / scene-end / end / warning`，带 `sp/ln/em/g/mv` 这类短别名）。`performanceToEvents`、`eventsToPerformance` 两个方向都能转。
  - normalizer 遇到脏数据从不抛异常，未知值降级并记 warning。
- **演员怎么动**：`Director.perform(beat)` 是一条串行的 `await` 链：
  1. 不在台上就 `snap` 到侧幕；
  2. `await walkTo(mark)`；
  3. 台词点了某人的名，就再向那人走一小步；
  4. `await voice.speak()`，`onBoundary` 触发 `pulseLip`；
  5. 说完 `setGesture('idle')`；
  6. `await pauseMs`；
  7. 有 `exitTo` 就 `await walkTo(wing)`。

  演员本体（`actors/actor.js`）是关节层级：骨盆、胸、头、肩、肘、髋、膝。`POSES` 表给每个手势写死一组欧拉角目标。`gestureBlend` 交叉淡入，`BROWS` 表按情绪给眉毛一个抬高和倾斜值，`talk` 手势是一条振幅随说话变化的正弦。
- **外观**：`ACTOR_STYLES = procedural / gltf / vrm / paper / toon / ik` 共 6 种，可在 `compare.html` 并排对比。glTF 和 VRM 资产是 `tools/make-actor-assets.mjs` 程序化生成的 CC0 方块人。
- **AI 用在哪**：`parse/aiParser.js` 有 `fetch(endpoint)` 占位，没配后端就退回规则解析。`tools/prompt-performance.md` 是一份写得很完整的「剧本 → Performance JSON」prompt。`tools/parse-with-claude.mjs` 默认只把 prompt 打印出来，加 `--invoke` 才调本机 CLI。浏览器里不调用模型。

### 做到哪
- 能演：内置《哈姆雷特》选段、粘贴的英文剧本、一句话生成的本地草稿。粘贴 JSON 可以直接上演。
- 流式开演：首拍几毫秒内开始（数据在内存里，所以快）。演出中能用 `intervene()` 插话、改情绪。观众席有一个标着「你」的小人。
- 缺：中文角色名识别（`scan.js` 只认拉丁字母的提示，中文名会变成 `actor`）、真实的 LLM 后端、可用的 3D 外观（gltf/vrm 两种看起来是坏的）。

### 问题和缺点
- **动作僵，根源在架构**：一个 beat 对应一个手势，手势就是一组静态欧拉角，整句话都保持着。没有「准备 → 发力 → 保持 → 回收」的相位，也没有跟台词里的重音对齐。R1 自评指出，换手势时上一个姿势会瞬间清零，手臂先掉下再抬起。R2 加了交叉淡入，但 `talk` 姿势的底值在静默时仍然半抬着手（R3 自评）。
- **状态不连续**：听者只换了 `lookRef` 和 `listen`。上一拍做的 `point`、`kneel` 会一直挂到他下次开口（R2、R3 两轮都记录了这个问题）。演员没有「持续的身体状态」这个概念，每一拍都是对上一拍的局部覆盖。
- **串行 await 导致没有重叠**：走位完成才开口，说完才退场。真实表演里边走边说、边听边动的情况，这种结构根本表达不出来。
- **时间不可控**：节奏由 `speechSynthesis` 的回调推动，所以不能拖动或跳转，也无法复现。`HOLD_MS = 20000` 等流超时会悄悄结束整场（R1）。
- **文本到表演的落差**：情绪和手势靠词表匹配（`emotionFromText` / `gestureFromText`），推不出「谁对谁说」「该不该走位」。一句话输入只能套三拍模板。
- **外观与表现力两头都弱**：procedural 是唯一完整的风格。gltf 是无脸方块头；vrm 是 T 字手臂、不眨眼（`blinkWave` 在 clip 驱动路径里从不推进）；paper 丢了头（R3 截图结论）。
- 情绪主要靠眉毛的几厘米位移和躯干倾斜表达，从 7 米外的观众席几乎看不出来。

### 值得保留
- **Performance JSON v1 的字段设计和永不抛异常的 normalizer**。它适合做剧本层（而不是演员层）的交换格式。
- **NDJSON 流式事件协议**、短别名，以及 `appendBeat` 这种「边写边演」的接缝。
- 用 `generation` 计数作废旧的异步任务（打断、重开不会串戏）。
- `ActorStyle` 接口：同一套调度可以换不同的身体。
- `tools/prompt-performance.md`：现成的 LLM 输出约束文本。
- 三轮 `CLAUDE_REVIEW_*.md` 本身就是一份「什么会让演员看起来死」的清单。

---

## 2. c-c-6-live-theater

### 思路
- **数据流**：`parser.parse(text, ctx)` 是 `async function*`，逐个 `yield` 出 `{kind:'actor'|'beat'|'scene'|'end'}`。`Director.start` 用 `for await` 消费，收到第一个 beat 就开演。
- **Beat 字段**：
  - `speaker / line / direction`
  - `emotion`：9 种
  - `gesture`：15 种
  - `move`：`stay/center/left/right/upstage/downstage/enter/exit/toward:NAME/away:NAME/enter:A|B`
  - `lookAt / intensity(0..1) / lang / pause / hold`
  - `with`：搭档镜像，用于拥抱
  - `everyone`：全体执行同一动作
  - `ending`：标记结局拍，供「换结局」替换
- **调度是帧驱动的状态机，不是 `await` 链**。`step(dt)` 里当前 beat 有 `say → pause` 两个相位：
  - `say` 阶段：有真实 TTS 就等 `onend`；没有声音时用 `wordClock` 按词数估时，逐词 `reveal`，每个词给身体一个 `pulse`。
  - `pause` 阶段：过半时调用 `anticipate()`。下一位说话者提前转身；如果下一拍要走位，就**提前起步**；听者随机点头。
  - 队列空、解析器还没吐完时，`idleBusiness()` 让演员思考、耸肩、互看，避免冷场。
  - `avoid()` 做两两推开，以及演员与道具包围盒之间的推开。
  - `frameShot()` 每个模拟步把说话者和周围人的实时位置交给镜头。
- **导演指令**：`directives.js` 把中英文关键词映射成操作。情绪类指令写进一个 **style state**，每个 beat 出队时由 `applyStyle()` 叠加上去，所以对还在流入的 beat 也生效。「换个结局」会丢弃带 `ending` 标记的拍，接上 3 种备选之一。
- **演员**：`theater/actor.js` 也是方块关节 rig。每帧目标姿态由四部分叠加：`EMO[emotion]` 姿态表 × 强度、`GEST[name](t, amp)` 手势函数、说话手势、听者的小动作（fidget）。朝向是「看目标，再往观众方向偏 30%」（cheat out）。
- **AI**：`parsers/ai.js` 给出了完整的 Anthropic 流式 NDJSON 实现和 system prompt（第一行先发 actor，再一行一个 beat，8–16 拍，最后两拍标 `ending`）。只在用户保存 key 后才可用，README 明确说开发中从未调用过。

### 做到哪
- 首句延迟 10–35 ms。演出中随时能导演：更生气、温柔、快慢、看观众、拥抱、插台词、换结局、重播。
- 5 套程序化场景，按想法文本里的关键词选择。观众会反应。R3 加了自动运镜、逐词字幕、预转身、避让。
- 缺：真正的 AI 解析没跑过；本地「即兴」是固定模板，同一想法每次演得一样；脸几乎不可读（眼睛半径 0.026，R2 时还没有眉毛）。

### 问题和缺点
- **中间表示仍是「每拍一个枚举」**：emotion、gesture、move 都是单值。拍内没有时间结构，手势只是 `gestureT` 的函数，不知道台词哪里是重音。
- **状态靠特例补丁**：`kneel` 必须一直保持到 `stand`，于是在 `setGesture` 里特判成 `kneelState`。这说明缺一层「持续身体状态」（姿态、手里的道具、坐或站），只能逐个打补丁。
- **导演指令很浅**：关键词匹配；改了情绪，台词不变；听不懂的指令只弹 toast（R3 自评）。
- **走位是「目标点 + 推开」**：没有寻路，能穿过道具（ROUND_NOTES 记录了穿过便利店柜台）。`toward/away` 是相对语义，挺好，但只对单一目标有效。
- **外观弱**：全是方块和胶囊，没有蒙皮。R3 才补上大眼、眉毛和眨眼。
- **镜头**：R3 前是固定观众席视角，演员只占画面约 1/3。特写机位永远在 +z 一侧，常拍到后脑勺。

### 值得保留
- **帧驱动的导演状态机**（`next / step / anticipate / idleBusiness`）。它比 `await` 链更适合做重叠、打断和预备动作。
- **style state 修饰层**：导演意图作为一层修饰，在出队时套到原始 beat 上，原始剧本不被修改。这正是「导演改戏」该有的分层。
- `move` 的相对词汇（`toward:NAME` / `away:NAME`）、`with`、`everyone`、`ending` 标记。
- 词时钟兜底（没有 TTS 时按估时推进），保证戏永远不会卡死。
- `parsers/ai.js` 的 NDJSON 增量解析 `ndjson()`，可以直接复用。

---

## 3. c-c-7-codex-live-theater

### 思路
- `parser.js` 的 `localParser` 是 `async function*`。它产出的 beat 只有 `{speaker, line, emotion, gesture, mark, lookAt}`：
  - `emotion` 只有 4 种：`angry / quiet / uneasy / intent`，由 `mood()` 正则判断；
  - `gesture` 只有 3 种：`point / close / open`；
  - **`mark` 是一个数字，只表示舞台横向的 x**。
- `director.js` 把 beat 排进队列，说完一句（TTS 的 `onend` 或计时器）推进到下一句。
- `stage.js` 的 `pose(person, partner, active, listening, mood, dt, settle)` 是一个约 100 行的函数，每帧从「当前 beat 和时钟」直接算出全身姿态：
  - `prep`：开口前约 0.18 s 的预备；
  - `punch = accentAt(accentAge)`：重音冲击；
  - 听者的 `reaction = accentAt(accentAge - 0.27)`：比说话者晚 0.27 s 反应；
  - 生气时在 1.85 m 处站定指人，听者后仰；
  - 结局时两人走到中间摆 tableau。
- 舞台上只有 2 个演员位，`cast()` 按出现顺序填入。

### 做到哪
- 三个示例（哈姆雷特、末班车、借来的一小时），首个字幕 DOM 更新只要 2–3 ms。
- 导演按钮：更生气、更安静、慢、快、换结局、暂停、重播。
- `getState()` 记录了 `firstBeatAt / startedAt / firstFrameAt / firstSpeechAt` 等细粒度时间。

### 问题和缺点
- **空间是一维的**：位置只有 x，角色只有两个，不可能有调度。剧本里的走位也只在两个横向位置之间来回（R3 自评）。
- **动作词汇太少**：3 种手势加正弦重音，常规对白反复摆臂（R3 自评：「the acting still repeats」）。
- **竞态 bug 多**：
  - 语音尚未 `onstart` 时调速，会留下孤儿 utterance；
  - `/end|finale/` 能匹配到 `send`；
  - 第二次「换结局」会再插一个结局。

  这些 bug 都来自「TTS 回调 + 计时器 + 导演指令」三者共同决定什么时候推进，却没有单一的时钟。
- 所有想法都用同一个月夜布景。想法文本最多影响角色名和第一句台词。
- 曾配置 GitHub Pages 公开站点（R3 文档引用了 live URL）。本实验室不走这条路。

### 值得保留
- **「准备 → 一次清晰的重音 → 回落」+「听者延迟 0.27 s 反应」**。这是把一句台词变成可读动作的最小语法，值得抽成通用规则。
- 细粒度的启动计时指标，以及 R3 文档里的 bug 清单，可以当作回归检查项。
- 其余基本被 c-c-6 覆盖。

---

## 4. c-c-8-wansuishan

### 思路
- 可走的原创园子，玩家用 WASD 移动。园子里有 7 个演出点：广场闲谈、戏台《灯与月》、杂耍、花车巡游、说书、皮影、把式。
- `shows.js` 里每场戏是写死的台词数组：`{who, g(gesture), sec, react, zh, en}`。
- `phaseOf(lines, time)` 用 **绝对时间对总时长取模**，算出当前句和句内的局部时间。玩家不在场时戏也照演，任何时刻的画面都可以直接算出来。
- 花车沿 `ellipse(u)` 绕圈，`u = time / PERIOD`。
- 一次只有一个人说话。听者看向说话者，句子后段按 `react` 字段点头、笑或鼓掌。
- 演员复用 c-c-5 的关节小人（`people.js`）。每个演出点有自己的观看机位，站进金圈按 E 进入。

### 做到哪
- 七场同时循环，有中英字幕、节目单、小地图，手机可用，SwiftShader 下 48–55 fps。
- 缺：完全没有文本输入或 AI；每场戏 20–30 秒循环，没有故事推进；演员在戏里基本不走位。

### 问题和缺点
- 与目标链路几乎无关：内容是手写循环，不是「把一部戏演完」。
- 演员沿用 c-c-5 的僵硬 rig 和姿势表，问题照旧。
- 每句台词的动作只有一个 `g` 字段，没有句内时间结构。

### 值得保留
- **「演出状态是绝对时间的纯函数」**：可以跳转、可以复现、天然可同步，也方便截图测试。后面的 c-c-9、c-c-11、c-c-14、gwen 都沿用了这个思路。
- 每句台词上附带听者反应（`react`），这是最便宜的群体反应写法。
- 每个演出点一个专属观看机位的设计。

---

## 5. c-c-9-wansuishan-open

### 思路
- 先做调研再定架构（`docs/RESEARCH.md`）。参考了 Generative Agents、AI Town、Wonderlandia、OpenCoaster、Yuka、recast-navigation-js、几个 three.js 木偶戏项目，结论是：
  - 用「调度好的 tick 社会」替代 LLM；
  - 每个演员都要有脸、注视、倾听姿态、手势的 attack/hold/release；
  - 灯光要跟着戏走。
- **`Score` 数据格式**（`shows/types.ts`）：
  - `roles[]`：服装、道具、`home: [x, z]`；
  - `lines[]`：`{t, role, text, en, gesture(23 种), emotion(6 种), x?, z?, look?, sfx?, react?}`，台词带**绝对时间戳和舞台坐标**；
  - `alts[]`：每轮循环可以替换的台词变体，由 `improv.ts` 的 `resolveLines(score, loopIndex)` 按循环序号确定性地选取。
- `ActorShow.update(dt, parkTime)` 用园区时钟算出 `showTime`，找到当前 cue，驱动演员走向 `(x, z)`，设置手势、情绪、注视，打灯光。
- `Puppet.update(dt, drive)` 只吃一个 **`Drive`** 结构 `{speed, gesture, emotion, speaking, lookAt, prop}`，手势前 0.22 s 用快速率做 attack。
- 人群：路点上的 seek/arrive/separation 转向行为，固定的观众位，远处游客降级成 instanced 简模（LOD）。皮影戏有单独的 `ShadowCloth`。巡游按园区时间 11:00、15:00 出发。

### 做到哪
- 5 场全天循环的戏、2 场定时巡游，有园区时钟、黄昏色调、手机 HUD、`?diag=1` 诊断、自动降画质。
- 缺：没有 AI 和文本输入；6 种情绪太粗；木偶是几何体拼的；「即兴」只是从备选台词里挑一句。

### 问题和缺点
- 走位是「到第 t 秒，往 (x, z) 走」。没有到达时间约束，也不和台词对齐，演员可能边说边滑过去。
- 一个 cue 只有一个 gesture 和一个 emotion，句内没有变化。
- 戏和戏之间、戏和游客之间没有交互（调研里提到的 Generative Agents「注意并反应」层没有实现）。
- 木偶的外观和表现力都只是够用。

### 值得保留
- **`Score` 的「时间戳 + 角色 + 位置 + 手势 + 情绪 + 注视」结构**。这是 12 个项目里最接近「演员状态时间线」的数据格式，只差拍内细节和连续状态轨。
- **`Drive` 接口**：模拟和渲染之间只传一个小结构，身体可以随时更换。
- 确定性的变体选取（种子来自循环序号）。
- LOD 和 instanced 人群的做法，以及 `RESEARCH.md` 里的参考清单。

---

## 6. c-c-11-wansuishan-online

### 思路
- 代码与 c-c-9 相同（`diff` 显示只多了 `src/net/`，另外改了 `main.ts`、`Hud.ts`、`style.css`）。在此之上加了：
  - `server.js`（139 行）：WebSocket 房间；
  - 位置快照广播；
  - 聊天和 5 种表情动作；
  - **服务器统一发园区时钟**（服务器启动时算 09:00，60 倍速）。
- 客户端用 `Net.parkTime(start)` 把本地时间对齐到服务器时间，所有人看到同一句台词、同一场巡游。

### 做到哪
- 同一房间最多 40 人，看到同一场戏。游客 NPC 各自在本地模拟，不同步。附带 `render.yaml` 部署配置。

### 问题和缺点
- 对「演员表演」没有新增能力，问题与 c-c-9 完全相同。
- 带了 Render 部署蓝图，这是公开部署方向，本实验室不需要。

### 值得保留
- **证据**：只要演出状态是时钟的纯函数，多端同步只需要同步一个时钟。以后如果要「多机渲染同一场戏」或「导演端和演员端分离」，这是最便宜的路线。

---

## 7. c-c-12-ai-actor

### 思路
这是 12 个项目里**表演引擎最完整**的一个，引擎层（`src/engine/`，约 2800 行）和渲染层（`src/render/`）严格分开。

- **剧本格式 `.acts`**（`engine/script.ts`）：
  ```
  @cast romeo 罗密欧
  @mood juliet sorrow 0.3
  罗密欧 {surprise 0.65 + tenderness 0.5} → juliet: [look:juliet] 轻声！[pause:450] 那边……[gesture:reach] *太阳*！
  ```
  可以写情绪混合（7 种基础情绪按权重相加）、说给谁听（`→`）、行内动作标签（`[gesture:]`、`[look:]`、`[pause:]`、`[step:]`、`[micro:]`、`[react:]`……）、`*重音*`、`……` 迟疑、`/` 换气。
- **行编译器**（`engine/timeline.ts`）：带标签的文本被编译成 `LineTimeline`：
  - `syllables`：每个音节的起止时间和重音；
  - `visemes`：15 类 Oculus 视素，中文经拼音映射，用 Cohen–Massaro 优势模型做协同发音；
  - `events`：标签落在哪个时间点；
  - `charTimes`：每个字的出现时间，供字幕逐字显示。

  没有手工标重音时，按关键词表（爱、死、永远……）自动补。
- **Performer = Face + Gaze + Body**（`engine/performer.ts`）：
  - Face：驱动 19 个 FACS 动作单元，左右独立，另有 blush、pallor、flush、tear 四个通道。
  - Gaze：注视目标、扫视、移开视线（思考、低头、侧看）、聚散。
  - Body：手臂用方向向量、肘、前臂旋转、腕、手指卷曲、指向来描述；脚是 IK 目标；能做一步走（step）。
  - 手势库（`gestures.ts`）按 McNeill/Kendon 的「准备 → 发力 → 保持 → 回收」相位编写。`scheduleGestures` 把**发力点对齐到最近的重音音节**，并按演员节奏提前开始准备。
- **倾听**：`Performer.hear(e)` 接收其他演员发出的 `line-start / phrase / stress / react` 事件：
  - 开口时以 60% 概率做一次情绪传染的微表情；
  - 分句处点头，问句处歪头，偶尔移开视线；
  - 强重音时眉毛闪一下。
- **ScenePlayer**：逐个 cue `await actor.perform()`，cue 之间按下一位说话者的节奏留间隔。
- **镜头**：`render/camera.ts` 有一套镜头语法：wide、two、medium、close、xclose、ots，硬切和缓推由表演事件驱动，恐惧和愤怒时加手持抖动。
- **渲染**：程序化剧场、阳台布景、可变形面部（`faceRig.ts`、`headShape.ts`），带服装的角色，后期处理。
- **AI**：没有。`.acts` 里密集的标签全是人手写的。

### 做到哪
- 能完整演出《罗密欧与朱丽叶》阳台一场（16 句，有情绪混合、手势、注视、迟疑、退场）。可以单句试演，有自动镜头，可接浏览器 TTS（用 `onboundary` 调用 `syncToChar` 校正时钟）。
- 缺：走位、多于两人的调度、道具、从文本自动生成标签。

### 问题和缺点
- **不会走位**：演员固定在 mark 上，只能 `step` 一两步。舞台调度（上场、换位、靠近、离开）完全缺席。所以它能演好一段两人对白，演不了「一部戏」。
- **标签需要导演写**：表现力依赖 `[gesture:reach juliet]`、`*太阳*` 这种细粒度标注。没有一层把「剧本」自动变成「带标签的剧本」，从文字到表演的落差全由人工填平。这正是 AI 该接手的地方，但没做。
- **整场仍是 `await` 链**：`ScenePlayer.play` 串行等待，不能拖动到第 N 秒。`hear()` 里用 `setTimeout(…, 350)` 做微表情，暂停时不会停。
- **随机数让表演不可复现**：倾听反应用 `rand()` 掷骰子（点头 50%，移开视线按比例），同一场戏每次都不一样，难以调试。
- **表现力强，外观弱**：程序化的头和脸，近景细节有限。这条路线天生要在「能精细控制 AU」和「好看」之间取舍。
- 只有两人，而且 `partner` 概念写进了 Performer（默认说给搭档听），扩到多人要改。

### 值得保留（大部分都值得）
- **`ActorPose`（`FacePose` + `BodyPose`）作为「演员状态 → 任意 rig」的输出接口**。引擎不依赖 three.js，可以接程序化身体，也可以通过映射接 VRM。
- **行编译器**：文本、拼音、视素、音节、重音、事件、字时间，中文口型可直接复用。
- **手势相位 + 发力对齐重音** 的调度逻辑。
- **`hear()` 倾听模型**：用事件驱动听者，而不是简单地「看说话的人」。
- `EmotionMix` 混合情绪、`.acts` 格式（适合作为 AI 输出的目标格式之一）、`CameraDirector` 的镜头语法。

---

## 8. c-c-13-ai-beauty-actor

### 思路
- 「漫剧风颜值演员」。用 `@pixiv/three-vrm` 加载 5 个 VRoid 模型（授权在 `docs/CREDITS.md` 逐一核对过）。`beautyMaterials.ts` 改 MToon：blush 着色通道、眼睛高光、头发和服装在运行时换色。
- **表情 = 多通道预设**（`actor/expressions.ts`）：8 种表情（平静、开心、害羞、温柔、难过、惊讶、生气、冷峻），每种同时规定：
  - VRM 表情权重（刻意压在 0.5–0.7，满值会让脸变形）；
  - blush 程度；
  - 头的俯仰、侧倾、转向；
  - 视线去向（看搭档、移开、向下、向上）；
  - 对应的身体姿势；
  - 眼睛高光强度、眨眼频率、说话时嘴的开度倍数。
- **姿势**（`poses.ts`）：用 VRM normalized 骨骼的欧拉角快照，手指按「小指卷得最多」的动漫手规律生成。`setPose` 切换时从当前姿态 slerp 到新姿态。
- **口型**（`lipsync.ts`）：用汉字查表映射到 5 个 VRM 视素（aa/ih/ee/oh/ou），表外的字用哈希值兜底。
- **剧本**（`play/script.ts`）：写死的 `DEMO` 场景《晚风》，15 拍。每拍规定 `who / text / expression / gesture / shot / react（另一人的表情）/ rate / hold`。
- **镜头**（`render/Shots.ts`）：「美颜优先」的镜头语言：长焦、3/4 侧、眼睛放在上三分线、台词落下时缓推、硬切、浅景深。共 8 种景别。
- 对外的 `BeautyStage` API：`cast / shot / line`。

### 做到哪
- 能演完《晚风》15 拍（两人、天台、夜景），可换角色、换装、换背景，后期效果是电影感的。
- 缺：文本输入、走位、多人；剧本只有一段。

### 问题和缺点
- **外观强，表演弱**，这是最典型的一例：
  - 表情是 8 个离散预设之间的切换，没有混合，没有强度曲线；
  - 姿势是快照之间 slerp，没有准备、发力、回收；
  - 手势没有和重音对齐；
  - 听者只在每拍开头被设一个 `react` 表情。

  模型越漂亮，「切换 → 定住」的僵硬就越刺眼。
- **没有空间**：`place(x, z, yaw)` 是瞬移（同时重置 spring bone 防止头发甩动），没有行走动画。
- **镜头由人一拍一拍手写**：`shot` 字段写在每个 beat 里，镜头没有自己的决策逻辑。
- 口型查表只看韵母，没有声母闭唇（b/p/m），不如 c-c-12 和 c-c-14 细。
- 结构上只有 `heroine / hero` 两个槽位。

### 值得保留
- **VRM 加载、材质美化、授权核对的整套流程**。3D 演员的「外观」这块可以直接以它为起点。
- **表情 = 多通道配方** 的思路（脸、头、视线、身体、眨眼、嘴，一起变）。应该和 c-c-12 的 AU 混合结合：配方作为默认值，AU 做细调。
- 漫剧镜头语法（长焦、3/4、上三分、缓推、浅景深）。
- `place` 时重置 spring bone 这类 VRM 实操细节。

---

## 9. c-c-14-codex-ai-actor

### 思路
- **剧本语法**：`罗密欧 [tender 0.7 + joy 0.2 | reach, step_forward]: 台词`。情绪 9 种（含 neutral），可以叠加；动作 9 种：`point / reach / clutch_heart / hands_on_head / turn_away / kneel / step_forward / recoil / nod`。
- **时间线是纯函数**（`src/performance.js`，不依赖 DOM）：
  - `parseScript` 解析出 cue；
  - `compileScene` 给每拍算出 `start / speechEnd / duration / units`，每个汉字转成拼音，拆成 `onset / vowel / coda`；
  - `sampleScene(scene, t)` 返回当前拍、拍内时间、进度、口型；
  - `sampleSpeech(beat, local)` 在声母、韵腹、韵尾和字间边界之间插值，b/p/m 保留闭唇。
- **播放器**：任意时刻都能 `seek`，能拖动，能按 1/24 秒逐帧前后步进。可选浏览器 TTS，有边界事件时逐步校正。
- **演员**（`actor.js`、`model.js`）：程序化雕塑头部（曲面补片、虹膜纹理、眉、眼睑、唇、发束），身体是关节加解析 IK（`solve(chain, start, desired, pole)`）。动作包络 `pulse(progress, action, offset)` 是 lift → hold → release 加一点过冲。多个动作沿拍内相对时间依次错开。
- 有倾听、自动镜头（全景 → 中景 → 峰值时特写）、4 种灯光预设。
- 有测试：`tools/performance.test.mjs` 测时间线编译。
- 经过三轮自评和修订（`docs/ROUNDS.md`），每轮都用 Playwright 截图对照。

### 做到哪
- 能完整演出《罗密欧与朱丽叶》阳台一场，也能演《哈姆雷特》第三幕第一场节选（同一 API、同一对模型、换了角色名）。
- 有表情图谱（9 种表情 × 强度）、排练台（单句即兴）、`window.actorStudio` API。

### 问题和缺点
- **`compileScene` 里硬限制「舞台最多安排两位演员」**，抛异常。
- **没有走位**，只有 `step_forward` 和 `kneel` 两个原地动作。
- **动作只按拍内进度展开，不对齐重音**：`pulse(progress)` 用的是拍的相对进度（0–1），而 c-c-12 是对齐重音音节。所以手势落点和语义无关。
- **外观**：三轮自评都在说脸很廉价：
  - 「眼白、肤色眼缘和虹膜像三张剪贴纸」；
  - 「嘴唇像两条描了边的软管」；
  - 「发束像塑料外壳」；
  - 「躯干像固定在同一个架子上」。

  程序化建模的天花板很明显，三轮打磨主要花在补外观上。
- 情绪对节奏的影响只有一个 `pace` 系数（悲伤 1.12，愤怒 0.88）。
- 没有 AI。

### 值得保留
- **`compileScene` / `sampleScene(t)` 这种「先编译，再按时间采样」的架构**：可以跳转、可以测试、可以逐帧比对，没有竞态。kk 想要的「把一部戏完整演下来」需要这种确定性。
- **普通话 onset / vowel / coda 口型插值**，以及多音字的上下文校对。
- 逐帧步进、`getState()` 全量快照、`showPortrait` 表情预览，这些都是排练和质检工具。
- 「情绪权重叠加，超过 1 时等比归一」的规则。

---

## 10. c-c-15-codex-beauty-actor

### 思路
- 名字叫「颜值演员」，**实际放弃了 3D，改用 2D 分层插画**（`docs/DESIGN.md` 的「Why layered 2D」一节）。理由是：短的、以肖像为主的镜头，想要线稿睫毛、硬边赛璐璐阴影、带高光的发丝，只有手绘或生成的插画能做到。
- 素材：用 ImageGen 生成服装底图，以及眼睛、嘴的局部补丁（微笑、悲伤、视线方向），按鼻子的标记点对齐，羽化后贴进参考图。
- **对白音轨**用 sherpa-onnx 的 VITS（aishell3）离线合成双人配音（`tools/prepare-voice.py`），同时导出分句边界和 25 ms 响度包络（`voice-timing.json`）。
- **时间轴**：`scenes.js` 里有 6 句台词，每句有分句字幕、拼音、心情、对方反应、镜头、手势。另有一张 `acting` 表，写着**相对每条 cue 的秒数**：`gestureAt / reactionAt / expressionAt / look / replyLook / cutAt`。镜头切换、手势、字幕都以音轨时间为准。
- `rig.js` 负责：服装底图、眼睑、微笑和悲伤补丁、侧视、泪、腮红、风吹发丝、呼吸摆动，点头、侧首、靠近这些动作的缓入缓出。

### 做到哪
- 一段约 23 秒、完整且好看的漫剧短片：天台和雨夜两套场景、插入镜头（车票）、片尾对望、拖动、字幕、全屏。
- 缺：一切泛化能力。

### 问题和缺点
- **这不是演员系统，是一段短片**：每多一个表情、一个角度、一个镜头，都要重新生成插画。没有 3D，没有空间。剧本、动作时间、镜头全部手写。
- 它证明的是「外观可以做到很好」，代价是「每帧都是素材」。和「输入文字、自动演完一部戏」的目标方向相反。
- 口型靠响度包络的低谷估算音节交界，再混合拼音口型，不是音素对齐。

### 值得保留
- **以音轨为主时钟**：先有声音，再按声音时间排动作，而不是用估时去猜 TTS。
- **离线 TTS + 分句边界 + 响度包络** 的生产管线（sherpa-onnx，不需要 key，可复现）。
- **acting 表的字段**：`reactionAt`、`look`、`replyLook` 把「听者何时反应、何时看对方、回话前何时抬眼」做成了数据，这是表演连续性的关键参数。
- 结论本身：如果追求的是漫剧外观，3D 程序化建模赢不了。3D 演员应该用现成的高质量模型（VRM 等），不要自己雕。

---

## 11. ryotei-dori（料亭通り）

### 思路
- 从一个日语学习世界里拆出来的可走场景：纯前端 three.js，不需要构建。九宫格街区，148 户大正风町家，有灯笼串、落樱、薄雾、远景，玩家走近招牌按 E 读日语。
- **角色有三类**：
  1. **玩家与路人**（`avatar.js`）：程序化身体。脸是 canvas 画在贴图上的，有 anime 和 screen 两种画法，表情、眨眼、嘴都靠重画贴图。另有 dance/cheer/heart 等 emote。
  2. **室内 VRM 角色**（`room_maria.js`）：加载 VRoid 模型后，**用解析式两骨 IK 在 normalized 骨骼上算出正坐（seiza）或侧坐姿势**：给出大腿和小腿方向、手放在大腿 60% 处的目标点、手指沿腿的方向，再算出手掌的翻转。挥手姿势也是先用 IK 算好、缓存成四元数，播放时插值。
  3. **路人**：在 `gNodes` 路网的节点间随机走，带停顿。
- **性能**：室内角色只在离玩家最近的十几户里实际加载（动态分配、动态 `import`）；静态几何合并；镜面反射只在近距离开启。
- `npc.js` 和 `dialogue.js` 从原项目带过来，独立版没用到。但里面有一个 **`Director`**：
  - 从 `SCENES` 里挑一个参与者都空闲的小场景；
  - `gather` 阶段：参与者走到兴趣点周围，围成圈，面向圆心；
  - `talk` 阶段：逐句 `say`，等 TTS 说完；
  - `linger` 阶段：收尾；
  - 另有冷却时间、`recap`（事后能复述刚才聊了什么），以及定时的「月见」大事件。

### 做到哪
- 场景完整可逛，iPad 可用，有图鉴、相册、换装。和演戏的关系只在 NPC 和场景层面。

### 问题和缺点（相对本项目目标）
- 没有表演：VRM 角色基本是静态坐姿加挥手，路人只有步行循环。
- `Director` 的对话是「凑齐 → 轮流说 → 散开」，说话时没有动作和表情设计。
- 内容方向（服装、泳装变体）对演戏没有帮助。

### 对 3D 角色和场景的启发
- **VRM 的姿势应该由「目标点 + IK」生成，不要手写欧拉角**。`room_maria.js` 用几十行解析 IK 就让 VRoid 模型自然地坐下、手放在腿上。这比 c-c-13 手调欧拉角快照更稳，也更容易扩展到「手去够道具」「扶栏杆」。
- **gather → talk → linger 就是最小的舞台调度**：开口之前先让人走到位、围好、面向彼此。c-c-5/6/7 都缺这一步。
- **按距离动态分配昂贵角色（VRM）+ 静态合并**：多人同台时的预算管理方法。
- canvas 贴图脸：一种便宜、可读性高的 3D 表情方案（适合远景和群演）。
- 场景本身说明：用程序化方式拼出一个有氛围的可走 3D 环境是可行的，演员可以放进一个「地方」，而不是黑色舞台。

---

## 12. duanju-11-20-1-gwen

### 思路
- 2D 网页演员小样：一个角色、一张背景、两段台词（Take A、Take B），各约 6.2 秒。
- **演员、动作、场景分离**：
  - `assets/gwen/atlas.png`：透明部件图集（生成一次）；
  - `rig.json`：每个部件在图集里的窗口、锚点、关节坐标；
  - `actor-rig.js`：SVG 组装，头绕颈转，双马尾跟着头摆，上臂绕肩、前臂绕肘转，剪刀绑在前臂的握持点上，腕部反向补偿让剪刀保持竖直；
  - `takes.json`：台词、音轨、拼音、说话区间、动作编排；
  - `actor-motion.js`：动作的采样函数；
  - `actor-lab.js`：调度和控制台。
- **时间线 schema**（这是重点）：
  ```json
  "actions": [
    {"type": "raise", "start": 0.25, "hold": 4.15, "end": 5.9, "amount": 1},
    {"type": "tilt",  "start": 2.45, "hold": 4.3,  "end": 5.8, "amount": -5},
    {"type": "blink", "start": 0.7}
  ]
  ```
  `gestureAt(time, action)` 是 smoothstep 上升 → 保持 → smoothstep 下降，上升时间取 `min(0.85, (hold - start) × 0.6)`。`samplePose(take, time, envelope)` 把多条动作合成一个**扁平的姿态参数字典** `{head, raise, blink, breath, hair, open, round, wide}`：同类动作取最大值（raise、blink）或相加（tilt）。
- **时钟**是 `audio.currentTime`，暂停和跳转都能重建同一姿态。手动点按的动作走**自己的短时间轴**，叠加在自动演出之上，结束后自动删除。
- 口型：25 ms 响度包络 × 拼音节奏，声母 b/p/m 封唇，u/o 圆唇，i/e 展唇。
- 有测试：`tests/actor-motion.test.mjs`、`tests/timeline.test.mjs`。能导出单文件 HTML。
- `story.json`（`comic.html` 的分镜初版）：`shots[{start, end, name, description}]` 和 `lines[{start, end, actor, text, spoken}]` 两条平行轨。

### 做到哪
- 两段台词能稳定演出，能叠加手动动作，有关节检查、部件展开、减少动态效果的无障碍模式。

### 问题和缺点
- 只有 4 种动作、一个角色、2D，所有时间都是手写的。
- 分镜轨和台词轨是平行的数组，但演员动作只存在于 take 内部，没有统一到「一部戏」的层面。
- 宣传上兼容 GitHub Pages。本实验室不做公开部署。

### 值得保留
- **动作片段 = `{type, start, hold, end, amount}` 包络，姿态 = 按时间采样并合成的扁平参数字典**。这是最小、最清楚的「演员状态时间线」模型，可以直接推广到 3D（参数换成骨骼、AU、注视目标）。
- **合成规则显式化**：哪些通道取最大值，哪些相加。
- **自动轨 + 手动覆盖层**（导演实时干预可以借用这个结构）。
- 音频主时钟、纯函数采样、有测试。

---

## 跨项目的共同问题

### 1. AI 从未进入运行时，「文字 → 表演」的落差一直由人工或正则填平
- c-c-5、c-c-6、c-c-7 有 AI 解析器接口，没有一次真实调用。「一句话开演」都是三拍、五拍的本地模板，同一句话每次演得一样。
- c-c-12、c-c-14 的表现力依赖人写的密集标签（`[gesture:reach juliet]`、`*重音*`、`{sorrow .6 + tenderness .4}`）。
- 结果是：**剧本、分镜、角色这一步（AI 扩展）和标注这一步（导演意图 → 演员指令）都没被验证过**。整条链路缺了一环，而且恰好是最关键的一环。

### 2. 三条路线各做一段，没有接上
| 路线 | 项目 | 强项 | 缺 |
|---|---|---|---|
| 剧场管线 | 5 / 6 / 7 | 能吃文本、能流式、能导演、能演完 | 演员是积木，动作僵 |
| 表演引擎 | 12 / 14（13 / 15 / gwen） | 脸、口型、手势相位、倾听 | 不会走位、最多两人、只演一段 |
| 世界和时钟 | 8 / 9 / 11 / ryotei | 绝对时钟、人群、LOD、可走场景 | 内容是写死的循环 |

「把一部戏演完」需要三者叠加：剧场管线的流式和调度，表演引擎的拍内细节，世界时钟的确定性和空间。

### 3. 中间表示的粒度不对：要么太粗，要么太细，中间缺一层
- **太粗**：c-c-5/6/7/13 是「每拍一个 emotion 枚举 + 一个 gesture 枚举 + 一个 move」。拍内没有时间结构，表现力上限很低。
- **太细**：c-c-12 的行内标签直接写到「哪个字上伸手」，表现力好，但只有专业导演能写，LLM 也难以稳定产出。
- **缺的一层是「每个角色随时间连续变化的状态轨」**：位置和朝向、身体姿态（站、坐、跪）、手持道具、基线情绪、注意力对象、与他人的距离关系。现有项目都把状态当成每拍覆盖的瞬时值，所以：
  - 听者定格在上一个手势（c-c-5 的 R2、R3 两轮都记录了）；
  - `kneel` 要靠特例 `kneelState` 维持（c-c-6）；
  - `place()` 是瞬移（c-c-13）；
  - 换拍时姿势会跳。

  **状态不连续的根源在数据模型，不在动画插值。**

### 4. 时间模型混乱：由 TTS 回调推动 vs 由时钟采样
- c-c-5/6/7/12/13 用「`await` TTS 回调 + 计时器兜底」推进。不能跳转，不能复现。c-c-7 的竞态 bug（调速和换结局）、c-c-5 的 20 秒超时误杀、c-c-12 里 `setTimeout` 不受暂停控制，都出自这里。
- c-c-8/9/11/14/15/gwen 用「时间 → 状态」的纯函数，确定、可跳转、可测试、可同步。但它们的内容都是预先写好或编译好的。
- 两者从来没有结合过。正确的形态应该是：**流式地把剧本编译、追加进一条时间线，播放器只按时钟采样**。实时导演就是往时间线未来的部分插入或替换片段。

### 5. 串行、单线程的表演
- 几乎所有调度都是「一次一个说话者，一个动作做完再做下一个」。c-c-5 是先走完再开口；c-c-12 的 ScenePlayer 是一句等一句。
- 真实表演里大量是**并行**的：边走边说；说话者说到一半，听者已经开始反应；两个人同时动；有人在背景里做自己的事。只有 c-c-6 的 `anticipate()`（提前起步、提前转身）和 c-c-7 的「听者晚 0.27 s」触碰到了这一点。
- 听者反应大多靠随机数（c-c-6 的 fidget、c-c-12 的 `rand() < 0.5` 点头），不是被剧情驱动的，也无法复现。

### 6. 动作库全靠手写欧拉角，所以僵
- c-c-5/6/7/8/9 是几何体关节，加手写的 `POSES` 表或 `GEST` 函数。c-c-13 是手调的 VRM 欧拉角快照。c-c-12/14 稍好（有方向向量、IK、相位包络），但仍是程序化的。
- 没有一个项目用过**动作捕捉或动画片段**（c-c-5 有 `retarget.js`，写了 Mixamo 骨骼名映射，但没有接入真实片段）。也没有用 IK 把动作「锚到目标上」（ryotei 的坐姿除外）。
- 程序化动作适合做**叠加层**（呼吸、重心转移、注视、强调），不适合做**基础动作**（走、坐、转身、拥抱）。基础动作全程程序化，就是动作僵的主要来源。

### 7. 外观和表现力此消彼长，没有找到兼得的组合
- 程序化的脸（c-c-12/14）：AU 级可控，表现力最强，但难看。c-c-14 三轮都在修脸。
- VRM（c-c-13、ryotei）：好看，但只用了 5 个表情预设和静态姿势，表现力最弱。
- 2D 插画（c-c-15、gwen）：最好看，但每个新表情或新角度都要新素材，不能泛化，也不是 3D。
- **没人试过「VRM 外观 + c-c-12 式表演引擎」**：把 `ActorPose` 映射到 VRM 骨骼、blendshape 和 lookAt 上。VRM 自带 ARKit 风格或预设表情，可以作为 AU 的近似目标。

### 8. 空间和调度最薄弱
- marks 只有 7 个（c-c-5），或者只有一维的 x（c-c-7），或者固定站位（c-c-12/13/14/15）。
- 没有寻路（c-c-6 只做推开，会穿过柜台）。没有道具交互（拿、递、坐下）。没有从剧本推断舞台地理（门在哪、窗在哪、谁该站在哪）。
- 「谁对谁说」在 c-c-5 是正则（台词里出现了名字）。c-c-12 需要手写 `→`。

### 9. 规模被锁死在两人
- c-c-14 `compileScene` 里硬编码「最多两位演员」，c-c-13 只有 `heroine/hero` 槽位，c-c-15 是固定的男女主，c-c-7 只有两个演员位，c-c-12 的 Performer 内置了 `partner` 概念。
- 一部戏通常有三人以上同台、群演和进出场，现有表演引擎都没有经过检验。

### 10. 声音层不可靠
- 浏览器 `speechSynthesis` 的音色、时长、边界事件因机器而异，无头环境里常常没有声音（多个项目在 SwiftShader 下只能用估时）。
- 只有 c-c-15 和 gwen 用了离线 TTS 加响度包络，效果和可复现性都明显更好。

### 11. 评估方式只有截图，没有「演完」和「连续性」的指标
- 各项目用 Playwright + SwiftShader 截图，加上 fps 和首拍延迟。
- 没有指标衡量：一场戏是否完整演完？每个角色的状态是否连续（例如位置有没有跳变、听者有没有冻结）？台词和动作是否对齐？所以同样的问题（听者冻结、手臂半抬）在多轮自评里反复出现。

### 12. 每个项目从零开始，重复踩同样的坑
- c-c-9 明确「不从此前的仓库开始」；c-c-12 和 c-c-14 是同一题目的两次独立实现；c-c-13 和 c-c-15 也是。
- 好的部件（c-c-6 的调度、c-c-12 的引擎、c-c-14 的时间线、gwen 的 schema）互相之间没有复用。

---

## 值得带到下一步的能力

按目标链路分层列出，标明来源。

### A. 剧本层（AI 扩展的输出目标）
- **Performance JSON v1 的字段和不抛异常的 normalizer**（c-c-5）：characters、marks、scenes、beats。作为 LLM 输出的外层结构。
- **NDJSON 流式事件 + 增量解析 `ndjson()`**（c-c-5、c-c-6）：让 LLM 一行一拍地吐，第一拍到了就开始编译和演出。
- **现成的 prompt 约束文本**（c-c-5 `tools/prompt-performance.md`、c-c-6 `parsers/ai.js` 的 SYSTEM）。
- **`.acts` 的情绪混合、`→ 对象`、行内标签语法**（c-c-12）：作为「AI 导演标注」这一层的目标格式。不要求人写，让第二个 LLM 步骤或规则来补。
- `ending` 标记、`toward/away:NAME` 相对走位、`with`、`everyone`（c-c-6）。

### B. 演员状态 / 时间线层（核心）
- **「先编译，再按时间采样」的纯函数时间线**（c-c-14 的 `compileScene/sampleScene`、gwen 的 `samplePose`、c-c-9 的 `Score`、c-c-8 的 `phaseOf`）。确定、可跳转、可测试、可同步（c-c-11 已证明）。
- **动作片段包络 `{type, start, hold, end, amount}` + 显式的合成规则（取最大值或相加）**（gwen）。
- **手势相位「准备 → 发力 → 保持 → 回收」+ 发力对齐重音音节**（c-c-12 的 `scheduleGestures`），以及 c-c-7 的「准备 → 重音 → 回落」最小语法。
- **事件驱动的倾听模型**（c-c-12 `hear()`）+ **反应时间做成数据**（c-c-15 的 `reactionAt / look / replyLook`、c-c-7 的听者晚 0.27 s）。随机数要换成按种子确定的取值（参考 c-c-9 `resolveLines` 按循环序号选取）。
- **导演修饰层**（c-c-6 的 style state，出队时叠加）+ **手动覆盖层**（gwen 的 manual 短时间轴）：实时导演不修改原剧本，而是往时间线上叠加修饰。
- **预备和重叠**（c-c-6 的 `anticipate`：提前转身、提前起步；`idleBusiness`：等待时不冷场）。
- **ryotei 的 gather → talk → linger**：开口前先到位。
- 需要**新增**的：每个角色的连续状态轨（位置和朝向、姿态、持有物、基线情绪、注意力），跨拍保持，由片段修改而不是被覆盖。

### C. 演员表现层（3D）
- **`ActorPose`（`FacePose` + `BodyPose`）作为与 rig 无关的输出接口**（c-c-12），加上 **`Drive` 小结构**（c-c-9）和 **`ActorStyle` 可换身体**（c-c-5）。
- **行编译器**：文本 → 音节、视素、重音、字时间，带中文拼音和协同发音（c-c-12）；**onset / vowel / coda 口型插值**（c-c-14）。
- **FACS AU 面部 + 注视控制器**（c-c-12），**多通道表情配方**（c-c-13）作为默认值。
- **VRM 加载、材质美化、授权核对**（c-c-13）+ **用 IK 生成 VRM 姿势**（ryotei `room_maria.js`）。下一步应该试「VRM 外观 + ActorPose 驱动」。
- 程序化动作降为**叠加层**（呼吸、重心、注视、强调）。基础动作（走、坐、转身）改用动画片段加 IK 锚定（c-c-5 的 `retarget.js` 可以作为起点）。

### D. 镜头、声音与运行
- **镜头语法**：wide / two / medium / close / ots，由表演事件驱动切换（c-c-12 `CameraDirector`），加上漫剧取景规则（c-c-13 `Shots.ts`）。实时取景用 c-c-6 的 `frameShot`。
- **音轨主时钟 + 离线 TTS（sherpa-onnx）+ 分句边界和响度包络**（c-c-15、gwen）。浏览器 TTS 只作为可选层，无声时用估时兜底（c-c-6 的 `wordClock`）。
- **按距离分配昂贵角色 + LOD + 静态合并**（ryotei、c-c-9）。
- **调试和质检**：`getState()` 全量快照、逐帧步进（c-c-14）、`?diag=1`（c-c-9）、DOM-free 编译器加单元测试（c-c-14、gwen）。
- `generation` 计数作废旧任务（c-c-5）。

### 一句话结论
现有 12 个项目分别证明了：**能流式地演完一出戏**（c-c-6）、**能让一句台词演得像样**（c-c-12/14）、**能让演出变成时钟的纯函数**（c-c-9/14/gwen）、**能让 3D 角色好看**（c-c-13）。还没有项目证明的是：**AI 能把一段文字稳定地扩成可编译的表演数据**，以及**一个带连续状态轨的时间线能把三人以上、有走位的整场戏连贯地演下来**。下一步的方向和实验应该围绕这两件事展开。
