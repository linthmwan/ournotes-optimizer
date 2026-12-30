// 活動模式面板：最上面依目的（活動 pt／獎章／兩者兼顧／最高分）直接列出歌和隊伍（資料來自活動總表）；
// 下面的「進階」是原本的做法：本期活動、每欄的 pt／獎章加成標籤、評價分布、每場 pt／獎章／挑戰 pt（可選加速數）、活動編隊結果與比較、全曲目排行。
// 資料邏輯在 event-model.js；計算由 app.js 串接（活動編隊在 Web Worker）。
import { h, fmt, TYPE_VAR } from './ui-util.js';
import { eventRecommendations } from './event-recommend.js?v=20261230-3';
import * as EM from './event-model.js?v=20261230-3';
import { icon, cover, bandArt, rankBadge } from './ui-music.js?v=20261230-3';
import { memberSlot } from './ui-member.js?v=20261230-3';
import { slotDetails } from './workbench-model.js?v=20261230-3';
import { openTeamPicker } from './ui-picker.js?v=20261230-3';
import { stateFingerprint } from '../src/engine/index.js?v=20261230-3';
import { matchesTitle, songTitle } from './songtable-model.js?v=20261230-1';

export function buildEvent({ idx, A, act, loadChart, update }) {
  const el = h('section', { class: 'panel event-panel', 'aria-label': '活動模式' });
  const pct = (x) => `${Number.isInteger(x) ? x : x.toFixed(1)}%`;
  const one = (x) => (x >= 100 ? fmt(x) : x.toFixed(1));

  // 編輯只屬於目前的活動、樂曲與目標。保留手動隊，改變加速、消耗或 SKIP 評價時重新計價。
  let edit, expanded = false;
  function eventLineup(team, handlers, tags, song = A.song()) {
    return h('div', { class: 'slots' + (expanded ? ' expanded' : '') },
      slotDetails(idx, A.state, team, song).map(d => memberSlot(idx, d, { ...handlers, tags, manualLocks:true })));
  }
  function editor(song, original, opts) {
    const event = A.event.status.event;
    const custom = opts.goal === 'custom';
    const key = JSON.stringify([event.id, song.id, opts.goal, !!opts.challenge, stateFingerprint(A.state),
      original.team, custom && [A.diff, A.event.objective, opts.perfectRate, opts.lifeAtActivation]]);
    if (edit?.key !== key) edit = { key, lockCards: new Set(), lockSnaps: new Set() };
    const current = edit;
    const reset = () => { edit = null; render(); };
    const pick = (kind, slot) => {
      if (!custom && opts.goal !== 'skip') A.event.pick[opts.goal] = song.id;
      return openTeamPicker({
        idx, state: A.state, team: current.team ?? original.team, slot, kind, event,
        locked: kind === 'card' ? current.lockCards : current.lockSnaps,
        async onPick(team) {
          if (current !== edit || current.pending) return;
          if (EM.teamKey(team) === EM.teamKey(original.team)) { current.team = null; render(); return; }
          current.error = '';
          if (opts.goal !== 'skip' && !current.pc) {
            current.pending = true;
            render();
            try {
              current.pc = custom ? A.pc : await loadChart(song, 'expert');
            } catch {
              current.error = '無法載入譜面，請重新選擇卡片或快照。';
            }
            if (current !== edit) return;
            current.pending = false;
          }
          if (!current.error) current.team = team;
          render();
        },
      });
    };
    let result = original;
    if (current.team) {
      try {
        result = EM.evaluateEventPick(idx, A.state, event, current.team, song, current.pc, opts);
      } catch (e) {
        current.error = '活動隊伍無法試算，已還原推薦。' + e.message;
        current.team = null;
      }
    }
    const changed = !!current.team;
    const diff = n => n.toLocaleString('en-US', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
    const delta = changed && (opts.goal === 'trial' ? '本曲平均 ' + diff(result.mean - original.mean)
      : '活動 pt ' + diff(result.point - original.point) + '　獎章 ' + diff(result.item - original.item) +
        (opts.goal !== 'skip' && Number.isFinite(original.mean) ? '　平均分 ' + diff(result.mean - original.mean) : ''));
    const { lockCards, lockSnaps } = current;
    const toggle = (set, id) => {
      if (!custom && opts.goal !== 'skip') A.event.pick[opts.goal] = song.id;
      if (!set.delete(id)) set.add(id);
      render();
    };
    const controls = h('div', { class: 'actions' },
      h('span', { class: current.error ? 'err' : 'note', role: 'status' }, current.error ||
        (current.pending ? '載入譜面中…' : changed ? '與推薦相比　' + delta : '點選角色或快照可更換')),
      h('button', { 'aria-expanded': String(expanded), onclick() { expanded = !expanded; render(); } }, expanded ? '收合技能' : '技能詳情'),
      !!(lockCards.size || lockSnaps.size) && h('button', { onclick() { lockCards.clear(); lockSnaps.clear(); render(); } }, '清除鎖定'),
      changed && h('button', { onclick: reset }, '回到推薦'));
    const handlers = current.pending ? {} : { onCard: i => pick('card', i), onSnap: i => pick('snap', i),
      lockCards, lockSnaps, toggleCard: id => toggle(lockCards, id), toggleSnap: id => toggle(lockSnaps, id) };
    return { result, changed, controls, handlers };
  }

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

  function compareTable(res, manual) {
    const rows = [
      ...(manual ? [['手動隊', manual.evaluation, manual.team]] : []),
      ['推薦隊', res.evals.best, res.team],
      ['目前的隊', A.event.curEval, A.team],
      ['分數最高隊', res.evals.scoreBest, res.compare.scoreBest?.team],
      ['加成最高隊', res.evals.bonusBest, res.compare.bonusBest?.team],
    ].filter((r) => r[1]);
    const ev = A.event.status.event;
    return h('div', { class: 'tbl-wrap' },
      h('table', { class: 'ev-compare' },
        h('thead', {}, h('tr', {}, ['隊伍', '平均分數', '評價分布', 'pt 加成', '獎章加成', '每場 pt', '每場獎章'].map((t) => h('th', {}, t)))),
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
            h('td', { class: 'num' }, one(r.item)));
        }))));
  }

  function waitingForLoss(t) {
    const requested = A.event.pointLoss === 'auto' ? t?.autoLoss : A.event.pointLoss;
    return requested == null || t?.pointLoss !== requested;
  }
  const rankHint = goal => goal === 'point' ? '活動 pt → 獎章' : '獎章 → 活動 pt';
  function topList() {
    const t = A.event.table;
    if (!t || EM.eventTableStale(t,A.state,A.event.status.event)) return h('div', { class: 'note' }, '請先開啟「推薦歌曲」計算目前卡庫的排行。');
    if (A.event.objective === 'mix' && waitingForLoss(t))
      return h('div', { class:'note' }, '請至「推薦歌曲 → 兩者兼顧」計算全曲排行。');
    const rows = EM.topSongs(t, A.event.objective, A.event.boost, 10, id => EM.songPlayable(idx, id), idx);
    return h('div', {},
      h('div', { class: 'tbl-wrap' },
        h('table', { class: 'ev-top' },
          h('thead', {}, h('tr', {}, ['#', '歌（EXPERT）', '最佳隊的評價', '每場 pt', '每場獎章', '平均分', '使用者活動隊 pt／獎章'].map((x) => h('th', {}, x)))),
          h('tbody', {}, rows.map((r, i) => h('tr', { class: r.id === A.songId ? 'on' : '' },
            h('td', { class: 'num' }, i + 1),
            h('td', {}, h('button', { class: 'linkish', onclick: () => act.selectSong(r.id) }, songTitle(r)), h('small', { class: 'note' }, ` Lv${r.level}${r.proven ? '' : '・未證明'}`)),
            h('td', {}, r.ranks.slice().sort((a, b) => b[0] - a[0]).filter((x) => x[1] > 0).map((x) => `${idx.game.eventCommon.scoreRankNames[x[0]]} ${Math.round(x[1] * 100)}%`).join('・')),
            h('td', { class: 'num' }, one(r.point)),
            h('td', { class: 'num' }, one(r.item)),
            h('td', { class: 'num' }, fmt(r.mean)),
            h('td', { class: 'num note' }, r.current ? `${one(r.current.point)}／${one(r.current.item)}` : '—')))))),
      h('div', { class: 'note' }, '每列顯示同一支推薦隊的期望報酬。排序依序比較 ' + rankHint(A.event.objective) + '。平均分只用於同一首歌內的選隊。'));
  }

  const val = x => Number(x).toLocaleString('en-US',{maximumFractionDigits:1});
  let lastManual = 5;
  function lossControl(custom, data, boost) {
    const auto = A.event.pointLoss === 'auto';
    if (!auto) lastManual = A.event.pointLoss;
    const modes = h('div', { class:'seg-btns', role:'group', 'aria-label':'兼顧比例' },
      ['自動推薦', '手動設定'].map((label, i) => {
        const selected = auto === (i === 0);
        return h('button', { class:selected ? 'on' : '', 'aria-pressed':String(selected),
          onclick:() => { if (!selected) act.setEventPointLoss(i === 0 ? 'auto' : lastManual); } }, label);
      }));
    const rate = boost ? boost * 5 : 1;
    const amount = x => (x * rate).toLocaleString('en-US', { maximumFractionDigits:3 });
    const base = custom ? '本曲' : '全曲';
    if (auto) {
      return h('div', {class:'ev-ctl'}, modes,
        data?.autoLoss != null && h('strong', {role:'status'}, '建議最多少拿 ' + data.autoLoss + '% pt'),
        h('span', {class:'note'}, base + '保留的 pt 比例和獎章比例各占一半',
          data?.minPoint != null && ' · 至少 ' + amount(data.minPoint) + ' pt，優先獎章'));
    }
    const select = h('select', { 'aria-label': '活動 pt 最多可少拿', onchange: e => act.setEventPointLoss(+e.target.value) },
      Array.from({ length:101 }, (_, i) => h('option', { value:i }, i + '%')));
    select.value = String(A.event.pointLoss);
    const note = data?.minPoint != null
      ? base + '最高 ' + amount(data.maxPoint) + ' pt · 至少 ' + amount(data.minPoint) + ' pt，優先獎章'
      : '以' + base + '最高 pt 為基準，達標後優先獎章';
    return h('div',{class:'ev-ctl'},modes,h('label',{},'活動 pt 最多可少拿 ',select),h('span',{class:'note'},note));
  }

  let goal = 'point', skipChallenge = false, query = '', filter = '';
  const recommendations = eventRecommendations(idx,A,() => {
    if (A.event.on && !A.event.adv && goal !== 'skip') render();
  });
  const records = new Map();
  const library = h('aside',{class:'songs event-library','aria-label':'活動歌曲列表'});
  const list = h('div',{class:'songlist'});
  const count = h('span',{class:'note'});
  const search = h('input',{type:'search',placeholder:'搜尋歌名','aria-label':'搜尋活動歌曲',oninput:e=>{query=e.target.value.trim();paintList();}});
  const chips = h('div',{class:'chips'});
  const caption = h('div',{class:'note'});
  library.append(h('div',{class:'tools'},h('div',{class:'list-h'},icon('list',22),h('b',{},'歌曲列表'),count),
    h('label',{class:'search-box'},icon('search',16),search),chips,caption),list);
  let rows = [], pick;
  function paintList() {
    const visible = rows.filter(r=>matchesTitle(r,query) && (!filter || idx.songs.get(r.id)?.bandIds.includes(filter)));
    count.textContent = visible.length+' 首';
    const band = (id,name)=>h('button',{class:'chip'+(filter===id?' on':''),'aria-pressed':String(filter===id),
      onclick(){ filter=id; paintList(); }},name);
    chips.replaceChildren(...(rows.length>5?[band('','全部'),...idx.game.bands.map(b=>band(b.id,b.name))]:[]));
    const regular = EM.GOALS.some(g => g.id === goal);
    caption.textContent = regular ? 'EXPERT · ' + rankHint(goal)
      : goal==='skip'?'選歌設定最高評價 · 編隊不變':goal==='challenge'?'EXPERT · 同收益取最高平均分':'試煉樂曲';
    const scroll = list.scrollTop;
    list.replaceChildren(...visible.map(r=>{
      const song=idx.songs.get(r.id), active=r.id===pick.id;
      const amount=goal==='skip'?rankName(r):goal==='trial'||goal==='challenge'?fmt(r.mean):goal==='item'||goal==='mix'?val(r.item)+' 枚':val(r.point)+' pt';
      return h('button',{class:'songrow'+(active?' sel':''),'aria-pressed':String(active),onclick:()=>chooseSong(r.id)},
        cover(song),h('span',{class:'t',title:song.title},song.title),h('span',{class:'m'},amount),
        h('span',{class:'sub',style:regular?'flex-wrap:wrap;gap:2px 5px':null},
          h('span',{},goal==='point'?val(r.item)+' 枚':goal==='item'||goal==='mix'?val(r.point)+' pt':song.bandIds.map(id=>idx.bands.get(id)?.name).join(' ')),
          regular && h('span',{title:'本曲平均分'},fmt(r.mean)+' 分'),
          h('span',{class:'song-level'},goal!=='skip' && rankBadge(idx,r.id,r.mean,r.ranks),'Lv '+(song.charts.expert?.displayLevel??'—'))));
    }));
    if (!visible.length) list.append(h('p',{class:'loading'},!rows.length && recommendations.message() ? '等待活動推薦' : '找不到歌曲'));
    list.scrollTop=scroll;
  }
  const rankKey = r => (skipChallenge?'challenge-'+A.event.status.event.id:'live')+'-'+r.id;
  const rankName = r => idx.game.eventCommon.scoreRankNames[records.get(rankKey(r))] ?? '未設定';
  function chooseSong(id) {
    act.setEventPick(goal==='skip' && skipChallenge?'skipChallenge':goal,id);
    window.scrollTo(0,0);
  }
  function resetFilter() { filter=''; query=''; search.value=''; list.scrollTop=0; }
  function rewards(ev, boostSel) {
    const t=A.event.table, cv=EM.challengeView(idx,t,A.event.challengeCost);
    let tv=EM.trialView(t);
    const options = [...EM.GOALS];
    if(cv || ev.challengeMusics?.length) options.push({id:'challenge',label:'挑戰演出'});
    if(tv || ev.trialMusics?.length) options.push({id:'trial',label:'試煉高分'});
    options.push({id:'skip',label:'SKIP'});
    if (!options.some(g=>g.id===goal)) goal=options[0].id;
    const skip=goal==='skip', challenge=goal==='challenge'||!!(skip && skipChallenge && ev.challengeMusics?.length);
    const nav=h('nav',{class:'tool-nav','aria-label':'活動目標'},options.map(g=>
      h('button',{'aria-pressed':String(goal===g.id),onclick(){goal=g.id;resetFilter();render();}},g.label)));
    const waiting = goal === 'mix' && waitingForLoss(t);
    const header = goal === 'mix' ? h('div',{},nav,lossControl(false,waiting ? null : t,A.event.boost)) : nav;
    if (waiting) rows=[];
    else if(skip) rows=challenge ? ev.challengeMusics.map(x=>idx.songs.get(x.songId)).filter(Boolean)
      : idx.game.songs.filter(r=>EM.songPlayable(idx,r.id));
    else if(challenge) rows=cv?.songs ?? [];
    else if(goal==='trial') rows=tv?.songs ?? [];
    else rows=EM.goalSongs(t,goal,A.event.boost,Infinity,id=>EM.songPlayable(idx,id),idx);
    const key=skip&&challenge?'skipChallenge':goal;
    pick=rows.find(r=>r.id===A.event.pick[key])??rows[0];
    const status = !skip && recommendations.message();
    const progress = recommendations.progress();
    const timing = !skip && !challenge && goal !== 'trial' && recommendations.timing();
    const notice = timing ? h('div',{class:'ev-ctl'},
      h('span',{class:'note',role:'status'},timing + ' · 三種目標共用'),
      h('button',{onclick:recommendations.recalculate},'重新計算全曲')) :
      status && h('div',{class:'note',role:'status'},status,
      progress && h('progress',{max:progress.total, value:progress.done,
        'aria-label':'一般演出完整搜尋進度', style:'display:block;width:100%;height:10px;margin-top:6px;accent-color:var(--acc)'}),
      recommendations.failed() && h('button',{onclick:recommendations.retry},'重新計算'));
    if(!pick) { edit=null; paintList(); return [header,notice || h('p',{},'目前沒有可用的歌曲。')]; }
    const song=idx.songs.get(pick.id);
    const controls=h('div',{class:'ev-ctl'});
    if(skip && ev.challengeMusics?.length) controls.append(h('div',{class:'seg-btns'},['一般演出','挑戰演出'].map((name,i)=>
      h('button',{class:skipChallenge===!!i?'on':'','aria-pressed':String(skipChallenge===!!i),onclick(){skipChallenge=!!i;resetFilter();render();}},name))));
    if (challenge) {
      const costs=idx.game.eventCommon.challengeBoost;
      const sel=h('select',{'aria-label':'消耗的挑戰 pt',onchange:e=>act.setChallengeCost(+e.target.value)},
        costs.map(c=>h('option',{value:c.cost},fmt(c.cost)+'（×'+c.eventPointRate+'）')));
      sel.value=A.event.challengeCost;
      controls.append(h('label',{},'消耗挑戰 pt ',sel));
    } else if (!tv || goal!=='trial') controls.append(h('label',{},'加速 ',boostSel));
    let result=skip ? pick : EM.orderRecommendation(idx,pick), rank;
    if(skip){
      rank=records.get(rankKey(pick));
      const select=h('select',{'aria-label':'最高評價',onchange(e){records.set(rankKey(pick),+e.target.value);render();}},
        Object.entries(idx.game.eventCommon.scoreRankNames).reverse().map(([id,name])=>h('option',{value:id},name)));
      select.value=rank??7;
      controls.append(h('label',{},challenge?'本期最高評價 ':'歷來最高評價 ',select));
      result=EM.skipReward(idx,A.state,ev,{rank:rank??7,boost:A.event.boost,cost:A.event.challengeCost,challenge});
    }
    if (!result?.team) edit=null;
    const manual = result?.team && editor(song,result,{goal,challenge,boost:A.event.boost,rank:rank??7,
      cost:cv?.cost ?? A.event.challengeCost,perfectRate:t?.perfectRate ?? 1});
    if (manual?.changed) {
      result=manual.result;
      if (!skip) {
        pick={...pick,...result};
        rows=rows.map(r=>r.id===pick.id?pick:r);
        if (goal==='trial') tv=EM.trialView({trial:{...t.trial,songs:rows}});
      }
    }
    paintList();
    const mobile=h('select',{class:'event-mobile','aria-label':'選擇活動歌曲',onchange:e=>chooseSong(+e.target.value)},
      rows.map(r=>h('option',{value:r.id},idx.songs.get(r.id).title)));
    mobile.value=pick.id;
    const head=h('div',{class:'song-bar'},h('div',{class:'song-h'},cover(song),
      h('div',{},h('h1',{class:'title'},song.title),h('div',{class:'song-info'},skip?(manual?.changed?'SKIP · 手動編隊':'SKIP · 雙加成最高'):challenge?'EXPERT · 收益優先，同收益取最高平均分':'EXPERT · 全 PERFECT',
        !skip && rankBadge(idx,pick.id,pick.mean,pick.ranks,true),
        !skip && !manual?.changed && h('span',{class:'note'},goal !== 'trial'
          ? pick.scoreProven ? '收益與平均分均已證明最佳' : pick.proven ? '收益已達上限，平均分尚未證明最佳' : '收益與平均分尚未證明最佳'
          : pick.proven?'本曲已證明最佳':'本曲尚未證明最佳')))),mobile,controls);
    if(!result?.team) return [header,head,h('p',{class:'warn'},'目前持有的角色不足五人。')];
    const team=result.team, L=EM.slotLabels(idx,A.state,team,ev);
    const trial=goal==='trial'?EM.trialSlotLabels(idx,team,result.stat):null;
    const tags=i=>trial?[h('b',{class:'ev-st'},'能力 +'+pct(trial[i].cardStat)),h('b',{class:'ev-st'},'+'+pct(trial[i].snapStat))]:
      [h('b',{class:'ev-pt'},'活動 pt +'+pct(L.slots[i].point)),h('b',{class:'ev-it'},'獎章 +'+pct(L.slots[i].item))];
    const metric=(label,x)=>h('div',{class:'ev-num main'},h('small',{},label),h('b',{},val(x)));
    const summary=h('section',{class:'panel summary event-result'});
    const metrics=trial?[metric('本曲平均',pick.mean),metric('試煉合計',tv.total)]:
      [metric('每場活動 pt',result.point),metric('每場獎章',result.item)];
    if(goal==='item'||goal==='mix') metrics.reverse();
    if(!skip && !trial) metrics.push(metric('本曲平均分',result.mean));
    summary.append(h('div',{class:'score-hero'},bandArt(summary,song),h('div',{class:'ev-nums'},metrics),
      !trial&&h('div',{class:'note'},'活動 pt +'+pct(L.point)+'　獎章 +'+pct(L.item),
        skip && !rank ? '　以 SS 試算，請選擇實際最高評價' : skip ? '　以 '+rankName(pick)+' 試算' : '　SS '+Math.round(pick.topProb*100)+'%')));
    const info=skip ? h('p',{class:'note'},'按本期加成選卡。評價由你指定，挑戰演出以本期紀錄為準。'):
      h('details',{class:'report'},h('summary',{},'活動報酬與隊伍明細'),
        h('div',{class:'panel'},'綜合力 '+fmt(pick.power),
          trial ? !tv.steps.length ? ' · 公開資料尚無試煉分數門檻' : ' · 已達 '+tv.reached+' / '+tv.steps.length+' 級'+(tv.next?' · 距下一級 '+fmt(tv.next-tv.total):'') :
          ' · '+pick.ranks.map(([rank,p])=>idx.game.eventCommon.scoreRankNames[rank]+' '+Math.round(p*100)+'%').join(' / '),
          challenge && h('p',{},'120 種技能發動順序的分數範圍　',
            fmt(result.evaluation?.minScore ?? pick.min),' ～ ',fmt(result.evaluation?.maxScore ?? pick.max)),
          challenge && cv.missing.length>0 && h('p',{},'缺少譜面 · '+cv.missing.join('、'))));
    return [header,notice,head,!skip && EM.eventTableStale(t,A.state,ev) && h('div',{class:'warn'},'活動總表與帳號或期別不符，請改用自選歌曲重算。'),
      h('div',{class:'team-head'},h('h2',{},icon('team',21),manual.changed?'手動隊伍':skip?'SKIP 專用隊':'推薦隊伍'),manual.controls),
      eventLineup(team,manual.handlers,tags,song),summary,
      !skip && challenge && ev.challengeMusics.some(m => m.songId === song.id && m.musicType === 99) &&
        h('p',{class:'note'},'本曲挑戰屬性為 99，暫按無屬性試算。拿手樂曲加成仍計入，綜合力請以遊戲為準。'),info];
  }

  function render() {
    el.hidden = !A.event.on;
    if (!A.event.on) { edit=null; return; }
    const st = A.event.status;
    const ev = st.event;
    const objChips = h('div', { class: 'chips', role: 'group', 'aria-label': '最佳化目標' }, EM.OBJECTIVES.map((o) =>
      h('button', { class: 'chip' + (o.id === A.event.objective ? ' on' : ''), 'aria-pressed': String(o.id === A.event.objective), title: o.hint, onclick: () => act.setEventObjective(o.id) }, o.label)));
    const boostSel = h('select', { 'aria-label': '消耗的 LIVE BOOST 數', onchange: (e) => act.setEventBoost(Number(e.target.value)) },
      EM.BOOSTS.map((n) => h('option', { value: n, selected: n === A.event.boost }, n ? `${n} 個（×${n * 5}）` : '0 個（×1）')));
    boostSel.value = String(A.event.boost);
    const res = A.event.result;
    let parts = [
      h('div', { class: 'ev-ctl' }, h('h2', {}, '活動模式', h('span', { class: 'note', style: 'font-weight:400;letter-spacing:0' }, st.text)), update),
    ];
    if (ev) {
      const bands = new Set(ev.effects.filter(e => e.resource === 3 && e.bonusType === 1 && e.bandId).map(e => e.bandId));
      if (bands.size > 1) parts.push(h('div', { class: 'note' },
        '跨團快照暫按每個符合的樂團各加一次，獎章加成請以遊戲編隊畫面為準。'));
    }
    if (!ev) {
      edit=null;
      el.replaceChildren(...parts);
      return;
    }
    parts.push(h('div', { class: 'ev-ctl' },
      h('div', { class: 'seg-btns' }, ['推薦歌曲', '自選歌曲'].map((name, i) =>
        h('button', { class: A.event.adv === !!i ? 'on' : '', 'aria-pressed': String(A.event.adv === !!i),
          onclick: () => { if (A.event.adv !== !!i) act.setEventAdv(!!i); } }, name))),
      A.event.adv && h('label', {}, '加速 ', boostSel)));
    if (!A.event.adv) {
      recommendations.ensure(ev, goal === 'mix' ? A.event.pointLoss : null);
      el.replaceChildren(...parts, ...rewards(ev,boostSel).filter(Boolean));
      return;
    }
    const top = parts;
    parts = [];
    parts.push(
      h('div', { class: 'ev-ctl' },
        h('span', {}, '目標'), objChips,
        h('button', { class: 'primary', disabled: A.event.busy, onclick: () => act.runEvent() }, A.event.busy ? '計算中…' : res ? '重新計算本曲' : '活動編隊'),
        A.event.busy ? h('span', { class: 'note', role:'status' }, h('progress',{'aria-label':'自選歌曲編隊中', style:'width:90px;accent-color:var(--acc)'}), ` 背景計算中，可繼續操作`) : null),

    );
    if (A.event.objective === 'mix') parts.push(lossControl(true,res,A.event.boost));
    if (A.event.err) parts.push(h('div', { class: 'err' }, A.event.err));
    if (A.event.curEval) {
      parts.push(h('h3', {}, '目前的隊伍'), eventLineup(A.team), h('details',{},h('summary',{},'活動加成明細'),labelsTable(A.team,'目前隊伍')), h('div', { class: 'ev-row' }, rankBars(A.event.curEval), rewardLine(A.event.curEval)));
    }
    if (res?.evals?.best && A.pc?.musicId === A.songId) {
      const base = res.evals.best;
      const boost = A.event.boost;
      const original = EM.orderRecommendation(idx,{team:res.team,mean:base.score.total,...EM.rewardAtBoost(idx,ev,base.rankProbs,base.bonus,boost)});
      const manual = editor(A.song(),original,{ goal:'custom', boost, ...A.evalOpts() });
      const team = manual.result.team, evaluation = manual.result.evaluation ?? base;
      parts.push(
        h('div',{class:'team-head'}, h('h3', {}, manual.changed?'手動隊伍':'推薦隊伍',
          !manual.changed && h('span', { class: 'note' }, ` ${res.scoreProven ? '收益與平均分均已證明最佳' : res.proven ? '收益已證明最佳' : `未能證明最佳（上界 ${res.upperBound?.toFixed(3)}）`} · ${res.cached ? '已讀取快取' : (res.stats.fromTable ? '沿用全曲結果，計算比較隊 ' : '本曲計算 ') + (res.stats.elapsed / 1000).toFixed(2) + ' 秒'}`)),manual.controls),
        eventLineup(team,manual.handlers),h('details',{},h('summary',{},'活動加成明細'),labelsTable(team,manual.changed?'手動隊伍':'推薦隊伍')),
        h('div', { class: 'ev-row' }, rankBars(evaluation), rewardLine(evaluation)),
        !manual.changed && EM.teamKey(res.team) === EM.teamKey(A.team) && h('span', { class: 'note' }, '目前的隊就是推薦隊'),
        h('h3', {}, '比較'), compareTable(res,manual.changed && manual.result),
        h('div', { class: 'note' }, res.notes.join(' ')),
      );
    } else {
      edit=null;
      if (!A.event.busy) parts.push(h('div', { class: 'note', style: 'margin-top:8px' }, '按「活動編隊」找這首歌每場期望報酬最高的隊伍（沿用上方的鎖卡／鎖快照與 PERFECT 率）。'));
    }
    parts.push(h('details',{},h('summary',{},'全曲目報酬排行'),topList()));
    el.replaceChildren(...top, h('div', { class: 'ev-adv' },
      h('p', { class: 'note' }, '推薦隊沿用一般組隊的鎖定設定。手動換卡只影響這裡的試算。'), parts));
  }
  return { el, library, render };
}
