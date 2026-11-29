// 判定權重的修正（2026-11-28，〈KiLLKiSS〉錄影逐顆驗證；docs/decisions.md D18）。
//
// chartdb 把「可見的節點」都算成 100% 判定。遊戲裡一條路徑（長押，可能接著 guide 導引線）只有真正的起點與終點是 100%，
// 中間的點都是 10%：
//   1. 長押與 guide 的「可見中間節點」→ 10%
//      （master 的長押種類 20／21／22＝起點 100%／中間 10%／終點 100%）
//   2. 長押的終點若剛好是同一軌道、同一時間的 guide 起點（長押接到 guide，路徑還沒結束）→ 這個終點是中間點，10%
// 影片驗證（validation/2026-11-28-normal/killkiss-expert-video-1.json）：
//   - 長押中間節點：+702（COMBO 55、無技能）、+1083／+1093（若麥 ×1.5 時段）＝ 10%
//   - guide 中間節點：一對 +3468（祥子 判定 ×2.1）＝ 10%；分數差 58,154 與模型差 4
//   - 長押接 guide 的終點：+789（COMBO 263）、+792（COMBO 273）＝ 10%
//   - 滑條的 tap 終點（沒接 guide）、flick 終點、起點：100%
//   - 修正後〈KiLLKiSS〉的換算音符數 656 → 631，單顆基礎分 6689.22＝影片的 +6689
// 其餘（單點、flick、critical、一般長押的起點／終點、長押中間的 10% COMBO 判定）照 chartdb；COMBO 判定本身由 tools/combo-ticks.mjs 產生（D19）。

/**
 * @param doc chartdb 的譜面文件（chartdoc/1）
 * @returns Map(時間 ms（四捨五入）→ 這個時間點要從 100% 改成 10% 的判定數)
 */
export function tenPercentFlips(doc) {
  const flips = new Map();
  const add = (t) => flips.set(Math.round(t), (flips.get(Math.round(t)) || 0) + 1);
  const guideStarts = (doc.notes || [])
    .filter((n) => n.type === 'guide' && n.node?.length)
    .map((g) => ({ t: Math.round(g.node[0].timeMs), pos: g.node[0].position }));
  for (const n of doc.notes || []) {
    if (!n.container || !n.node?.length) continue;
    n.node.forEach((x, i) => {
      if (x.visible === false) return;
      const pos = i === 0 ? 'start' : i === n.node.length - 1 ? 'end' : 'mid';
      if (pos === 'mid') return add(x.timeMs);
      if (n.type === 'long' && pos === 'end' && x.type !== 'flick' && guideStarts.some((g) => g.t === Math.round(x.timeMs) && g.pos === x.position)) add(x.timeMs);
    });
  }
  return flips;
}

/** 把修正套到 judgements groups（[時間, 判定數, 其中 100% 數]；預設 chartdb 的），回傳新的 groups 與改了幾個。 */
export function applyWeightFixes(doc, baseGroups = doc.judgements.groups) {
  const flips = tenPercentFlips(doc);
  let changed = 0;
  const groups = baseGroups.map(([t, total, full]) => {
    const f = Math.min(full, flips.get(Math.round(t)) || 0);
    changed += f;
    return [t, total, full - f];
  });
  return { groups, changed };
}
