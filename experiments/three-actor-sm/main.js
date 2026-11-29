// 播放器：只做一件事——按时钟 t 调 sample(l3, t)，把结果交给演员和镜头。
// 可从 URL 读 #t=12.3&cam=orbit&l2=rules（便于截图/复现某一帧）。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { compile, sample, autoBlock } from '../track-compiler/src/index.js';
import { CapsuleActor } from './actor.js';

const qs = new URLSearchParams(location.hash.slice(1));
const play = await (await fetch('../track-compiler/play/last-bus.l1.json')).json();
const hand = await (await fetch('../track-compiler/play/last-bus.l2.json')).json();

// ---------- three 基础 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x10131b);
scene.fog = new THREE.Fog(0x10131b, 12, 30);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 1, -0.5);
camera.position.set(3.5, 2.6, 5.5);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

scene.add(new THREE.HemisphereLight(0x8899cc, 0x221a14, 0.9));
const lamp = new THREE.SpotLight(0xffe2b0, 40, 16, 0.75, 0.5);
lamp.position.set(1.5, 5, 1.5); lamp.target.position.set(0, 0, -0.5); lamp.castShadow = true;
scene.add(lamp, lamp.target);

// ---------- 布景（来自 L1 set：锚点、障碍） ----------
const set = play.set;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 14), new THREE.MeshStandardMaterial({ color: 0x2a2c31 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const road = new THREE.Mesh(new THREE.PlaneGeometry(30, 3), new THREE.MeshStandardMaterial({ color: 0x1b1c20 }));
road.rotation.x = -Math.PI / 2; road.position.set(0, 0.002, 2.6); scene.add(road);
const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2e });
const box = (w, h, d, x, y, z, m = wood) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; scene.add(b); return b; };
const bench = set.anchors.bench;
box(2, 0.06, 0.5, bench.pos[0], bench.seatHeight, bench.pos[1] - 0.02);
box(2, 0.45, 0.05, bench.pos[0], bench.seatHeight + 0.3, bench.pos[1] - 0.27);
for (const sx of [-0.9, 0.9]) box(0.06, bench.seatHeight, 0.4, sx, bench.seatHeight / 2, bench.pos[1]);
const sign = set.anchors.sign;
box(0.06, 2.4, 0.06, sign.pos[0], 1.2, sign.pos[1], new THREE.MeshStandardMaterial({ color: 0x888888 }));
box(0.5, 0.35, 0.04, sign.pos[0], 2.3, sign.pos[1], new THREE.MeshStandardMaterial({ color: 0x2f6fb0, emissive: 0x0a2240 }));
for (const [id, an] of Object.entries(set.anchors)) {
  if (an.kind === 'lookat') continue;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.22, 24), new THREE.MeshBasicMaterial({ color: an.kind === 'exit' ? 0x995555 : 0x557799 }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(an.pos[0], 0.01, an.pos[1]); scene.add(ring);
  scene.add(label(id, an.pos[0], 0.05, an.pos[1] + 0.35, 0.5));
}
function label(text, x, y, z, s = 0.6) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = '#9ab'; g.font = '32px sans-serif'; g.fillText(text, 8, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  sp.position.set(x, y, z); sp.scale.set(s * 2, s * 0.5, 1); return sp;
}

// ---------- 演员与道具 ----------
const actors = Object.fromEntries(play.cast.map((c) => { const a = new CapsuleActor(c.id, c.color); scene.add(a.group); return [c.id, a]; }));
for (const c of play.cast) { actors[c.id].tag = label(c.name, 0, 0, 0, 0.35); scene.add(actors[c.id].tag); }
const ticket = box(0.12, 0.01, 0.07, 0, 0, 0, new THREE.MeshStandardMaterial({ color: 0xf2e6a0, emissive: 0x332b00 }));

// ---------- 编译 ----------
let l3, t = +(qs.get('t') || 0), playing = !qs.has('t');
const l2sel = document.getElementById('l2');
l2sel.value = qs.get('l2') || 'hand';
document.getElementById('cam').value = qs.get('cam') || 'director';
function build() {
  l3 = compile(play, l2sel.value === 'hand' ? hand : autoBlock(play), { seed: qs.get('seed') || '0' });
  scrub.max = l3.duration;
  propSide.clear();
}
// 道具握在哪只手：由该演员最近一次 reach 片段决定（纯函数：只依赖 l3 和 t）
const propSide = new Map();
function sideFor(actorId, prop, tNow) {
  const clip = l3.actors[actorId].clips.filter((c) => c.type === 'reach' && c.prop === prop && c.start <= tNow).pop();
  if (!clip) return 'R';
  const key = `${actorId}@${clip.start}`;
  if (!propSide.has(key)) {
    const a = sample(l3, clip.peak).actors[actorId];
    const dx = clip.target[0] - a.pos[0], dz = clip.target[2] - a.pos[1];
    const lx = dx * Math.cos(-a.yaw) + dz * Math.sin(-a.yaw);
    propSide.set(key, lx < 0 ? 'R' : 'L');
  }
  return propSide.get(key);
}

const scrub = document.getElementById('scrub');
build();
l2sel.onchange = build;

// ---------- 帧 ----------
const hud = document.getElementById('hud'), sub = document.getElementById('sub'), timeEl = document.getElementById('time');
let handover = null; // 交接指标
function frame(tNow) {
  const s = sample(l3, tNow);
  for (const [id, a] of Object.entries(actors)) {
    const st = s.actors[id];
    a.update(st, tNow);
    a.tag.visible = st.visible;
    a.tag.position.set(st.pos[0], st.headY + 0.35, st.pos[1]);
  }
  // 道具
  const tk = s.props.ticket;
  if (tk.holder && s.actors[tk.holder].visible) {
    const side = sideFor(tk.holder, 'ticket', tNow);
    ticket.visible = true; ticket.position.copy(actors[tk.holder].hands[side]);
  } else ticket.visible = false;

  // 镜头
  const mode = document.getElementById('cam').value;
  orbit.enabled = mode === 'orbit';
  if (mode === 'director') { camera.position.set(...s.camera.pos); camera.lookAt(...s.camera.target); camera.fov = s.camera.fov; camera.updateProjectionMatrix(); }
  else if (mode === 'top') { camera.position.set(0, 13, 4); camera.lookAt(0, 0, 0); }
  else orbit.update();

  // 字幕与 HUD
  const sp = Object.values(s.actors).find((a) => a.speaking);
  sub.textContent = sp ? `${play.cast.find((c) => c.id === sp.id).name}：${sp.line}` : '';
  const ho = l3.props.ticket[1];
  const lines = [`t=${tNow.toFixed(2)}/${l3.duration}  ${s.beat?.id || ''}  镜头 ${s.camera.shot}`];
  for (const a of Object.values(s.actors)) if (a.visible) {
    const e = Object.entries(a.emotion).sort((x, y) => y[1] - x[1])[0];
    lines.push(`${a.id.padEnd(6)} ${a.moving ? 'walk ' : a.posture.state.padEnd(5)} 看:${String(a.gaze.target).padEnd(10)} ${a.clips.map((c) => c.type).join(',').padEnd(14)} ${e[1] > 0.05 ? e[0] + ' ' + e[1].toFixed(2) : ''}`);
  }
  if (ho && Math.abs(tNow - ho.t) < 0.02) {
    const giver = l3.props.ticket[0].holder, recv = ho.holder;
    const d = actors[giver].hands[sideFor(giver, 'ticket', tNow)].distanceTo(actors[recv].hands[sideFor(recv, 'ticket', tNow)]);
    handover = d;
  }
  if (handover !== null) lines.push(`交接瞬间两手距离：${(handover * 100).toFixed(1)} cm`);
  hud.textContent = lines.join('\n');
  timeEl.textContent = tNow.toFixed(2);
  scrub.value = tNow;
  renderer.render(scene, camera);
  document.title = JSON.stringify({ t: +tNow.toFixed(2), handover, beat: s.beat?.id });
}

// 指标：先在交接时刻离屏算一帧，保证 HUD 里一定有数
frame(l3.props.ticket[1].t);
frame(t);

let last = performance.now();
function loop(now) {
  const dt = (now - last) / 1000; last = now;
  if (playing) { t += dt * +document.getElementById('speed').value; if (t > l3.duration) { t = l3.duration; playing = false; } }
  frame(t);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

const btn = document.getElementById('play');
const sync = () => (btn.textContent = playing ? '⏸' : '▶');
btn.onclick = () => { if (t >= l3.duration) t = 0; playing = !playing; sync(); };
scrub.oninput = () => { t = +scrub.value; playing = false; sync(); };
document.getElementById('back').onclick = () => { t = Math.max(0, t - 1 / 30); playing = false; sync(); };
document.getElementById('fwd').onclick = () => { t = Math.min(l3.duration, t + 1 / 30); playing = false; sync(); };
addEventListener('keydown', (e) => { if (e.code === 'Space') { btn.onclick(); e.preventDefault(); } });
sync();
