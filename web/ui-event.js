// 活動模式面板：最上面依目的（活動 pt／獎章／兩者兼顧／最高分）直接列出歌和隊伍（資料來自活動總表）；
// 下面的「進階」是原本的做法：本期活動、每欄的 pt／獎章加成標籤、評價分布、每場 pt／獎章／挑戰 pt（可選加速數）、活動編隊結果與比較、全曲目排行。
// 資料邏輯在 event-model.js；計算由 app.js 串接（活動編隊在 Web Worker）。
import { h, fmt, TYPE_VAR, store, keepFocus } from './ui-util.js?v=20261230-7';
import { eventRecommendations } from './event-recommend.js?v=20261230-7';
import * as EM from './event-model.js?v=20261230-7';
import { icon, cover, bandArt, rankBadge } from './ui-music.js?v=20261230-7';
import { memberSlot, refocus, foldMemory } from './ui-member.js?v=20261230-7';
import { slotDetails, predictedRank } from './workbench-model.js?v=20261230-7';
import { openTeamPicker } from './ui-picker.js?v=20261230-7';
import { stateFingerprint } from '../src/engine/index.js?v=20261230-7';
import { matchesTitle, songTitle } from './songtable-model.js?v=20261230-7';

const RANKS_KEY = 'ournotes-optimizer:skip-ranks';
const PROGRESS_MS = 1000; // 搜尋途中多久更新一次畫面

// 換成新的一組子節點，沿用的節點不離開頁面。抽離再放回會收起選單、丟掉焦點，也會吃掉按到一半的點擊。
function place(parent, nodes) {
  const next = nodes.flat().filter(Boolean), active = document.activeElement;
  for (const old of [...parent.childNodes]) if (!next.includes(old)) old.remove();
  next.forEach((node, i) => { if (parent.childNodes[i] !== node) parent.insertBefore(node, parent.childNodes[i] ?? null); });
  // 有焦點的節點換了順序，仍要還給它。
  if (active && active !== document.activeElement && parent.contains(active)) active.focus({ preventScroll: true });
}

export function buildEvent({ idx, A, act, loadChart, update }) {
  // 正在操作的下拉選單。選完仍有焦點，所以不能只看焦點，否則畫面會一直停在舊結果。
  // 打開後沒選就收起時不會有事件，所以按 Esc 就放開，最多也只等 10 秒。
  let menu = null, menuAt = 0, deferred = false;
  const holdMenu = e => {
    if (e.target.tagName !== 'SELECT') return;
    menu = e.key === 'Escape' ? null : e.target;
    menuAt = performance.now();
  };
  const menuOpen = () => !!menu && el.contains(menu) && performance.now() - menuAt < 10000;
  const el = h('section', { class: 'panel event-panel', 'aria-label': '活動模式',
    onpointerdown: holdMenu, onkeydown: holdMenu, onchange: () => { menu = null; },
    onfocusout() { menu = null; if (deferred) onProgress(); } });
  const when = h('span', { class: 'note event-when' });
  const titleRow = h('div', { class: 'ev-ctl event-title' }, h('h2', {}, '活動模式'), when, update);
  const fold = foldMemory();
  const pct = (x) => `${Number.isInteger(x) ? x : x.toFixed(1)}%`;
  const one = (x) => (x >= 100 ? fmt(x) : x.toFixed(1));

  // 編輯只屬於目前的活動、樂曲與目標。保留手動隊，改變加速、消耗或 SKIP 評價時重新計價。
  let edit, expanded = false;
  function eventLineup(team, handlers, tags, song = A.song()) {
    return h('div', { class: 'slots' + (expanded ? ' expanded' : '') },
      slotDetails(idx, A.state, team, song).map(d => memberSlot(idx, d, { ...handlers, tags, manualLocks:true, focusKey:'event' })));
  }
  function editor(song, original, opts) {
    const event = A.event.status.event;
    const custom = opts.goal === 'custom';
    const key = JSON.stringify([event.id, song.id, opts.goal, !!opts.challenge, stateFingerprint(A.state),
      original.team, custom && [A.diff, A.event.objective, opts.perfectRate, opts.lifeAtActivation]]);
    if (edit?.key !== key) edit = { key, lockCards: new Set(), lockSnaps: new Set() };
    const current = edit;
    const reset = () => { edit = null; render(); refocus(el, 'expand'); };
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
          refocus(el, 'event-' + kind + '-' + slot);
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
      h('button', { 'data-focus': 'expand', 'aria-expanded': String(expanded), onclick() { expanded = !expanded; render(); } }, expanded ? '收合技能' : '技能詳情'),
      !!(lockCards.size || lockSnaps.size) && h('button', { 'data-focus': 'unlock', onclick() { lockCards.clear(); lockSnaps.clear(); render(); refocus(el, 'expand'); } }, '清除鎖定'),
      changed && h('button', { 'data-focus': 'reset', onclick: reset }, '回到推薦'));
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
        h('thead', {}, h('tr', {}, ['隊伍', '平均分數', '評價分布', 'pt 加成', '獎章加成', '每場 pt', '每場獎章'].map((t, i) => h('th', { class: i !== 0 && i !== 2 && 'num' }, t)))),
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
          h('thead', {}, h('tr', {}, ['#', '歌（EXPERT）', '最佳隊的評價', '每場 pt', '每場獎章', '平均分', '使用者活動隊 pt／獎章'].map((x, i) => h('th', { class: i !== 1 && i !== 2 && 'num' }, x)))),
          h('tbody', {}, rows.map((r, i) => h('tr', { class: r.id === A.songId ? 'on' : '' },
            h('td', { class: 'num' }, i + 1),
            h('td', {}, h('button', { class: 'linkish', 'data-focus': 'top-' + r.id, onclick: () => act.selectSong(r.id) }, songTitle(r)), h('small', { class: 'note' }, ` Lv${r.level}${r.proven ? '' : '・未證明'}`)),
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
        return h('button', { class:selected ? 'on' : '', 'data-focus':'loss-mode-' + i, 'aria-pressed':String(selected),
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
    const select = h('select', { 'aria-label': '活動 pt 最多可少拿', 'data-focus': 'loss', onchange: e => act.setEventPointLoss(+e.target.value) },
      Array.from({ length:101 }, (_, i) => h('option', { value:i }, i + '%')));
    select.value = String(A.event.pointLoss);
    const note = data?.minPoint != null
      ? base + '最高 ' + amount(data.maxPoint) + ' pt · 至少 ' + amount(data.minPoint) + ' pt，優先獎章'
      : '以' + base + '最高 pt 為基準，達標後優先獎章';
    return h('div',{class:'ev-ctl'},modes,h('label',{},'活動 pt 最多可少拿 ',select),h('span',{class:'note'},note));
  }

  let goal = 'point', skipChallenge = false, query = '', filter = '';
  const live = () => A.event.on && !A.event.adv && goal !== 'skip';
  const recommendations = eventRecommendations(idx,A,() => { if (live()) onProgress(); });
  const records = EM.readSkipRanks(idx, store.get(RANKS_KEY));
  const library = h('aside',{class:'songs event-library','aria-label':'活動歌曲列表'});
  const list = h('div',{class:'songlist'});
  const count = h('span',{class:'note'});
  const search = h('input',{type:'search',placeholder:'搜尋歌名','aria-label':'搜尋活動歌曲',oninput:e=>{query=e.target.value.trim();paintList();}});
  const chips = h('div',{class:'chips'});
  const caption = h('div',{class:'note'});
  library.append(h('div',{class:'tools'},h('div',{class:'list-h'},icon('list',22),h('b',{},'歌曲列表'),count),
    h('label',{class:'search-box'},icon('search',16),search),chips,caption),list);
  let rows = [], pick;
  let chipSig;
  const rowNodes = new Map();
  // 列表與手機選單共用的主要數字。
  const amount = r => goal==='skip'?rankName(r):goal==='trial'||goal==='challenge'?fmt(r.mean):goal==='item'||goal==='mix'?val(r.item)+' 枚':val(r.point)+' pt';
  const second = r => goal==='point'?val(r.item)+' 枚':val(r.point)+' pt';
  const isRegular = () => EM.GOALS.some(g => g.id === goal);
  function songRow(r) {
    const song=idx.songs.get(r.id), active=r.id===pick.id, regular=isRegular();
    // 內容沒變就沿用原本的按鈕，搜尋途中才不會每次更新都換掉整份列表。
    const sig=JSON.stringify([goal,skipChallenge,active,amount(r),r.point,r.item,r.mean,r.ranks,r.margin]);
    const old=rowNodes.get(r.id);
    if (old?.sig===sig) return old.node;
    const margin=regular && r.margin>=0 && EM.marginText(r);
    const node=h('button',{class:'songrow'+(active?' sel':''),'data-focus':'song-'+r.id,'aria-pressed':String(active),onclick:()=>chooseSong(r.id)},
      cover(song),h('span',{class:'t',title:song.title},song.title),h('span',{class:'m'},amount(r)),
      h('span',{class:'sub',style:regular?'flex-wrap:wrap;gap:2px 5px':null},
        h('span',{},regular?second(r):song.bandIds.map(id=>idx.bands.get(id)?.name).join(' ')),
        regular && h('span',{title:'本曲平均分'},fmt(r.mean)+' 分'),
        h('span',{class:'song-level'},goal!=='skip' && rankBadge(idx,r.id,r.mean,r.ranks),
          margin && h('span',{class:'event-margin'+(r.tight?' warn-inline':''),title:margin},'+'+(r.margin*100).toFixed(1)+'%'),
          'Lv '+(song.charts.expert?.displayLevel??'—'))));
    rowNodes.set(r.id,{sig,node});
    return node;
  }
  const paintList = () => keepFocus(library, drawList);
  function drawList() {
    const visible = rows.filter(r=>matchesTitle(r,query) && (!filter || idx.songs.get(r.id)?.bandIds.includes(filter)));
    count.textContent = visible.length+' 首';
    const band = (id,name)=>h('button',{'data-focus':'band-'+id,class:'chip'+(filter===id?' on':''),'aria-pressed':String(filter===id),
      onclick(){ filter=id; paintList(); }},name);
    const sig = JSON.stringify([rows.length>5,filter]);
    if (sig!==chipSig) chips.replaceChildren(...(rows.length>5?[band('','全部'),...idx.game.bands.map(b=>band(b.id,b.name))]:[]));
    chipSig=sig;
    const regular = isRegular();
    caption.textContent = regular ? 'EXPERT · ' + rankHint(goal) + (rows.some(r=>r.margin>=0) ? ' · +%＝高於 SS 門檻' : '')
      : goal==='skip'?'選歌設定最高評價 · 編隊不變':goal==='challenge'?'EXPERT · 同收益取最高平均分':'試煉樂曲';
    const scroll = list.scrollTop;
    place(list, visible.length ? visible.map(songRow)
      : [h('p',{class:'loading'},!rows.length && recommendations.message() ? '等待活動推薦' : '找不到歌曲')]);
    list.scrollTop=scroll;
  }
  // 手機沒有旁邊的列表。數字放在歌名前面，選單太窄時截掉的是後面的內容。
  const mobile=h('select',{class:'event-mobile','aria-label':'選擇活動歌曲','data-focus':'song',onchange:e=>chooseSong(+e.target.value)});
  function paintOptions() {
    if (menu===mobile && menuOpen()) return;
    mobile.replaceChildren(...rows.map((r,i)=>{
      const title=idx.songs.get(r.id).title;
      const text=goal==='skip' ? [amount(r),title]
        : [(i+1)+'. '+amount(r)+(isRegular()?'':' 分'),title,isRegular() && second(r),predictedRank(idx,r.id,r.mean,r.ranks)?.name];
      return h('option',{value:r.id},text.filter(Boolean).join(' · '));
    }));
    mobile.value=pick.id;
  }
  const statusText=h('span'), statusBar=h('progress',{'aria-label':'一般演出完整搜尋進度'});
  const retry=h('button',{'data-focus':'retry',onclick:recommendations.retry},'重新計算');
  const statusBox=h('div',{class:'note event-status',role:'status'});
  function paintStatus() {
    const progress=recommendations.progress();
    statusText.textContent=recommendations.message();
    if (progress) { statusBar.max=progress.total; statusBar.value=progress.done; }
    place(statusBox,[statusText,progress && statusBar,recommendations.failed() && retry]);
  }
  const rankKey = r => (skipChallenge?'challenge-'+A.event.status.event.id:'live')+'-'+r.id;
  const rankName = r => idx.game.eventCommon.scoreRankNames[records.get(rankKey(r))] ?? '未設定';
  function chooseSong(id) {
    act.setEventPick(goal==='skip' && skipChallenge?'skipChallenge':goal,id);
    window.scrollTo(0,0);
  }
  function resetFilter() { filter=''; query=''; search.value=''; list.scrollTop=0; }
  // 決定目前目標列出哪些歌、選中哪一首。
  function survey(ev) {
    const t=A.event.table, cv=EM.challengeView(idx,t,A.event.challengeCost);
    const tv=EM.trialView(t);
    const options = [...EM.GOALS];
    if(cv || ev.challengeMusics?.length) options.push({id:'challenge',label:'挑戰演出'});
    if(tv || ev.trialMusics?.length) options.push({id:'trial',label:'試煉高分'});
    options.push({id:'skip',label:'SKIP'});
    if (!options.some(g=>g.id===goal)) goal=options[0].id;
    const skip=goal==='skip', challenge=goal==='challenge'||!!(skip && skipChallenge && ev.challengeMusics?.length);
    const waiting = goal === 'mix' && waitingForLoss(t);
    if (waiting) rows=[];
    else if(skip) rows=challenge ? ev.challengeMusics.map(x=>idx.songs.get(x.songId)).filter(Boolean)
      : idx.game.songs.filter(r=>EM.songPlayable(idx,r.id));
    else if(challenge) rows=cv?.songs ?? [];
    else if(goal==='trial') rows=tv?.songs ?? [];
    else rows=EM.goalSongs(t,goal,A.event.boost,Infinity,id=>EM.songPlayable(idx,id),idx);
    const key=skip&&challenge?'skipChallenge':goal;
    pick=rows.find(r=>r.id===A.event.pick[key])??rows[0];
    // 主畫面用到的內容。搜尋途中這些沒變，就只更新進度和列表。
    const sig=JSON.stringify([goal,options.map(g=>g.id),waiting,pick ?? null,goal==='mix' && [t.autoLoss,t.minPoint,t.maxPoint],goal==='trial' && tv]);
    return {t,cv,tv,options,skip,challenge,waiting,sig};
  }
  let shown = {};
  let progressTimer = 0;
  function onProgress() {
    // 做完或出錯要馬上畫，完成後的下一階段也由 render 接著派工。
    if (!recommendations.progress()) return render();
    progressTimer ||= setTimeout(paintProgress, PROGRESS_MS);
  }
  function paintProgress() {
    progressTimer = 0;
    deferred = false;
    if (!live()) return;
    const ev = A.event.status.event;
    recommendations.ensure(ev, goal === 'mix' ? A.event.pointLoss : null);
    if (!recommendations.progress()) return render();
    if (survey(ev).sig !== shown.sig) {
      if (!menuOpen()) return render();
      deferred = true;
    }
    // 主畫面沒換，列表的選取與手動隊的數字也要和它一致。
    if (shown.pick) {
      pick = shown.pick;
      rows = rows.map(r => r.id === pick.id ? pick : r);
      paintOptions();
    }
    paintStatus();
    if (pick) paintList();
  }
  function rewards(ev, boostSel) {
    const view=survey(ev), {t,cv,options,skip,challenge,waiting}=view;
    let tv=view.tv;
    shown={sig:view.sig};
    const nav=h('nav',{class:'tool-nav','aria-label':'活動目標'},options.map(g=>
      h('button',{'data-focus':'goal-'+g.id,'aria-pressed':String(goal===g.id),onclick(){goal=g.id;resetFilter();render();}},g.label)));
    const header = goal === 'mix' ? h('div',{},nav,lossControl(false,waiting ? null : t,A.event.boost)) : nav;
    const status = !skip && recommendations.message();
    if (status) paintStatus();
    const timing = !skip && !challenge && goal !== 'trial' && recommendations.timing();
    const notice = timing ? h('div',{class:'ev-ctl'},
      h('span',{class:'note',role:'status'},timing + ' · 三種目標共用'),
      h('button',{'data-focus':'recalculate',onclick:recommendations.recalculate},'重新計算全曲')) : status && statusBox;
    if(!pick) { edit=null; paintList(); return [header,notice || h('p',{},'目前沒有可用的歌曲。')]; }
    const song=idx.songs.get(pick.id);
    const controls=h('div',{class:'ev-ctl'});
    if(skip && ev.challengeMusics?.length) controls.append(h('div',{class:'seg-btns'},['一般演出','挑戰演出'].map((name,i)=>
      h('button',{class:skipChallenge===!!i?'on':'','data-focus':'skip-'+i,'aria-pressed':String(skipChallenge===!!i),onclick(){skipChallenge=!!i;resetFilter();render();}},name))));
    if (challenge) {
      const costs=idx.game.eventCommon.challengeBoost;
      const sel=h('select',{'aria-label':'消耗的挑戰 pt','data-focus':'cost',onchange:e=>act.setChallengeCost(+e.target.value)},
        costs.map(c=>h('option',{value:c.cost},fmt(c.cost)+'（×'+c.eventPointRate+'）')));
      sel.value=A.event.challengeCost;
      controls.append(h('label',{},'消耗挑戰 pt ',sel));
    } else if (!tv || goal!=='trial') controls.append(h('label',{},'加速 ',boostSel));
    let result=skip ? pick : EM.orderRecommendation(idx,pick), rank;
    if(skip){
      rank=records.get(rankKey(pick));
      const select=h('select',{'aria-label':'最高評價','data-focus':'rank',onchange(e){
        if (e.target.value) records.set(rankKey(pick),+e.target.value); else records.delete(rankKey(pick));
        store.set(RANKS_KEY,JSON.stringify(Object.fromEntries(records)));
        render();
      }},h('option',{value:''},'未設定（以 SS 試算）'),
        Object.entries(idx.game.eventCommon.scoreRankNames).reverse().map(([id,name])=>h('option',{value:id},name)));
      select.value=rank??'';
      controls.append(h('label',{},challenge?'本期最高評價 ':'歷來最高評價 ',select));
      result=EM.skipReward(idx,A.state,ev,{rank:rank??7,boost:A.event.boost,cost:A.event.challengeCost,challenge});
    }
    if (!result?.team) edit=null;
    const manual = result?.team && editor(song,result,{goal,challenge,boost:A.event.boost,rank:rank??7,
      cost:cv?.cost ?? A.event.challengeCost,perfectRate:t?.perfectRate ?? 1});
    if (manual?.changed) {
      result=manual.result;
      if (!skip) {
        pick={...pick,...result,margin:null,tight:false}; // 門檻差距是推薦隊的，換過隊就不適用
        rows=rows.map(r=>r.id===pick.id?pick:r);
        if (goal==='trial') tv=EM.trialView({trial:{...t.trial,songs:rows}});
      }
    }
    shown.pick=pick;
    paintList();
    paintOptions();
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
        skip && !rank ? '　以 SS 試算，請選擇實際最高評價' : skip ? '　以 '+rankName(pick)+' 試算' : '　SS '+Math.round(pick.topProb*100)+'%',
        isRegular() && pick.margin!=null && ['　',h('span',{class:'event-margin'+(pick.tight?' warn-inline':'')},EM.marginText(pick))])));
    const info=skip ? h('p',{class:'note'},'按本期加成選卡。評價由你指定，挑戰演出以本期紀錄為準。'):
      fold('report',{class:'report'},h('summary',{},'活動報酬與隊伍明細'),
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
    clearTimeout(progressTimer);
    progressTimer = 0;
    deferred = false;
    menu = null;
    const active = document.activeElement;
    keepFocus(el, draw);
    // 手機的歌曲選單沿用原節點，但換到新的標題列時會丟掉焦點。
    if (active && active !== document.activeElement && el.contains(active)) active.focus({ preventScroll: true });
  }
  function draw() {
    el.hidden = !A.event.on;
    if (!A.event.on) { edit=null; return; }
    const st = A.event.status, now = EM.eventStatus(idx);
    const ev = st.event;
    // 期別由 app.js 切換。同一期只更新剩餘時間。
    const same = now.event?.id === ev?.id && now.state === st.state;
    when.replaceChildren(...((same ? now : st).parts ?? [st.text]).map(text => h('span', {}, text)));
    const objChips = h('div', { class: 'chips', role: 'group', 'aria-label': '最佳化目標' }, EM.OBJECTIVES.map((o) =>
      h('button', { class: 'chip' + (o.id === A.event.objective ? ' on' : ''), 'data-focus': 'objective-' + o.id, 'aria-pressed': String(o.id === A.event.objective), title: o.hint, onclick: () => act.setEventObjective(o.id) }, o.label)));
    const boostSel = h('select', { 'aria-label': '消耗的 LIVE BOOST 數', 'data-focus': 'boost', onchange: (e) => act.setEventBoost(Number(e.target.value)) },
      EM.BOOSTS.map((n) => h('option', { value: n, selected: n === A.event.boost }, n ? `${n} 個（×${n * 5}）` : '0 個（×1）')));
    boostSel.value = String(A.event.boost);
    const res = A.event.result;
    let parts = [titleRow];
    if (ev) {
      const bands = new Set(ev.effects.filter(e => e.resource === 3 && e.bonusType === 1 && e.bandId).map(e => e.bandId));
      if (bands.size > 1) parts.push(h('div', { class: 'note' },
        '跨團快照暫按每個符合的樂團各加一次，獎章加成請以遊戲編隊畫面為準。'));
    }
    if (!ev) {
      edit=null;
      place(el, parts);
      return;
    }
    parts.push(h('div', { class: 'ev-ctl' },
      h('div', { class: 'seg-btns' }, ['推薦歌曲', '自選歌曲'].map((name, i) =>
        h('button', { class: A.event.adv === !!i ? 'on' : '', 'data-focus': 'view-' + i, 'aria-pressed': String(A.event.adv === !!i),
          onclick: () => { if (A.event.adv !== !!i) act.setEventAdv(!!i); } }, name))),
      A.event.adv && h('label', {}, '加速 ', boostSel)));
    if (!A.event.adv) {
      recommendations.ensure(ev, goal === 'mix' ? A.event.pointLoss : null);
      place(el, [...parts, ...rewards(ev,boostSel)]);
      return;
    }
    const top = parts;
    // 換歌後譜面還沒到，舊歌的隊伍和分數都不能留著。
    const chartReady = !!A.pc && A.pc.musicId === A.songId, idle = chartReady && !A.event.busy;
    parts = [];
    parts.push(
      h('div', { class: 'ev-ctl' },
        h('span', {}, '目標'), objChips,
        h('button', { class: 'primary', 'data-focus': 'run', 'aria-disabled': String(!idle), onclick: () => { if (idle) act.runEvent(); } }, A.event.busy ? '計算中…' : res ? '重新計算本曲' : '活動編隊'),
        A.event.busy ? h('span', { class: 'note', role:'status' }, h('progress',{'aria-label':'自選歌曲編隊中', style:'width:90px;accent-color:var(--acc)'}), ` 背景計算中，可繼續操作`) : null),
    );
    if (A.event.objective === 'mix') parts.push(lossControl(true,chartReady ? res : null,A.event.boost));
    if (A.loadErr) parts.push(h('div', { class: 'err', role: 'alert' }, A.loadErr, ' ',
      h('button', { 'data-focus': 'retry-load', onclick: () => act.retryLoad() }, '重試')));
    else if (!chartReady) parts.push(h('div', { class: 'note', role: 'status' }, '正在載入譜面…'));
    if (A.event.err) parts.push(h('div', { class: 'err' }, A.event.err));
    if (chartReady && A.event.curEval) {
      parts.push(h('h3', {}, '目前的隊伍'), eventLineup(A.team), fold('current',{},h('summary',{},'活動加成明細'),labelsTable(A.team,'目前隊伍')), h('div', { class: 'ev-row' }, rankBars(A.event.curEval), rewardLine(A.event.curEval)));
    }
    if (chartReady && res?.evals?.best) {
      const base = res.evals.best;
      const boost = A.event.boost;
      const original = EM.orderRecommendation(idx,{team:res.team,mean:base.score.total,...EM.rewardAtBoost(idx,ev,base.rankProbs,base.bonus,boost)});
      const manual = editor(A.song(),original,{ goal:'custom', boost, ...A.evalOpts() });
      const team = manual.result.team, evaluation = manual.result.evaluation ?? base;
      parts.push(
        h('div',{class:'team-head'}, h('h3', {}, manual.changed?'手動隊伍':'推薦隊伍',
          !manual.changed && h('span', { class: 'note' }, ` ${res.scoreProven ? '收益與平均分均已證明最佳' : res.proven ? '收益已證明最佳' : `未能證明最佳（上界 ${res.upperBound?.toFixed(3)}）`} · ${res.cached ? '已讀取快取' : (res.stats.fromTable ? '沿用全曲結果，計算比較隊 ' : '本曲計算 ') + (res.stats.elapsed / 1000).toFixed(2) + ' 秒'}`)),manual.controls),
        eventLineup(team,manual.handlers),fold('best',{},h('summary',{},'活動加成明細'),labelsTable(team,manual.changed?'手動隊伍':'推薦隊伍')),
        h('div', { class: 'ev-row' }, rankBars(evaluation), rewardLine(evaluation)),
        !manual.changed && EM.teamKey(res.team) === EM.teamKey(A.team) && h('div', { class: 'note' }, '目前的隊就是推薦隊'),
        h('h3', {}, '比較'), compareTable(res,manual.changed && manual.result),
        h('div', { class: 'note' }, res.notes.join(' ')),
      );
    } else {
      edit=null;
      if (idle) parts.push(h('div', { class: 'note' }, '按「活動編隊」找這首歌每場期望報酬最高的隊伍（沿用上方的鎖卡／鎖快照與 PERFECT 率）。'));
    }
    parts.push(fold('top',{},h('summary',{},'全曲目報酬排行'),topList()));
    place(el, [...top, h('div', { class: 'ev-adv' },
      h('p', { class: 'note' }, '推薦隊沿用一般組隊的鎖定設定。手動換卡只影響這裡的試算。'), parts)]);
  }
  return { el, library, render };
}
