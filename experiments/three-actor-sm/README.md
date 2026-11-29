# three-actor-sm（E4）

three.js 胶囊演员，把 `track-compiler` 编译出的《末班车》演完。播放器每帧只调用 `sample(l3, t)`，演员本身**不保存任何跨帧状态**，所以可以任意拖动、逐帧步进。

- `actor.js`：分层状态机（Locomotion 步态 → Posture 站/坐混合 → Upper body 手势 + 两骨 IK → Gaze/Head → Face → Speech → Idle 呼吸/眨眼）
- `main.js`：布景（来自 L1 的锚点和障碍）、道具挂手、导演镜头 / 自由视角 / 俯视、HUD

## 运行

需要联网加载 three.js（unpkg CDN，importmap）。在**仓库根**起静态服务器（页面要引用 `../track-compiler/`）：

```bash
python3 -m http.server 8765
# http://localhost:8765/experiments/three-actor-sm/index.html
# 固定某一帧：#t=16.43&cam=orbit&l2=rules
```

空格播放/暂停；⏮⏭ 逐帧。`document.title` 里输出 `{t, handover, beat}`，方便无头浏览器取指标：

```bash
google-chrome --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader \
  --virtual-time-budget=6000 --dump-dom "http://localhost:8765/experiments/three-actor-sm/index.html#t=16.43" | grep -o '<title>[^<]*'
```
