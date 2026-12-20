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
//   3. trace 音符（滑過就算、不用點的那種；chartdb 的 type 'trace'）→ 10%，不管是單獨一顆還是長押的起點／終點
//      （2026-12-06，〈反照は背理〉挑戰演出錄影逐顆驗證；docs/decisions.md D21）
//      - master 的 MasterLiveNoteParameter：操作種類 60～63 的 _scorePercent 是 10。
//      - 〈反照は背理〉EXPERT 有 59 顆單獨的 trace：開頭的 trace 畫面是 +826（100% 的一顆是 8,264），
//        無技能時段的單點全部是「綜合力 × 係數 ÷ 824」再乘連擊加成（824＝877−59×0.9，進位）；修正前我們除以 877，每顆低 6%。
//      - 〈KiLLKiSS〉規則 2 對上的兩個終點（+789、+792）在 chartdb 裡剛好就是 trace 型的終點，所以那兩顆同時是這條規則的證據。
//      - 規則 2 仍保留（另有 5 個「長押接 guide」的終點是 tap 型，沒有畫面可以分辨，維持 10%）。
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
    if (!n.container) {
      if (n.type === 'trace' && n.visible !== false) add(n.timeMs); // 規則 3：單獨的 trace
      continue;
    }
    if (!n.node?.length) continue;
    n.node.forEach((x, i) => {
      if (x.visible === false) return;
      const pos = i === 0 ? 'start' : i === n.node.length - 1 ? 'end' : 'mid';
      if (pos === 'mid') return add(x.timeMs);
      if (x.type === 'trace') return add(x.timeMs); // 規則 3：trace 型的起點／終點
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
