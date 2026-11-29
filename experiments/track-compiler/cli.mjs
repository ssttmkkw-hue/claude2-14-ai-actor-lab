// 用法：node cli.mjs [--rules] [--seed s] [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { compile, check, autoBlock } from './src/index.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const here = new URL('.', import.meta.url);
const play = JSON.parse(readFileSync(new URL('play/last-bus.l1.json', here)));
const l2 = args.includes('--rules') ? autoBlock(play) : JSON.parse(readFileSync(new URL('play/last-bus.l2.json', here)));
const l3 = compile(play, l2, { seed: opt('--seed', '0') });

console.log(`《${l3.title}》 L2=${args.includes('--rules') ? '规则版' : '手写版'}  时长 ${l3.duration}s  拍数 ${l3.beats.length}`);
for (const b of l3.beats) console.log(`  ${b.id.padEnd(4)} ${b.t0.toFixed(2).padStart(6)} → ${b.t1.toFixed(2).padStart(6)}  台词 ${b.lineT0.toFixed(2)}–${b.lineT1.toFixed(2)}  ${b.who}${b.to ? '→' + b.to : ''}：${b.line || '（无声）'}`);
const body = l3.actions.filter((a) => a.t1 > a.t0);
console.log(`身体动作 ${body.length} 个：` + body.map((a) => `${a.actor}.${a.do}${a.auto ? '*' : ''}`).join(' '));
if (l3.warnings.length) { console.log('编译 warning：'); for (const w of l3.warnings) console.log(`  [${w.kind}] ${w.beat || ''} ${w.msg}`); }
const r = check(l3);
console.log(r.ok ? '连续性检查：0 违规' : `连续性检查：${r.violations.length} 帧违规，合并为 ${r.summary.length} 段`);
for (const g of r.summary) console.log(`  [${g.kind}] ${g.actor} 拍 ${g.beat} ${g.t0}–${g.t1}s ×${g.n}  ${g.detail}`);
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(l3, null, 1));
