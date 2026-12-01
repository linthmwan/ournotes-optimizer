// 活動模式面板：本期活動、每欄的 pt／獎章加成標籤、評價分布、每場 pt／獎章／挑戰 pt（可選加速數）、活動編隊結果與比較、全曲目排行。
// 資料邏輯在 event-model.js；計算由 app.js 串接（活動編隊在 Web Worker）。
import { h, fmt, TYPE_VAR } from './ui-util.js';
import * as EM from './event-model.js';

export function buildEvent({ idx, A, act }) {
  const el = h('section', { class: 'panel event-panel', 'aria-label': '活動模式' });
  const pct = (x) => `${Number.isInteger(x) ? x : x.toFixed(1)}%`;
  const one = (x) => (x >= 100 ? fmt(x) : x.toFixed(1));

  function labelsTable(team, caption) {
    const L = EM.slotLabels(idx, A.state, team, A.event.status.event);
    return h('div', { class: 'tbl-wrap' },
      h('table', { class: 'ev-slots' },
        h('caption', {}, caption),
        h('thead', {}, h('tr', {}, h('th', {}, '欄'), h('th', {}, '團員（♪ pt 加成）'), h('th', {}, '快照（獎章加成）'))),
        h('tbody', {}, L.slots.map((s) => h('tr', { style: `--tc:${TYPE_VAR(s.cardType)}` },
          h('td', { class: 'num' }, `${s.slot + 1}${s.isLeader ? '★' : ''}`),
          h('td', {}, h('span', { class: 'bar' }), s.card, ' ', h('b', { class: 'ev-pt' + (s.point ? '' : ' zero') }, `♪ ${pct(s.point)}`)),
          h('td', {}, s.snap, ' ', h('b', { class: 'ev-it' + (s.item ? '' : ' zero') }, `獎章 ${pct(s.item)}`))))),
        h('tfoot', {}, h('tr', {}, h('td', {}, '合計'), h('td', {}, h('b', { class: 'ev-pt' }, `♪ +${pct(L.point)}`)), h('td', {}, h('b', { class: 'ev-it' }, `獎章 +${pct(L.item)}`))))));
  }

  function rankBars(ev) {
    return h('div', { class: 'ev-ranks', role: 'img', 'aria-label': '評價分布：' + EM.ranksText(ev.rankProbs) },
      EM.rankBars(idx, ev.rankProbs).map((r) => h('div', { class: 'ev-rank' + (r.p ? '' : ' zero') },
        h('span', { class: 'nm' }, r.name),
        h('span', { class: 'track' }, h('span', { class: 'fill', style: `width:${(r.p * 100).toFixed(1)}%` })),
        h('span', { class: 'num' }, `${Math.round(r.p * 100)}%`))));
  }

  function rewardLine(ev) {
    const r = EM.rewardAtBoost(idx, A.event.status.event, ev.rankProbs, ev.bonus, A.event.boost);
    return h('div', { class: 'ev-reward' },
      h('div', {}, h('small', {}, '每場活動 pt'), h('b', { class: 'big' }, one(r.point))),
      h('div', {}, h('small', {}, '每場活動獎章'), h('b', { class: 'big' }, one(r.item))),
      h('div', {}, h('small', {}, '挑戰 pt'), h('b', { class: 'big' }, one(r.challengePoint))),
      h('div', { class: 'note' }, `120 種技能順序的期望值；加速 ${A.event.boost} 個（${A.event.boost ? `×${A.event.boost * 5}` : '×1'}）。平均分數 ${fmt(ev.score.total)}，綜合力 ${fmt(ev.power.total)}。`));
  }

  function compareTable(res) {
    const rows = [
      ['推薦隊', res.evals.best, res.team],
      ['目前的隊', A.event.curEval, A.team],
      ['分數最高隊', res.evals.scoreBest, res.compare.scoreBest?.team],
      ['加成最高隊', res.evals.bonusBest, res.compare.bonusBest?.team],
    ].filter((r) => r[1]);
    const ev = A.event.status.event;
    return h('div', { class: 'tbl-wrap' },
      h('table', { class: 'ev-compare' },
        h('thead', {}, h('tr', {}, ['隊伍', '平均分數', '評價分布', 'pt 加成', '獎章加成', '每場 pt', '每場獎章', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map(([name, e, team], i) => {
          const r = EM.rewardAtBoost(idx, ev, e.rankProbs, e.bonus, A.event.boost);
          const same = rows.slice(0, i).find((x) => EM.teamKey(x[2]) === EM.teamKey(team));
          return h('tr', { class: name === '推薦隊' ? 'best' : '' },
            h('td', {}, name, same ? h('small', { class: 'note' }, `（＝${same[0]}）`) : null),
            h('td', { class: 'num' }, fmt(e.score.total)),
            h('td', {}, EM.ranksText(e.rankProbs)),
            h('td', { class: 'num' }, `+${pct(e.bonus.point / 100)}`),
            h('td', { class: 'num' }, `+${pct(e.bonus.item / 100)}`),
            h('td', { class: 'num' }, one(r.point)),
            h('td', { class: 'num' }, one(r.item)),
            h('td', {}, name === '目前的隊' || !team ? null : h('button', { onclick: () => act.applyTeam(team, `已套用${name}`) }, '套用')));
        }))));
  }

  function topList() {
    const t = A.event.table;
    if (!t) return h('div', { class: 'note' }, `沒有活動總表（${EM.EVENT_TABLE_COMMAND}）。`);
    const rows = EM.topSongs(t, A.event.objective, A.event.boost, 10);
    const stale = EM.eventTableStale(t, A.state, A.event.status.event);
    return h('div', {},
      stale ? h('div', { class: 'warn' }, `活動總表是用別的持有資料或別期活動產生的，排行可能不準（重算：${EM.EVENT_TABLE_COMMAND}）。`) : null,
      h('div', { class: 'tbl-wrap' },
        h('table', { class: 'ev-top' },
          h('thead', {}, h('tr', {}, ['#', '歌（EXPERT）', '最佳隊的評價', '每場 pt', '每場獎章', '使用者活動隊 pt／獎章'].map((x) => h('th', {}, x)))),
          h('tbody', {}, rows.map((r, i) => h('tr', { class: r.id === A.songId ? 'on' : '' },
            h('td', { class: 'num' }, i + 1),
            h('td', {}, h('button', { class: 'linkish', onclick: () => act.selectSong(r.id) }, `${r.title}`), h('small', { class: 'note' }, ` Lv${r.level}${r.proven ? '' : '・未證明'}`)),
            h('td', {}, r.ranks.slice().sort((a, b) => b[0] - a[0]).filter((x) => x[1] > 0).map((x) => `${idx.game.eventCommon.scoreRankNames[x[0]]} ${Math.round(x[1] * 100)}%`).join('・')),
            h('td', { class: 'num' }, one(r.point)),
            h('td', { class: 'num' }, one(r.item)),
            h('td', { class: 'num note' }, r.current ? `${one(r.current.point)}／${one(r.current.item)}` : '—')))))),
      h('div', { class: 'note' }, A.event.objective === 'mix'
        ? '「兩者各半」的排行用每首的 pt 最佳隊與獎章最佳隊估計（總表不存兩者各半的最佳隊，選了那首歌才當場算）。每場 pt 與獎章分別是兩隊各自的值。'
        : `每首都是在模型內求出的最佳隊（${A.event.objective === 'point' ? 'pt' : '獎章'}）；最右欄是使用者 11/30 的活動隊在那首歌的值。`));
  }

  function render() {
    el.hidden = !A.event.on;
    if (!A.event.on) return;
    const st = A.event.status;
    const ev = st.event;
    const objChips = h('div', { class: 'chips', role: 'group', 'aria-label': '最佳化目標' }, EM.OBJECTIVES.map((o) =>
      h('button', { class: 'chip' + (o.id === A.event.objective ? ' on' : ''), 'aria-pressed': String(o.id === A.event.objective), title: o.hint, onclick: () => act.setEventObjective(o.id) }, o.label)));
    const boostSel = h('select', { 'aria-label': '消耗的 LIVE BOOST 數', onchange: (e) => act.setEventBoost(Number(e.target.value)) },
      EM.BOOSTS.map((n) => h('option', { value: n, selected: n === A.event.boost }, n ? `${n} 個（×${n * 5}）` : '0 個（×1）')));
    boostSel.value = String(A.event.boost);
    const res = A.event.result;
    const parts = [
      h('h2', {}, '活動模式', h('span', { class: 'note', style: 'font-weight:400;letter-spacing:0' }, st.text)),
    ];
    if (!ev) {
      el.replaceChildren(...parts);
      return;
    }
    parts.push(
      h('div', { class: 'ev-ctl' },
        h('span', {}, '目標'), objChips,
        h('label', {}, '加速 ', boostSel),
        h('button', { class: 'primary', disabled: A.event.busy, onclick: () => act.runEvent() }, A.event.busy ? '計算中…' : '活動編隊'),
        A.event.busy ? h('span', { class: 'note' }, `背景計算中（兩者各半約 20 秒～1 分半，pt 或獎章約 2～10 秒；可以繼續操作）`) : null),
      h('div', { class: 'warn' }, EM.POWER_GAP_NOTE),
    );
    if (A.event.err) parts.push(h('div', { class: 'err' }, A.event.err));
    if (A.event.curEval) {
      parts.push(h('h3', {}, '目前的隊伍'), labelsTable(A.team, '目前隊伍每欄的活動加成（與遊戲樂團確認畫面的標籤相同）'), h('div', { class: 'ev-row' }, rankBars(A.event.curEval), rewardLine(A.event.curEval)));
    }
    if (res?.evals?.best) {
      parts.push(
        h('h3', {}, '推薦隊伍', h('span', { class: 'note' }, ` ${res.proven ? '在模型內已證明最佳' : `未能證明最佳（上界 ${res.upperBound?.toFixed(3)}）`}・${(res.stats.ms / 1000).toFixed(1)} 秒`)),
        labelsTable(res.team, '推薦隊每欄的活動加成'),
        h('div', { class: 'ev-row' }, rankBars(res.evals.best), rewardLine(res.evals.best)),
        h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => act.applyTeam(res.team, '已套用活動推薦隊') }, '套用推薦隊'), EM.teamKey(res.team) === EM.teamKey(A.team) ? h('span', { class: 'note' }, '目前的隊就是推薦隊') : null),
        h('h3', {}, '比較'), compareTable(res),
        h('div', { class: 'note' }, res.notes.join(' ')),
      );
    } else if (!A.event.busy) {
      parts.push(h('div', { class: 'note', style: 'margin-top:8px' }, '按「活動編隊」找這首歌每場期望報酬最高的隊伍（沿用上方的鎖卡／鎖快照與 PERFECT 率）。'));
    }
    parts.push(h('h3', {}, '全曲目：每場期望報酬最高的歌'), topList());
    el.replaceChildren(...parts);
  }
  return { el, render };
}
