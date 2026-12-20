import { h } from './ui-util.js';
import { previewAccount } from './account-preview.js';

export const local = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
const growthPage = 'https://ournotes.stonebg.cn/global/zh-CN/my-growth/';

export async function convertGrowth(input, game) {
  const personal = input?.format === 'otonote-personal-growth';
  if (!personal && (input?.format !== 'ournotes-growth-snapshot' || !Number.isFinite(Date.parse(input.exportedAt))))
    throw Error('請選擇 OtoNote 匯出的養成 JSON。');
  if (!personal) for (const group of ['memberCards', 'supportCards', 'characterRanks', 'bandItems', 'tgw']) {
    if (input.coverage?.[group] !== 'observed') throw Error('缺少 ' + group + '，請重新讀取完整養成。');
  }
  const levels = personal ? null : await fetch('data/account-progress.json').then(r => r.json());
  const empty = { cards: {}, snaps: {}, account: { characterRanks: {}, bandItemLevels: {} } };
  const { bundle, problems, warnings } = previewAccount(input, game, empty, levels);
  if (!bundle || warnings.length) throw Error('無法核對養成資料，' + (problems[0] || warnings[0]));
  return bundle.state;
}

export function buildWebImport(importFile) {
  const file = h('input', { hidden: true, type: 'file', accept: '.json,application/json',
    onchange() {
      const selected = file.files?.[0];
      file.value = '';
      if (selected) { toggle(false); importFile(selected); }
    } });
  const button = h('button', { class: 'primary', 'aria-controls': 'oto-import', 'aria-expanded': 'false',
    onclick: () => toggle(banner.hidden) }, '匯入 OtoNote');
  const banner = h('section', { id: 'oto-import', class: 'sync-status', hidden: true, 'aria-label': '匯入 OtoNote 養成' },
    h('span', {}, '在 OtoNote 選台港澳服，登入並同步卡庫後按「匯出養成備份」。回到這裡選取下載的 JSON，就會自動配隊。'),
    h('a', { class: 'oto-open', href: growthPage, target: '_blank', rel: 'noopener noreferrer' }, '1. 開啟 OtoNote ↗'),
    h('button', { class: 'primary', onclick: () => file.click() }, '2. 匯入養成 JSON'), file,
    h('button', { class: 'ghost', onclick: () => toggle(false) }, '關閉'));
  function toggle(open) {
    banner.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  }
  return { button, banner };
}
