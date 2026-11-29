// 胶囊演员：分层状态机，每帧只吃一份 ActorState（来自 sample(t)），不保存任何跨帧状态。
// 层：Locomotion（步态）→ Posture（站/坐混合）→ Upper body（手势 + 两骨 IK）→ Gaze/Head → Face → Speech → Idle overlay
import * as THREE from 'three';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lerp = (a, b, s) => a + (b - a) * s;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const L_THIGH = 0.47, L_SHIN = 0.46, L_UPPER = 0.3, L_FORE = 0.28;

// 两骨解析 IK：给定根、目标、两段长度、极向量 → 中间关节与末端（末端够不到就停在最远处）
export function ik2(root, target, l1, l2, pole) {
  const d = target.clone().sub(root);
  const dist = clamp(d.length(), 1e-4, l1 + l2 - 1e-4);
  const dir = d.normalize();
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const bend = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
  const mid = root.clone().addScaledVector(dir, a).addScaledVector(bend, h);
  const end = root.clone().addScaledVector(dir, dist);
  return { mid, end };
}

function hash01(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }

export class CapsuleActor {
  constructor(id, color) {
    this.id = id;
    this.seed = hash01(id);
    this.group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe8c9a8, roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x222222 });
    this.mats = { mat, skin, dark };
    const limb = (r, m = mat) => { const g = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 10), m); g.castShadow = true; this.group.add(g); return g; };
    const ball = (r, m = mat) => { const g = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), m); g.castShadow = true; this.group.add(g); return g; };

    this.torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.32, 6, 12), mat); this.torso.castShadow = true; this.group.add(this.torso);
    this.pelvis = ball(0.15);
    this.bones = { thighL: limb(0.065), shinL: limb(0.05), thighR: limb(0.065), shinR: limb(0.05), upperL: limb(0.045), foreL: limb(0.038), upperR: limb(0.045), foreR: limb(0.038), neck: limb(0.04, skin) };
    this.joints = { footL: ball(0.06, dark), footR: ball(0.06, dark), handL: ball(0.045, skin), handR: ball(0.045, skin) };
    // 头：独立 group，方便注视旋转
    this.head = new THREE.Group(); this.group.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), skin); skull.castShadow = true; this.head.add(skull);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.135, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.45), mat); hair.rotation.x = -0.35; this.head.add(hair);
    this.eyes = [-1, 1].map((s) => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), dark); e.position.set(0.045 * s, 0.02, 0.118); this.head.add(e); return e; });
    this.brows = [-1, 1].map((s) => { const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.01, 0.01), dark); b.position.set(0.045 * s, 0.06, 0.12); this.head.add(b); return b; });
    this.mouth = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.01), new THREE.MeshStandardMaterial({ color: 0x6a2b2b })); this.mouth.position.set(0, -0.055, 0.118); this.head.add(this.mouth);
    this.hands = { L: V(), R: V() }; // 世界坐标，供道具和指标使用
  }

  // s: sample(t).actors[id]；t: 时间（只用于呼吸/眨眼这类常驻程序化叠加，也是纯函数）
  update(s, t, ctx) {
    const g = this.group;
    g.visible = s.visible;
    if (!s.visible) return;
    const yaw = s.yaw;
    const toLocal = (wx, wy, wz) => { const dx = wx - s.pos[0], dz = wz - s.pos[1]; const c = Math.cos(-yaw), si = Math.sin(-yaw); return V(dx * c + dz * si, wy, -dx * si + dz * c); };
    const toWorld = (v) => { const c = Math.cos(yaw), si = Math.sin(yaw); return V(s.pos[0] + v.x * c + v.z * si, v.y, s.pos[1] - v.x * si + v.z * c); };
    const clipW = (type) => s.clips.filter((c) => c.type === type).reduce((m, c) => Math.max(m, c.w), 0);
    const emo = s.emotion;
    const sit = s.posture.sitAmount;

    // ---- Locomotion：步态相位来自采样器（按行进距离），这里只把它变成脚的位置 ----
    const speedK = clamp(s.speed / 1.25, 0, 1);
    const ph = s.gaitPhase * Math.PI * 2;
    const breath = Math.sin(t * 1.6 + this.seed * 10) * 0.008;
    const shift = clipW('shift');

    // ---- Posture：站 ↔ 坐 的骨盆位置混合（坐位来自 seat 锚点） ----
    let seatL = V(0, 0.99, 0);
    if (s.posture.seat) { const sp = s.posture.seat; seatL = toLocal(sp.pos[0], sp.h + 0.1, sp.pos[1]); seatL.z += 0.08; }
    const pelvis = V(lerp(0 + Math.sin(t * 0.7 + this.seed * 7) * 0.012 + shift * 0.05, seatL.x, sit),
      lerp(0.99 + Math.abs(Math.sin(ph * 2)) * 0.03 * speedK, seatL.y, sit),
      lerp(0, seatL.z, sit));
    const lean = (emo.sorrow || 0) * 0.18 - (emo.anger || 0) * 0.05 + sit * -0.08 + speedK * 0.06;
    const chest = pelvis.clone().add(V(shift * -0.03, 0.48 + breath, Math.sin(lean) * 0.48));

    // 腿：站立脚位 + 步态；坐姿脚位在膝前；膝盖极向量朝前
    const legs = {};
    for (const [side, sx, off] of [['L', 1, 0], ['R', -1, Math.PI]]) {
      const hip = pelvis.clone().add(V(0.1 * sx, -0.05, 0));
      const standFoot = V(0.11 * sx, 0.06 + Math.max(0, Math.cos(ph + off)) * 0.12 * speedK, Math.sin(ph + off) * 0.28 * speedK);
      const sitFoot = V(0.13 * sx, 0.06, pelvis.z + 0.48);
      const foot = standFoot.lerp(sitFoot, sit);
      const { mid, end } = ik2(hip, foot, L_THIGH, L_SHIN, V(0, 0.2, 1));
      legs[side] = { hip, knee: mid, foot: end };
    }

    // ---- Gaze / Head：注视点转到本地，头转动有限幅，超出部分由躯干分担 ----
    const gp = toLocal(...s.gaze.point);
    const headBase = chest.clone().add(V(0, 0.27, 0));
    const gd = gp.clone().sub(headBase);
    let gyaw = Math.atan2(gd.x, gd.z), gpitch = Math.atan2(gd.y, Math.hypot(gd.x, gd.z));
    const torsoTwist = clamp(gyaw * 0.3, -0.5, 0.5) * (1 - speedK * 0.7);
    const hy = clamp(gyaw - torsoTwist, -1.2, 1.2);
    const hp = clamp(gpitch, -0.7, 0.5) - (emo.sorrow || 0) * 0.15 + clipW('nod') * 0.35 * Math.sin(t * 9) ;
    const roll = clipW('tilt') * 0.28;

    // ---- Upper body：基础手位（垂手 / 摆臂 / 放膝上）+ 手势片段按权重拉向目标 ----
    const shoulders = { L: chest.clone().add(V(0.2, 0.08, 0)), R: chest.clone().add(V(-0.2, 0.08, 0)) };
    const twist = (v) => { const c = Math.cos(torsoTwist), si = Math.sin(torsoTwist); const x = v.x - pelvis.x, z = v.z - pelvis.z; return V(pelvis.x + x * c + z * si, v.y, pelvis.z - x * si + z * c); };
    shoulders.L = twist(shoulders.L); shoulders.R = twist(shoulders.R);
    const hand = {};
    for (const [side, sx, off] of [['L', 1, Math.PI], ['R', -1, 0]]) {
      const standHand = V(0.24 * sx, chest.y - 0.56, -Math.sin(ph + off) * 0.2 * speedK + 0.03);
      const lapHand = V(0.14 * sx, pelvis.y + 0.1, pelvis.z + 0.28);
      hand[side] = standHand.lerp(lapHand, sit);
    }
    const pull = (side, target, w) => { if (w > 0) hand[side].lerp(target, w); };
    const op = clipW('open_palm');
    pull('L', chest.clone().add(V(0.33, -0.18, 0.32)), op);
    pull('R', chest.clone().add(V(-0.33, -0.18, 0.32)), op);
    const bt = clipW('beat');
    pull('R', chest.clone().add(V(-0.22, -0.2 - bt * 0.08, 0.34)), bt);
    const pt = clipW('point');
    if (pt) { const dir = gp.clone().sub(shoulders.R).normalize(); pull('R', shoulders.R.clone().addScaledVector(dir, 0.56), pt); }
    // 递东西：两骨 IK 够到同一个世界坐标点；用哪只手由目标在身体哪一侧决定
    this.reachSide = null;
    for (const c of s.clips) if (c.type === 'reach' && c.target) {
      const tl = toLocal(...c.target);
      const side = tl.x < 0 ? 'R' : 'L';
      this.reachSide = side;
      pull(side, tl, c.w);
    }
    const arms = {};
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const { mid, end } = ik2(shoulders[side], hand[side], L_UPPER, L_FORE, V(sx * 0.8, -0.4, -0.8));
      arms[side] = { shoulder: shoulders[side], elbow: mid, hand: end };
    }

    // ---- 写入网格（本地 → 世界） ----
    const place = (mesh, a, b) => { const A = toWorld(a), B = toWorld(b); mesh.position.copy(A).add(B).multiplyScalar(0.5); mesh.scale.set(1, A.distanceTo(B), 1); mesh.quaternion.setFromUnitVectors(V(0, 1, 0), B.sub(A).normalize()); };
    g.position.set(0, 0, 0);
    const P = toWorld(pelvis), C = toWorld(chest);
    this.pelvis.position.copy(P);
    this.torso.position.copy(P).add(C).multiplyScalar(0.5).add(V(0, 0.06, 0));
    this.torso.quaternion.setFromUnitVectors(V(0, 1, 0), C.clone().sub(P).normalize());
    place(this.bones.thighL, legs.L.hip, legs.L.knee); place(this.bones.shinL, legs.L.knee, legs.L.foot);
    place(this.bones.thighR, legs.R.hip, legs.R.knee); place(this.bones.shinR, legs.R.knee, legs.R.foot);
    this.joints.footL.position.copy(toWorld(legs.L.foot)); this.joints.footR.position.copy(toWorld(legs.R.foot));
    place(this.bones.upperL, arms.L.shoulder, arms.L.elbow); place(this.bones.foreL, arms.L.elbow, arms.L.hand);
    place(this.bones.upperR, arms.R.shoulder, arms.R.elbow); place(this.bones.foreR, arms.R.elbow, arms.R.hand);
    this.hands.L = toWorld(arms.L.hand); this.hands.R = toWorld(arms.R.hand);
    this.joints.handL.position.copy(this.hands.L); this.joints.handR.position.copy(this.hands.R);
    place(this.bones.neck, chest.clone().add(V(0, 0.12, 0)), headBase);
    this.head.position.copy(toWorld(headBase));
    this.head.rotation.set(0, 0, 0);
    this.head.rotation.order = 'YXZ';
    this.head.rotation.y = yaw + torsoTwist + hy;
    this.head.rotation.x = -hp;
    this.head.rotation.z = roll;

    // ---- Face：情绪 → 眉；口型 → 嘴；眨眼是 t 的纯函数 ----
    const sorrow = emo.sorrow || 0, anger = emo.anger || 0, surprise = emo.surprise || 0, warm = (emo.tenderness || 0) + (emo.joy || 0);
    this.brows.forEach((b, i) => {
      const s2 = i ? 1 : -1;
      b.position.y = 0.06 + surprise * 0.02 - anger * 0.012;
      b.rotation.z = s2 * (sorrow * 0.45 - anger * 0.5); // 悲：内端上扬；怒：内端下压
    });
    const blinkPhase = (t + this.seed * 3.7) % 3.6;
    const blink = blinkPhase < 0.12 ? 0.15 : 1;
    this.eyes.forEach((e) => { e.scale.y = blink * (1 + surprise * 0.4); });
    this.mouth.scale.set(1 + warm * 0.35 - sorrow * 0.2, 1 + s.mouth * 4, 1);
    this.mouth.position.y = -0.055 - s.mouth * 0.01;
  }
}
