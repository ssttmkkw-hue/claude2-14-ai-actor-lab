// 连续性 / 「演完」检查：对 L3 按固定帧率采样，输出违规列表（E6 的最小版）。
import { sample } from './sample.js';
import { angDiff, dist } from './space.js';

export const LIMITS = {
  jump: 0.06,        // m / 帧（30fps 下 ≈ 1.8 m/s 上限）
  yawJump: 0.35,     // rad / 帧（≈ 20°）
  collide: 0.45,     // m，两个可见演员的最小距离
  freeze: 6,         // s，可见演员所有通道都不变
};

export function check(l3, { fps = 30 } = {}) {
  const v = [];
  const add = (kind, actor, t, detail) => v.push({ kind, actor, t: +t.toFixed(3), beat: beatAt(l3, t), detail });

  // 结构：每拍都有区间且首尾相接
  l3.beats.forEach((b, i) => {
    if (!(b.t0 <= b.lineT0 && b.lineT0 <= b.lineT1 && b.lineT1 <= b.t1)) add('incomplete', b.who, b.t0, `拍 ${b.id} 时间区间不合法`);
    if (i && Math.abs(l3.beats[i - 1].t1 - b.t0) > 1e-6) add('incomplete', b.who, b.t0, `拍 ${b.id} 与上一拍不衔接`);
  });
  const last = l3.beats[l3.beats.length - 1];
  if (!last || l3.duration < last.t1) add('incomplete', null, 0, '没有结束态');

  const dt = 1 / fps;
  let prev = null;
  const still = {}; // actor → { since, sig }
  for (let f = 0; f * dt <= l3.duration; f++) {
    const t = f * dt;
    const s = sample(l3, t);
    const vis = Object.values(s.actors).filter((a) => a.visible);
    for (const a of Object.values(s.actors)) {
      const p = prev?.actors[a.id];
      if (p && p.visible && a.visible) {
        const d = dist(p.pos, a.pos);
        if (d > LIMITS.jump) add('jump', a.id, t, `位置跳变 ${d.toFixed(3)}m`);
        const dy = Math.abs(angDiff(p.yaw, a.yaw));
        if (dy > LIMITS.yawJump) add('yawJump', a.id, t, `朝向跳变 ${(dy * 57.3).toFixed(0)}°`);
      }
      if (a.moving && a.posture.sitAmount > 0.01) add('walkWhileSeated', a.id, t, '坐着/起身未完成却在移动');
      if (a.speaking && !a.visible) add('offstageSpeaking', a.id, t, '不在台上却在说话');
      // 冻结：位置、朝向、注视点、片段、口型、情绪的签名
      if (a.visible) {
        const sig = [a.pos[0], a.pos[1], a.yaw, ...a.gaze.point, a.mouth, a.posture.sitAmount,
          ...a.clips.map((c) => c.w), ...Object.values(a.emotion)].map((x) => x.toFixed(3)).join(',');
        const st = still[a.id];
        if (!st || st.sig !== sig) still[a.id] = { since: t, sig, reported: false };
        else if (!st.reported && t - st.since > LIMITS.freeze) { add('freeze', a.id, st.since, `${LIMITS.freeze}s 以上完全不动`); st.reported = true; }
      } else delete still[a.id];
    }
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
      const d = dist(vis[i].pos, vis[j].pos);
      if (d < LIMITS.collide) add('collide', `${vis[i].id}+${vis[j].id}`, t, `距离 ${d.toFixed(2)}m`);
    }
    for (const [pid, p] of Object.entries(s.props)) {
      if (p.holder && !s.actors[p.holder]) add('prop', null, t, `${pid} 的持有者不存在`);
      if (!p.holder && !p.at) add('prop', null, t, `${pid} 既没人拿也不在任何位置`);
    }
    prev = s;
  }
  return { ok: v.length === 0, violations: v, summary: summarize(v) };
}

const beatAt = (l3, t) => (l3.beats.find((b) => t >= b.t0 && t < b.t1) || {}).id || null;

// 把连续帧的同类违规合并成区间
function summarize(v) {
  const groups = [];
  for (const x of v) {
    const g = groups[groups.length - 1];
    if (g && g.kind === x.kind && g.actor === x.actor && x.t - g.t1 < 0.1) { g.t1 = x.t; g.n++; }
    else groups.push({ kind: x.kind, actor: x.actor, beat: x.beat, t0: x.t, t1: x.t, n: 1, detail: x.detail });
  }
  return groups;
}
