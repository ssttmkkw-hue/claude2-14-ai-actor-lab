// 台词估时：没有 TTS 音频时，按字估计每个字的起止时间。
// 以后接离线 TTS 时，只需换掉这个模块的输出（同样的 {dur, chars} 形状）。
const PAUSE = { '，': 0.18, '、': 0.15, ',': 0.15, '。': 0.32, '！': 0.32, '？': 0.32, '!': 0.3, '?': 0.3, '…': 0.16, '；': 0.22, ' ': 0.05 };
const isCJK = (c) => /[㐀-鿿豈-﫿]/.test(c);

export function timeLine(text, { cps = 4.6 } = {}) {
  const chars = [];
  let t = 0;
  for (const c of [...(text || '')]) {
    const d = PAUSE[c] ?? (isCJK(c) ? 1 / cps : 0.07);
    chars.push({ c, t0: round(t), t1: round(t + d), voiced: !(c in PAUSE) });
    t += d;
  }
  // 句末停顿不算在台词里（由 beat 间隔负责）
  let dur = t;
  while (chars.length && !chars[chars.length - 1].voiced) {
    dur = chars[chars.length - 1].t0; chars.pop();
  }
  return { dur: round(dur), chars };
}

// 找到某个词在台词里的时间；找不到返回 null
export function findWord(timing, text, word) {
  const arr = [...text];
  const w = [...word];
  for (let i = 0; i + w.length <= arr.length; i++) {
    if (w.every((c, k) => arr[i + k] === c) && timing.chars[i]) {
      const last = timing.chars[Math.min(i + w.length - 1, timing.chars.length - 1)];
      return { t0: timing.chars[i].t0, t1: last.t1 };
    }
  }
  return null;
}

export const round = (x) => Math.round(x * 1000) / 1000;
