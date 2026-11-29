// 采样器：sample(l3, t) → 每个演员在 t 时刻的完整状态 + 镜头。纯函数，可任意跳转。
// 渲染层（three.js / 其他）只认这个输出。
import { K } from './compile.js';
import { pointAt, dirAt, yawOf, angDiff, sub, dist } from './space.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, s) => a + (b - a) * s;

export function sample(l3, t) {
  const out = { t, beat: null, actors: {}, props: {}, camera: null };
  out.beat = l3.beats.find((b) => t >= b.t0 && t < b.t1) || (t >= l3.duration - 1.5 ? { id: 'end' } : null);

  // 第一遍：位置、朝向、姿态（注视需要别人的位置）
  for (const [id, tr] of Object.entries(l3.actors)) {
    const root = sampleRoot(tr.root, t);
    const posture = samplePosture(tr.posture, t);
    out.actors[id] = {
      id,
      visible: tr.onstage.some((iv) => t >= iv.t0 && (iv.t1 === null || t <= iv.t1)),
      pos: root.pos, moving: root.moving, speed: root.speed, gaitPhase: root.gaitPhase,
      yaw: sampleYaw(tr, t),
      posture,
      headY: lerp(1.6, 1.18, posture.sitAmount),
    };
  }
  // 第二遍：注视、情绪、动作片段、口型、手持
  for (const [id, tr] of Object.entries(l3.actors)) {
    const a = out.actors[id];
    a.gaze = sampleGaze(l3, tr.attention, t, a, out.actors);
    a.emotion = sampleEmotion(tr.emotion, t);
    a.clips = tr.clips.map((c) => ({ type: c.type, w: envelope(c, t), target: c.target, prop: c.prop })).filter((c) => c.w > 0);
    const sp = tr.speech.find((s) => t >= s.t0 && t <= s.t1);
    a.speaking = !!sp;
    a.line = sp ? sp.text : null;
    a.mouth = sp ? mouthAt(sp, t) : 0;
  }
  for (const [pid, track] of Object.entries(l3.props)) {
    const cur = track.filter((x) => x.t <= t).pop() || track[0];
    out.props[pid] = { holder: cur.holder, at: cur.at };
    for (const a of Object.values(out.actors)) if (a.id === cur.holder) (a.holding ||= []).push(pid);
  }
  out.camera = sampleCamera(l3, t, out.actors);
  return out;
}

// ---------- root：梯形速度剖面，起止速度为 0，位置连续 ----------
function sampleRoot(root, t) {
  let pos = root.start, moving = false, speed = 0, gaitPhase = 0, traveled = 0;
  for (const m of root.moves) {
    if (t < m.t0) break;
    if (m.teleport) { pos = m.path[m.path.length - 1]; continue; }
    if (t >= m.t1) { pos = m.path[m.path.length - 1]; traveled += m.L; continue; }
    const s = trapezoid(m.L, m.t1 - m.t0, t - m.t0);
    pos = pointAt(m.path, s.s);
    moving = true; speed = s.v;
    traveled += s.s;
    break;
  }
  gaitPhase = (traveled / 0.7) % 1; // 步幅 0.7m：一个循环 = 两步
  return { pos: [pos[0], pos[1]], moving, speed, gaitPhase };
}

function trapezoid(L, T, t) {
  const a = Math.min(K.accel, T / 2);
  const v = L / (T - a);
  if (t < a) return { s: 0.5 * v * t * t / a, v: v * t / a };
  if (t < T - a) return { s: v * (t - a / 2), v };
  const r = T - t;
  return { s: L - 0.5 * v * r * r / a, v: v * r / a };
}

function sampleYaw(tr, t) {
  let yaw = tr.yaw.start;
  for (const s of tr.yaw.segs) {
    if (t < s.t0) break;
    if (s.kind === 'turn') {
      if (t >= s.t1) { yaw = s.to; continue; }
      return lerp(s.from, s.to, smooth((t - s.t0) / (s.t1 - s.t0)));
    }
    const m = tr.root.moves[s.move];
    if (t >= s.t1) { yaw = yawOf(dirAt(m.path, m.L)); continue; }
    const st = trapezoid(m.L, m.t1 - m.t0, t - m.t0);
    return yawOf(dirAt(m.path, st.s));
  }
  return yaw;
}

function samplePosture(track, t) {
  let i = 0;
  while (i + 1 < track.length && track[i + 1].t0 <= t) i++;
  const cur = track[i], prev = track[i - 1];
  const blend = cur.trans ? smooth((t - cur.t0) / cur.trans) : 1;
  const from = prev ? prev.state : cur.state;
  const sitAmount = cur.state === 'sit' ? (from === 'sit' ? 1 : blend) : (from === 'sit' ? 1 - blend : 0);
  return { state: cur.state, from, blend, sitAmount, seat: cur.seat || null };
}

// ---------- 注视：目标在 t 时刻的位置；切换目标时 0.25s 内从旧方向转到新方向 ----------
function targetPoint3(l3, target, a, actors) {
  if (actors[target]) { const o = actors[target]; return [o.pos[0], o.headY, o.pos[1]]; }
  const an = l3.set.anchors[target];
  if (an) return [an.pos[0], an.kind === 'lookat' ? 1.6 : 0.9, an.pos[1]];
  const f = [Math.sin(a.yaw), Math.cos(a.yaw)];
  if (target === 'down') return [a.pos[0] + f[0] * 1.2, 0, a.pos[1] + f[1] * 1.2];
  if (target === 'far') return [a.pos[0] + f[0] * 10, 1.6, a.pos[1] + f[1] * 10];
  return [a.pos[0] * 0.3, 1.5, 8]; // audience
}

function sampleGaze(l3, att, t, a, actors) {
  let cur = null, prev = null;
  for (const k of att) { if (k.t > t) break; prev = cur; cur = k; }
  if (!cur) return { target: null, point: targetPoint3(l3, 'audience', a, actors) };
  const p1 = targetPoint3(l3, cur.target, a, actors);
  const s = prev ? smooth((t - cur.t) / 0.25) : 1;
  if (s >= 1) return { target: cur.target, point: p1 };
  const p0 = targetPoint3(l3, prev.target, a, actors);
  // 在方向空间插值（以头为原点），避免穿过身体
  const eye = [a.pos[0], a.headY, a.pos[1]];
  const d0 = sub3(p0, eye), d1 = sub3(p1, eye);
  const y0 = Math.atan2(d0[0], d0[2]), y1 = Math.atan2(d1[0], d1[2]);
  const pt0 = Math.atan2(d0[1], Math.hypot(d0[0], d0[2])), pt1 = Math.atan2(d1[1], Math.hypot(d1[0], d1[2]));
  const y = y0 + angDiff(y0, y1) * s, pt = lerp(pt0, pt1, s);
  const r = 3;
  return { target: cur.target, point: [eye[0] + Math.sin(y) * Math.cos(pt) * r, eye[1] + Math.sin(pt) * r, eye[2] + Math.cos(y) * Math.cos(pt) * r] };
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function sampleEmotion(track, t) {
  let i = 0;
  while (i + 1 < track.length && track[i + 1].t0 <= t) i++;
  const cur = track[i], prev = track[i - 1];
  if (!prev || t >= cur.t1) return { ...cur.mix };
  const s = smooth((t - cur.t0) / (cur.t1 - cur.t0));
  return Object.fromEntries(Object.keys(cur.mix).map((k) => [k, lerp(prev.mix[k], cur.mix[k], s)]));
}

export function envelope(c, t) {
  if (t <= c.start || t >= c.end) return 0;
  if (t < c.peak) return c.amount * smooth((t - c.start) / (c.peak - c.start));
  if (t <= c.hold) return c.amount;
  return c.amount * (1 - smooth((t - c.hold) / (c.end - c.hold)));
}

function mouthAt(sp, t) {
  const ch = sp.chars.find((c) => t >= c.t0 && t < c.t1);
  if (!ch || !ch.voiced) return 0;
  const ph = (t - ch.t0) / (ch.t1 - ch.t0);
  return Math.sin(Math.PI * ph) * 0.85;
}

// ---------- 镜头：镜头轨只写意图和主体，机位按主体当前位置算 ----------
function sampleCamera(l3, t, actors) {
  const c = l3.camera.find((x) => t >= x.t0 && t < x.t1) || (t < (l3.camera[0]?.t0 ?? 0) ? l3.camera[0] : l3.camera[l3.camera.length - 1]);
  if (!c || c.shot === 'wide') return { shot: 'wide', pos: [0, 3.2, 10.5], target: [0, 1, -0.3], fov: 45, cut: c ? c.t0 : 0 };
  const subs = c.subjects.map((id) => actors[id]).filter((a) => a && a.visible);
  if (!subs.length) return { shot: 'wide', pos: [0, 3.2, 10.5], target: [0, 1, -0.3], fov: 45, cut: c.t0 };
  const cx = subs.reduce((s, a) => s + a.pos[0], 0) / subs.length;
  const cz = subs.reduce((s, a) => s + a.pos[1], 0) / subs.length;
  const cy = subs.reduce((s, a) => s + a.headY, 0) / subs.length - 0.15;
  let spread = 0;
  for (const a of subs) for (const b of subs) spread = Math.max(spread, dist(a.pos, b.pos));
  const fav = actors[c.favor];
  const bias = fav && subs.length > 1 ? (fav.pos[0] - cx) * -0.35 : 0; // 机位偏向被偏爱者的对侧 → 看到他的脸
  const d = (c.shot === 'single' ? 2.4 : 3.4) + spread * 0.9;
  return { shot: c.shot, pos: [cx + bias, cy + 0.15, cz + d], target: [cx, cy, cz], fov: 40, cut: c.t0 };
}
