import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewAccount, readTeamData } from '../tools/account-preview.mjs';

const json = name => JSON.parse(fs.readFileSync(new URL('../web/' + name + '.json', import.meta.url), 'utf8'));
const game = json('data/game');
const { state } = json('presets/my-account');
const check = input => previewAccount(input, game, state);
const rows = (obj, fn) => Object.entries(obj).map(([id, v]) => fn(+id, v));
const teamData = () => ({
  server: 'intl', revision: 42,
  members: rows(state.cards, (cardId, c) => ({
    cardId, level: c.level, rank: c.rank, awake: c.awake, liveSkillLevel: c.liveSkillLevel, gekisoSkillLevel: c.gekisouSkillLevel ?? null,
  })),
  snaps: rows(state.snaps, (cardId, s) => ({ cardId, level: s.level, rank: s.rank })),
  player: { characterRanks: { ...state.account.characterRanks }, bandItems: { ...state.account.bandItemLevels }, vipRank: state.account.tgwCardRank },
});
const save = () => ({
  schema: 'haneoka-game-save-v1', server: 'intl',
  player: {
    _profileId: '20000000005', _name: '不應留存',
    _memberCards: rows(state.cards, (_masterId, c) => ({
      _masterId, _level: c.level, _rank: c.rank, _awakeCount: c.awake, _liveSkillLevel: c.liveSkillLevel, _performanceSkillLevel: c.gekisouSkillLevel,
    })),
    _supportCards: rows(state.snaps, (_masterId, s) => ({ _masterId, _level: s.level, _rank: s.rank })),
    _characters: rows(state.account.characterRanks, (_masterId, _rank) => ({ _masterId, _rank })),
    _bandItems: rows(state.account.bandItemLevels, (_masterId, _level) => ({ _masterId, _level })),
    playerModifiers: { vipRank: state.account.tgwCardRank },
  },
});

test('用現有帳號模擬兩種 Haneoka 格式，養成及加成都一致，不帶出 UID、暱稱或未填的技能', () => {
  for (const data of [teamData(), save()]) {
    const result = check(data);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.changes, []);
    assert.deepEqual(result.bundle, { state });
  }
});

test('用主資料還原累計 EXP 和 T.G.W 點數，衝突時拒絕轉換', () => {
  const input = save();
  const p = input.player;
  p._memberCards = [{ _masterId: 1, _awakeCount: 1, _rank: 1, _exp: '209', _liveSkillLevel: 1 }];
  p._supportCards = [{ _masterId: 1, _rank: 1, _exp: '210' }];
  p._characters = [{ _masterId: 1, _exp: '1' }];
  p._vip = { _point: '6000' };
  delete p.playerModifiers;
  const empty = { cards: {}, snaps: {}, account: { bandItemLevels: {}, characterRanks: {} } };
  const result = previewAccount(input, game, empty);
  for (const diff of ['cards.1.level 無 → 2', 'snaps.1.level 無 → 3', 'characterRanks.1 無 → 2', 'tgwCardRank 無 → 3'])
    assert.ok(result.changes.includes(diff), diff);
  assert.equal(result.bundle, null);
  p._memberCards[0]._level = 3;
  assert.throws(() => check(input), /累計值/);
});

test('缺卡、缺技能、加成缺漏和等級倒退都不能輸出', () => {
  for (const mutate of [d => d.members.pop(), d => d.snaps.pop(), d => d.members[0].liveSkillLevel = null,
    d => d.player.vipRank = null, d => d.player.bandItems = {}, d => d.player.characterRanks = {}, d => d.members[0].level = 1]) {
    const data = teamData();
    mutate(data);
    assert.equal(check(data).bundle, null);
  }
});

test('拒絕錯服、重複、空卡庫、未知 ID 和超過上限的等級', () => {
  for (const mutate of [d => d.server = 'jp', d => d.members.push(d.members[0]), d => d.revision = 0,
    d => d.members[0].cardId = 999999, d => d.snaps[0].level = 999]) {
    const data = teamData();
    mutate(data);
    assert.throws(() => check(data));
  }
  const input = save();
  input.player._profileId = '30000000005';
  assert.throws(() => check(input), /台港澳/);
});

test('唯讀 API 僅向指定網址送憑證，拒絕轉址，錯誤不印出伺服器內容', async () => {
  let captured;
  const result = await readTeamData('hnk_test', async (url, init) => {
    captured = { url, init };
    return Response.json({ revision: 42 });
  });
  assert.equal(captured.url, 'https://haneoka.org/api/v1/team-data/intl');
  assert.equal(captured.init.method ?? 'GET', 'GET');
  assert.equal(captured.init.redirect, 'error');
  assert.equal(captured.init.headers.Authorization, 'Bearer hnk_test');
  assert.equal(result.revision, 42);
  await assert.rejects(readTeamData('hnk_test', async () => new Response('secret', { status: 401 })), e => /401/.test(e.message) && !e.message.includes('secret'));
  await assert.rejects(readTeamData(''), /team:read/);
});
