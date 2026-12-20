// 活動模式面板：最上面依目的（活動 pt／獎章／兩者兼顧／最高分）直接列出歌和隊伍（資料來自活動總表）；
// 下面的「進階」是原本的做法：本期活動、每欄的 pt／獎章加成標籤、評價分布、每場 pt／獎章／挑戰 pt（可選加速數）、活動編隊結果與比較、全曲目排行。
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

  // ---- 依目的顯示：每一塊直接回答「打哪首、用哪隊、每場拿多少」（資料來自活動總表） ----
  const RARITY = (r) => (r === 'SP' ? 'EX' : r); // 遊戲畫面上寫 EX（使用者 2026-12-10 口述：［事前預約KV］）
  const man = (x) => `${(x / 10000).toFixed(x >= 1e8 ? 0 : 1)} 萬`;
  // 每場的期望值常有小數（例：1,477.5），這幾塊固定顯示到小數一位，整數就不帶小數
  const val = (x) => (Number.isInteger(x) ? fmt(x) : x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const playable = (id) => EM.songPlayable(idx, id);
  const signPct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

  /** 隊伍五格的清單。tags(i)＝那一格卡和快照後面的小標籤 [卡的, 快照的] */
  function teamList(team, tags) {
    return h('ol', { class: 'ev-team' }, team.slots.map((s, i) => {
      const c = idx.cards.get(s.cardId);
      const sn = idx.snaps.get(s.snapId);
      const [ct, st] = tags(i);
      return h('li', { class: i === team.leaderSlot ? 'leader' : '', style: `--tc:${TYPE_VAR(c?.type)}` },
        h('span', { class: 'who' }, h('span', { class: 'bar' }), i === team.leaderSlot ? h('b', { class: 'star', title: '隊長' }, '★') : null,
          c ? h('small', { class: 'rar' }, RARITY(c.rarity)) : null, c ? ` ${idx.characters.get(c.characterId)?.name ?? '?'}［${c.title}］` : '（空）', ' ', ct),
        h('span', { class: 'snap' }, sn ? h('small', { class: 'rar' }, RARITY(sn.rarity)) : null, sn ? `［${sn.title}］` : '（無快照）', ' ', st));
    }));
  }

  function goalCard(goal, ev, ptTeam) {
    const more = !!A.event.more[goal.id];
    const rows = EM.goalSongs(A.event.table, goal.id, A.event.boost, more ? EM.GOAL_ROWS_MORE : EM.GOAL_ROWS, playable);
    if (!rows.length) return null;
    // 選的歌不在目前列出的範圍（例：收起「顯示更多」）時，仍然顯示選的那一首
    const pick = rows.find((r) => r.id === A.event.pick[goal.id]) ?? EM.goalSongs(A.event.table, goal.id, A.event.boost, 9999, playable).find((r) => r.id === A.event.pick[goal.id]) ?? rows[0];
    const L = EM.slotLabels(idx, A.state, pick.team, ev);
    const big = (label, v, cls) => h('div', { class: 'ev-num ' + cls }, h('small', {}, label), h('b', {}, val(v)));
    const nums = goal.id === 'item' ? [big('每場獎章', pick.item, 'main'), big('每場 pt', pick.point, 'sub')]
      : goal.id === 'point' ? [big('每場 pt', pick.point, 'main'), big('每場獎章', pick.item, 'sub')]
        : [big('每場 pt', pick.point, 'main'), big('每場獎章', pick.item, 'main')];
    const topName = idx.game.eventCommon.scoreRankNames[Math.max(...Object.keys(idx.game.eventCommon.scoreRankNames).map(Number))];
    const diff = goal.id !== 'point' && ptTeam ? EM.teamDiffText(EM.teamDiff(idx, ptTeam, pick.team), '活動 pt 那一隊') : '';
    return h('article', { class: 'ev-goal', 'aria-label': goal.label },
      h('h3', {}, goal.label, h('span', { class: 'note' }, goal.hint)),
      h('div', { class: 'ev-song' }, `〈${pick.title}〉`, h('small', { class: 'note' }, ` EXPERT Lv${pick.level}${pick.proven ? '' : '・未證明最佳'}`)),
      h('div', { class: 'ev-nums' }, nums),
      h('div', { class: 'note' }, `加成 pt +${pct(pick.bonus.point)}・獎章 +${pct(pick.bonus.item)}。${topName} ${Math.round(pick.topProb * 100)}%`,
        pick.margin === null ? null : `，平均分比 ${topName} 門檻 ${signPct(pick.margin)}`,
        pick.tight ? h('b', { class: 'warn-inline' }, '（要接近全 PERFECT）') : null),
      teamList(pick.team, (i) => [h('b', { class: 'ev-pt' + (L.slots[i].point ? '' : ' zero') }, `♪ ${pct(L.slots[i].point)}`), h('b', { class: 'ev-it' + (L.slots[i].item ? '' : ' zero') }, `獎章 ${pct(L.slots[i].item)}`)]),
      diff ? h('div', { class: 'note ev-diff' }, diff) : null,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => act.applyEventPick(pick.id, pick.team, `已套用〈${pick.title}〉的${goal.label}隊`) }, '套用到工作區')),
      h('table', { class: 'ev-alts' },
        h('thead', {}, h('tr', {}, h('th', {}, '歌'), h('th', { class: 'num', title: 'EXPERT 的等級' }, 'Lv'), h('th', { class: 'num' }, 'pt'), h('th', { class: 'num' }, '獎章'), h('th', { class: 'num', title: `平均分比 ${topName} 門檻高多少` }, `${topName} 餘裕`))),
        h('tbody', {}, rows.map((r) => h('tr', { class: r.id === pick.id ? 'on' : '' },
          h('td', {}, h('button', { class: 'linkish', 'aria-pressed': String(r.id === pick.id), onclick: () => act.setEventPick(goal.id, r.id) }, r.title)),
          h('td', { class: 'num' }, r.level),
          h('td', { class: 'num' }, val(r.point)),
          h('td', { class: 'num' }, val(r.item)),
          h('td', { class: 'num' + (r.tight ? ' warn-inline' : '') }, r.margin === null ? '—' : signPct(r.margin)))))),
      h('div', { class: 'actions' }, h('button', { 'aria-expanded': String(more), onclick: () => act.setEventMore(goal.id, !more) }, more ? '只看前幾名' : `顯示更多（前 ${EM.GOAL_ROWS_MORE} 名，可以找等級低一點的歌）`)));
  }

  function challengeCard(ev) {
    const cv = EM.challengeView(idx, A.event.table, A.event.challengeCost);
    if (!cv) return null;
    const pick = cv.songs.find((s) => s.id === A.event.pick.challenge) ?? cv.songs[0];
    const L = EM.slotLabels(idx, A.state, pick.team, ev);
    const diff = pick !== cv.songs[0] && !cv.sameTeam ? EM.teamDiffText(EM.teamDiff(idx, cv.songs[0].team, pick.team), `〈${cv.songs[0].title}〉那一隊`) : '';
    const sel = h('select', { 'aria-label': '消耗的挑戰 pt', onchange: (e) => act.setChallengeCost(Number(e.target.value)) },
      cv.costs.map((c) => h('option', { value: c.cost, selected: c.cost === cv.cost }, `${fmt(c.cost)}（×${c.rate}）`)));
    sel.value = String(cv.cost);
    return h('article', { class: 'ev-goal ev-challenge', 'aria-label': '挑戰演出' },
      h('h3', {}, '挑戰演出', h('span', { class: 'note' }, '用挑戰 pt 打；pt 和獎章一起考慮')),
      h('div', { class: 'chips', role: 'group', 'aria-label': '挑戰樂曲' }, cv.songs.map((s) =>
        h('button', { class: 'chip' + (s === pick ? ' on' : ''), 'aria-pressed': String(s === pick), onclick: () => act.setEventPick('challenge', s.id) }, `〈${s.title}〉`))),
      cv.sameTeam && cv.songs.length > 1 ? h('div', { class: 'note' }, `${cv.songs.length} 首都用同一隊。`) : null,
      h('div', { class: 'ev-nums' },
        h('div', { class: 'ev-num main' }, h('small', {}, '每場 pt'), h('b', {}, val(Math.round(pick.point * 10) / 10))),
        h('div', { class: 'ev-num main' }, h('small', {}, '每場獎章'), h('b', {}, val(Math.round(pick.item * 10) / 10)))),
      h('label', { class: 'note' }, '消耗挑戰 pt ', sel),
      h('div', { class: 'note' }, `加成 pt +${pct(pick.bonus.point)}・獎章 +${pct(pick.bonus.item)}。${pick.topName} ${Math.round(pick.topProb * 100)}%，最低的順序分數比 ${pick.topName} 門檻 ${signPct(pick.margin)}`,
        pick.margin < EM.TIGHT_MARGIN ? h('b', { class: 'warn-inline' }, '（要接近全 PERFECT）') : null),
      teamList(pick.team, (i) => [h('b', { class: 'ev-pt' + (L.slots[i].point ? '' : ' zero') }, `♪ ${pct(L.slots[i].point)}`), h('b', { class: 'ev-it' + (L.slots[i].item ? '' : ' zero') }, `獎章 ${pct(L.slots[i].item)}`)]),
      diff ? h('div', { class: 'note ev-diff' }, diff) : null,
      cv.missing.length ? h('div', { class: 'warn' }, `還沒有譜面、算不出來的：${cv.missing.map((x) => `〈${x}〉`).join('、')}`) : null,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => act.applyEventPick(pick.id, pick.team, `已套用〈${pick.title}〉的挑戰隊`) }, '套用到工作區')),
      h('div', { class: 'note' }, `開打前綜合力應該是 ${fmt(pick.power)}，對一下遊戲的「樂團確認」。${pick.proven ? '' : '這一隊是在分數和加成之間取捨找出來的，不保證最佳。'}套用後工作區顯示的是一般演出的分數，會比挑戰演出低。`));
  }

  function trialCard() {
    const tv = EM.trialView(A.event.table);
    if (!tv) return null;
    const pick = tv.songs.find((s) => s.id === A.event.pick.trial) ?? tv.songs[0];
    const TL = EM.trialSlotLabels(idx, pick.team, pick.stat);
    const diff = pick !== tv.songs[0] ? EM.teamDiffText(EM.teamDiff(idx, tv.songs[0].team, pick.team), `〈${tv.songs[0].title}〉那一隊`) : '';
    return h('article', { class: 'ev-goal ev-trial', 'aria-label': '最高分（試煉樂曲）' },
      h('h3', {}, '最高分', h('span', { class: 'note' }, '試煉樂曲：報酬看每首最高分的合計')),
      h('div', { class: 'ev-nums' },
        h('div', { class: 'ev-num main' }, h('small', {}, `${tv.songs.length} 首合計（預估）`), h('b', {}, man(tv.total))),
        tv.last ? h('div', { class: 'ev-num sub' }, h('small', {}, '最後一級報酬'), h('b', {}, man(tv.last))) : null),
      tv.last ? h('div', { class: 'ev-prog', role: 'img', 'aria-label': `合計是最後一級門檻的 ${Math.round(tv.ratio * 100)}%` }, h('span', { style: `width:${Math.min(100, tv.ratio * 100).toFixed(1)}%` })) : null,
      tv.last ? h('div', { class: 'note' }, `達到 ${tv.reached}／${tv.steps.length} 級`, tv.next ? `，下一級 ${man(tv.next)}（還差 ${man(tv.next - tv.total)}）` : `，比最後一級多 ${man(tv.total - tv.last)}`) : null,
      h('div', { class: 'chips', role: 'group', 'aria-label': '試煉樂曲' }, tv.songs.map((s) =>
        h('button', { class: 'chip' + (s === pick ? ' on' : ''), 'aria-pressed': String(s === pick), onclick: () => act.setEventPick('trial', s.id) }, `〈${s.title}〉${man(s.mean)}`))),
      h('div', { class: 'ev-song' }, `〈${pick.title}〉`, h('small', { class: 'note' }, ` EXPERT・平均 ${fmt(pick.mean)}（${fmt(pick.min)}～${fmt(pick.max)}）・綜合力 ${fmt(pick.power)}`)),
      teamList(pick.team, (i) => [h('b', { class: 'ev-st' + (TL[i].cardStat ? '' : ' zero') }, `能力值 +${pct(TL[i].cardStat)}`), h('b', { class: 'ev-st' + (TL[i].snapStat ? '' : ' zero') }, `+${pct(TL[i].snapStat)}`)]),
      diff ? h('div', { class: 'note ev-diff' }, diff) : null,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => act.applyEventPick(pick.id, pick.team, `已套用〈${pick.title}〉的試煉隊`) }, '套用到工作區')),
      h('div', { class: 'note' }, '全 PERFECT、120 種技能順序的平均；找法是反覆換卡換快照，不保證最佳。套用後工作區顯示的是一般演出的分數（沒有試煉的能力值加成），會比這裡低。'));
  }

  function goals(ev) {
    const t = A.event.table;
    if (!t) return [h('div', { class: 'note' }, `沒有活動總表，無法直接列出各目的的隊伍（產生：${EM.EVENT_TABLE_COMMAND}）。`)];
    const stale = EM.eventTableStale(t, A.state, ev);
    const ptRows = EM.goalSongs(t, 'point', A.event.boost, 9999, playable);
    const ptTeam = (ptRows.find((r) => r.id === A.event.pick.point) ?? ptRows[0])?.team;
    const cards = [...EM.GOALS.map((g) => goalCard(g, ev, ptTeam)), challengeCard(ev), trialCard()].filter(Boolean);
    return [
      stale ? h('div', { class: 'warn' }, `下面的隊伍是用別的持有資料或別期活動算的，可能不準（重算：${EM.EVENT_TABLE_COMMAND}）。`) : null,
      h('div', { class: 'ev-goals' }, cards),
      h('div', { class: 'note' }, `每場的數字以全 PERFECT 估計（120 種技能順序的期望值），加速 ${A.event.boost} 個（${A.event.boost ? `×${A.event.boost * 5}` : '×1'}）。點歌名可以看那首歌的隊。`,
        ev.type === 2 ? ' 這一期一般演出每場的 pt／獎章算法還沒有用結算畫面對過。' : ''),
    ];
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
    let parts = [
      h('h2', {}, '活動模式', h('span', { class: 'note', style: 'font-weight:400;letter-spacing:0' }, st.text)),
    ];
    if (!ev) {
      el.replaceChildren(...parts);
      return;
    }
    parts.push(h('div', { class: 'ev-ctl' }, h('label', {}, '加速 ', boostSel)), ...goals(ev));
    const top = parts;
    parts = [];
    parts.push(
      h('div', { class: 'ev-ctl' },
        h('span', {}, '目標'), objChips,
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
    const adv = h('details', { class: 'ev-adv', open: A.event.adv, ontoggle: (e) => { if (e.target.open !== A.event.adv) act.setEventAdv(e.target.open); } },
      h('summary', {}, `進階：指定歌曲重新編隊（現在選的是〈${A.song()?.title ?? ''}〉；可以鎖卡、選「兩者各半」的比例、和目前的隊比較）`),
      A.event.adv ? parts : null);
    el.replaceChildren(...top.filter(Boolean), adv);
  }
  return { el, render };
}
