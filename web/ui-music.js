import { h, svg } from './ui-util.js?v=20261230-7';
import { predictedRank } from './workbench-model.js?v=20261230-7';

export function rankBadge(idx, songId, score, ranks, detailed = false) {
  const rank = predictedRank(idx, songId, score, ranks);
  if (!rank) return null;
  const chance = rank.probability == null ? '' : ' ' + Math.round(rank.probability * 100) + '%';
  const label = '預估評價 ' + rank.name + chance;
  return h('span', { class: 'badge song-rank', 'data-rank': rank.name, title: label, 'aria-label': label },
    detailed ? label : rank.name);
}

const paths = {
  wave: 'M2 10v4m4-8v12m4-16v20m4-15v10m4-13v16m4-11v6',
  list: 'M3 5h10M3 10h10M3 15h5m10 2V5l4 1m-4 11a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  search: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6',
  team: 'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2q0-4 5-4h6q5 0 5 4v2M17 4a4 4 0 0 1 0 8m2 3q3 1 3 4v2',
  event: 'M7 3h10v6a5 5 0 1 1-10 0ZM7 5H3q0 7 5 7m9-7h4q0 7-5 7m-4 2v6m-5 1h10',
  bolt: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21q0-7 8-7t8 7',
  crown: 'm2 6 5 5 5-8 5 8 5-5-3 12H5Zm4 15h12',
  refresh: 'M20 9a8.5 8.5 0 0 0-15-3L3 9m0-6v6h6m-5 6a8.5 8.5 0 0 0 15 3l2-3m0 6v-6h-6',
  chart: 'M4 20V9m5 11V4m6 16v-8m5 8V6',
  close: 'M5 5l14 14M19 5 5 19',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  note: 'M9 17V5l12-2v12M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Zm12-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z',
};

export function icon(name, size = 18) {
  return svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': name === 'wave' ? 2.6 : 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true' }, svg('path', { d: paths[name] }));
}

// 依帳號截圖中「篩選 → 屬性」的五個符號重畫，縮小後仍可用輪廓辨認。
const typeMarks = {
  1: ['#d73168', () => [
    svg('circle', { cx: 26, cy: 26, r: 10.5 }),
    ...Array.from({ length: 7 }, (_, i) => svg('path', {
      d: 'M22 12.5 25 7Q26 5.4 27 7L30 12.5Q26 11.5 22 12.5Z',
      transform: 'rotate(' + (i * 360 / 7) + ' 26 26)',
    })),
  ]],
  2: ['#1983d6', () => [
    svg('circle', { cx: 26, cy: 26, r: 12 }),
    svg('path', { d: 'M14 17C-4 16 11 28 24 31S54 37 41 26', fill: 'none', stroke: 'white', 'stroke-width': 3, 'stroke-linecap': 'round' }),
  ]],
  3: ['#18c28e', () => svg('path', { d: 'M9 21 18 24 44 11 24 30 25 40 17 36 8 38 11 30ZM31 29 44 21 37 31 37 34 31 33 33 31Z' })],
  4: ['#f3a317', () => [
    svg('path', { d: 'M26 8 32 19 44 26 32 32 26 44 20 32 8 26 20 19Z' }),
    svg('path', { d: 'M19 25 22 30 27 33 22 36 19 41 16 36 11 33 16 30Z', stroke: '#f3a317', 'stroke-width': 3, 'stroke-linejoin': 'round' }),
  ]],
  5: ['#b35ce1', () => [
    svg('path', { d: 'M30 11A15.5 15.5 0 1 0 41 30 12 12 0 1 1 30 11Z' }),
    svg('circle', { cx: 35, cy: 20.5, r: 5.5 }),
  ]],
};

export function typeIcon(idx, type) {
  const mark = typeMarks[type];
  if (!mark) return null;
  const label = idx.types.get(type)?.name ?? '屬性';
  return svg('svg', { class: 'type-icon', viewBox: '0 0 52 52', width: 18, height: 18, fill: 'white', role: 'img', 'aria-label': label },
    svg('title', {}, label), svg('circle', { cx: 26, cy: 26, r: 24, stroke: 'white', 'stroke-width': 3, fill: mark[0] }), mark[1]());
}

// 遊戲縮圖按資料編號快取。圖片失效時只替換該張，保留卡名和選擇操作。
export const catalogArt = {};
export function art(kind, id, title = '', fallback) {
  if (id == null) return null;
  return h('img', { class: 'art ' + kind + '-art', alt: '', title, decoding: 'async', loading: 'lazy',
    onerror(e) { if (fallback) e.target.replaceWith(fallback()); else e.target.remove(); },
    src: catalogArt[kind + '-' + id] || './art/' + kind + '-' + id + '.png' });
}
export function cover(song) {
  return h('span', { class:'cover', 'aria-hidden':'true', style:'--hue:' + song.id*137%360 + ';--angle:40deg' },
    art('song', song.id, song.title, () => icon('note')));
}
export function cardArt(idx, id) {
  const c = idx.cards.get(id);
  return c && art('card', id, c.title, () => portrait(c.characterId, idx.characters.get(c.characterId)?.name || '?'));
}
export function bandArt(el, song) {
  const id = song.bandIds[0];
  el.dataset.band = id || '';
  return art('band', id);
}

// 頭像依角色 ID 排列，每列一個樂團。新角色先以姓名首字代替。
export function portrait(id, name) {
  const i = id - 1;
  return i >= 0 && i < 25
    ? h('span', { class: 'portrait', style: `background-position:${(i % 5) * 25}% ${Math.floor(i / 5) * 25}%`, 'aria-hidden': 'true' })
    : h('span', { class: 'portrait fallback', 'aria-hidden': 'true' }, name[0]);
}
