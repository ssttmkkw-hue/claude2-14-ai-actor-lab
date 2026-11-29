import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, sample, check, autoBlock } from '../src/index.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../play/${f}`, import.meta.url)));
const play = load('last-bus.l1.json');
const l2 = load('last-bus.l2.json');
const clone = (x) => JSON.parse(JSON.stringify(x));

test('确定性：同输入同 seed → 字节一致；换 seed 只改反应时机', () => {
  const a = JSON.stringify(compile(play, l2, { seed: 'x' }));
  const b = JSON.stringify(compile(play, l2, { seed: 'x' }));
  assert.equal(a, b);
  const c = compile(play, l2, { seed: 'y' });
  assert.notEqual(a, JSON.stringify(c));
  // 台词时间不受 seed 影响
  assert.deepEqual(JSON.parse(a).beats.map((x) => x.lineT0), c.beats.map((x) => x.lineT0));
});

test('手写 L2：3 人 11 拍演完，连续性检查 0 违规', () => {
  const l3 = compile(play, l2);
  const r = check(l3);
  assert.deepEqual(r.summary, []);
  assert.equal(l3.beats.length, 11);
  // 演出结束时：林和司机已下场，周还坐在长椅上
  const end = sample(l3, l3.duration);
  assert.equal(end.actors.lin.visible, false);
  assert.equal(end.actors.driver.visible, false);
  assert.equal(end.actors.zhou.visible, true);
  assert.equal(end.actors.zhou.posture.state, 'sit');
  // 车票最后在林手里（她带着走了）
  assert.equal(end.props.ticket.holder, 'lin');
});

test('任何时刻每个演员都有姿态和注视（甘特图无空洞）', () => {
  const l3 = compile(play, l2);
  for (let t = 0; t <= l3.duration; t += 0.05) {
    const s = sample(l3, t);
    for (const a of Object.values(s.actors)) {
      assert.ok(a.posture.state, `${a.id}@${t}`);
      assert.equal(a.gaze.point.length, 3);
      assert.ok(a.gaze.point.every(Number.isFinite), `${a.id}@${t} gaze NaN`);
    }
  }
});

test('细步长下位置连续：0.01s 步长跳变 < 5cm（含拍边界）', () => {
  const l3 = compile(play, l2);
  let prev = sample(l3, 0), worst = 0;
  for (let t = 0.01; t <= l3.duration; t += 0.01) {
    const s = sample(l3, t);
    for (const id of Object.keys(s.actors)) {
      if (!s.actors[id].visible || !prev.actors[id].visible) continue;
      worst = Math.max(worst, Math.hypot(s.actors[id].pos[0] - prev.actors[id].pos[0], s.actors[id].pos[1] - prev.actors[id].pos[1]));
    }
    prev = s;
  }
  assert.ok(worst < 0.05, `worst=${worst}`);
});

test('手势发力点对齐指定词', () => {
  const l3 = compile(play, l2);
  const b1 = l3.beats.find((b) => b.id === 'b1');
  const clip = l3.actors.zhou.clips.find((c) => c.type === 'open_palm');
  // 「你还在这儿？」里「还」是第 2 个字
  const chars = l3.actors.zhou.speech[0].chars;
  assert.equal(clip.stroke, chars[1].t0);
  assert.ok(clip.stroke > b1.lineT0 && clip.stroke < b1.lineT1);
});

test('递票：交接点落在「拿着」上，双手同一个目标点', () => {
  const l3 = compile(play, l2);
  const sp = l3.actors.zhou.speech.find((s) => s.beat === 'b6');
  const naT0 = sp.chars[[...sp.text].indexOf('拿')].t0;
  const handover = l3.props.ticket[1];
  assert.equal(handover.holder, 'lin');
  assert.ok(Math.abs(handover.t - naT0) < 0.01, `${handover.t} vs ${naT0}`);
  const g = l3.actors.zhou.clips.find((c) => c.type === 'reach');
  const r = l3.actors.lin.clips.find((c) => c.type === 'reach');
  assert.deepEqual(g.target, r.target);
  // 交接时刻两只手都在最大权重附近
  const s = sample(l3, handover.t);
  assert.ok(s.actors.zhou.clips.find((c) => c.type === 'reach').w > 0.9);
  assert.ok(s.actors.lin.clips.find((c) => c.type === 'reach').w > 0.6);
});

test('导演改戏：只改后面的拍，前面的轨逐帧不变（可在播放中重编译）', () => {
  const base = compile(play, l2);
  const p2 = clone(play);
  const b8 = p2.scenes[0].beats.find((b) => b.id === 'b8');
  b8.emotion = { anger: 0.9 };                     // 「司机更不耐烦」
  b8.line = '最后一班！到底走不走？';                  // 改台词
  const l2b = clone(l2);
  l2b.beats.find((b) => b.beat === 'b8').actions.push({ actor: 'driver', do: 'approach', target: 'lin', dist: 2, when: 'with_line' });
  const mod = compile(p2, l2b);
  const cut = base.beats.find((b) => b.id === 'b8').t0;
  for (let t = 0; t < cut; t += 1 / 30) assert.deepEqual(sample(mod, t), sample(base, t), `t=${t}`);
  assert.notDeepEqual(sample(mod, cut + 3), sample(base, cut + 3));
  assert.deepEqual(check(mod).summary, []);
});

test('规则版 L2 可编译，但推不出坐、递、退场', () => {
  const auto = autoBlock(play);
  const l3 = compile(play, auto);
  const verbs = new Set(l3.actions.filter((a) => a.t1 > a.t0).map((a) => a.do));
  assert.ok(verbs.has('enter'));
  for (const v of ['sit', 'give', 'exit', 'stand']) assert.ok(!verbs.has(v), v);
});

test('注入错误：5 类都能被检查出来', () => {
  const ok = compile(play, l2);
  const kinds = (l3) => new Set(check(l3).violations.map((v) => v.kind));

  // 1 瞬移：删掉周的 approach 移动
  const a = clone(ok); const mi = a.actors.zhou.root.moves.findIndex((m) => !m.teleport && m.t0 > 6);
  a.actors.zhou.root.moves.splice(mi, 1); a.actors.zhou.yaw.segs = a.actors.zhou.yaw.segs.filter((s) => s.kind !== 'move' || s.move < mi).concat();
  // 让 yaw 段索引仍然合法：去掉之后的 move 段（只测位置）
  assert.ok(kinds(a).has('jump'));

  // 2 坐着走：删掉林的 stand
  const b = clone(ok); b.actors.lin.posture = b.actors.lin.posture.filter((p) => p.state !== 'stand');
  assert.ok(kinds(b).has('walkWhileSeated'));

  // 3 穿插：让司机的落点和林的起点重合
  const c = clone(ok); c.actors.driver.root.moves.forEach((m) => { if (!m.teleport) m.path[m.path.length - 1] = [...ok.actors.lin.root.start]; });
  assert.ok(kinds(c).has('collide') || kinds(c).has('jump'));

  // 4 冻结：清空周的注视、片段、情绪变化
  const d = clone(ok); d.actors.zhou.attention = [{ t: 0, target: 'audience' }]; d.actors.zhou.clips = []; d.actors.zhou.emotion = [d.actors.zhou.emotion[0]]; d.actors.zhou.speech = [];
  assert.ok(kinds(d).has('freeze'));

  // 5 台下说话：司机的进场晚于开口
  const e = clone(ok); e.actors.driver.onstage[0].t0 = e.actors.driver.speech[0].t1 + 0.5;
  assert.ok(kinds(e).has('offstageSpeaking'));
});
