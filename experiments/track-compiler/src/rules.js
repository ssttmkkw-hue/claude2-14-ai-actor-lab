// 规则版调度（E2 的基线）：只看 L1，不靠 LLM，推出一份 L2。
// 能推的：进场、谁看谁、问句/指示词/感叹的手势、对冲情绪的靠近/后退。
// 推不出的：坐下、起身、递东西、退场时机——这些需要「理解剧情」。
export function autoBlock(play) {
  const beats = [];
  for (const scene of play.scenes) {
    const onstage = new Set(Object.entries(scene.start || {}).filter(([, s]) => !s.offstage).map(([id]) => id));
    const wing = Object.fromEntries(Object.entries(scene.start || {}).filter(([, s]) => s.offstage).map(([id, s]) => [id, s.anchor]));
    for (const b of scene.beats) {
      const actions = [];
      const line = b.line || '';
      if (!onstage.has(b.who)) {
        actions.push({ actor: b.who, do: 'enter', from: wing[b.who], ...(b.to ? { target: b.to, dist: 1.5 } : {}), when: 'before_line' });
        onstage.add(b.who);
      }
      if (b.to) actions.push({ actor: b.who, do: 'look', target: b.to, when: 'with_line' });
      const e = b.emotion || {};
      if (b.to && (e.anger || 0) >= 0.4) actions.push({ actor: b.who, do: 'approach', target: b.to, dist: 1.0, when: 'with_line' });
      if (b.to && (e.fear || 0) >= 0.4) actions.push({ actor: b.who, do: 'retreat', target: b.to, dist: 1.0, when: 'with_line' });
      if ((e.sorrow || 0) >= 0.5) actions.push({ actor: b.who, do: 'look', target: 'down', when: 'after_line' });
      const m = line.match(/[这那]/);
      if (m) actions.push({ actor: b.who, do: 'gesture', name: 'point', when: `on:${m[0]}` });
      else if (/[？?]$/.test(line)) actions.push({ actor: b.who, do: 'gesture', name: 'open_palm', when: `on:${[...line.replace(/[？?]$/, '')].slice(-2).join('')}` });
      else if (/[！!]/.test(line)) actions.push({ actor: b.who, do: 'gesture', name: 'beat', when: 'with_line' });
      beats.push({ beat: b.id, actions });
    }
  }
  return { play: play.title, note: 'rules.js 自动生成', beats };
}
