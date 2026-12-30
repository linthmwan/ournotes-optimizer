import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stateFingerprint } from '../src/engine/fingerprint.js';
import { buildAccountState } from '../tools/account-state.mjs';
import { latestDownload, convertSnapshot, makePreset, publish, readJSON, verifyTables } from '../tools/otonote.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const game = readJSON(path.join(root, 'web/data/game.json'));
const example = { example: true };
const fixture = () => ({
  format: 'ournotes-growth-snapshot', schemaVersion: 1, exportedAt: '2026-12-20T03:39:19.675+00:00',
  source: { serverId: 'global-hmt', region: 'global', edition: 'global', extra: 'omit-me' },
  complete: false,
  coverage: { memberCards: 'observed', supportCards: 'observed', bandItems: 'observed', characterRanks: 'observed', tgw: 'observed' },
  growth: {
    memberCards: [{ masterId: 1, exp: 209, cardRank: 1, awakeCount: 1, liveSkillLevel: 2, gekisouSkillLevel: 3, performanceSkillLevel: 4 }],
    supportCards: [{ masterId: 1, exp: '210', cardRank: 1 }],
    characterRanks: game.characters.map(c => ({ characterId: c.id, exp: 1 })),
    bandItems: game.account.bandItems.map(i => ({ masterId: i.id, level: 1 })),
    tgw: { point: 6000 },
  },
});

// OtoNote 網站的備份，養成內容與 fixture() 相同。
function personalFixture() {
  const { cards, snaps, account } = convertSnapshot(fixture(), game, example).state;
  const { level, rank, awake, liveSkillLevel: skillLevel, gekisouSkillLevel } = cards[1];
  return {
    format: 'otonote-personal-growth', schemaVersion: 1, region: 'global', serverId: 'global-hmt',
    inventory: { memberCardIds: ['member-card-1'], supportCardIds: ['support-card-1'],
      growth: { 'member-card-1': { level, rank, awake, skillLevel, gekisouSkillLevel },
        'support-card-1': { level: snaps[1].level, rank: snaps[1].rank } } },
    account: { characterRanks: account.characterRanks, bandItems: account.bandItemLevels, tgwCardRank: account.tgwCardRank },
  };
}

// 只含匯入帳號需要的檔案，養成全是假資料。
function project(t) {
  const dir = temp(t);
  for (const name of ['tools/refresh.mjs', 'tools/otonote.mjs', 'tools/account-preview.mjs', 'src/engine',
    'web/account-preview.js', 'web/data/game.json', 'web/data/account-progress.json']) {
    fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'validation'));
  fs.mkdirSync(path.join(dir, 'web/presets'));
  fs.writeFileSync(path.join(dir, 'web/presets/my-account.json'), JSON.stringify(example));
  const run = (data, ...flags) => {
    const input = path.join(dir, 'growth.json');
    fs.writeFileSync(input, JSON.stringify(data));
    return spawnSync(process.execPath, ['tools/refresh.mjs', '--account', input, '--account-only', ...flags], { cwd: dir, encoding: 'utf8' });
  };
  const stages = () => fs.readdirSync(path.join(dir, 'import')).filter(n => n.startsWith('refresh-'));
  return { dir, run, stages };
}

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otonote-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
}

test('讀檔只選最新下載的養成 JSON，最新檔損壞時不退回舊版', t => {
  const dir = temp(t);
  const write = (name, content, sec) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, content);
    fs.utimesSync(f, sec, sec);
    return f;
  };
  write('other.json', '{}', 99);
  write('ournotes-growth (2).json.crdownload', '', 90);
  assert.throws(() => latestDownload(dir), /找不到/);
  write('ournotes-growth.json', JSON.stringify(fixture()), 5);
  const latest = write('ournotes-growth (1).json', '{', 10);
  assert.equal(latestDownload(dir), latest);
  assert.throws(() => readJSON(latest), /無法讀取/);
});

test('OtoNote 完整五區段、經驗值門檻、正本重建與重複匯入', t => {
  const dir = temp(t);
  const data = fixture();
  const account = convertSnapshot(data, game, example);
  const preset = makePreset(account, example);
  assert.deepEqual(preset.state.cards[1], { owned:true, level:2, rank:1, awake:1, liveSkillLevel:2, gekisouSkillLevel:3 });
  assert.equal(preset.state.snaps[1].level, 3);
  assert.equal(preset.state.account.characterRanks[1], 2);
  assert.equal(preset.state.account.tgwCardRank, 3);
  assert.ok(!JSON.stringify(preset).includes('omit-me'));
  assert.deepEqual(convertSnapshot(data, game, preset).changes, []);
  fs.mkdirSync(path.join(dir, 'validation'));
  fs.writeFileSync(path.join(dir, 'validation/otonote-account.json'), JSON.stringify(preset));
  assert.deepEqual(buildAccountState(game, dir).state, preset.state);
});

test('只更新帳號會將卡庫存到本機，保留 Git 範例與兩份總表', t => {
  const { dir } = project(t);
  const preset = path.join(dir, 'web/presets/my-account.json');
  const songTable = path.join(dir, 'web/presets/song-table.json');
  const eventTable = path.join(dir, 'web/presets/event-table.json');
  const input = path.join(dir, 'growth.json');
  for (const table of [songTable, eventTable]) fs.writeFileSync(table, '{}');
  fs.writeFileSync(input, JSON.stringify(fixture()));

  const result = spawnSync(process.execPath, ['tools/refresh.mjs', '--account', input, '--account-only', '--sync-status'], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.match(/^@sync .*$/gm), ['@sync publishing']);
  const local = path.join(dir, 'import/local-presets/my-account.json');
  assert.deepEqual(readJSON(local).state, convertSnapshot(fixture(), game, example).state);
  assert.deepEqual(readJSON(path.join(dir, 'validation/otonote-account.json')).state, readJSON(local).state);
  assert.equal(fs.readFileSync(preset, 'utf8'), JSON.stringify(example));
  assert.deepEqual(fs.readdirSync(path.dirname(local)), ['my-account.json']);
  for (const table of [songTable, eventTable]) assert.equal(fs.readFileSync(table, 'utf8'), '{}');
  const preview = spawnSync(process.execPath, ['tools/account-preview.mjs', input], { cwd: dir, encoding: 'utf8' });
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /0 個欄位不同/);
});

test('拒絕錯服、舊檔、缺少持有卡或技能、數值倒退及未讀取區段', () => {
  const prev = convertSnapshot(fixture(), game, example);
  for (const change of [
    d => d.source.serverId = 'global-en', d => d.exportedAt = '2026-12-10',
    d => d.growth.memberCards.pop(), d => d.growth.supportCards[0].exp = 1,
    d => delete d.growth.memberCards[0].gekisouSkillLevel,
    d => d.growth.memberCards.push(d.growth.memberCards[0]), d => d.growth.bandItems.pop(),
    ...Object.keys(fixture().coverage).map(key => d => d.coverage[key] = 'not_observed'),
  ]) {
    const data = fixture();
    data.exportedAt = '2026-12-21T00:00:00Z';
    change(data);
    assert.throws(() => convertSnapshot(data, game, prev));
  }
});

test('比對兩份總表指紋和曲目，發布途中失敗還原上版', t => {
  const dir = temp(t), stage = path.join(dir, 'stage');
  fs.mkdirSync(stage);
  const state = convertSnapshot(fixture(), game, example).state;
  const write = (name, id, fp = stateFingerprint(state)) =>
    fs.writeFileSync(path.join(stage, name), JSON.stringify({ accountFingerprint: fp, songs: [{ id }] }));
  write('song-table.json', 1);
  write('event-table.json', 2);
  assert.throws(() => verifyTables(stage, state), /曲目/);
  write('event-table.json', 1, 'old');
  assert.throws(() => verifyTables(stage, state), /帳號/);
  write('event-table.json', 1);
  assert.equal(verifyTables(stage, state), 1);
  const target = path.join(dir, 'song-table.json');
  fs.writeFileSync(target, 'previous');
  assert.throws(() => publish(stage, [['song-table.json', target], ['missing', path.join(dir, 'missing')]]));
  assert.equal(fs.readFileSync(target, 'utf8'), 'previous');
});

test('網頁版在瀏覽器轉換養成，與本機工具結果一致，拒絕缺漏區段和錯誤區服', async t => {
  const levels = readJSON(path.join(root, 'web/data/account-progress.json'));
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'data/account-progress.json');
    return { json: () => levels };
  });
  const { convertGrowth } = await import('../web/otonote-link.js');
  const input = fixture();
  assert.deepEqual(await convertGrowth(input, game), convertSnapshot(input, game, example).state);
  await assert.rejects(convertGrowth({ ...input, coverage: {} }, game), /缺少/);
  await assert.rejects(convertGrowth({ ...input, source: { serverId: 'global-en' } }, game), /台港澳/);
});

test('手機網頁備份可免安裝轉入，驗證清單、技能、等級、加成與區服', async () => {
  const { convertGrowth } = await import('../web/otonote-link.js');
  const expected = convertSnapshot(fixture(), game, example).state;
  const { level, rank, awake, liveSkillLevel: skillLevel, gekisouSkillLevel } = expected.cards[1];
  const profile = {
    format: 'otonote-personal-growth', schemaVersion: 1, region: 'global', serverId: 'global-hmt',
    inventory: { memberCardIds: ['member-card-1'], supportCardIds: ['support-card-1'],
      growth: { 'member-card-1': { level, rank, awake, skillLevel, gekisouSkillLevel },
        'support-card-1': { level: expected.snaps[1].level, rank: expected.snaps[1].rank } } },
    account: { characterRanks: expected.account.characterRanks, bandItems: expected.account.bandItemLevels,
      tgwCardRank: expected.account.tgwCardRank },
  };
  assert.deepEqual(await convertGrowth(profile, game), expected);
  await assert.rejects(convertGrowth({ ...profile, serverId: 'global-en' }, game), /台港澳/);
  await assert.rejects(convertGrowth({ ...profile, account: {} }, game), /核對/);
  profile.inventory.memberCardIds.push('member-card-1');
  await assert.rejects(convertGrowth(profile, game), /重複/);
});

test('離線匯入接受 OtoNote 網站備份，用檔案時間擋舊檔，並照樣擋下倒退和缺卡', t => {
  const dir = temp(t);
  const file = path.join(dir, 'otonote-personal-growth (1).json');
  fs.writeFileSync(file, '{}');
  assert.equal(latestDownload(dir), file);

  const day = n => new Date(Date.UTC(2026, 10, n));
  const data = personalFixture();
  const first = convertSnapshot(data, game, example, day(20));
  assert.deepEqual(first.state, convertSnapshot(fixture(), game, example).state);
  assert.equal(first.exportedAt, day(20).toISOString());
  assert.equal(first.fileTimeUsed, true);
  assert.deepEqual(convertSnapshot(data, game, first, day(21)).changes, []);
  assert.throws(() => convertSnapshot(data, game, first, day(19)), /還舊/);
  // 檔案時間變新也不能讓等級倒退或缺卡過關
  const lower = structuredClone(data);
  lower.inventory.growth['member-card-1'].level = 1;
  assert.throws(() => convertSnapshot(lower, game, first, day(22)), /等級低於本機資料/);
  const owned = structuredClone(first);
  owned.state.cards[2] = { ...owned.state.cards[1] };
  assert.throws(() => convertSnapshot(data, game, owned, day(22)), /團員卡 #2 未出現/);
  // 未來的檔案時間不可留下來，否則之後的正常匯出都會被當成舊檔
  assert.ok(Date.parse(convertSnapshot(data, game, example, new Date(Date.now() + 864e5)).exportedAt) <= Date.now());
});

test('匯入失敗時交出具體原因，不留下暫存夾。成功的備份以日期時間命名並保留', t => {
  const { run, stages } = project(t);
  const ok = run(fixture(), '--sync-status');
  assert.equal(ok.status, 0, ok.stderr);
  assert.doesNotMatch(ok.stdout, /@error/);
  const kept = stages();
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^refresh-\d{8}-\d{6}-/);

  const reason = result => JSON.parse(result.stdout.match(/^@error (.*)$/m)[1]);
  const old = { ...fixture(), exportedAt: '2026-12-01T00:00:00Z' };
  const rejected = run(old, '--sync-status');
  assert.equal(rejected.status, 1);
  assert.match(reason(rejected), /還舊/);
  assert.doesNotMatch(run(old).stdout, /@error/);

  const newer = { ...fixture(), exportedAt: '2026-12-21T00:00:00Z' };
  newer.growth.memberCards.push({ ...newer.growth.memberCards[0], masterId: 999999 });
  assert.match(reason(run(newer, '--sync-status')), /團員卡 #999999.*更新活動/);
  assert.deepEqual(stages(), kept);
});

test('import/ 在另一顆磁碟時仍可套用，中途失敗會還原並清掉半成品', t => {
  const dir = temp(t), stage = path.join(dir, 'import'), out = path.join(dir, 'out');
  fs.mkdirSync(stage);
  fs.mkdirSync(out);
  const targets = ['a.json', 'b.json'].map(n => [n, path.join(out, n)]);
  for (const [name, target] of targets) {
    fs.writeFileSync(path.join(stage, name), 'new');
    fs.writeFileSync(target, 'old');
  }
  const rename = fs.renameSync;
  let fail = 'b.json';
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.dirname(from) !== path.dirname(to)) throw Object.assign(Error('cross-device'), { code: 'EXDEV' });
    if (path.basename(to) === fail) throw Object.assign(Error('locked'), { code: 'EPERM' });
    rename(from, to);
  });
  const read = () => targets.map(([, target]) => fs.readFileSync(target, 'utf8'));
  assert.throws(() => publish(stage, targets), /locked/);
  assert.deepEqual(read(), ['old', 'old']);
  assert.deepEqual(fs.readdirSync(out), ['a.json', 'b.json']);
  fs.rmSync(path.join(stage, 'previous'), { recursive: true });
  fail = '';
  publish(stage, targets);
  assert.deepEqual(read(), ['new', 'new']);
  assert.deepEqual(fs.readdirSync(stage), ['previous']);
});

test('網頁匯入遇到新卡時提示按更新活動', async () => {
  const { convertGrowth } = await import('../web/otonote-link.js');
  const data = personalFixture();
  data.inventory.supportCardIds.push('support-card-999999');
  data.inventory.growth['support-card-999999'] = { level: 1, rank: 1 };
  await assert.rejects(convertGrowth(data, game), /快照 #999999.*更新活動/);
});
