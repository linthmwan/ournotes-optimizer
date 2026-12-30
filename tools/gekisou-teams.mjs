// node tools/gekisou-teams.mjs [台灣時間 YYYY/MM/DD] → docs/gekisou-teams.md（本機報表，Git 忽略）
// 帳號資料：有本機個人卡庫（import/local-presets/my-account.json）就用它，沒有才用公開範例。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { compareArenaTeams } from '../src/engine/gekisou-optimize.js';
import { accountPresetPath, presetLabel } from './preset-path.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = file => JSON.parse(fs.readFileSync(new URL('../web/' + file, import.meta.url), 'utf8'));
const game = read('data/game.json');
const idx = E.createIndex(game);
const preset = JSON.parse(fs.readFileSync(accountPresetPath(ROOT), 'utf8'));
const { state } = preset;
const when = process.argv[2] ? E.gameTimeMs(process.argv[2] + ' 12:00:00') : Date.now();
const date = new Date(when + 8 * 3600000).toISOString().slice(0, 10);
const fmt = n => Math.round(n).toLocaleString('en-US');
const lines = [
  '# 激奏舞台 ‧ 五團高分隊',
  '',
  date + ' 台灣時間，' + presetLabel(preset) + '（' + E.ownedCardIds(idx, state).length + ' 張團員、' + E.ownedSnapIds(idx, state).length +
    ' 張快照，指紋 `' + E.stateFingerprint(state) + '`），曲庫版本 ' + game.meta.rawVersion + '。只用該團五位角色，快照不限樂團。',
  '',
  '**試算條件**　同一團全部已推出的 EXPERT 都套用當期舞台屬性，分別試算三種挑戰。全連、PERFECT 以上 100%、LIFE 1000、未擴窗 JUST 率 ' + Math.round(E.DEFAULT_JUST_RATE * 100) + '%，假設三區都第 1 名。LUCK 取 256 次抽樣平均。詳見[模型與限制](gekisou.md)。',
  '',
  '「選歌」是各組搜尋到的最高分歌曲。配對時會抽歌，若想固定一隊，請看「通用隊」在該團歌曲等權下的平均分。● 表示當日排程。點歌名可看卡片和快照。',
  '',
  '| 樂團 | 舞台屬性 | 挑戰 | 選歌 | 預估總分 | 通用隊平均 |',
  '|---|---|---|---|---:|---:|',
];
const details = [];
for (const band of game.bands) {
  const rule = E.arenaRuleAt(idx, band.id, when);
  if (!rule) throw new Error('查無當期舞台排程，請指定有資料的日期');
  const songs = game.songs.filter(s => s.bandIds.includes(band.id) && s.charts.expert?.available && E.gameTimeMs(s.releasedAt) <= when);
  const charts = songs.map(song => E.prepareChart(idx, read('data/' + song.charts.expert.file)));
  for (const mission of [1, 3, 2]) {
    const opts = { when, mission, bandId: band.id };
    const label = E.MISSION_NAMES[mission], type = idx.types.get(rule.musicType)?.name ?? '無';
    const rows = songs.map((song, i) => {
      const r = E.optimizeGekisouTeam(idx, state, song, charts[i], opts);
      if (r.best.score.unsupported.length || r.challenge.score.unsupported.length) throw new Error(song.title + ' 有未支援技能');
      return { ...r, song: E.arenaSong(idx, song, opts), pc: charts[i] };
    });
    const { stable, count } = compareArenaTeams(idx, state, rows, opts);
    const { song, best, challenge, normal } = rows.sort((a,b) => b.best.score.total - a.best.score.total)[0];
    const id = 'band' + band.id + 'm' + mission;
    const active = mission === rule.missions[0] ? '● ' : '';
    lines.push('| ' + [band.name, type, active + label, '[' + song.title + '](#' + id + ')', fmt(best.score.total), fmt(stable.sum / rows.length)].join(' | ') + ' |');
    details.push('', '<a id="' + id + '"></a>', '', '## ' + band.name + ' ‧ ' + label + ' ‧ ' + song.title, '',
      '舞台屬性 ' + type + '，EXPERT Lv.' + song.charts.expert.displayLevel + '。通用隊比較 ' + count + ' 組候選在 ' + rows.length + ' 首歌的平均分。★ 為隊長，括號為團員卡 ID。', '',
      '| 位置 | 單曲總分優先 | 快照 | 通用隊 | 快照 | 單曲挑戰優先 | 快照 |', '|---|---|---|---|---|---|---|');
    const cells = (team, i) => {
      const { cardId, snapId } = team.slots[i];
      return [E.cardLabel(idx, idx.cards.get(cardId)) + ' (' + cardId + ')', snapId ? E.snapLabel(idx, idx.snaps.get(snapId)) : '—'];
    };
    for (let i = 0; i < 5; i++) details.push('| ' + [i === 2 ? '★' : i + 1, ...cells(best.team, i), ...cells(stable.team, i), ...cells(challenge.team, i)].join(' | ') + ' |');
    details.push('');
    for (const [title, row] of [['總分優先', best], ['挑戰優先', challenge], ['同團一般計分隊打舞台', normal]]) {
      details.push('- **' + title + '**　' + fmt(row.score.total) + ' 分，含 BONUS ' + fmt(row.score.bonus) + '，三區 ' + label + ' 成績 ' + row.score.points.map(fmt).join(' ／ '));
    }
    for (const w of new Set([...best.score.warnings, ...challenge.score.warnings, ...stable.warnings, ...normal.score.warnings])) details.push('- ' + w);
    console.log(lines.at(-1));
  }
}
fs.writeFileSync(new URL('../docs/gekisou-teams.md', import.meta.url), [...lines, ...details, ''].join('\n'));
