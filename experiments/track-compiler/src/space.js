// 空间：锚点解析、站位求解、绕障路径。坐标是地面 [x, z]，+z 朝观众。
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const mul = (a, s) => [a[0] * s, a[1] * s];
export const len = (a) => Math.hypot(a[0], a[1]);
export const dist = (a, b) => len(sub(a, b));
export const norm = (a) => { const l = len(a); return l < 1e-9 ? [0, 0] : [a[0] / l, a[1] / l]; };
export const yawOf = (d) => Math.atan2(d[0], d[1]); // three.js: rotation.y = yaw 时 +z 指向 d
export const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

export function anchor(set, id) {
  const a = set.anchors[id];
  if (!a) throw new Error(`未知锚点 ${id}`);
  return a;
}

// 是否线段 p→q 穿过盒子（Liang–Barsky）
function segHitsBox(p, q, min, max) {
  let t0 = 0, t1 = 1;
  const d = sub(q, p);
  for (let k = 0; k < 2; k++) {
    if (Math.abs(d[k]) < 1e-9) {
      if (p[k] <= min[k] || p[k] >= max[k]) return false;
    } else {
      let a = (min[k] - p[k]) / d[k], b = (max[k] - p[k]) / d[k];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
      if (t0 >= t1) return false;
    }
  }
  return t0 + 1e-9; // 进入点参数（>0，可当真值用）
}
const inBox = (p, min, max) => p[0] > min[0] && p[0] < max[0] && p[1] > min[1] && p[1] < max[1];
const expand = (o, m) => ({ min: [o.min[0] - m, o.min[1] - m], max: [o.max[0] + m, o.max[1] + m] });

export function pushOutOfBoxes(p, boxes, margin = 0.25) {
  for (const o of boxes) {
    const e = expand(o, margin);
    if (inBox(p, e.min, e.max)) {
      // 推到最近的一边
      const c = [
        [e.min[0] - 0.01, p[1]], [e.max[0] + 0.01, p[1]],
        [p[0], e.min[1] - 0.01], [p[0], e.max[1] + 0.01],
      ];
      p = c.reduce((best, x) => (dist(x, p) < dist(best, p) ? x : best));
    }
  }
  return p;
}

// 绕障：找到第一段被挡的线段，在挡住它的盒子外扩角点里选一条最短、且不撞任何盒子的绕行；最多迭代 4 次。
// 端点落在某个盒子里时忽略该盒子（例如走到坐着的人旁边）。
export function planPath(from, to, boxes, margin = 0.3) {
  const ex = boxes.map((o) => ({ o, e: expand(o, margin) }));
  const active = ex.filter(({ e }) => !inBox(from, e.min, e.max) && !inBox(to, e.min, e.max));
  // 返回沿线段最先撞上的盒子（先绕近处的，远处的留给下一轮）
  const hits = (p, q) => {
    let best = null, bt = Infinity;
    for (const b of active) { const t = segHitsBox(p, q, b.e.min, b.e.max); if (t && t < bt) { bt = t; best = b; } }
    return best;
  };
  let path = [from, to];
  for (let iter = 0; iter < 4; iter++) {
    let i = -1, box = null;
    for (let k = 0; k < path.length - 1; k++) { const h = hits(path[k], path[k + 1]); if (h) { i = k; box = h; break; } }
    if (!box) break;
    const p = path[i], q = path[i + 1], o = box.o, m = margin + 0.02;
    const c = [[o.min[0] - m, o.min[1] - m], [o.max[0] + m, o.min[1] - m], [o.max[0] + m, o.max[1] + m], [o.min[0] - m, o.max[1] + m]];
    let best = null;
    const consider = (via) => {
      const pts = [p, ...via, q];
      let others = 0;
      for (let k = 0; k < pts.length - 1; k++) {
        if (segHitsBox(pts[k], pts[k + 1], box.e.min, box.e.max)) return; // 不能再撞同一个盒子
        if (hits(pts[k], pts[k + 1])) others++; // 撞别的盒子：允许，下一轮再绕，但加罚分
      }
      const L = pts.slice(1).reduce((s, x, k) => s + dist(pts[k], x), 0) + others * 100;
      if (!best || L < best.L) best = { via, L };
    };
    c.forEach((x, k) => { consider([x]); consider([x, c[(k + 1) % 4]]); consider([x, c[(k + 3) % 4]]); });
    if (!best) break; // 绕不开：保持直线，交给连续性检查报出
    path = [...path.slice(0, i + 1), ...best.via, ...path.slice(i + 1)];
  }
  return path.map((p) => [r3(p[0]), r3(p[1])]);
}

export const pathLength = (pts) => pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);

export function pointAt(pts, s) {
  if (s <= 0) return pts[0];
  for (let i = 0; i < pts.length - 1; i++) {
    const L = dist(pts[i], pts[i + 1]);
    if (s <= L) return add(pts[i], mul(sub(pts[i + 1], pts[i]), L ? s / L : 0));
    s -= L;
  }
  return pts[pts.length - 1];
}

// 平滑后的行进方向（窗口内两点差），避免拐角处朝向跳变
export function dirAt(pts, s, w = 0.35) {
  const L = pathLength(pts);
  const a = Math.max(0, s - w), b = Math.min(L, s + w);
  return norm(sub(pointAt(pts, b), pointAt(pts, a)));
}

export const r3 = (x) => Math.round(x * 1000) / 1000;
