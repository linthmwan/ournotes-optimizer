// 技能時間軸（甘特圖）：一次只看「一種」發動順序——橫軸時間、底層每秒判定數，五列成員各畫他在這個順序下實際發動的那一段。
// 順序怎麼選：代表性順序（最高／偏高／中間／偏低／最低）、隨機抽一場、點分數分布直方圖的某一條、手動對調「技能 1～5」的成員。
// 下方可收合的 5×5 矩陣：每位成員排在每個位置的加分（回答「誰排哪裡最賺」）。資料：analysis-model.js。
import { h, fmt, svg, showTip, hideTip, debounce, TYPE_VAR } from './ui-util.js?v=20261230-7';
import * as X from './analysis-model.js?v=20261230-7';

const shortName = (name) => (name ?? '（空）').replace(/［.*$/, '');

export function buildTimeline({ A, onOrderChange = () => {} }) {
  // A.tlSel = { tl, key, label, order, extra }：tl 換了（換隊、換歌、改設定）就回到「中間」
  const repBar = h('div', { class: 'seg-btns', role: 'group', 'aria-label': '代表性順序' });
  const randBtn = h('button', { onclick: () => pickRandom(), title: '從 120 種順序等機率抽一種：模擬實際打一場' }, '隨機抽一場');
  const head = h('div', { class: 'tl-head' });
  const orderRow = h('div', { class: 'tl-order', role: 'group', 'aria-label': '發動順序（可對調）' });
  const wrap = h('div');
  const matrixWrap = h('div', { class: 'scroll' });
  const details = h('details', { class: 'tl-matrix' }, h('summary', {}, '誰排哪個位置最賺（5×5：成員 × 技能 1～5 的加分）'), matrixWrap);
  const el = h('section', { class: 'panel', 'aria-label': '技能時間軸' },
    h('div', { class: 'note' }, '技能每人發動一次，120 種順序的機率相同。選擇兩名團員就能交換發動順序。'),
    h('div', { class: 'tl-ctl' }, repBar, randBtn), head, orderRow, wrap, details);
  let picked = null; // 手動對調：先選中的技能位置
  let binCycle = { key: null, i: 0 };

  function setSel(sel) {
    A.tlSel = { tl: A.timeline, ...sel };
    picked = null;
    render();
    onOrderChange();
  }
  function ensureSel() {
    const tl = A.timeline;
    if (!tl) { A.tlSel = null; return null; }
    if (A.tlSel?.tl !== tl) {
      const mid = X.representativeOrders(tl).find((r) => r.key === 'mid');
      A.tlSel = { tl, key: 'mid', label: mid.label, order: mid.order };
      binCycle = { key: null, i: 0 };
    }
    return A.tlSel;
  }
  function pickRandom() {
    if (!A.timeline) return;
    setSel({ key: 'random', label: '隨機抽到的一場', order: X.randomOrder(A.timeline) });
  }
  /** 直方圖點某一條：顯示該區間裡的一種順序；同一條再點 → 換下一種。 */
  function showBin(lo, hi, isLast) {
    const tl = A.timeline;
    if (!tl) return;
    const list = X.ordersInRange(tl, lo, hi, isLast);
    if (!list.length) return;
    const key = `${lo}:${hi}`;
    binCycle = binCycle.key === key ? { key, i: (binCycle.i + 1) % list.length } : { key, i: 0 };
    setSel({ key: 'hist', label: `直方圖 ${fmt(Math.ceil(lo))}～${fmt(Math.floor(hi))} 這一條`, extra: list.length > 1 ? `第 ${binCycle.i + 1}／${list.length} 種（再點同一條換下一種）` : '這一條只有 1 種', order: list[binCycle.i] });
  }
  function swap(a, b) {
    const sel = ensureSel();
    setSel({ key: 'manual', label: '手動指定的順序', order: X.swapPositions(sel.order, a, b) });
    // 對調後讓焦點留在剛換過去的位置
    orderRow.querySelectorAll('button')[b]?.focus();
  }

  function renderControls(tl, sel, reps) {
    repBar.replaceChildren(...reps.map((r) => h('button', {
      class: sel.key === r.key ? 'on' : '', 'aria-pressed': String(sel.key === r.key),
      title: `${fmt(r.total)}・第 ${r.rank}／${r.of}`,
      onclick: () => setSel({ key: r.key, label: r.label, order: r.order }),
    }, r.label.replace(/（.*$/, ''))));
    const rk = X.orderRank(tl, sel.order);
    const diff = rk.total - tl.mean;
    head.replaceChildren(...[
      h('b', {}, sel.label), sel.extra ? h('span', { class: 'note' }, sel.extra) : null,
      h('span', {}, '這個順序 ', h('b', { class: 'num' }, fmt(rk.total))),
      h('span', { class: 'note' }, `比平均 ${diff >= 0 ? '+' : ''}${fmt(diff)}`),
      h('span', {}, `第 ${rk.rank}／${rk.of}`, h('span', { class: 'note' }, `，贏過 ${rk.beatPct.toFixed(0)}% 的順序`))].filter(Boolean));
  }

  function renderOrderRow(tl, sel) {
    const one = X.singleOrderTimeline(tl, sel.order);
    orderRow.replaceChildren(h('span', { class: 'note' }, '發動順序'), ...one.segments.map((g, k) => {
      const b = h('button', {
        class: 'tl-pos' + (picked === k ? ' on' : ''), draggable: 'true', style: `--tc:${TYPE_VAR(g.type)}`,
        'aria-pressed': String(picked === k),
        'aria-label': `技能 ${k + 1}：${shortName(g.name)}，加分 ${fmt(g.extra)}。按 Enter 選取，再到另一個位置按 Enter 對調`,
        onclick: () => {
          if (picked == null) { picked = k; renderOrderRow(tl, sel); orderRow.querySelectorAll('button')[k]?.focus(); }
          else if (picked === k) { picked = null; renderOrderRow(tl, sel); orderRow.querySelectorAll('button')[k]?.focus(); }
          else swap(picked, k);
        },
        onkeydown: (e) => { if (e.key === 'Escape' && picked != null) { picked = null; renderOrderRow(tl, sel); } },
        ondragstart: (e) => { e.dataTransfer.setData('text/plain', String(k)); e.dataTransfer.effectAllowed = 'move'; },
        ondragover: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; },
        ondrop: (e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')); if (Number.isInteger(from) && from !== k) swap(from, k); },
      }, h('small', {}, `技能 ${k + 1}`), shortName(g.name), h('small', { class: 'num' }, '+' + fmt(g.extra)));
      return b;
    }), h('span', { class: 'note' }, picked == null ? '點兩個位置（或拖曳）可對調' : `已選技能 ${picked + 1}：再點另一個位置對調，Esc 取消`));
    return one;
  }

  function renderChart(tl, one) {
    const Wd = Math.max(360, Math.round(wrap.clientWidth || 800));
    const padL = 118, padR = 10, densH = 46, laneH = 26, top = 16;
    const lanesTop = top + densH + 8;
    const Ht = lanesTop + tl.lanes.length * laneH + 22;
    const x = (ms) => padL + (Math.min(ms, tl.durationMs) / tl.durationMs) * (Wd - padL - padR);
    const maxD = Math.max(1, ...tl.density);
    const kids = [svg('defs', {}, svg('pattern', { id: 'tl-cut', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      svg('line', { x1: 0, y1: 0, x2: 0, y2: 5, class: 'cut-line' })))];
    tl.density.forEach((d, s) => {
      if (!d) return;
      const bh = (d / maxD) * densH;
      kids.push(svg('rect', { class: 'dens', x: x(s * 1000), y: top + densH - bh, width: Math.max(1, x((s + 1) * 1000) - x(s * 1000) - 0.5), height: bh }));
    });
    kids.push(svg('text', { x: 4, y: top + 12 }, '每秒判定數'), svg('text', { x: 4, y: top + 26, class: 'small' }, `最多 ${maxD}`));
    tl.skillTimesMs.forEach((t, k) => {
      kids.push(svg('line', { class: 'tick', x1: x(t), x2: x(t), y1: top - 4, y2: Ht - 20 }), svg('text', { x: x(t) + 3, y: top + 2, class: 'small' }, `技能 ${k + 1}`));
    });
    const bySlot = new Map(one.segments.map((g) => [g.slot, g]));
    tl.lanes.forEach((l, i) => {
      const y = lanesTop + i * laneH;
      kids.push(svg('text', { x: 4, y: y + 17 }, shortName(l.name)));
      const g = bySlot.get(l.slot);
      if (!l.cardId || !g?.cardId) return;
      const color = TYPE_VAR(l.type);
      const tip = (ev) => showTip(ev, [h('b', {}, l.name), h('div', {}, l.skillText),
        h('div', {}, `技能 ${g.k + 1}：${(g.startMs / 1000).toFixed(1)}～${(g.endMs / 1000).toFixed(1)} 秒${g.extendSec ? `（含快照延長 ${+(g.extendSec - g.cutExtendSec).toFixed(1)} 秒${g.cutExtendSec > 0 ? `；快照原本延長 ${g.extendSec} 秒` : ''}）` : ''}`),
        g.cutSec > 0 ? h('div', { class: 'warn-inline' }, `被技能 ${g.k + 2} 截掉 ${g.cutSec.toFixed(1)} 秒${g.cutExtendSec > 0 ? `（其中快照延長 ${g.cutExtendSec.toFixed(1)} 秒${g.cutBaseSec > 0 ? `、技能本身 ${g.cutBaseSec.toFixed(1)} 秒` : ''}）` : ''}：技能不疊加，下一個開始時這個就結束`) : null,
        h('div', {}, `${g.perfectOnly ? 'PERFECT 以上' : '分數'} +${g.ratePct}%・時段內 ${fmt(g.judgements)} 個判定・加分 ${fmt(g.extra)}`)]);
      const x0 = x(g.startMs), xb = x(g.baseEndMs), xe = x(g.endMs), xn = x(g.nominalEndMs);
      const label = '+' + fmt(g.extra);
      const labelW = label.length * 6.6 + 8;
      const grp = svg('g', { tabindex: '0', role: 'img', 'aria-label': `${l.name} 技能 ${g.k + 1}，加分 ${fmt(g.extra)}${g.cutSec > 0 ? `，被截掉 ${g.cutSec.toFixed(1)} 秒` : ''}` },
        svg('rect', { x: x0, y: y + 3, width: Math.max(1, xb - x0), height: laneH - 6, rx: 2, fill: color, 'fill-opacity': 0.9 }),
        xe > xb ? svg('rect', { x: xb, y: y + 3, width: Math.max(1, xe - xb), height: laneH - 6, rx: 2, fill: color, 'fill-opacity': 0.35, stroke: color, 'stroke-dasharray': '3 2' }) : null,
        g.cutSec > 0 ? svg('rect', { class: 'cut', x: xe, y: y + 5, width: Math.max(1, xn - xe), height: laneH - 10, rx: 2, fill: 'url(#tl-cut)', stroke: color, 'stroke-opacity': 0.5, 'stroke-dasharray': '1 2' }) : null,
        // 加分數字寫在段的右邊（淡色延長段上的字看不清楚）；右邊放不下就寫在左邊
        Math.max(xn, xe) + 4 + labelW <= Wd
          ? svg('text', { x: Math.max(xn, xe) + 4, y: y + 17, class: 'seg-num' }, label)
          : svg('text', { x: x0 - 4, y: y + 17, class: 'seg-num', 'text-anchor': 'end' }, label));
      grp.addEventListener('mousemove', tip);
      grp.addEventListener('mouseleave', hideTip);
      grp.addEventListener('focus', () => { const b = grp.getBoundingClientRect(); tip({ clientX: b.left, clientY: b.bottom }); });
      grp.addEventListener('blur', hideTip);
      kids.push(grp);
    });
    const step = tl.durationMs > 150000 ? 30000 : 20000;
    for (let t = 0; t <= tl.durationMs; t += step) kids.push(svg('text', { x: x(t), y: Ht - 6, 'text-anchor': 'middle', class: 'small' }, `${Math.round(t / 1000)}s`));
    const anyCut = one.segments.some((g) => g.cutSec > 0);
    wrap.replaceChildren(svg('svg', { class: 'timeline', width: Wd, height: Ht, viewBox: `0 0 ${Wd} ${Ht}` }, kids),
      h('div', { class: 'note' }, `實色＝演出技能秒數；虛線淡色＝快照延長；${anyCut ? '斜線＝被下一個技能截掉的部分（技能不疊加）；' : ''}數字＝這一段的加分。灰色長條＝每秒判定數（判定越密，技能越值錢）。`));
  }

  function renderMatrix(tl, sel) {
    const mx = X.positionMatrix(tl);
    const cur = new Set(sel.order.map((slot, k) => `${slot}:${k}`));
    const rows = mx.rows.filter((r) => r.cardId).map((r) => h('tr', {},
      h('th', { class: 'l', scope: 'row' }, shortName(r.name)),
      ...r.cells.map((v, k) => {
        const best = mx.colBest[k] === mx.rows.indexOf(r);
        return h('td', {
          class: 'mx' + (best ? ' best' : '') + (cur.has(`${r.slot}:${k}`) ? ' cur' : ''),
          style: `--a:${(0.08 + 0.42 * (v / mx.max)).toFixed(3)};--tc:${TYPE_VAR(r.type)}`,
          title: `${r.name} 排在技能 ${k + 1}：+${fmt(v)}${best ? '（這一欄最高）' : ''}`,
        }, fmt(v));
      }),
      h('td', { class: 'note' }, fmt(r.cells.reduce((a, b) => a + b, 0) / 5))));
    matrixWrap.replaceChildren(h('table', { class: 'matrix' },
      h('thead', {}, h('tr', {}, h('th', { class: 'l' }, '成員'), ...[1, 2, 3, 4, 5].map((k) => h('th', {}, `技能 ${k}`)), h('th', {}, '平均'))),
      h('tbody', {}, rows)),
      h('div', { class: 'note' }, '格子＝這位成員排在這個位置時的加分（顏色越深越多）；粗框＝這一欄最高；外框亮色＝目前時間軸的順序。任何一種順序的技能分＝每欄各取一格（每人一格）相加；平均欄＝預估平均裡這位成員的技能加分。'));
  }

  function render() {
    if (!el.getClientRects().length) return;
    const tl = A.timeline;
    if (!tl) { repBar.replaceChildren(); head.replaceChildren(); orderRow.replaceChildren(); matrixWrap.replaceChildren(); wrap.replaceChildren(h('div', { class: 'note' }, '—')); return; }
    const sel = ensureSel();
    const reps = X.representativeOrders(tl);
    renderControls(tl, sel, reps);
    const one = renderOrderRow(tl, sel);
    renderChart(tl, one);
    renderMatrix(tl, sel);
  }
  window.addEventListener('resize', debounce(() => { if (A.timeline && el.getClientRects().length) renderChart(A.timeline, X.singleOrderTimeline(A.timeline, ensureSel().order)); }, 150));
  /** 逐一檢視點了某一條：直接顯示那一種順序。 */
  function showOrder(order, label) {
    if (!A.timeline) return;
    setSel({ key: 'hist', label, order });
  }
  return { el, render, showBin, showOrder, currentKey: () => (A.timeline && ensureSel() ? A.tlSel.order.join('') : null), currentTotal: () => (A.timeline && ensureSel() ? X.orderRank(A.timeline, A.tlSel.order).total : null) };
}
