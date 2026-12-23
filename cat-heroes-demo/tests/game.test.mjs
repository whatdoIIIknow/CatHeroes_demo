import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RULES,
  CARD_DEFS,
  CAT_DEFS,
  DECK_LIST,
  BOSS_DEF,
  newGame,
  getCat,
  handCards,
  livingCats,
  isBossBurning,
  isHunterActive,
  getBossIntentForRound,
  getBossIntent,
  getNextIntent,
  getIntentTarget,
  rollBossTarget,
  isBossTargetTied,
  getHealTarget,
  elementMultiplier,
  elementRelation,
  previewCardDamage,
  previewHealAmount,
  comboBonusForNextDamage,
  logRoundEndStatus,
  canPlayCard,
  playCard,
  beginEnemyPhase,
  resolveBurn,
  resolveBossAction,
  advanceRound,
  endTurn,
  getSummary,
} from '../src/game.js';

const DEFAULT_SEED = RULES.DEFAULT_SEED;
const uidOf = (state, defId) => state.hand.find((uid) => state.cards[uid].defId === defId);

/** 把指定卡名摆进手牌，其余牌放入牌库，便于验证单张牌逻辑。 */
function prepare(state, handDefIds, { energy = 3, bossHp = null } = {}) {
  const need = handDefIds.slice();
  const hand = [];
  const rest = [];
  for (const uid of Object.keys(state.cards)) {
    const defId = state.cards[uid].defId;
    const index = need.indexOf(defId);
    if (index >= 0) {
      hand.push(uid);
      need.splice(index, 1);
    } else {
      rest.push(uid);
    }
  }
  assert.equal(need.length, 0, `牌库中缺少：${need.join(', ')}`);
  state.hand = hand;
  state.deck = rest;
  state.discard = [];
  state.energy = energy;
  if (bossHp !== null) state.boss.hp = bossHp;
  return state;
}

/** 无交互过完一回合：敌方阶段 → 燃烧 → Boss 行动 → 推进回合。 */
function finishBossTurn(state) {
  endTurn(state);
  return state;
}

function play(state, defId, target = null) {
  const uid = uidOf(state, defId);
  assert.ok(uid, `手牌中应有 ${defId}`);
  return playCard(state, uid, target);
}

/* -------------------------------------------------------------------------- */
/* 初始状态与卡表                                                             */
/* -------------------------------------------------------------------------- */

test('初始状态：12 张牌、起手 5 张、3 能量、三猫与 Boss 数值', () => {
  const { state } = newGame(DEFAULT_SEED);
  assert.equal(Object.keys(state.cards).length, 12);
  assert.equal(new Set(Object.values(state.cards).map((card) => card.defId)).size, 7);
  assert.equal(state.hand.length, 5);
  assert.equal(state.deck.length, 7);
  assert.equal(state.discard.length, 0);
  assert.equal(state.energy, 3);
  assert.equal(state.round, 1);
  assert.equal(state.phase, 'player');
  assert.equal(state.boss.hp, 320);
  assert.equal(state.boss.maxHp, 320);
  assert.equal(state.boss.element, 'wind');
  assert.equal(state.boss.burnTurns, 0);
  assert.equal(state.boss.charged, false);
  assert.deepEqual(state.cats.map((cat) => [cat.id, cat.hp, cat.maxHp]), [
    ['orange', 80, 80],
    ['black', 60, 60],
    ['white', 60, 60],
  ]);
  assert.ok(state.cats.every((cat) => cat.alive && cat.shield === 0 && cat.burnTurns === 0));
});

test('角色与 Boss 名称严格使用指定文本', () => {
  assert.deepEqual(CAT_DEFS.map((cat) => [cat.name, cat.role]), [
    ['橘猫战士', '坦克'],
    ['黑猫刺客', '输出'],
    ['白猫祭司', '治疗辅助'],
  ]);
  assert.equal(BOSS_DEF.name, '机械鼠王');
  assert.equal(RULES.BOSS_MAX_HP, 320);
  assert.equal(RULES.BOSS_NORMAL_DAMAGE, 26);
  assert.equal(RULES.BOSS_HEAVY_BASE, 30);
  assert.equal(RULES.BOSS_HEAVY_CHARGED, 58);
});

test('卡表严格为指定的 7 个卡名、12 张实体牌', () => {
  const counts = {};
  for (const id of DECK_LIST) counts[CARD_DEFS[id].name] = (counts[CARD_DEFS[id].name] ?? 0) + 1;
  assert.equal(DECK_LIST.length, 12);
  assert.deepEqual(counts, {
    爪击: 3,
    铁尾防御: 2,
    火焰爪: 2,
    风刃: 1,
    水幕: 1,
    治愈呼噜: 2,
    喵神降临: 1,
  });
  for (const def of Object.values(CARD_DEFS)) {
    assert.ok([1, 2, 3].includes(def.cost), `${def.name} 的费用应为 1–3`);
  }
  assert.deepEqual(
    Object.values(CARD_DEFS).map((def) => [def.name, def.cost, def.typeLabel, def.kind]),
    [
      ['爪击', 1, '物理', 'damage'],
      ['铁尾防御', 1, '物理', 'shield'],
      ['火焰爪', 2, '火', 'damage'],
      ['风刃', 1, '风', 'damage'],
      ['水幕', 1, '水', 'shield'],
      ['治愈呼噜', 1, '自然', 'heal'],
      ['喵神降临', 3, '火', 'damage'],
    ],
  );
  assert.equal(CARD_DEFS.claw.baseDamage, 12);
  assert.equal(CARD_DEFS.iron_tail.shield, 12);
  assert.equal(CARD_DEFS.flame_paw.baseDamage, 18);
  assert.equal(CARD_DEFS.flame_paw.applyBurn, true);
  assert.equal(CARD_DEFS.wind_blade.baseDamage, 10);
  assert.equal(CARD_DEFS.wind_blade.draw, 1);
  assert.equal(CARD_DEFS.water_veil.shield, 10);
  assert.equal(CARD_DEFS.water_veil.cleanseBurn, true);
  assert.equal(CARD_DEFS.cat_god.baseDamage, 30);
  assert.equal(CARD_DEFS.cat_god.bonusVsBurning, 10);
  assert.equal(RULES.BURN_DAMAGE, 3);
  assert.equal(RULES.BURN_TURNS, 2);
  assert.equal(RULES.SHIELD_CAP, 30);
  assert.equal(RULES.MAX_ROUNDS, 10, '按用户要求恢复原设定：回合上限 10');
  assert.equal(RULES.COMBO_THRESHOLD, 3);
  assert.equal(RULES.COMBO_BONUS, 5);
  assert.equal(RULES.DAMAGE_MIN_FACTOR, 0.95);
  assert.equal(RULES.DAMAGE_MAX_FACTOR, 1.05);
});

test('同种子洗牌可复现，不同种子牌序不同', () => {
  const a = newGame('same-seed').state;
  const b = newGame('same-seed').state;
  const c = newGame('another-seed').state;
  assert.deepEqual(a.hand, b.hand);
  assert.deepEqual(a.deck, b.deck);
  assert.equal(a.rngState, b.rngState);
  assert.notDeepEqual([a.hand, a.deck], [c.hand, c.deck]);
});

/* -------------------------------------------------------------------------- */
/* 元素与伤害                                                                 */
/* -------------------------------------------------------------------------- */

test('元素三角：火克风、风克水、水克火；克制 1.5、被克 0.75、其余 1.0', () => {
  assert.equal(elementMultiplier('fire', 'wind'), 1.5);
  assert.equal(elementMultiplier('wind', 'water'), 1.5);
  assert.equal(elementMultiplier('water', 'fire'), 1.5);
  assert.equal(elementMultiplier('wind', 'fire'), 0.75);
  assert.equal(elementMultiplier('water', 'wind'), 0.75);
  assert.equal(elementMultiplier('fire', 'water'), 0.75);
  assert.equal(elementMultiplier('wind', 'wind'), 1);
  assert.equal(elementMultiplier('physical', 'wind'), 1);
  assert.equal(elementMultiplier('nature', 'wind'), 1);
  assert.equal(elementRelation('fire').text, '火克风 ×1.5');
  assert.equal(elementRelation('wind').text, '风同系 ×1.0');
  assert.equal(elementRelation('water').text, '水被风克 ×0.75');
  assert.equal(elementRelation('physical').text, '物理 ×1.0');
});

test('对风伤害预览为随机区间：爪击 11–13、火焰爪 26–28、风刃 10–11、喵神降临 43–47；实际命中符合公式', () => {
  const ranges = { claw: [11, 13], flame_paw: [26, 28], wind_blade: [10, 11], cat_god: [43, 47] };
  for (const [defId, [min, max]] of Object.entries(ranges)) {
    const state = prepare(newGame().state, [defId]);
    const preview = previewCardDamage(state, defId);
    assert.equal(preview.minTotal, min, defId);
    assert.equal(preview.maxTotal, max, defId);
    assert.ok(preview.expectedTotal > min && preview.expectedTotal < max, `${defId} 期望值应在区间内`);
    const before = state.boss.hp;
    const result = play(state, defId);
    assert.equal(result.ok, true);
    const hit = result.events.find((event) => event.type === 'bossDamage');
    assert.ok(hit.amount >= min && hit.amount <= max, `${defId} 实际伤害 ${hit.amount} 应在 ${min}–${max}`);
    assert.equal(before - state.boss.hp, hit.amount, defId);
    assert.equal(state.stats.damageDealt, hit.amount, defId);
    assert.equal(hit.rolledBase, Math.round(CARD_DEFS[defId].baseDamage * hit.multiplier * hit.factor));
    assert.equal(hit.raw, hit.rolledBase + hit.burningBonus + hit.hunterBonus + hit.comboBonus);
    assert.equal(hit.factor, hit.factorPercent / 100);
    assert.ok(hit.factorPercent >= 95 && hit.factorPercent <= 105);
  }
  for (const defId of ['iron_tail', 'heal_purr']) {
    const state = prepare(newGame().state, [defId]);
    assert.equal(previewCardDamage(state, defId), null, defId);
  }
});

test('伤害随机浮动：11 档 0.95–1.05 都会出现，同种子可复现，按档位四舍五入后加固定加成', () => {
  const seen = new Map();
  for (let seed = 1; seed <= 80; seed += 1) {
    const state = prepare(newGame(`random-factor-${seed}`).state, ['claw']);
    const res = play(state, 'claw');
    const hit = res.events.find((event) => event.type === 'bossDamage');
    assert.ok(hit.factorPercent >= 95 && hit.factorPercent <= 105, `因子 ${hit.factorPercent} 应在 95–105`);
    assert.equal(hit.factor, hit.factorPercent / 100);
    assert.equal(hit.rolledBase, Math.round(12 * hit.multiplier * hit.factor));
    assert.equal(hit.raw, hit.rolledBase);
    seen.set(hit.factorPercent, (seen.get(hit.factorPercent) ?? 0) + 1);
  }
  assert.equal(seen.size, 11, `80 次抽签应覆盖全部 11 档，实际出现 ${[...seen.keys()].sort().join(',')}`);
  assert.equal(Math.min(...seen.keys()), 95);
  assert.equal(Math.max(...seen.keys()), 105);
  assert.ok(seen.get(100) > 0);

  const sameA = prepare(newGame('same-damage-roll').state, ['claw']);
  const sameB = prepare(newGame('same-damage-roll').state, ['claw']);
  const hitA = play(sameA, 'claw').events.find((event) => event.type === 'bossDamage');
  const hitB = play(sameB, 'claw').events.find((event) => event.type === 'bossDamage');
  assert.equal(hitA.factorPercent, hitB.factorPercent, '同种子同局面应复现同一随机档位');
  assert.equal(hitA.amount, hitB.amount);
});

test('连击：同一回合第 3 张伤害牌起每张伤害牌 +5，日志用 combo 醒目高亮', () => {
  const state = prepare(newGame().state, ['claw', 'claw', 'claw', 'wind_blade'], { energy: 4 });
  const order = ['claw', 'claw', 'claw', 'wind_blade'];
  const hits = [];
  const previews = [];
  for (let index = 0; index < 4; index += 1) {
    previews.push(previewCardDamage(state, order[index]));
    const res = play(state, order[index]);
    assert.equal(res.ok, true);
    hits.push(res.events.find((event) => event.type === 'bossDamage'));
  }
  assert.deepEqual(previews.map((p) => p.comboBonus), [0, 0, 5, 5]);
  assert.deepEqual(previews.map((p) => p.minTotal), [11, 11, 16, 15]);
  assert.deepEqual(previews.map((p) => p.maxTotal), [13, 13, 18, 16]);
  assert.deepEqual(previews.map((p) => p.damageCardNumber), [1, 2, 3, 4]);
  assert.deepEqual(hits.map((hit) => hit.comboBonus), [0, 0, 5, 5]);
  for (const hit of hits) {
    assert.equal(hit.raw, hit.rolledBase + hit.burningBonus + hit.hunterBonus + hit.comboBonus);
    assert.equal(hit.amount, hit.raw, 'Boss 血量充足时实际伤害等于原始伤害');
  }
  assert.equal(state.damageCardsThisTurn, 4);
  assert.equal(state.energy, 0);
  assert.equal(state.stats.damageDealt, hits.reduce((sum, hit) => sum + hit.amount, 0));
  const normalHits = state.log.filter((line) => line.tone === 'player' && line.text.includes('命中机械鼠王'));
  const comboHits = state.log.filter((line) => line.tone === 'combo');
  assert.equal(normalHits.length, 2, '第 1、2 张伤害牌是普通出牌日志');
  assert.equal(comboHits.length, 2, '第 3、4 张伤害牌应以 combo 调高亮');
  assert.ok(comboHits.every((line) => line.text.includes('连击 +5')));
  assert.ok(comboHits.every((line) => line.text.includes('随机 ×')));
  // 非伤害牌不推进连击计数；连击加成只给伤害牌
  const mixed = prepare(newGame().state, ['claw', 'claw', 'iron_tail', 'claw'], { energy: 4 });
  play(mixed, 'claw');
  play(mixed, 'claw');
  play(mixed, 'iron_tail', 'orange');
  assert.equal(mixed.damageCardsThisTurn, 2);
  assert.equal(comboBonusForNextDamage(mixed), 5);
  assert.equal(previewCardDamage(mixed, 'claw').comboBonus, 5);
  const thirdHit = play(mixed, 'claw').events.find((event) => event.type === 'bossDamage');
  assert.equal(thirdHit.comboBonus, 5, '第 3 张伤害牌应 +5');

  // 进入下一回合后连击计数清零
  const reset = prepare(newGame().state, ['claw', 'claw', 'claw']);
  play(reset, 'claw');
  play(reset, 'claw');
  assert.equal(previewCardDamage(reset, 'claw').comboBonus, 5);
  finishBossTurn(reset);
  assert.equal(reset.damageCardsThisTurn, 0, '新回合连击计数应重置');
  assert.equal(comboBonusForNextDamage(reset), 0);
  assert.equal(previewCardDamage(reset, 'claw').comboBonus, 0);
});

test('黑猫刺客狩猎：Boss 低于 50% 且黑猫刺客存活时伤害 +3', () => {
  const state = prepare(newGame().state, ['claw']);
  state.boss.hp = 160; // 320 的恰好 50%，不生效
  assert.equal(isHunterActive(state), false);
  let preview = previewCardDamage(state, 'claw');
  assert.equal(preview.hunterBonus, 0);
  assert.deepEqual([preview.minTotal, preview.maxTotal], [11, 13]);

  state.boss.hp = 159;
  assert.equal(isHunterActive(state), true);
  preview = previewCardDamage(state, 'claw');
  assert.equal(preview.hunterBonus, 3);
  assert.deepEqual([preview.minTotal, preview.maxTotal], [14, 16]);
  const hit = play(state, 'claw').events.find((event) => event.type === 'bossDamage');
  assert.equal(hit.hunterBonus, 3);
  assert.equal(hit.raw, hit.rolledBase + 3);
  assert.ok(hit.amount >= 14 && hit.amount <= 16);
  assert.equal(state.boss.hp, 159 - hit.amount);

  const state2 = prepare(newGame().state, ['claw'], { bossHp: 159 });
  getCat(state2, 'black').alive = false;
  assert.equal(isHunterActive(state2), false);
  assert.equal(previewCardDamage(state2, 'claw').hunterBonus, 0);
  assert.deepEqual([previewCardDamage(state2, 'claw').minTotal, previewCardDamage(state2, 'claw').maxTotal], [11, 13]);
});

test('喵神降临：目标燃烧时在元素倍率之后 +10；出牌前已燃烧才生效', () => {
  const state = prepare(newGame().state, ['cat_god']);
  let preview = previewCardDamage(state, 'cat_god');
  assert.equal(preview.burningBonus, 0);
  assert.deepEqual([preview.minTotal, preview.maxTotal], [43, 47]);
  state.boss.burnTurns = 2;
  preview = previewCardDamage(state, 'cat_god');
  assert.equal(preview.burningBonus, 10);
  assert.deepEqual([preview.minTotal, preview.maxTotal], [53, 57]);
  const burningHit = play(state, 'cat_god').events.find((event) => event.type === 'bossDamage');
  assert.equal(burningHit.burningBonus, 10);
  assert.equal(burningHit.raw, burningHit.rolledBase + 10);
  assert.ok(burningHit.amount >= 53 && burningHit.amount <= 57);
  assert.equal(state.boss.hp, 320 - burningHit.amount);
  assert.equal(state.stats.damageDealt, burningHit.amount);

  // 同一回合先火焰爪再喵神降临：燃烧已生效，喵神降临按燃烧 +10 结算；这是第 2 张伤害牌，尚无连击
  const comboState = prepare(newGame().state, ['flame_paw', 'cat_god'], { energy: 5 });
  const flameHit = play(comboState, 'flame_paw').events.find((event) => event.type === 'bossDamage');
  assert.ok(flameHit.amount >= 26 && flameHit.amount <= 28);
  assert.equal(comboState.boss.hp, 320 - flameHit.amount);
  assert.equal(isBossBurning(comboState), true);
  const preview2 = previewCardDamage(comboState, 'cat_god');
  assert.equal(preview2.burningBonus, 10);
  assert.equal(preview2.comboBonus, 0, '仅是第 2 张伤害牌，还未到连击门槛');
  const godHit = play(comboState, 'cat_god').events.find((event) => event.type === 'bossDamage');
  assert.equal(godHit.burningBonus, 10);
  assert.equal(godHit.comboBonus, 0);
  assert.ok(godHit.amount >= 53 && godHit.amount <= 57);
  assert.equal(comboState.boss.hp, 320 - flameHit.amount - godHit.amount);
});

test('火焰爪：随机区间 26–28 并与燃烧解耦；燃烧每回合 3 点、持续 2 回合、不吃元素倍率', () => {
  const state = prepare(newGame().state, ['flame_paw']);
  const hit = play(state, 'flame_paw').events.find((event) => event.type === 'bossDamage');
  assert.ok(hit.amount >= 26 && hit.amount <= 28);
  assert.equal(state.boss.hp, 320 - hit.amount);
  assert.equal(state.boss.burnTurns, 2);
  assert.equal(isBossBurning(state), true);
  const flameAfterBurn = previewCardDamage(state, 'flame_paw');
  assert.equal(flameAfterBurn.burningBonus, 0);
  assert.deepEqual([flameAfterBurn.minTotal, flameAfterBurn.maxTotal], [26, 28], '燃烧不改变火焰爪自身伤害区间');
  const clawAfterBurn = previewCardDamage(state, 'claw');
  assert.equal(clawAfterBurn.burningBonus, 0);
  assert.deepEqual([clawAfterBurn.minTotal, clawAfterBurn.maxTotal], [11, 13], '燃烧不提高其他牌伤害');
  const afterCard = state.boss.hp;

  beginEnemyPhase(state);
  resolveBurn(state);
  assert.equal(state.boss.hp, afterCard - 3);
  assert.equal(state.boss.burnTurns, 1);
  assert.equal(state.stats.burnDamage, 3);
  resolveBossAction(state);
  advanceRound(state);
  assert.equal(state.boss.hp, afterCard - 3);

  beginEnemyPhase(state);
  resolveBurn(state);
  assert.equal(state.boss.hp, afterCard - 6);
  assert.equal(state.boss.burnTurns, 0);
  assert.equal(isBossBurning(state), false);
});

test('重复施加燃烧只刷新为 2 回合，不会叠加伤害', () => {
  const state = prepare(newGame().state, ['flame_paw', 'flame_paw']);
  play(state, 'flame_paw');
  state.energy = 3;
  state.boss.burnTurns = 1; // 模拟已经烧过一回合
  play(state, 'flame_paw');
  assert.equal(state.boss.burnTurns, 2, '重复施加应刷新持续时间');
  assert.equal(state.boss.burnStacks, undefined, '唯一燃烧不应有层数');
  const before = state.boss.hp;
  beginEnemyPhase(state);
  resolveBurn(state);
  assert.equal(before - state.boss.hp, 3, '刷新后每回合仍只造成 3 点燃烧伤害');
  assert.equal(state.boss.burnTurns, 1);
  assert.equal(state.stats.burnDamage, 3);
});

test('燃烧在 Boss 行动前结算；烧死 Boss 立即胜利，Boss 不再行动', () => {
  const state = prepare(newGame().state, ['claw']);
  state.boss.hp = 2;
  state.boss.burnTurns = 1;
  beginEnemyPhase(state);
  resolveBurn(state);
  assert.equal(state.result, 'win');
  assert.equal(state.resultReason, 'boss-defeated');
  assert.equal(state.boss.hp, 0);
  assert.equal(getCat(state, 'orange').hp, 80);
  assert.deepEqual(resolveBossAction(state), []);
});

/* -------------------------------------------------------------------------- */
/* 护盾、治疗与被动                                                           */
/* -------------------------------------------------------------------------- */

test('护盾可叠加，上限 30，并且可以跨回合保留', () => {
  const state = prepare(newGame().state, ['iron_tail', 'iron_tail']);
  for (let i = 0; i < 2; i += 1) {
    assert.equal(play(state, 'iron_tail', 'orange').ok, true);
    state.energy = 3;
  }
  let orange = getCat(state, 'orange');
  assert.equal(orange.shield, 24);
  for (let i = 0; i < 2; i += 1) {
    const uid = `__extra_iron_${i}`;
    state.cards[uid] = { uid, defId: 'iron_tail' };
    state.hand.push(uid);
    state.energy = 3;
    assert.equal(playCard(state, uid, 'orange').ok, true);
  }
  orange = getCat(state, 'orange');
  assert.equal(orange.shield, 30);
  assert.equal(state.stats.shieldGained, 30);

  // T1 普攻 26 → 铁壁 -2 → 24 点全部由护盾吸收；护盾剩 6，生命不变
  finishBossTurn(state);
  orange = getCat(state, 'orange');
  assert.equal(orange.shield, 6);
  assert.equal(orange.hp, 80);
  assert.equal(state.round, 2);
  assert.equal(state.energy, 3);
});

test('护盾牌必须选择存活的猫；无效目标不消耗能量与手牌', () => {
  const state = prepare(newGame().state, ['iron_tail', 'water_veil']);
  let res = playCard(state, uidOf(state, 'iron_tail'), null);
  assert.equal(res.ok, false);
  assert.match(res.error, /选择/);
  assert.equal(state.energy, 3);
  assert.equal(state.hand.length, 2);

  getCat(state, 'black').alive = false;
  res = playCard(state, uidOf(state, 'iron_tail'), 'black');
  assert.equal(res.ok, false);
  assert.match(res.error, /倒下/);
  assert.equal(state.energy, 3);
  assert.equal(state.hand.length, 2);
});

test('水幕：为目标增加 10 护盾并清除目标燃烧；护盾不吃元素倍率', () => {
  const state = prepare(newGame().state, ['water_veil']);
  const black = getCat(state, 'black');
  black.burnTurns = 2;
  black.burnStacks = 1;
  black.hp = 40;
  play(state, 'water_veil', 'black');
  assert.equal(black.shield, 10);
  assert.equal(black.burnTurns, 0);
  assert.equal(black.burnStacks, 0);
  assert.ok(state.log.some((line) => line.text.includes('清除了黑猫刺客的燃烧')));
});

test('治愈呼噜自动选择固定生命值最低的存活猫；白猫祭司存活时 +2', () => {
  const state = prepare(newGame().state, ['heal_purr']);
  const [orange, black, white] = state.cats;
  orange.hp = 40;
  black.hp = 18; // 18/60 = 30%，比橘猫 40/80 = 50% 更低
  white.hp = 60;
  assert.equal(getHealTarget(state).id, 'black');
  assert.equal(previewHealAmount(state, 'heal_purr'), 12);
  play(state, 'heal_purr');
  assert.equal(black.hp, 30);
  assert.equal(state.stats.healingDone, 12);
  assert.ok(state.log.some((line) => line.text.includes('黑猫刺客恢复 12 点生命')));

  // 按固定生命值而不是百分比：橘猫 40/80=50% 但固定值 40 高于黑猫 31（31/60≈51.7%）
  const fixedState = prepare(newGame().state, ['heal_purr']);
  getCat(fixedState, 'orange').hp = 40;
  getCat(fixedState, 'black').hp = 31;
  getCat(fixedState, 'white').hp = 60;
  assert.equal(getHealTarget(fixedState).id, 'black');

  // 白猫祭司倒下：治疗量回到 10；最低血目标排除已倒下的猫
  const state2 = prepare(newGame().state, ['heal_purr']);
  getCat(state2, 'white').alive = false;
  getCat(state2, 'orange').hp = 21;
  getCat(state2, 'black').hp = 10;
  getCat(state2, 'black').alive = false;
  assert.equal(getHealTarget(state2).id, 'orange');
  assert.equal(previewHealAmount(state2, 'heal_purr'), 10);
  play(state2, 'heal_purr');
  assert.equal(getCat(state2, 'orange').hp, 31);
});

test('治愈呼噜不超过生命上限；满血时仍消耗卡牌但恢复 0', () => {
  const state = prepare(newGame().state, ['heal_purr']);
  const [orange, black, white] = state.cats;
  orange.hp = 76;
  black.hp = 56; // 固定生命值 56 最低，被治愈呼噜自动选中
  white.hp = 60;
  play(state, 'heal_purr');
  assert.equal(black.hp, 60); // 12 点治疗只恢复了 4 点
  assert.equal(state.stats.healingDone, 4);

  const state2 = prepare(newGame().state, ['heal_purr']);
  play(state2, 'heal_purr');
  assert.equal(state2.stats.healingDone, 0);
  assert.equal(state2.stats.cardsPlayed, 1);
  assert.equal(state2.energy, 2);
});

test('治疗目标并列时按 橘猫战士 → 黑猫刺客 → 白猫祭司 的顺序', () => {
  const state = prepare(newGame().state, ['heal_purr']);
  const [orange, black, white] = state.cats;
  orange.hp = 30;
  black.hp = 30;
  white.hp = 30;
  assert.equal(getHealTarget(state).id, 'orange');
  orange.hp = 31;
  assert.equal(getHealTarget(state).id, 'black');
  black.hp = 31;
  assert.equal(getHealTarget(state).id, 'white');
});

test('橘猫战士铁壁：每回合首次受到的伤害 -2，再由护盾吸收', () => {
  const state = newGame().state;
  const orange = getCat(state, 'orange');
  assert.equal(orange.hp, 80);
  finishBossTurn(state); // T1 普攻 26 → 先 -2 → 24
  assert.equal(orange.hp, 56);
  assert.equal(state.stats.damageTaken, 24);
  assert.equal(state.stats.hpLost, 24);

  const shielded = prepare(newGame().state, ['iron_tail']);
  play(shielded, 'iron_tail', 'orange');
  finishBossTurn(shielded);
  const o2 = getCat(shielded, 'orange');
  // 普攻 26 先被铁壁减到 24；12 点护盾吸收 12 点，剩余 12 点从生命扣除
  assert.equal(o2.shield, 0);
  assert.equal(o2.hp, 68);
});

test('橘猫战士铁壁对重击同样先减伤；每回合重置', () => {
  const state = newGame().state;
  state.round = 3;
  state.boss.charged = true;
  state.cats[0].hp = 62;
  state.cats[1].hp = 70;
  state.cats[2].hp = 70;
  endTurn(state);
  // 重击 58 先被铁壁减到 56；橘猫 62 是最低目标，剩 6 点
  assert.equal(getCat(state, 'orange').hp, 6);
  assert.equal(getCat(state, 'orange').alive, true);
  assert.equal(getCat(state, 'orange').hitThisRound, false, '新回合开始应重置铁壁标记');
  assert.equal(state.round, 4);
});

/* -------------------------------------------------------------------------- */
/* 抽牌、手牌上限、弃牌与洗牌                                               */
/* -------------------------------------------------------------------------- */

test('起手 5 张且第一回合不额外抽牌；之后每回合抽 2 张、能量回满 3 不累积', () => {
  const state = newGame().state;
  assert.equal(state.hand.length, 5);
  assert.equal(state.energy, 3);
  finishBossTurn(state);
  assert.equal(state.round, 2);
  assert.equal(state.energy, 3);
  assert.equal(state.hand.length, 7); // 5 + 2
  assert.equal(state.deck.length, 5);

  // 未用能量不累积
  const state2 = newGame().state;
  state2.energy = 1;
  finishBossTurn(state2);
  assert.equal(state2.energy, 3);
});

test('手牌上限 8：已满 8 张时只抽 1 张，用新牌替换原最右一张，旧牌进弃牌堆', () => {
  const eight = prepare(newGame().state, ['claw', 'claw', 'claw', 'iron_tail', 'iron_tail', 'flame_paw', 'flame_paw', 'wind_blade']);
  const oldRightmost = eight.hand[eight.hand.length - 1]; // wind_blade
  assert.equal(eight.cards[oldRightmost].defId, 'wind_blade');
  const deckBefore = eight.deck.slice();
  const drawnUid = deckBefore[deckBefore.length - 1];
  const skippedUid = deckBefore[deckBefore.length - 2];
  const events = endTurn(eight);
  assert.equal(eight.round, 2);
  assert.equal(eight.hand.length, 8);
  assert.equal(eight.hand.at(-1), drawnUid, '新抽到的一张应放到手牌最右边');
  assert.equal(eight.hand.includes(oldRightmost), false, '原最右边的牌应被替换出手牌');
  assert.equal(eight.discard.includes(oldRightmost), true, '被替换的原最右牌应进入弃牌堆');
  assert.equal(eight.hand.includes(skippedUid), false, '手牌已满时只抽 1 张，不应再抽第二张');
  assert.equal(eight.deck.length, deckBefore.length - 1, '牌库只减少 1 张');
  assert.equal(eight.stats.cardsDrawn, 6, '起手 5 张 + 本次替换抽到 1 张');
  assert.equal(eight.stats.cardsReplaced, 1);
  assert.equal(eight.stats.cardsBurned, 0, '新抽到的牌不再被直接爆掉');
  const draws = events.filter((event) => event.type === 'draw');
  assert.equal(draws.length, 1);
  assert.equal(draws[0].uid, drawnUid);
  assert.equal(draws[0].burned, false);
  assert.equal(draws[0].replaced, true);
  const turn = events.find((event) => event.type === 'turnStart');
  assert.equal(turn.drawn, 1);
  assert.equal(turn.replaced, 1);
  const logs = eight.log.map((line) => line.text).join('\n');
  assert.ok(logs.includes('手牌已满：只抽 1 张并替换最右牌'));
  assert.ok(logs.includes('用新抽到的「') && logs.includes('替换原最右边的「风刃」') && logs.includes('被替换的牌进入弃牌堆'));
});

test('手牌上限 8：7 张时抽 2 张，两张新牌都保留，替换原最右一张进入弃牌堆', () => {
  const seven = prepare(newGame().state, ['claw', 'claw', 'claw', 'iron_tail', 'iron_tail', 'flame_paw', 'flame_paw']);
  const oldRightmost = seven.hand[seven.hand.length - 1]; // flame_paw
  assert.equal(seven.cards[oldRightmost].defId, 'flame_paw');
  const deckBefore = seven.deck.slice();
  const firstDrawn = deckBefore[deckBefore.length - 1];
  const secondDrawn = deckBefore[deckBefore.length - 2];
  const events = endTurn(seven);
  assert.equal(seven.round, 2);
  assert.equal(seven.hand.length, 8);
  assert.equal(seven.hand.includes(firstDrawn), true);
  assert.equal(seven.hand.includes(secondDrawn), true);
  assert.equal(seven.hand.at(-2), firstDrawn, '两张新牌按抽取顺序接在右侧');
  assert.equal(seven.hand.at(-1), secondDrawn);
  assert.equal(seven.hand.includes(oldRightmost), false);
  assert.equal(seven.discard.includes(oldRightmost), true, '被替换的原最右一张进入弃牌堆');
  assert.equal(seven.deck.length, deckBefore.length - 2);
  assert.equal(seven.stats.cardsDrawn, 7, '起手 5 张 + 抽到 2 张');
  assert.equal(seven.stats.cardsReplaced, 1);
  assert.equal(seven.stats.cardsBurned, 0);
  const draws = events.filter((event) => event.type === 'draw');
  assert.equal(draws.length, 2);
  assert.ok(draws.every((event) => event.burned === false && event.replaced === true));
  const turn = events.find((event) => event.type === 'turnStart');
  assert.equal(turn.drawn, 2);
  assert.equal(turn.replaced, 1);
  const logs = seven.log.map((line) => line.text).join('\n');
  assert.ok(logs.includes('—— 第 2 回合开始 · 能量回满，抽 2 张牌 ——'));
  assert.ok(logs.includes('替换原最右边的「火焰爪」'));
});

test('手牌上限 8：7 张但只能抽到 1 张时补齐第 8 张；牌库与弃牌堆全空时满手牌不被替换', () => {
  const seven = prepare(newGame().state, ['claw', 'claw', 'claw', 'iron_tail', 'iron_tail', 'flame_paw', 'flame_paw']);
  const oldRightmost = seven.hand.at(-1);
  const onlyCard = seven.deck[0];
  seven.deck = [onlyCard];
  seven.discard = [];
  endTurn(seven);
  assert.equal(seven.hand.length, 8, '只抽到 1 张时正常补到 8 张');
  assert.equal(seven.hand.includes(onlyCard), true);
  assert.equal(seven.hand.includes(oldRightmost), true, '没有第二张新牌时不应替换原最右牌');
  assert.equal(seven.stats.cardsReplaced, 0);
  assert.equal(seven.stats.cardsBurned, 0);

  const eight = prepare(newGame().state, ['claw', 'claw', 'claw', 'iron_tail', 'iron_tail', 'flame_paw', 'flame_paw', 'wind_blade']);
  const handBefore = eight.hand.slice();
  eight.deck = [];
  eight.discard = [];
  finishBossTurn(eight);
  assert.deepEqual(eight.hand, handBefore, '没有任何牌可抽时，满手牌保持不变');
  assert.equal(eight.stats.cardsReplaced, 0);
  assert.equal(eight.stats.cardsBurned, 0);
  assert.ok(eight.log.some((line) => line.text.includes('没有牌可以抽')));
});

test('打出的牌进入弃牌堆；牌库耗尽时弃牌堆洗回并继续抽牌', () => {
  const state = prepare(newGame().state, ['wind_blade']);
  state.discard = Object.keys(state.cards).filter((uid) => !state.hand.includes(uid));
  state.deck = [];
  const uid = state.hand[0];
  const result = playCard(state, uid);
  assert.equal(result.ok, true);
  assert.equal(state.stats.reshuffles, 1);
  const windHit = result.events.find((event) => event.type === 'bossDamage');
  assert.ok(windHit.amount >= 10 && windHit.amount <= 11);
  assert.equal(state.stats.damageDealt, windHit.amount);
  assert.equal(state.hand.length, 1); // 打掉风刃后抽回 1 张
  assert.equal(state.deck.length + state.discard.length + state.hand.length, 12);
  assert.ok(state.log.some((line) => line.text.includes('洗回牌库')));
});

test('牌库与弃牌堆同时为空时抽牌只记录提示，不崩溃', () => {
  const state = prepare(newGame().state, []);
  state.hand = [];
  state.deck = [];
  state.discard = [];
  finishBossTurn(state);
  assert.equal(state.round, 2);
  assert.ok(state.log.filter((line) => line.text.includes('没有牌可以抽')).length >= 1);
  assert.equal(state.hand.length, 0);
});

/* -------------------------------------------------------------------------- */
/* Boss 意图与循环                                                            */
/* -------------------------------------------------------------------------- */

test('Boss 意图按 普攻→蓄力→重击 循环；蓄力后重击为 58', () => {
  assert.equal(BOSS_DEF.element, 'wind');
  const expect = [
    [1, '普攻', 26, 'highest'],
    [2, '蓄力', 0, null],
    [3, '重击', 58, 'lowest'],
    [4, '普攻', 26, 'highest'],
    [5, '蓄力', 0, null],
    [6, '重击', 58, 'lowest'],
    [7, '普攻', 26, 'highest'],
    [8, '蓄力', 0, null],
    [9, '重击', 58, 'lowest'],
    [10, '普攻', 26, 'highest'],
  ];
  for (const [round, name, damage, target] of expect) {
    const intent = getBossIntentForRound(round, round % 3 === 0);
    assert.equal(intent.name, name, `round ${round}`);
    assert.equal(intent.damage, damage, `round ${round}`);
    assert.equal(intent.target, target, `round ${round}`);
  }
  assert.equal(getBossIntentForRound(3, false).damage, 30, '未蓄力的重击基础伤害为 30');
  const state = newGame().state;
  assert.equal(getBossIntent(state).name, '普攻');
  assert.equal(getNextIntent(state).name, '蓄力');
});

test('Boss 每回合行动前意图可见；三轮循环中正确设置/清除蓄力状态', () => {
  const state = newGame().state;
  const names = [];
  for (let i = 0; i < 5; i += 1) {
    const intent = getBossIntent(state);
    names.push(intent.name);
    if (intent.type === 'heavy') {
      assert.equal(intent.damage, 58);
      assert.equal(state.boss.charged, true);
    }
    if (intent.type === 'charge') {
      assert.equal(intent.damage, 0);
      assert.equal(getNextIntent(state).name, '重击');
      assert.equal(getNextIntent(state).damage, 58);
    }
    endTurn(state);
  }
  assert.deepEqual(names, ['普攻', '蓄力', '重击', '普攻', '蓄力']);
  assert.equal(state.round, 6);
  assert.equal(state.boss.charged, true);
});

test('Boss 目标按固定生命值比较：橘猫 67 > 黑猫 60 时普攻命中橘猫，而不是按百分比', () => {
  const state = newGame('fixed-value-target').state;
  state.round = 1;
  state.boss.charged = false;
  state.cats[0].hp = 67; // 67/80 = 83.75%
  state.cats[1].hp = 60; // 60/60 = 100%
  state.cats[2].hp = 60;
  const target = rollBossTarget(state);
  assert.equal(target.id, 'orange');
  assert.equal(isBossTargetTied(state), false);
  assert.equal(getIntentTarget(state).id, 'orange');
  beginEnemyPhase(state);
  const events = resolveBossAction(state);
  const hit = events.find((event) => event.type === 'catDamage');
  assert.equal(hit.target, 'orange');
  assert.equal(hit.hpLoss, 24); // 26 - 铁壁 2
  assert.equal(state.cats[0].hp, 43);
  assert.equal(state.cats[1].hp, 60);
  assert.equal(state.cats[2].hp, 60);

  // 重击取固定生命值最低（不是百分比最低）
  const heavy = newGame('fixed-value-heavy').state;
  heavy.round = 3;
  heavy.boss.charged = true;
  heavy.cats[0].hp = 67;
  heavy.cats[1].hp = 60;
  heavy.cats[2].hp = 55;
  assert.equal(rollBossTarget(heavy).id, 'white');
  assert.equal(isBossTargetTied(heavy), false);
});

test('生命值并列时随机选目标，但预告锁定并显示；实际命中与预告一致', () => {
  // 同一并列局面、同一种子应得到同一随机目标
  const sameA = newGame('tie-same-seed').state;
  const sameB = newGame('tie-same-seed').state;
  for (const state of [sameA, sameB]) {
    state.round = 1;
    state.boss.charged = false;
    state.cats.forEach((cat) => { cat.hp = 60; cat.shield = 0; cat.alive = true; cat.hitThisRound = false; });
  }
  const pickA = rollBossTarget(sameA).id;
  const pickB = rollBossTarget(sameB).id;
  assert.equal(pickA, pickB, '同种子下随机并列目标应可复现');

  // 三只猫并列最高（普攻）：多个种子应该能随机到全部三只，且预告=实际命中
  const picks = new Set();
  for (let seed = 1; seed <= 80; seed += 1) {
    const state = newGame(`tie-normal-${seed}`).state;
    state.round = 1;
    state.boss.charged = false;
    state.cats.forEach((cat) => { cat.hp = 60; cat.shield = 0; cat.alive = true; cat.hitThisRound = false; });
    const target = rollBossTarget(state);
    assert.ok(target, '并列时也应锁定一个具体目标');
    assert.equal(isBossTargetTied(state), true);
    assert.equal(getIntentTarget(state).id, target.id, '预告中应显示锁定的具体目标');
    assert.ok(state.log.some((line) => line.text.includes('随机选中') && line.text.includes(CAT_DEFS.find((cat) => cat.id === target.id).name)));
    picks.add(target.id);
    beginEnemyPhase(state);
    const events = resolveBossAction(state);
    const hit = events.find((event) => event.type === 'catDamage');
    assert.equal(hit.target, target.id, '实际攻击目标必须等于行动预告里的目标');
    for (const cat of state.cats) {
      if (cat.id === target.id) assert.equal(cat.hp, 60 - (target.id === 'orange' ? 24 : 26));
      else assert.equal(cat.hp, 60);
    }
  }
  assert.deepEqual([...picks].sort(), ['black', 'orange', 'white'], '并列抽签应能覆盖三只猫，不能固定顺序');

  // 黑猫/白猫并列最低（重击）：应在两者之间随机，并在预告中显示被随机到的名字
  const heavyPicks = new Set();
  for (let seed = 1; seed <= 60; seed += 1) {
    const state = newGame(`tie-heavy-${seed}`).state;
    state.round = 3;
    state.boss.charged = true;
    state.cats[0].hp = 70;
    state.cats[1].hp = 40;
    state.cats[2].hp = 40;
    state.cats.forEach((cat) => { cat.shield = 0; cat.alive = true; cat.hitThisRound = false; });
    const target = rollBossTarget(state);
    assert.ok(target.id === 'black' || target.id === 'white', '重击并列应只可能选中黑猫刺客或白猫祭司');
    assert.equal(isBossTargetTied(state), true);
    assert.equal(getIntentTarget(state).id, target.id);
    heavyPicks.add(target.id);
  }
  assert.deepEqual([...heavyPicks].sort(), ['black', 'white']);

  // 浏览器默认对局使用 freshTieRandom：同一固定种子也能靠独立随机源破平，不再永远选同一只
  const originalRandom = Math.random;
  let randomIndex = 0;
  const randomQueue = [0.1, 0.9];
  Math.random = () => randomQueue[randomIndex++ % randomQueue.length];
  try {
    const makeFresh = () => {
      const state = newGame('fresh-tie-same-seed', { freshTieRandom: true }).state;
      state.round = 3;
      state.boss.charged = true;
      state.cats[0].hp = 70;
      state.cats[1].hp = 40;
      state.cats[2].hp = 40;
      state.cats.forEach((cat) => { cat.shield = 0; cat.alive = true; cat.hitThisRound = false; });
      return state;
    };
    const first = makeFresh();
    assert.equal(first.freshTieRandom, true);
    const rngBefore = first.rngState;
    assert.equal(rollBossTarget(first).id, 'black', '独立随机数 0.1 时应选黑猫刺客');
    assert.equal(first.rngState, rngBefore, 'freshTieRandom 模式不消耗种子随机数');
    assert.equal(isBossTargetTied(first), true);
    assert.equal(getIntentTarget(first).id, 'black');
    const second = makeFresh();
    assert.equal(second.seed, first.seed, '固定种子下牌序仍相同');
    assert.equal(rollBossTarget(second).id, 'white', '同一固定种子、独立随机数 0.9 时应选白猫祭司');
  } finally {
    Math.random = originalRandom;
  }
});

test('治疗改变生命值后立即重新判定 Boss 目标：原本最低血的猫被奶高后，重击改打新的最低血', () => {
  const state = prepare(newGame('re-target').state, ['heal_purr']);
  state.round = 3;
  state.boss.charged = true;
  state.cats[0].hp = 50;
  state.cats[1].hp = 60;
  state.cats[2].hp = 60;
  assert.equal(rollBossTarget(state).id, 'orange');
  assert.equal(getIntentTarget(state).id, 'orange');

  // 治愈呼噜自动治疗固定生命值最低的橘猫 50→62；62 > 60 后不再是重击目标
  play(state, 'heal_purr');
  const newTarget = getIntentTarget(state);
  assert.ok(newTarget && (newTarget.id === 'black' || newTarget.id === 'white'), '治疗后应改选新的最低血猫');
  assert.equal(isBossTargetTied(state), true, '新目标在黑猫/白猫 60/60 并列中随机');
  assert.ok(state.log.some((line) => line.text.includes('目标更新') && line.text.includes('重新锁定')));

  beginEnemyPhase(state);
  const events = resolveBossAction(state);
  const hit = events.find((event) => event.type === 'catDamage');
  assert.equal(hit.target, newTarget.id, '实际命中应等于治疗后的新预告目标');
  assert.equal(getCat(state, newTarget.id).hp, 2, '58 重击后新的最低血目标 60→2');
});

test('治疗没有改变“最高/最低”排序时，Boss 目标保持不变且不写目标更新日志', () => {
  const state = prepare(newGame('re-target-stable').state, ['heal_purr']);
  state.round = 3;
  state.boss.charged = true;
  state.cats[0].hp = 80;
  state.cats[1].hp = 40;
  state.cats[2].hp = 60;
  assert.equal(rollBossTarget(state).id, 'black');
  play(state, 'heal_purr'); // 自动治疗黑猫 40→52，仍是最低血
  assert.equal(getIntentTarget(state).id, 'black');
  assert.ok(!state.log.some((line) => line.text.includes('目标更新')));
});

test('Boss 实际执行：T1 普攻橘猫 -24、T2 蓄力绝不造成伤害、T3 重击 -58 命中并击倒血量最低的橘猫', () => {
  const state = newGame(RULES.DEFAULT_SEED).state;
  const orange = getCat(state, 'orange');
  const black = getCat(state, 'black');
  const white = getCat(state, 'white');

  endTurn(state);
  assert.equal(state.round, 2);
  assert.equal(orange.hp, 56);
  assert.equal(state.boss.charged, false);
  assert.equal(getIntentTarget(state), null, '蓄力回合没有攻击目标');

  // 第 2 回合：意图为蓄力；结束回合后猫的生命值必须原封不动
  const beforeT2 = state.cats.map((cat) => cat.hp);
  endTurn(state);
  assert.equal(state.round, 3);
  assert.deepEqual(state.cats.map((cat) => cat.hp), beforeT2, '第 2 回合是蓄力，不应造成任何伤害');
  assert.equal(state.boss.charged, true);
  const round2Logs = state.log.filter((line) => line.round === 2).map((line) => line.text).join('\n');
  assert.ok(round2Logs.includes('机械鼠王本回合意图：蓄力（不造成伤害）'));
  assert.ok(round2Logs.includes('机械鼠王蓄力，本回合不攻击'));
  assert.ok(!round2Logs.includes('发动普攻') && !round2Logs.includes('发动重击'), '第 2 回合日志不能出现任何攻击');

  // 第 3 回合：橘猫 54 < 黑猫 60 = 白猫 60，重击按固定生命值最低锁定橘猫
  const target = getIntentTarget(state);
  assert.equal(target.id, 'orange');
  assert.equal(isBossTargetTied(state), false);
  const heavyEvents = endTurn(state);
  assert.equal(state.round, 4);
  assert.equal(state.boss.charged, false);
  const hit = heavyEvents.find((event) => event.type === 'catDamage');
  assert.equal(hit.move, 'heavy');
  assert.equal(hit.target, 'orange');
  assert.equal(hit.nominal, 58);
  assert.equal(hit.reduction, 2);
  assert.equal(hit.hpLoss, 56); // 实际扣除生命按剩余 56 截断，橘猫被击倒
  assert.equal(orange.hp, 0);
  assert.equal(orange.alive, false);
  assert.equal(black.hp, 60);
  assert.equal(white.hp, 60);
});

test('铁壁只减少每回合第一次承受的伤害；前五回合生命值变化与固定数值目标一致', () => {
  const state = newGame(RULES.DEFAULT_SEED).state;
  const hpPath = [state.cats.map((cat) => cat.hp)];
  for (let round = 1; round <= 5; round += 1) {
    endTurn(state);
    hpPath.push(state.cats.map((cat) => cat.hp));
  }
  // T1 橘猫 80→56；T2 蓄力无伤；
  // T3 橘猫 56 最低 → 重击 58 经铁壁 -2 后 -56（击倒）；
  // T4 普攻固定最高的黑猫/白猫（60 并列，随机）→ 60-26=34；T5 蓄力无伤
  assert.deepEqual(hpPath[1], [56, 60, 60]);
  assert.deepEqual(hpPath[2], [56, 60, 60]);
  const t3 = hpPath[3];
  assert.deepEqual(t3, [0, 60, 60], `T3 应击倒固定生命值最低的橘猫：${JSON.stringify(t3)}`);
  const t4 = hpPath[4];
  assert.equal(t4[0], 0);
  assert.equal(t4[1] + t4[2], 94, 'T4 普攻应在 60/60 并列的黑白猫中随机命中一只：60-26=34');
  assert.ok((t4[1] === 34 && t4[2] === 60) || (t4[1] === 60 && t4[2] === 34), `T4 血量应为一只 34、一只 60：${JSON.stringify(t4)}`);
  assert.deepEqual(hpPath[5], t4);
});

test('每回合结束日志显示敌我双方血量状态：一回合一条、位于 Boss 行动之后、含护盾与倒下', () => {
  const state = prepare(newGame('round-end-status').state, ['claw']);
  play(state, 'claw');
  const bossAfterCard = state.boss.hp;
  endTurn(state);
  let statusLines = state.log.filter((line) => line.tone === 'status');
  assert.equal(statusLines.length, 1, '一个回合只追加一条回合结束状态');
  assert.equal(statusLines[0].round, 1);
  assert.ok(statusLines[0].text.startsWith('回合结束状态｜敌方：机械鼠王'));
  assert.ok(statusLines[0].text.includes(`敌方：机械鼠王 ${bossAfterCard}/320`));
  for (const cat of state.cats) {
    const def = CAT_DEFS.find((item) => item.id === cat.id);
    assert.ok(statusLines[0].text.includes(`${def.name} ${cat.hp}/${cat.maxHp}`), `${def.name} 的回合末血量应写入日志`);
  }
  const statusIndex = state.log.indexOf(statusLines[0]);
  const actionIndex = state.log.findIndex((line) => line.tone === 'boss' && line.text.includes('发动普攻'));
  assert.ok(actionIndex >= 0 && actionIndex < statusIndex, '回合结束状态应在 Boss 行动之后');

  endTurn(state);
  statusLines = state.log.filter((line) => line.tone === 'status');
  assert.equal(statusLines.length, 2, '第二个回合结束再追加一条');
  assert.equal(statusLines[1].round, 2);

  const custom = newGame('status-shield').state;
  custom.phase = 'enemy';
  custom.boss.hp = 123;
  custom.cats[1].shield = 12;
  const beforeCount = custom.log.length;
  const line = logRoundEndStatus(custom);
  assert.ok(line.text.includes('机械鼠王 123/320'));
  assert.ok(line.text.includes('黑猫刺客 60/60（护盾 12）'));
  assert.equal(logRoundEndStatus(custom), null, '同一回合重复调用不重复写日志');
  assert.equal(custom.log.length, beforeCount + 1);
  custom.cats[0].hp = 0;
  custom.cats[0].alive = false;
  custom.round = 2;
  const deadLine = logRoundEndStatus(custom);
  assert.ok(deadLine.text.includes('橘猫战士 0/80（倒下）'));
});

/* -------------------------------------------------------------------------- */
/* 胜负与回合上限                                                             */
/* -------------------------------------------------------------------------- */

test('机械鼠王生命 <=0 立即胜利，之后不能继续出牌', () => {
  const state = prepare(newGame().state, ['claw'], { bossHp: 8 });
  const uid = uidOf(state, 'claw');
  const result = playCard(state, uid);
  assert.equal(result.ok, true);
  assert.equal(state.boss.hp, 0);
  assert.equal(state.result, 'win');
  assert.equal(state.resultReason, 'boss-defeated');
  assert.equal(state.phase, 'over');
  assert.equal(state.stats.turnsPlayed, 1);
  assert.equal(canPlayCard(state, uid).ok, false);
});

test('三只猫全部倒下立即失败', () => {
  const state = newGame().state;
  getCat(state, 'orange').alive = false;
  getCat(state, 'orange').hp = 0;
  getCat(state, 'white').alive = false;
  getCat(state, 'white').hp = 0;
  const black = getCat(state, 'black');
  black.hp = 10;
  endTurn(state);
  assert.equal(black.hp, 0);
  assert.equal(black.alive, false);
  assert.equal(state.result, 'lose');
  assert.equal(state.resultReason, 'party-defeated');
  assert.equal(state.phase, 'over');
  assert.equal(state.stats.turnsPlayed, 1);
});

test('第 10 回合结束机械鼠王仍存活 → 超时失败，不进入第 11 回合', () => {
  const state = newGame().state;
  state.round = 10;
  state.phase = 'player';
  state.energy = 3;
  state.boss.charged = false;
  endTurn(state);
  assert.equal(state.round, 10);
  assert.equal(state.result, 'lose');
  assert.equal(state.resultReason, 'timeout');
  assert.equal(state.phase, 'over');
  assert.equal(state.stats.turnsPlayed, 10);
  assert.ok(state.log.some((line) => line.text.includes('第 10 回合结束')));
});

test('第 10 回合击杀 Boss 仍可胜利；超时检查只在 Boss 存活时触发', () => {
  const state = newGame().state;
  state.round = 10;
  state.phase = 'player';
  state.energy = 3;
  state.boss.hp = 5; // 爪击最低可能伤害 11，5 点保证击杀；验证最后一回合击杀仍算胜利
  state.boss.charged = false;
  state.hand = ['test_claw'];
  state.cards.test_claw = { uid: 'test_claw', defId: 'claw' };
  playCard(state, 'test_claw');
  assert.equal(state.result, 'win');
  assert.equal(state.resultReason, 'boss-defeated');
  assert.equal(state.round, 10);
});

test('结算摘要包含胜负、回合、剩余血量与伤害统计', () => {
  const state = newGame().state;
  state.boss.hp = 10;
  state.round = 4;
  state.phase = 'player';
  state.energy = 3;
  state.hand = ['test_claw'];
  state.cards.test_claw = { uid: 'test_claw', defId: 'claw' };
  playCard(state, 'test_claw');
  const summary = getSummary(state);
  assert.equal(summary.isWin, true);
  assert.equal(summary.headline, '游戏胜利');
  assert.equal(summary.rounds, 4);
  assert.equal(summary.bossHp, 0);
  assert.equal(summary.bossMaxHp, 320);
  assert.equal(summary.totalCatHp, 200);
  assert.equal(summary.maxTotalCatHp, 200);
  assert.equal(summary.cardsPlayed, 1);
  assert.equal(summary.damageDealt, 10);
  assert.equal(summary.aliveCats, 3);
});
