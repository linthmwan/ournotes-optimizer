// 分數卡（預估平均、範圍、綜合力、與最佳隊的差距、驗證徽章、警示）＋分數機率分布（120 種發動順序：逐一／分布兩種檢視、可拖曳的目標分數線）。
import { h, fmt, svg, showTip, hideTip, debounce } from './ui-util.js?v=20261230-7';
import { icon, bandArt, rankBadge } from './ui-music.js?v=20261230-7';
import * as W from './workbench-model.js?v=20261230-7';

const POWER_NOTE = '已用你帳號的28 支隊伍（27 支畫面抄錄＋1 支口述）＋10 組帶歌曲的樂團確認畫面（原本 6 組選歌對照＋〈Symbol III〉〈KiLLKiSS〉的母雞卡、〈春日影〉兩個版本的 MyGO 隊）對上遊戲畫面（誤差 0），含樂曲屬性加成與拿手樂曲加成';
const SCORE_NOTE = '16 筆實打全部落在預測範圍內（validation/）；〈KiLLKiSS〉整場錄影逐顆驗證了單顆分數、技能時間與連擊表（docs/decisions.md D18）。LIFE≥900 型技能有 2 場支持（mvp-assumptions C8）';

const VIEW_KEY = 'ournotes-optimizer:histView';
const JUDGE_NOTE = '斷連擊模型：判定分數%、哪些判定斷 COMBO、LIFE 扣血都來自 master data；BAD／MISS 讓 COMBO 歸零後從頭累計，已由〈KiLLKiSS〉整場錄影直接看到，3 筆有 MISS 的實打都在範圍內（D18）。GREAT／GOOD 的位置未知時用期望值；GOOD 與判定型技能的互動還沒實測';

export function buildScore({ idx, A, onRetry = null, onJudgements = () => {}, onBin = null, onOrder = null, currentOrderTotal = () => null, currentOrderKey = () => null, getSorted = () => null, orderText = () => '' }) {
  const card = h('section', { class: 'panel summary', 'aria-label': '分數', 'aria-live': 'polite' });

  const histWrap = h('div');
  // 輸入框 ↔ 目標線雙向同步：打字時只動線與機率，不改輸入框的字
  const onTargetInput = (fromInput) => { const v = Number(target.value); if (Number.isFinite(v) && v > 0) setTarget(v, { fromInput }); };
  const target = h('input', { type: 'number', step: 10000, min: 0, style: 'width:130px', 'aria-label': '目標分數', oninput: () => onTargetInput(true), onchange: () => onTargetInput(false) });
  const viewBtns = h('div', { class: 'seg-btns small', role: 'group', 'aria-label': '分數分布的檢視方式' });
  const probEl = h('span', { class: 'prob' });
  const hist = h('section', { class: 'panel', 'aria-label': '分數機率分布' },
    h('div', { class: 'sec-h' }, viewBtns, h('span', { class: 'note' }, matchMedia('(pointer: coarse)').matches ? '手指左右滑過長條看分數，放開就顯示那一種的技能時間軸。' : '點選長條，查看對應的技能時間軸。')),
    histWrap,
    h('div', { class: 'hist-ctl' }, h('label', { class: 'note' }, '目標分數 ', target), h('span', { class: 'note' }, '達到目標的機率'), probEl));

  // ---- 進階：填實際判定數（GREAT／GOOD／BAD／MISS、最大 COMBO）→ 分數改用斷連擊模型（src/engine/breaks.js）----
  let jOpen = false, breakdownOpen = false;
  function judgePanel() {
    const n = A.pc?.n ?? 0;
    const cur = A.opts.judgements ?? {};
    const fields = [['great', 'GREAT'], ['good', 'GOOD'], ['bad', 'BAD'], ['miss', 'MISS']];
    const ins = Object.fromEntries(fields.map(([k, label]) => [k, h('input', { type: 'number', min: 0, max: n, step: 1, value: cur[k] ?? 0, 'aria-label': label, style: 'width:64px', oninput: () => upd() })]));
    const mc = h('input', { type: 'number', min: 0, max: n, step: 1, value: cur.maxCombo ?? '', placeholder: '不知道', 'aria-label': '最大 COMBO', style: 'width:84px' });
    const perfectEl = h('b', { class: 'num' });
    const msg = h('span', { class: 'note' });
    const read = () => Object.fromEntries(fields.map(([k]) => [k, Math.max(0, Math.floor(Number(ins[k].value) || 0))]));
    function upd() {
      const j = read();
      const rest = n - j.great - j.good - j.bad - j.miss;
      perfectEl.textContent = rest >= 0 ? fmt(rest) : '—';
      msg.textContent = rest < 0 ? `加總超過總判定數 ${fmt(n)}` : '';
    }
    upd();
    const apply = () => {
      const j = read();
      if (n - j.great - j.good - j.bad - j.miss < 0) return;
      const m = mc.value === '' ? null : Math.floor(Number(mc.value));
      jOpen = true;
      onJudgements({ ...j, maxCombo: Number.isFinite(m) ? m : null });
    };
    const d = h('details', { class: 'jcounts', ontoggle: (e) => { jOpen = e.target.open; } },
      h('summary', {}, A.opts.judgements ? `依判定數計算中（${W.judgementText(A.opts.judgements)}）` : '輸入實際判定數'),
      h('div', { class: 'jrow' },
        h('span', { class: 'note' }, 'PERFECT'), perfectEl,
        ...fields.map(([k, label]) => h('label', { class: 'note' }, label, ' ', ins[k])),
        h('label', { class: 'note', title: '結算畫面的最大 COMBO。BAD＋MISS 只有 1 個時，可以算出它在第幾個音符' }, '最大 COMBO ', mc),
        h('button', { class: 'primary', onclick: apply }, '套用'),
        A.opts.judgements ? h('button', { onclick: () => { jOpen = false; onJudgements(null); } }, '清除（回到 PERFECT 率）') : null,
        msg),
      h('div', { class: 'note' }, `總判定數 ${fmt(n)}（含長押／滑條節點）。BAD、MISS 會讓 COMBO 歸零並扣 LIFE（50／100）；位置不知道時，範圍包含「發生在哪裡」造成的差異。換歌或換難度會清除。`));
    d.open = jOpen;
    return d;
  }

  function renderCard() {
    const cur = A.cur;
    if (!cur) {
      card.replaceChildren(h('div', { class: 'sum-item' }, h('div', { class: 'lb' }, '預估分數'), h('div', { class: 'note' }, A.loadErr || A.teamErr || '計算中…'),
        A.loadErr && !A.pc && onRetry && h('button', { class: 'primary', onclick: onRetry }, '重試')));
      return;
    }
    const { power, score } = cur;
    const trial = W.bandSkillTrial(idx, A.team);
    const trialNote = '純團編組、同團人數或歌曲樂團加成依技能說明試算，尚未用遊戲實測。';
    const js = cur.jscore; // 依判定數（含 BAD／MISS 斷連擊）的預估；沒填判定數時是 null
    const gap = A.freeBest != null ? W.gapPct(score.total, A.freeBest) : null;
    const item = (label, value, cls = '', extra = null) => h('div', { class: 'sum-item' }, h('div', { class: 'lb' }, label, extra), h('div', { class: 'v ' + cls }, value));
    const jt = A.opts.judgements;
    const hasBreak = !!(jt && (jt.bad || jt.miss));
    const posText = hasBreak && js && !js.positions.known ? `・${jt.maxCombo != null ? `最大 COMBO ${fmt(jt.maxCombo)}` : '斷連擊位置未知'}` : '';
    const total = js?.total ?? score.total;
    const main = h('div', { class: 'sum-item sum-main' },
      h('div', { class: 'lb', title: js ? JUDGE_NOTE : SCORE_NOTE },
        js ? ['預估分數（依判定數）', h('span', { class: 'badge trial', tabindex: '0' }, hasBreak ? '斷連擊已錄影驗證' : '試算')]
          : [icon('chart', 16), '預估平均分數'],
        rankBadge(idx, A.songId, total, null, true)),
      h('div', { class: 'score-main' }, fmt(total)),
      js && h('div', { class: 'note' }, `${W.judgementText(jt)}${posText}；不含斷連擊時 ${fmt(js.noBreak.total)}`));
    const breakdown = h('details', { class: 'breakdown', open: breakdownOpen, ontoggle: e => { breakdownOpen = e.target.open; } },
      h('summary', {}, '分數說明'),
      js
        ? item(hasBreak && !js.positions.known ? '範圍（順序 × 斷連擊位置）' : '分數範圍（120 種順序）', `${fmt(js.range.min)} – ${fmt(js.range.max)}`)
        : item('分數範圍（120 種順序）', `${fmt(score.range.min)} – ${fmt(score.range.max)}`),
      !js && h('div', { class: 'note' }, `基礎 ${fmt(score.parts.base)} · COMBO ${fmt(score.parts.combo)} · 技能 ${fmt(score.parts.skills)}`),
      h('div', { class: 'note' }, A.headExtra));
    const row = h('div', { class: 'sum-row' },
      item('綜合力', fmt(power.total), '', trial.power
        ? h('span', { class: 'badge trial', title: trialNote, tabindex: '0' }, '試算')
        : h('span', { class: 'badge ok', title: POWER_NOTE, tabindex: '0' }, '已驗證')),
      item('與最佳隊伍相比', gap == null ? '—' : Math.abs(gap) < 0.005 ? '最佳隊伍' : `${gap.toFixed(2)}%${Math.abs(gap) < W.NOISE_PCT ? '（差不多）' : ''}`, gap == null ? '' : gap < -0.005 ? 'gap-neg' : 'gap-zero'));
    const kids = [h('div', { class: 'score-hero' }, bandArt(card, A.song()), main, row),
      h('div', { class: 'score-options' }, breakdown, judgePanel())];
    if (trial.score) kids.push(h('div', { class: 'note' }, trialNote));
    if (js?.notes?.length && hasBreak) kids.push(h('div', { class: 'note' }, js.notes.join('；') + '。分數分布、技能時間軸、隊伍比較仍以「不含斷連擊」計算。'));
    if (A.judgeErr) kids.push(h('div', { class: 'warn' }, A.judgeErr));
    const mm = W.chartMismatch(A.song?.()?.charts?.[A.diff]);
    if (mm) kids.push(h('div', { class: 'warn' }, h('b', {}, '譜面資料與遊戲不符：'), `我們的譜面資料有 ${mm.chart} 個判定，遊戲是 ${mm.game} 個（${mm.delta > 0 ? '+' : ''}${mm.delta}）。多出或少掉的是長押中間的小判定（10%），通常只影響約 0.1%，但這首的預估沒有判定數相符的歌那麼可靠。`));
    const un = [...new Set([...(power.unsupported || []), ...(score.unsupported || [])])];
    if (un.length) kids.push(h('div', { class: 'warn' }, h('b', {}, '有效果還沒算進去：'), '實際數字可能更高或更低。', h('ul', {}, un.map((u) => h('li', {}, u)))));
    if (score.warnings?.length) kids.push(h('div', { class: 'warn' }, h('b', {}, '持有資料不完整：'), '到「帳號資料」補上，預估才準。', h('ul', {}, score.warnings.map((u) => h('li', {}, u)))));
    const byChar = new Map();
    A.team.slots.forEach((s, i) => { if (s.cardId) { const c = idx.cards.get(s.cardId).characterId; byChar.set(c, [...(byChar.get(c) ?? []), i + 1]); } });
    for (const [c, v] of byChar) if (v.length > 1) kids.push(h('div', { class: 'warn' }, `同一角色重複：${idx.characters.get(c)?.name}（第 ${v.join('、')} 格）。遊戲不允許，分數僅供參考。`));
    if (A.team.slots.some((s) => !s.cardId)) kids.push(h('div', { class: 'warn' }, '隊伍還沒滿 5 人。'));
    card.replaceChildren(...kids);
  }

  // ---- 分數分布：兩種檢視（逐一＝120 種順序由低到高各一條；分布＝24 格直方圖），目標分數線可拖曳 ----
  function readView() { try { return localStorage.getItem(VIEW_KEY) === 'dist' ? 'dist' : 'each'; } catch { return 'each'; } }
  A.histView = A.histView ?? readView();
  function setView(v) {
    A.histView = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* 無痕模式等：不記也沒關係 */ }
    const t0 = performance.now();
    renderHist();
    A.histSwitchMs = performance.now() - t0; // 切換耗時（驗收時量測用）
  }
  function renderViewBtns() {
    viewBtns.replaceChildren(...[['each', '逐一（120 種）'], ['dist', '分布']].map(([k, label]) => h('button', {
      class: A.histView === k ? 'on' : '', 'aria-pressed': String(A.histView === k), onclick: () => setView(k),
    }, label)));
  }

  /** 目標分數線：拖曳（滑鼠／觸控）、鍵盤（←→↑↓，Shift＝細調，Home／End），與輸入框雙向同步；拖的時候只更新線與數字，不重畫整張圖。 */
  function targetHandle({ svgEl, orient, scale, lo, hi, x0, x1, onMove }) {
    const g = svg('g', { class: 'tgt', tabindex: '0', role: 'slider', 'aria-label': '目標分數線（可拖曳，或用方向鍵調整）', 'aria-valuemin': lo, 'aria-valuemax': hi });
    const hit = svg('rect', { class: 'tgt-hit' });
    const grip = svg('rect', { class: 'tgt-hit' }); // 把手周圍加大，手指才按得到
    const line = svg('line', { class: 'target' });
    const knob = svg('rect', { class: 'tgt-knob', rx: 3 });
    const label = svg('text', { class: 'tgt-label' });
    g.append(hit, grip, line, knob, label);
    // 觸控時瀏覽器會把拖曳當成捲動頁面並中斷操作；SVG 的 g 不一定吃 touch-action，所以直接擋 touchstart。
    g.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    const set = (el, o) => { for (const [k, v] of Object.entries(o)) el.setAttribute(k, v); };
    function place(v) {
      const p = scale.toPx(Math.min(hi, Math.max(lo, v)));
      if (orient === 'v') { // 直線（分布圖：橫軸是分數）
        set(hit, { x: p - 7, y: x0, width: 14, height: x1 - x0 });
        set(line, { x1: p, x2: p, y1: x0, y2: x1 });
        set(knob, { x: p - 5, y: x0 - 2, width: 10, height: 12 });
        set(grip, { x: p - 20, y: x0 - 12, width: 40, height: 40 });
        const right = p < (scale.p0 + scale.p1) / 2;
        set(label, { x: right ? p + 8 : p - 8, y: x0 + 9, 'text-anchor': right ? 'start' : 'end' });
      } else { // 橫線（逐一圖：縱軸是分數）
        set(hit, { x: x0, y: p - 7, width: x1 - x0, height: 14 });
        set(line, { x1: x0, x2: x1, y1: p, y2: p });
        set(knob, { x: x1 - 12, y: p - 5, width: 12, height: 10 });
        set(grip, { x: x1 - 36, y: p - 20, width: 44, height: 40 });
        const below = p < (scale.p0 + scale.p1) / 2;
        set(label, { x: x1 - 16, y: below ? p + 14 : p - 5, 'text-anchor': 'end' });
      }
      label.textContent = `目標 ${fmt(v)}`;
      g.setAttribute('aria-valuenow', v);
      g.setAttribute('aria-valuetext', `目標 ${fmt(v)}`);
    }
    const toLocal = (e) => {
      const r = svgEl.getBoundingClientRect();
      const W0 = Number(svgEl.getAttribute('width')) || r.width;
      const H0 = Number(svgEl.getAttribute('height')) || r.height;
      return orient === 'v' ? (e.clientX - r.left) * (W0 / r.width) : (e.clientY - r.top) * (H0 / r.height);
    };
    let dragging = false;
    const move = (e) => onMove(W.clampTarget(scale.toValue(toLocal(e)), lo, hi));
    g.addEventListener('pointerdown', (e) => { dragging = true; g.setPointerCapture(e.pointerId); g.classList.add('drag'); e.preventDefault(); g.focus(); hideTip(); move(e); });
    g.addEventListener('pointermove', (e) => { if (dragging) move(e); });
    const end = (e) => { if (!dragging) return; dragging = false; g.classList.remove('drag'); try { g.releasePointerCapture(e.pointerId); } catch { /* 已釋放 */ } };
    g.addEventListener('pointerup', end);
    g.addEventListener('pointercancel', end);
    g.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 1000 : 10000;
      const cur = A.target ?? lo;
      let v = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v = cur + step;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v = cur - step;
      else if (e.key === 'Home') v = lo;
      else if (e.key === 'End') v = hi;
      if (v == null) return;
      e.preventDefault();
      onMove(W.clampTarget(v, lo, hi));
    });
    return { g, place };
  }

  let live = null; // 目前這張圖的即時更新器：update(target, { fromInput })
  function setTarget(v, opts = {}) {
    A.target = v;
    live?.update(v, opts);
  }

  function renderHist() {
    if (!hist.getClientRects().length) return;
    renderViewBtns();
    const cur = A.cur;
    live = null;
    if (!cur?.score?.range?.scores) { histWrap.replaceChildren(h('div', { class: 'note' }, '—')); probEl.textContent = '—'; return; }
    const xs = cur.score.range.scores;
    const lo = xs[0], hi = xs[xs.length - 1];
    if (A.target == null) A.target = Math.round(cur.score.total / 10000) * 10000;
    const Wd = Math.max(300, Math.round(histWrap.clientWidth || 640));
    const ct = currentOrderTotal();
    const out = A.histView === 'dist' ? drawDist({ xs, lo, hi, Wd, cur, ct }) : drawEach({ xs, lo, hi, Wd, cur, ct });
    histWrap.replaceChildren(out.svgEl, h('div', { class: 'note' }, out.note));
    live = {
      update(v, { fromInput = false } = {}) {
        out.handle.place(v);
        out.paint(v);
        const p = W.probAtLeast(xs, v);
        probEl.textContent = `${(p * 100).toFixed(1)}%`;
        probEl.title = `120 種順序中有 ${Math.round(p * 120)} 種 ≥ ${fmt(v)}`;
        if (!fromInput) target.value = v;
      },
    };
    live.update(A.target);
  }

  function attachTip(el, content) {
    const tip = (ev) => showTip(ev, content());
    el.addEventListener('mousemove', tip);
    el.addEventListener('mouseleave', hideTip);
    el.addEventListener('focus', () => { const bb = el.getBoundingClientRect(); tip({ clientX: bb.left, clientY: bb.top }); });
    el.addEventListener('blur', hideTip);
  }

  /** 分布：24 格直方圖。點長條 → 時間軸顯示該區間裡的一種順序。目標線是直線、左右拖。 */
  function drawDist({ xs, lo, hi, Wd, cur, ct }) {
    const hg = W.histogram(xs, 24);
    const Ht = 200, padL = 8, padR = 8, padT = 16, padB = 36;
    const sx = W.makeScale(hg.lo, hg.hi, padL, Wd - padR);
    const y = (c) => padT + (1 - c / hg.maxCount) * (Ht - padT - padB);
    const bars = hg.bins.map((b, i) => {
      const isLast = i === hg.bins.length - 1;
      const pick = () => { if (b.count && onBin) onBin(b.lo, b.hi, isLast); };
      const r = svg('rect', { class: 'bar' + (b.count && onBin ? ' click' : ''), x: sx.toPx(b.lo) + 1, y: y(b.count), width: Math.max(1, sx.toPx(b.hi) - sx.toPx(b.lo) - 2), height: Math.max(0, Ht - padB - y(b.count)), tabindex: b.count ? '0' : null, role: b.count && onBin ? 'button' : null, 'aria-label': `${fmt(b.lo)}～${fmt(b.hi)}：${b.count} 種順序${onBin ? '，按 Enter 在技能時間軸顯示' : ''}` });
      attachTip(r, () => [h('b', {}, `${fmt(b.lo)}～${fmt(b.hi)}`), h('div', {}, `${b.count} / 120 種順序（${(b.p * 100).toFixed(1)}%）`), b.count && onBin ? h('div', { class: 'note' }, '點一下：在技能時間軸看這一條裡的順序') : null]);
      r.addEventListener('click', pick);
      r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      return { r, b };
    });
    const mx = sx.toPx(cur.score.total);
    const cx = ct == null ? null : sx.toPx(ct);
    const svgEl = svg('svg', { class: 'hist', width: Wd, height: Ht, viewBox: `0 0 ${Wd} ${Ht}`, role: 'group', 'aria-label': `分數分布：最低 ${fmt(lo)}、平均 ${fmt(cur.score.total)}、最高 ${fmt(hi)}` },
      ...bars.map((x) => x.r),
      svg('line', { class: 'axis', x1: padL, x2: Wd - padR, y1: Ht - padB, y2: Ht - padB }),
      svg('line', { class: 'mean', x1: mx, x2: mx, y1: padT, y2: Ht - padB }),
      svg('text', { x: mx, y: Ht - padB + 26, 'text-anchor': 'middle' }, `平均 ${fmt(cur.score.total)}`),
      cx == null ? null : svg('g', { class: 'cur-order' }, svg('line', { x1: cx, x2: cx, y1: padT - 4, y2: Ht - padB }), svg('path', { d: `M${cx - 5},${padT - 7} L${cx + 5},${padT - 7} L${cx},${padT} Z` }), svg('title', {}, `技能時間軸目前的順序：${fmt(ct)}`)),
      svg('text', { x: padL, y: Ht - padB + 14 }, fmt(lo)),
      svg('text', { x: Wd - padR, y: Ht - padB + 14, 'text-anchor': 'end' }, fmt(hi)));
    const handle = targetHandle({ svgEl, orient: 'v', scale: sx, lo, hi, x0: padT - 4, x1: Ht - padB, onMove: (v) => setTarget(v) });
    svgEl.append(handle.g);
    return {
      svgEl, handle,
      paint: (v) => { for (const { r, b } of bars) r.classList.toggle('hit', b.hi > v); },
      note: `黃線＝目標分數（可左右拖曳）；亮色長條＝含高於目標的順序；${ct == null ? '' : `▼ 青線＝技能時間軸目前的順序（${fmt(ct)}）；`}點長條可在時間軸看那一區的順序。`,
    };
  }

  /** 逐一：120 種順序由低到高排成 120 條，高度＝分數（縱軸不從 0 起）。點一條 → 時間軸顯示那一種。目標線是橫線、上下拖。 */
  function drawEach({ xs, lo, hi, Wd, cur, ct }) {
    const sorted = getSorted() ?? xs.map((total) => ({ total, order: null }));
    const Ht = 200, padL = 74, padR = 8, padT = 12, padB = 28;
    const d = W.scoreDomain(lo, hi);
    const sy = W.makeScale(d.lo, d.hi, Ht - padB, padT);
    const n = sorted.length;
    const colW = (Wd - padL - padR) / n;
    const base = Ht - padB;
    const curKey = currentOrderKey();
    const kids = [];
    for (const t of W.niceTicks(d.lo, d.hi, 4)) {
      const yy = sy.toPx(t);
      kids.push(svg('line', { class: 'grid', x1: padL, x2: Wd - padR, y1: yy, y2: yy }), svg('text', { x: padL - 6, y: yy + 4, 'text-anchor': 'end' }, fmt(t)));
    }
    let focusIdx = Math.max(0, sorted.findIndex((o) => o.order && o.order.join('') === curKey));
    const bars = sorted.map((o, i) => {
      const x = padL + i * colW;
      const isCur = !!(o.order && o.order.join('') === curKey);
      const vis = svg('rect', { class: 'bar' + (isCur ? ' cur' : ''), x: x + colW * 0.12, y: sy.toPx(o.total), width: Math.max(1, colW * 0.76), height: Math.max(1, base - sy.toPx(o.total)) });
      const hitR = svg('rect', { class: 'col-hit', x, y: padT, width: colW, height: base - padT });
      const g = svg('g', { class: 'col' + (o.order && onOrder ? ' click' : '') }, vis, hitR);
      const content = () => [h('b', {}, fmt(o.total)), h('div', {}, `由低到高第 ${i + 1}／${n} 種（贏過 ${sorted.filter((p) => p.total < o.total).length} 種）`), o.order ? h('div', {}, '順序：' + orderText(o.order)) : null, o.order && onOrder ? h('div', { class: 'note' }, '點一下：在技能時間軸看這一種') : null];
      attachTip(g, content);
      // 觸控已在放開手指時選好，這裡只處理滑鼠
      g.addEventListener('click', (e) => { if (e.pointerType !== 'touch' && o.order && onOrder) onOrder(o.order, i, n); });
      return { vis, o, g, content, isCur };
    });
    const colsG = svg('g', { class: 'cols', tabindex: '0', role: 'slider', 'aria-label': '120 種順序，由低到高（←→ 選一條，Enter 在技能時間軸顯示）', 'aria-valuemin': 1, 'aria-valuemax': n }, bars.map((b) => b.g));
    const describe = () => {
      colsG.setAttribute('aria-valuenow', focusIdx + 1);
      colsG.setAttribute('aria-valuetext', `第 ${focusIdx + 1}／${n} 種，${fmt(sorted[focusIdx].total)} 分`);
    };
    describe();
    // 手機上每條只有 2 px 寬：手指左右滑動看數字，放開才選那一條。
    let scrub = null;
    const at = (e) => {
      const box = svgEl.getBoundingClientRect();
      const x = (e.clientX - box.left) * (Wd / box.width) - padL;
      return Math.max(0, Math.min(n - 1, Math.floor(x / colW)));
    };
    colsG.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { scrub = e.pointerId; colsG.setPointerCapture(e.pointerId); focusIdx = at(e); showFocus(); } });
    colsG.addEventListener('pointermove', (e) => { if (scrub === e.pointerId) { focusIdx = at(e); showFocus(); } });
    colsG.addEventListener('pointercancel', () => { scrub = null; hideTip(); });
    colsG.addEventListener('pointerup', (e) => {
      if (scrub !== e.pointerId) return;
      scrub = null;
      hideTip();
      const o = sorted[focusIdx];
      if (o.order && onOrder) onOrder(o.order, focusIdx, n);
    });
    const showFocus = () => {
      describe();
      bars.forEach((b, i) => b.vis.classList.toggle('kfocus', i === focusIdx));
      const bb = bars[focusIdx].vis.getBoundingClientRect();
      showTip({ clientX: bb.left, clientY: bb.top - 40 }, bars[focusIdx].content());
    };
    colsG.addEventListener('focus', showFocus);
    colsG.addEventListener('blur', () => { bars.forEach((b) => b.vis.classList.remove('kfocus')); hideTip(); });
    colsG.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') focusIdx = Math.min(n - 1, focusIdx + 1);
      else if (e.key === 'ArrowLeft') focusIdx = Math.max(0, focusIdx - 1);
      else if (e.key === 'Home') focusIdx = 0;
      else if (e.key === 'End') focusIdx = n - 1;
      else if (e.key === 'Enter' || e.key === ' ') { const o = sorted[focusIdx]; if (o.order && onOrder) onOrder(o.order, focusIdx, n); e.preventDefault(); return; }
      else return;
      e.preventDefault();
      showFocus();
    });
    const my = sy.toPx(cur.score.total);
    const curBar = bars.find((b) => b.isCur);
    const svgEl = svg('svg', { class: 'hist each', width: Wd, height: Ht, viewBox: `0 0 ${Wd} ${Ht}`, role: 'group', 'aria-label': `120 種順序的分數，由低到高：最低 ${fmt(lo)}、平均 ${fmt(cur.score.total)}、最高 ${fmt(hi)}` },
      ...kids,
      svg('line', { class: 'axis', x1: padL, x2: Wd - padR, y1: base, y2: base }),
      colsG,
      svg('line', { class: 'mean', x1: padL, x2: Wd - padR, y1: my, y2: my, 'pointer-events': 'none' }),
      svg('text', { x: padL + 4, y: my - 4, class: 'mean-label' }, `平均 ${fmt(cur.score.total)}`),
      curBar ? svg('path', { class: 'cur-mark', d: `M${+curBar.vis.getAttribute('x') + colW * 0.38 - 5},${+curBar.vis.getAttribute('y') - 9} l10,0 l-5,7 Z` }) : null,
      svg('text', { x: padL, y: Ht - 8 }, '最低'),
      svg('text', { x: Wd - padR, y: Ht - 8, 'text-anchor': 'end' }, '最高'),
      svg('text', { x: (padL + Wd - padR) / 2, y: Ht - 8, 'text-anchor': 'middle' }, '← 120 種發動順序，由低到高 →'));
    const handle = targetHandle({ svgEl, orient: 'h', scale: sy, lo, hi, x0: padL, x1: Wd - padR, onMove: (v) => setTarget(v) });
    svgEl.append(handle.g);
    return {
      svgEl, handle,
      paint: (v) => { for (const b of bars) b.vis.classList.toggle('hit', b.o.total >= v); },
      note: `每一條＝一種發動順序（高度＝分數，縱軸從 ${fmt(Math.round(d.lo))} 起，不是從 0）。黃線＝目標分數（可上下拖曳），亮色＝達到目標的順序；${ct == null ? '' : `▼ 青色＝技能時間軸目前的順序（${fmt(ct)}）；`}點一條可在時間軸看那一種。`,
    };
  }
  window.addEventListener('resize', debounce(() => renderHist(), 150));
  return { card, hist, render() { renderCard(); renderHist(); }, renderHist, resetTarget() { A.target = null; } };
}
