// 调度编译器：L1 剧本 IR + L2 调度 IR → L3 演员状态轨。
// 纯函数、确定性：同样的输入和 seed，输出逐字节相同。不依赖 DOM。
//
// 规则：LLM / 作者只写语义（谁、做什么、对谁、哪个词上）；
//       时间（台词时长、走路时长、过渡时长）和坐标（站位、路径）全部在这里算。
import { hash01 } from './hash.js';
import { timeLine, findWord, round } from './text.js';
import { anchor, planPath, pathLength, dirAt, yawOf, angDiff, sub, add, mul, norm, dist, pushOutOfBoxes, r3 } from './space.js';

export const K = {
  speed: 1.25,          // m/s 步速
  accel: 0.3,           // s 起步/停步
  turnRate: Math.PI * 1.4, // rad/s
  sit: 1.0, stand: 0.85,
  give: 1.4, giveLead: 0.7, // 递东西总时长，交接点
  reactDelay: 0.27,     // 听者反应延迟（c-c-7）
  emoRamp: 0.6,
  freezeGap: 4.5,       // 超过这么久没有任何变化 → 插一次小动作
  personHalf: 0.2,      // 演员占位半宽（绕行用）
  seatFront: 0.6,       // 坐位前方站立点距离
};
const EMO = ['joy', 'sorrow', 'anger', 'surprise', 'fear', 'tenderness'];
const BODY = new Set(['enter', 'exit', 'cross_to', 'approach', 'retreat', 'sit', 'stand', 'give', 'turn_to', 'hold']);
const VERBS = new Set([...BODY, 'gesture', 'look', 'react']);

const emoMix = (e = {}) => Object.fromEntries(EMO.map((k) => [k, r3(Math.max(0, Math.min(1, e[k] || 0)))]));
const lerpMix = (a, b, s) => Object.fromEntries(EMO.map((k) => [k, r3(a[k] + (b[k] - a[k]) * s)]));

export function compile(play, l2 = { beats: [] }, { seed = '0' } = {}) {
  const set = play.set;
  const l2map = Object.fromEntries((l2.beats || []).map((b) => [b.beat, b]));
  const ctx = { play, set, seed, warnings: [], actors: {}, beats: [], camera: [], actions: [], props: {}, seats: {} };

  for (const c of play.cast) {
    ctx.actors[c.id] = {
      id: c.id, pos: [0, 0], yaw: 0, posture: 'stand', onstage: false, seat: null, free: 0, mix: emoMix(),
      tr: { root: { start: [0, 0], moves: [] }, yaw: { start: 0, segs: [] }, posture: [], onstage: [], attention: [], emotion: [{ t0: 0, t1: 0, mix: emoMix() }], clips: [], speech: [] },
    };
  }
  for (const [id, a] of Object.entries(set.anchors)) if (a.kind === 'seat') ctx.seats[id] = a.slots.map(() => null);
  for (const [id, p] of Object.entries(play.props || {})) ctx.props[id] = [{ t: 0, holder: p.holder ?? null, at: p.at ?? null }];

  let cursor = 0.5;
  play.scenes.forEach((scene, si) => {
    if (si === 0) placeStart(ctx, scene.start || {});
    else if (scene.start) ctx.warnings.push({ kind: 'scene-start-ignored', scene: scene.id, msg: '第二场以后的 start 暂不处理（演员保持上一场状态）' });
    for (const beat of scene.beats) cursor = compileBeat(ctx, beat, l2map[beat.id] || { actions: [] }, cursor);
  });
  const duration = round(cursor + 1.5);
  for (const a of Object.values(ctx.actors)) antiFreeze(ctx, a, duration);

  const actors = {};
  for (const a of Object.values(ctx.actors)) {
    a.tr.attention.sort((x, y) => x.t - y.t);
    a.tr.clips.sort((x, y) => x.start - y.start);
    actors[a.id] = a.tr;
  }
  return {
    version: 1, title: play.title, seed, duration, set,
    cast: play.cast.map(({ id, name, color }) => ({ id, name, color })),
    beats: ctx.beats, actors, props: ctx.props, camera: ctx.camera, actions: ctx.actions, warnings: ctx.warnings,
  };
}

// ---------- 起始状态 ----------
function placeStart(ctx, start) {
  for (const a of Object.values(ctx.actors)) {
    const s = start[a.id] || { offstage: true, anchor: firstExit(ctx.set) };
    const an = anchor(ctx.set, s.anchor);
    if (s.posture === 'sit' && an.kind === 'seat') {
      const idx = ctx.seats[s.anchor].indexOf(null);
      ctx.seats[s.anchor][idx] = a.id;
      a.pos = seatFront(an, idx); a.yaw = an.facing || 0; a.posture = 'sit'; a.seat = { anchor: s.anchor, idx };
      a.tr.posture.push({ t0: 0, state: 'sit', trans: 0, seat: seatInfo(an, idx) });
    } else {
      a.pos = pushOutOfBoxes([...an.pos], ctx.set.obstacles || []);
      a.yaw = yawOf(sub([0, 0.5], a.pos));
      a.tr.posture.push({ t0: 0, state: 'stand', trans: 0 });
    }
    a.tr.root.start = [...a.pos]; a.tr.yaw.start = r3(a.yaw);
    a.tr.attention.push({ t: 0, target: s.offstage ? 'audience' : (s.lookAt || 'audience') });
    if (!s.offstage) { a.onstage = true; a.tr.onstage.push({ t0: 0, t1: null }); }
  }
}
const firstExit = (set) => Object.keys(set.anchors).find((k) => set.anchors[k].kind === 'exit');
const seatFront = (an, idx) => { const s = an.slots[idx], f = an.facing || 0; return [r3(s[0] + Math.sin(f) * K.seatFront), r3(s[1] + Math.cos(f) * K.seatFront)]; };
const seatInfo = (an, idx) => ({ pos: an.slots[idx], h: an.seatHeight ?? 0.45, facing: an.facing || 0 });

// ---------- 一拍 ----------
function compileBeat(ctx, beat, bl, cursor) {
  const A = ctx.actors;
  const sp = A[beat.who];
  if (!sp) throw new Error(`拍 ${beat.id}: 未知角色 ${beat.who}`);
  const line = beat.line || '';
  const timing = timeLine(line);
  const groups = { before: [], with: [], on: [], react: [], after: [] };
  const explicitLook = new Set();

  for (const act of bl.actions || []) {
    if (!VERBS.has(act.do)) { ctx.warnings.push({ kind: 'unknown-verb', beat: beat.id, msg: `丢弃未知动词 ${act.do}` }); continue; }
    if (!A[act.actor]) { ctx.warnings.push({ kind: 'unknown-actor', beat: beat.id, msg: `丢弃未知演员 ${act.actor}` }); continue; }
    if (act.do === 'look' || act.do === 'react') explicitLook.add(act.actor);
    const w = act.when || (BODY.has(act.do) ? 'before_line' : 'with_line');
    if (w.startsWith('on:')) groups.on.push({ ...act, word: w.slice(3) });
    else groups[{ before_line: 'before', with_line: 'with', react: 'react', after_line: 'after' }[w] || 'with'].push(act);
  }

  // 说话者不在台上又没有进场动作 → 自动进场（兜底，记 warning）
  if (!sp.onstage && !groups.before.some((x) => x.actor === sp.id && x.do === 'enter')) {
    groups.before.unshift({ actor: sp.id, do: 'enter', from: firstExit(ctx.set), target: beat.to || undefined, auto: true });
    ctx.warnings.push({ kind: 'auto-enter', beat: beat.id, msg: `${sp.id} 开口时不在台上，自动进场` });
  }

  const ends = [];
  const runBody = (act, tMin) => {
    const a = A[act.actor];
    const t0 = Math.max(tMin, a.free);
    const t1 = doBody(ctx, a, act, t0, beat.id);
    a.free = t1;
    ends.push({ actor: a.id, t0, t1 });
    return t1;
  };

  // ① 台词前：每个演员内部串行，演员之间并行
  for (const act of groups.before) runBody(act, cursor);
  let lineT0 = cursor + 0.15;
  for (const e of ends) {
    // 说话者走得久就提前开口（c-c-6 的 anticipate，在这里变成编译期规则）
    const early = e.actor === sp.id && e.t1 - e.t0 > 2.2 ? 0.7 : 0;
    lineT0 = Math.max(lineT0, e.t1 - early);
  }
  lineT0 = round(lineT0);
  const lineT1 = round(lineT0 + timing.dur);

  if (line) {
    sp.tr.speech.push({ t0: lineT0, t1: lineT1, text: line, beat: beat.id, chars: timing.chars.map((c) => ({ ...c, t0: round(c.t0 + lineT0), t1: round(c.t1 + lineT0) })) });
    if (!sp.onstage) ctx.warnings.push({ kind: 'offstage-line', beat: beat.id, msg: `${sp.id} 在台下说话` });
  }

  // 情绪：说话者在开口前后缓变到本拍情绪
  const target = emoMix(beat.emotion);
  pushEmo(sp, lineT0 - 0.2, target);
  // 说话者默认看对象
  if (beat.to && !groups.with.concat(groups.before, groups.on).some((x) => x.actor === sp.id && x.do === 'look'))
    sp.tr.attention.push({ t: round(Math.max(cursor, lineT0 - 0.15)), target: beat.to });

  // ② 与台词同时
  for (const act of groups.with) {
    if (BODY.has(act.do)) runBody(act, lineT0);
    else nonBody(ctx, A[act.actor], act, lineT0, beat.id);
  }
  // ③ 落在某个词上
  for (const act of groups.on) {
    const w = findWord(timing, line, act.word);
    if (!w) ctx.warnings.push({ kind: 'word-not-found', beat: beat.id, msg: `「${act.word}」不在台词里，改为对齐台词中段` });
    const stroke = round(lineT0 + (w ? w.t0 : timing.dur * 0.4));
    if (BODY.has(act.do)) {
      const lead = act.do === 'give' ? K.giveLead : 0;
      const t1 = runBody(act, stroke - lead);
      const late = ends[ends.length - 1].t0 - (stroke - lead);
      if (late > 0.05) ctx.warnings.push({ kind: 'late-action', beat: beat.id, msg: `${act.actor} ${act.do} 晚于「${act.word}」${late.toFixed(2)}s（身体还在忙）` });
      void t1;
    } else nonBody(ctx, A[act.actor], act, stroke, beat.id, true);
  }
  // ④ 反应
  for (const act of groups.react) {
    const t = lineT0 + K.reactDelay + hash01(ctx.seed, beat.id, act.actor, 'react') * 0.2 + (act.delay || 0);
    nonBody(ctx, A[act.actor], act, round(t), beat.id);
  }
  // 自动听者（c-c-12 hear() 的规则，换成种子随机）
  if (line) for (const a of Object.values(A)) {
    if (a === sp || !a.onstage || explicitLook.has(a.id)) continue;
    const addressed = beat.to === a.id;
    const j = hash01(ctx.seed, beat.id, a.id, 'listen');
    a.tr.attention.push({ t: round(lineT0 + (addressed ? K.reactDelay : 0.45) + j * 0.25), target: sp.id });
    if (addressed) {
      pushEmo(a, lineT0 + 0.6, lerpMix(a.mix, target, 0.3)); // 情绪传染
      if (/[？?]$/.test(line)) a.tr.clips.push(env('tilt', lineT1 - 0.3, 0.35, 0.6, 0.6));
      else if (j < 0.55) a.tr.clips.push(env('nod', lineT1 + 0.05, 0.2, 0.3, 0.5));
    }
  }
  // ⑤ 台词后
  const afterEnds = [];
  for (const act of groups.after) {
    if (BODY.has(act.do)) afterEnds.push(runBody(act, lineT1 + 0.15));
    else nonBody(ctx, A[act.actor], act, round(lineT1 + 0.15), beat.id);
  }

  const pause = beat.hold ?? (/[？?]$/.test(line) ? 0.35 : 0.55);
  const t1 = round(Math.max(lineT1 + pause, ...ends.map((e) => e.t1)));

  // 镜头意图 → 镜头轨（具体机位由采样器按演员位置算）
  const shot = bl.shot || { intent: beat.to ? 'two' : 'single' };
  const subjects = shot.intent === 'wide' ? Object.keys(A)
    : shot.intent === 'single' ? [shot.favor || sp.id]
    : [...new Set([shot.favor || sp.id, beat.to || nearestOther(ctx, shot.favor || sp.id)].filter(Boolean))];
  const prev = ctx.camera[ctx.camera.length - 1];
  if (prev && prev.shot === shot.intent && prev.subjects.join() === subjects.join()) prev.t1 = t1;
  else ctx.camera.push({ t0: round(cursor), t1, shot: shot.intent, subjects, favor: shot.favor || sp.id });

  ctx.beats.push({ id: beat.id, who: sp.id, to: beat.to ?? null, line, intent: beat.intent ?? null, t0: round(cursor), lineT0, lineT1, t1 });
  return t1;
}

// ---------- 身体动作（占用身体时间） ----------
function doBody(ctx, a, act, t, beatId) {
  const A = ctx.actors, set = ctx.set;
  const log = (t0, t1, extra = {}) => ctx.actions.push({ actor: a.id, do: act.do, t0: round(t0), t1: round(t1), beat: beatId, auto: !!act.auto, ...extra });
  const t0 = t;
  switch (act.do) {
    case 'enter': {
      if (a.onstage) { ctx.warnings.push({ kind: 'already-onstage', beat: beatId, msg: `${a.id} 已在台上，enter 当作走位` }); }
      else {
        a.pos = [...anchor(set, act.from || firstExit(set)).pos];
        a.onstage = true;
        a.tr.onstage.push({ t0: round(t), t1: null });
        // 侧幕处瞬间就位（台下不可见，不算跳变）
        jumpOffstage(a, t);
      }
      const dest = act.to ? standPos(ctx, a, act.to) : act.target ? approachPos(ctx, a, A[act.target], act.dist ?? 1.4) : [0, 0.4];
      t = walkTo(ctx, a, dest, t, beatId);
      if (act.target) t = face(a, A[act.target].pos, t);
      break;
    }
    case 'exit': {
      t = walkTo(ctx, a, [...anchor(set, act.to || firstExit(set)).pos], t, beatId, { ignoreBounds: true });
      a.onstage = false;
      const iv = a.tr.onstage[a.tr.onstage.length - 1];
      if (iv && iv.t1 === null) iv.t1 = round(t);
      break;
    }
    case 'cross_to': t = walkTo(ctx, a, standPos(ctx, a, act.to), t, beatId); break;
    case 'approach': {
      const tg = A[act.target];
      t = walkTo(ctx, a, approachPos(ctx, a, tg, act.dist ?? 1.4), t, beatId);
      t = face(a, tg.pos, t);
      break;
    }
    case 'retreat': {
      const tg = A[act.target];
      const dest = clampBounds(set, add(a.pos, mul(norm(sub(a.pos, tg.pos)), act.dist ?? 1)));
      t = walkTo(ctx, a, dest, t, beatId);
      t = face(a, tg.pos, t);
      break;
    }
    case 'turn_to': t = face(a, targetPoint(ctx, act.target), t); break;
    case 'sit': t = sit(ctx, a, act.anchor, t, beatId); break;
    case 'stand': t = standUp(ctx, a, t); break;
    case 'hold': t += act.dur ?? 1; break;
    case 'give': {
      const r = A[act.to];
      const holder = lastProp(ctx, act.prop).holder;
      if (holder !== a.id) { ctx.warnings.push({ kind: 'give-not-holding', beat: beatId, msg: `${a.id} 手里没有 ${act.prop}，跳过 give` }); break; }
      if (dist(a.pos, r.pos) > 1.3) {
        ctx.warnings.push({ kind: 'auto-approach', beat: beatId, msg: `${a.id} 离 ${r.id} 太远，先靠近再递` });
        t = walkTo(ctx, a, approachPos(ctx, a, r, 0.9), t, beatId);
      }
      if (a.posture === 'stand') t = face(a, r.pos, t);
      // 交接点按「身体」位置算：坐着的人身体在座位上（不在站立点），交接点放在两人之间、身体前方
      const chest = (x) => (x.posture === 'sit' ? 0.8 : 1.1);
      const body = (x) => (x.posture === 'sit' ? x.tr.posture[x.tr.posture.length - 1].seat.pos : x.pos);
      const mid = mul(add(body(a), body(r)), 0.5);
      const fwd = a.posture === 'sit' && r.posture === 'sit' ? 0.4 : 0;
      const fy = (a.yaw + r.yaw) / 2;
      const point = [r3(mid[0] + Math.sin(fy) * fwd), r3((chest(a) + chest(r)) / 2), r3(mid[1] + Math.cos(fy) * fwd)];
      a.tr.clips.push({ ...env('reach', t, K.giveLead - 0.1, 0.25, 1, 0.45), target: point, prop: act.prop });
      r.tr.clips.push({ ...env('reach', t + 0.25, K.giveLead - 0.35, 0.3, 1, 0.5), target: point, prop: act.prop });
      ctx.props[act.prop].push({ t: round(t + K.giveLead), holder: r.id, at: null });
      r.free = Math.max(r.free, t + K.give);
      t += K.give;
      break;
    }
  }
  log(t0, t, act.do === 'give' ? { to: act.to, prop: act.prop } : {});
  return round(t);
}

// ---------- 非身体动作（不占用身体时间） ----------
function nonBody(ctx, a, act, t, beatId, isStroke = false) {
  if (act.do === 'look') a.tr.attention.push({ t: round(t), target: act.target });
  else if (act.do === 'gesture') {
    const stroke = isStroke ? t : t + 0.35;
    a.tr.clips.push({ ...env(act.name, stroke - 0.35, 0.35, 0.25, act.amount ?? 1, 0.45), stroke: round(stroke) });
  } else if (act.do === 'react') a.tr.clips.push(env(act.kind || 'nod', t, 0.2, 0.3, act.amount ?? 0.6, 0.4));
  ctx.actions.push({ actor: a.id, do: act.do, t0: round(t), t1: round(t), beat: beatId, auto: false, detail: act.target || act.name || act.kind });
}

// 包络（gwen 的 {type,start,hold,end,amount}，加一个 peak）
function env(type, start, attack, hold, amount, release = 0.4) {
  return { type, start: round(start), peak: round(start + attack), hold: round(start + attack + hold), end: round(start + attack + hold + release), amount };
}

function pushEmo(a, t0, mix) {
  const tr = a.tr.emotion, last = tr[tr.length - 1];
  t0 = Math.max(t0, last.t1);
  tr.push({ t0: round(t0), t1: round(t0 + K.emoRamp), mix });
  a.mix = mix;
}

// ---------- 空间 / 走位 ----------
function jumpOffstage(a, t) {
  // 进场前把 root 设到侧幕：用一个 0 时长移动表达（采样器据此切换位置，演员此时不可见）
  a.tr.root.moves.push({ t0: round(t), t1: round(t), path: [[...a.pos], [...a.pos]], L: 0, teleport: true });
}

function walkTo(ctx, a, dest, t, beatId, opt = {}) {
  if (a.posture !== 'stand') {
    ctx.warnings.push({ kind: 'auto-stand', beat: beatId, msg: `${a.id} 坐着却要走，先自动起身` });
    t = standUp(ctx, a, t);
  }
  if (!opt.ignoreBounds) dest = clampBounds(ctx.set, dest);
  const boxes = [...(ctx.set.obstacles || []), ...personBoxes(ctx, a)];
  const path = planPath(a.pos, dest, boxes);
  const L = pathLength(path);
  if (L < 0.05) return t;
  t = turnTo(a, yawOf(dirAt(path, 0)), t);
  const T = L / K.speed + K.accel;
  a.tr.root.moves.push({ t0: round(t), t1: round(t + T), path, L: r3(L) });
  const endYaw = yawOf(dirAt(path, L));
  a.tr.yaw.segs.push({ kind: 'move', t0: round(t), t1: round(t + T), move: a.tr.root.moves.length - 1 });
  a.yaw = a.yaw + angDiff(a.yaw, endYaw);
  a.pos = [...path[path.length - 1]];
  return round(t + T);
}

function turnTo(a, yaw, t) {
  const d = angDiff(a.yaw, yaw);
  if (Math.abs(d) < 0.03) return t;
  const dur = Math.max(0.2, Math.abs(d) / K.turnRate);
  a.tr.yaw.segs.push({ kind: 'turn', t0: round(t), t1: round(t + dur), from: r3(a.yaw), to: r3(a.yaw + d) });
  a.yaw = a.yaw + d;
  return round(t + dur);
}
const face = (a, p, t) => (dist(a.pos, p) < 1e-3 ? t : turnTo(a, yawOf(sub(p, a.pos)), t));

function sit(ctx, a, anchorId, t, beatId) {
  if (a.posture === 'sit') return t;
  const an = anchor(ctx.set, anchorId);
  const slots = ctx.seats[anchorId];
  const free = slots.map((s, i) => (s ? null : i)).filter((i) => i !== null);
  if (!free.length) { ctx.warnings.push({ kind: 'seat-full', beat: beatId, msg: `${anchorId} 坐满了，${a.id} 站着` }); return t; }
  const idx = free.reduce((b, i) => (dist(seatFront(an, i), a.pos) < dist(seatFront(an, b), a.pos) ? i : b));
  t = walkTo(ctx, a, seatFront(an, idx), t, beatId, { ignoreBounds: true });
  t = turnTo(a, an.facing || 0, t);
  slots[idx] = a.id; a.seat = { anchor: anchorId, idx }; a.posture = 'sit';
  a.tr.posture.push({ t0: round(t), state: 'sit', trans: K.sit, seat: seatInfo(an, idx) });
  return round(t + K.sit);
}

function standUp(ctx, a, t) {
  if (a.posture === 'stand') return t;
  const seat = a.tr.posture[a.tr.posture.length - 1].seat;
  a.tr.posture.push({ t0: round(t), state: 'stand', trans: K.stand, seat });
  if (a.seat) ctx.seats[a.seat.anchor][a.seat.idx] = null;
  a.seat = null; a.posture = 'stand';
  return round(t + K.stand);
}

function standPos(ctx, a, anchorId) {
  const an = anchor(ctx.set, anchorId);
  if (an.kind === 'seat') {
    const i = ctx.seats[anchorId].indexOf(null);
    return seatFront(an, i < 0 ? 0 : i);
  }
  return avoidPeople(ctx, a, pushOutOfBoxes([...an.pos], ctx.set.obstacles || []));
}

// 站位：在对方身边、距离 d，尽量横向（两人都能朝观众偏转 = cheat out），略靠前台
function approachPos(ctx, a, tg, d) {
  let dir = norm(sub(a.pos, tg.pos));
  if (!dir[0] && !dir[1]) dir = [-1, 0];
  dir = norm([dir[0] + Math.sign(dir[0] || -1) * 0.6, dir[1] * 0.6 + 0.25]);
  const p = add(tg.pos, mul(dir, d));
  return avoidPeople(ctx, a, clampBounds(ctx.set, pushOutOfBoxes(p, ctx.set.obstacles || [])));
}

function avoidPeople(ctx, self, p) {
  const others = Object.values(ctx.actors).filter((o) => o !== self && o.onstage);
  for (let k = 0; k < 8 && others.some((o) => dist(o.pos, p) < 0.7); k++) p = [p[0] + (k % 2 ? -0.35 : 0.35) * (k + 1), p[1] + 0.15];
  return [r3(p[0]), r3(p[1])];
}

function personBoxes(ctx, self) {
  const h = K.personHalf;
  return Object.values(ctx.actors).filter((o) => o !== self && o.onstage)
    .map((o) => ({ id: o.id, min: [o.pos[0] - h, o.pos[1] - h], max: [o.pos[0] + h, o.pos[1] + h] }));
}

function clampBounds(set, p) {
  const b = set.bounds; if (!b) return p;
  return [Math.min(b.x[1], Math.max(b.x[0], p[0])), Math.min(b.z[1], Math.max(b.z[0], p[1]))];
}

function targetPoint(ctx, id) {
  if (ctx.actors[id]) return ctx.actors[id].pos;
  if (ctx.set.anchors[id]) return ctx.set.anchors[id].pos;
  return [0, 5]; // audience
}
function nearestOther(ctx, id) {
  const a = ctx.actors[id];
  const o = Object.values(ctx.actors).filter((x) => x !== a && x.onstage).sort((x, y) => dist(x.pos, a.pos) - dist(y.pos, a.pos))[0];
  return o?.id;
}
const lastProp = (ctx, id) => ctx.props[id][ctx.props[id].length - 1];

// ---------- 防冻结：在台上长时间无变化 → 插一次扫视 + 重心转移 ----------
function antiFreeze(ctx, a, duration) {
  for (const iv of a.tr.onstage) {
    const lo = iv.t0, hi = iv.t1 ?? duration;
    const ev = [lo, hi,
      ...a.tr.attention.map((x) => x.t), ...a.tr.clips.flatMap((c) => [c.start, c.end]),
      ...a.tr.root.moves.flatMap((m) => [m.t0, m.t1]), ...a.tr.posture.map((p) => p.t0),
      ...a.tr.speech.flatMap((s) => [s.t0, s.t1]), ...a.tr.emotion.map((e) => e.t1),
    ].filter((t) => t >= lo && t <= hi).sort((x, y) => x - y);
    for (let i = 0; i < ev.length - 1; i++) {
      let g0 = ev[i];
      while (ev[i + 1] - g0 > K.freezeGap) {
        const t = round(g0 + 2 + hash01(ctx.seed, a.id, g0, 'glance') * 1.2);
        const prev = [...a.tr.attention].sort((x, y) => x.t - y.t).filter((x) => x.t <= t).pop();
        const away = hash01(ctx.seed, a.id, g0, 'where') < 0.5 ? 'down' : 'street_far';
        if (prev && prev.target !== away) {
          a.tr.attention.push({ t, target: away, auto: 'glance' });
          a.tr.attention.push({ t: round(t + 1.1), target: prev.target, auto: 'glance' });
        }
        a.tr.clips.push({ ...env('shift', t - 0.2, 0.5, 0.6, 0.6, 0.6), auto: true });
        g0 = t + 1.1;
      }
    }
  }
}
