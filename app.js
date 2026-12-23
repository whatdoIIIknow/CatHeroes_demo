/*!
 * 猫咪英雄demo —— 独立单文件脚本（由 tools/build.mjs 生成）
 * 源码见 src/game.js 与 src/main.js；请优先修改源码后重新构建。
 */
(function () {
'use strict';

/**
 * 猫咪英雄demo —— 纯逻辑战斗引擎
 *
 * 设计口径：
 * - 12 张实体牌、7 个卡名；费用 1–3。
 * - 伤害 = round(基础 × 元素倍率 × 随机浮动[0.95–1.05]) + 固定加伤
 *   （燃烧目标喵神 +10、黑猫狩猎 +3、同一回合第 3 张起每张伤害牌连击 +5）。
 * - 随机性来自带种子的随机数（洗牌、并列目标抽签、伤害浮动），同种子可复现。
 * - 本文件不依赖 DOM，可在浏览器和 Node.js 中直接运行。
 */

const RULES = Object.freeze({
  MAX_ROUNDS: 10,
  MAX_ENERGY: 3,
  START_HAND: 5,
  DRAW_PER_TURN: 2,
  HAND_LIMIT: 8,
  SHIELD_CAP: 30,
  BURN_DAMAGE: 3,
  BURN_TURNS: 2,
  GUARDIAN_REDUCTION: 2,
  HUNTER_BONUS: 3,
  HUNTER_THRESHOLD: 0.5,
  PRIEST_BONUS: 2,
  DAMAGE_MIN_FACTOR: 0.95,
  DAMAGE_MAX_FACTOR: 1.05,
  COMBO_THRESHOLD: 3,
  COMBO_BONUS: 5,
  BOSS_ELEMENT: 'wind',
  BOSS_MAX_HP: 320,
  BOSS_NORMAL_DAMAGE: 26,
  BOSS_HEAVY_BASE: 30,
  BOSS_HEAVY_CHARGED: 58,
  DEFAULT_SEED: '20261221',
});

const ELEMENT_INFO = Object.freeze({
  fire: { name: '火', short: '火' },
  wind: { name: '风', short: '风' },
  water: { name: '水', short: '水' },
  physical: { name: '物理', short: '物' },
  nature: { name: '自然', short: '自然' },
});

const BEATS = Object.freeze({ fire: 'wind', wind: 'water', water: 'fire' });
const WEAK_TO = Object.freeze({ fire: 'water', wind: 'fire', water: 'wind' });

const CAT_DEFS = Object.freeze([
  Object.freeze({
    id: 'orange',
    name: '橘猫战士',
    role: '坦克',
    maxHp: 80,
    passiveName: '铁壁',
    passiveShort: '每回合首次受伤 -2',
    passiveText: '每回合首次受到的伤害 -2（先减伤，再由护盾吸收）。',
  }),
  Object.freeze({
    id: 'black',
    name: '黑猫刺客',
    role: '输出',
    maxHp: 60,
    passiveName: '狩猎',
    passiveShort: '对残血 Boss 伤害 +3',
    passiveText: '黑猫刺客存活且 Boss 生命低于 50% 时，所有伤害牌 +3。',
  }),
  Object.freeze({
    id: 'white',
    name: '白猫祭司',
    role: '治疗辅助',
    maxHp: 60,
    passiveName: '赐福',
    passiveShort: '治疗效果 +2',
    passiveText: '白猫祭司存活时，所有治疗效果 +2。',
  }),
]);

const CARD_DEFS = Object.freeze({
  claw: Object.freeze({
    id: 'claw',
    name: '爪击',
    cost: 1,
    kind: 'damage',
    element: 'physical',
    typeLabel: '物理',
    description: '造成 12 点伤害。',
    baseDamage: 12,
    draw: 0,
  }),
  iron_tail: Object.freeze({
    id: 'iron_tail',
    name: '铁尾防御',
    cost: 1,
    kind: 'shield',
    element: 'physical',
    typeLabel: '物理',
    target: 'cat',
    description: '为目标增加 12 点护盾，可叠加（上限为 30）。',
    shield: 12,
  }),
  flame_paw: Object.freeze({
    id: 'flame_paw',
    name: '火焰爪',
    cost: 2,
    kind: 'damage',
    element: 'fire',
    typeLabel: '火',
    description: '18 伤害；燃烧 3×2 回合。',
    baseDamage: 18,
    applyBurn: true,
    draw: 0,
  }),
  wind_blade: Object.freeze({
    id: 'wind_blade',
    name: '风刃',
    cost: 1,
    kind: 'damage',
    element: 'wind',
    typeLabel: '风',
    description: '10 伤害；抽 1 张牌。',
    baseDamage: 10,
    draw: 1,
  }),
  water_veil: Object.freeze({
    id: 'water_veil',
    name: '水幕',
    cost: 1,
    kind: 'shield',
    element: 'water',
    typeLabel: '水',
    target: 'cat',
    description: '10 护盾；清除自身燃烧。',
    shield: 10,
    cleanseBurn: true,
  }),
  heal_purr: Object.freeze({
    id: 'heal_purr',
    name: '治愈呼噜',
    cost: 1,
    kind: 'heal',
    element: 'nature',
    typeLabel: '自然',
    description: '治疗最低血猫 10 点；若祭司存活效果 +2。',
    heal: 10,
  }),
  cat_god: Object.freeze({
    id: 'cat_god',
    name: '喵神降临',
    cost: 3,
    kind: 'damage',
    element: 'fire',
    typeLabel: '火',
    description: '30 伤害；目标燃烧时 +10 伤害。',
    baseDamage: 30,
    bonusVsBurning: 10,
    draw: 0,
  }),
});

/** 12 张实体牌、7 个不同卡名。数组顺序也是同种子洗牌的初始顺序。 */
const DECK_LIST = Object.freeze([
  'claw',
  'claw',
  'claw',
  'iron_tail',
  'iron_tail',
  'flame_paw',
  'flame_paw',
  'wind_blade',
  'water_veil',
  'heal_purr',
  'heal_purr',
  'cat_god',
]);

const BOSS_DEF = Object.freeze({
  id: 'mechanical_mouse_king',
  name: '机械鼠王',
  element: 'wind',
  maxHp: RULES.BOSS_MAX_HP,
});

const KIND_NAME = Object.freeze({ damage: '伤害', shield: '护盾', heal: '治疗' });

/* -------------------------------------------------------------------------- */
/* 种子随机数                                                                 */
/* -------------------------------------------------------------------------- */

function hashSeed(seed) {
  const text = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function nextRandom(state) {
  state.rngState = (state.rngState + 0x6d2b79f5) | 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffleInPlace(items, state) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/* -------------------------------------------------------------------------- */
/* 查询辅助                                                                   */
/* -------------------------------------------------------------------------- */

function getCat(state, id) {
  return state.cats.find((cat) => cat.id === id) ?? null;
}

function getCardDef(defId) {
  return CARD_DEFS[defId] ?? null;
}

function cardOf(state, uid) {
  const entry = state.cards[uid];
  return entry ? CARD_DEFS[entry.defId] : null;
}

function handCards(state) {
  return state.hand
    .map((uid) => ({ uid, ...state.cards[uid], def: CARD_DEFS[state.cards[uid].defId] }))
    .filter((item) => item.def);
}

function livingCats(state) {
  return state.cats.filter((cat) => cat.alive);
}

function totalCatHp(state) {
  return state.cats.reduce((sum, cat) => sum + cat.hp, 0);
}

function maxTotalCatHp(state) {
  return state.cats.reduce((sum, cat) => sum + cat.maxHp, 0);
}

function isBossBurning(state) {
  return state.boss.burnTurns > 0;
}

function isBossBelowHalf(state) {
  return state.boss.hp * 2 < state.boss.maxHp;
}

function isHunterActive(state) {
  const black = getCat(state, 'black');
  return Boolean(black && black.alive && isBossBelowHalf(state));
}

/**
 * 元素倍率：只作用于伤害牌。
 * 三角克制：火 → 风 → 水 → 火；克制 1.5，被克制 0.75，同系 / 物理 / 自然 1.0。
 */
function elementMultiplier(attackerElement, defenderElement) {
  if (!attackerElement || !defenderElement) return 1;
  if (!(attackerElement in BEATS) || !(defenderElement in BEATS)) return 1;
  if (attackerElement === defenderElement) return 1;
  if (BEATS[attackerElement] === defenderElement) return 1.5;
  if (WEAK_TO[attackerElement] === defenderElement) return 0.75;
  return 1;
}

/** 对当前 Boss（固定风元素）的元素关系，供界面直接提示。 */
function elementRelation(attackerElement) {
  const multiplier = elementMultiplier(attackerElement, RULES.BOSS_ELEMENT);
  if (attackerElement === 'fire') return { key: 'strong', label: '克制', text: '火克风 ×1.5', multiplier };
  if (attackerElement === 'wind') return { key: 'same', label: '同系', text: '风同系 ×1.0', multiplier };
  if (attackerElement === 'water') return { key: 'weak', label: '被克', text: '水被风克 ×0.75', multiplier };
  return { key: 'neutral', label: '无属性', text: '物理 ×1.0', multiplier };
}

/* -------------------------------------------------------------------------- */
/* 日志与事件                                                                 */
/* -------------------------------------------------------------------------- */

function log(state, tone, text) {
  state.log.push({ id: state.log.length + 1, round: state.round, tone, text });
}

function pushEvent(events, event) {
  events.push(event);
  return event;
}

/** 本回合第 3 张伤害牌起，每张伤害牌 +5；只统计成功打出的伤害牌。 */
function comboBonusForNextDamage(state) {
  return state.damageCardsThisTurn >= RULES.COMBO_THRESHOLD - 1 ? RULES.COMBO_BONUS : 0;
}

/**
 * 回合结束时的敌我双方血量状态（每个回合只记录一次）。
 * 调用时机：Boss 行动与倒猫处理完成之后、下一回合开始之前。
 */
function logRoundEndStatus(state) {
  if (state.lastStatusRound === state.round) return null;
  if (state.phase !== 'enemy' && state.phase !== 'over') return null;
  state.lastStatusRound = state.round;
  const bossText = `机械鼠王 ${state.boss.hp}/${state.boss.maxHp}`;
  const catsText = state.cats.map((cat) => {
    const def = CAT_DEFS.find((item) => item.id === cat.id);
    let stateText = '';
    if (!cat.alive) stateText = '（倒下）';
    else if (cat.shield > 0) stateText = `（护盾 ${cat.shield}）`;
    return `${def?.name ?? cat.id} ${cat.hp}/${cat.maxHp}${stateText}`;
  }).join('｜');
  log(state, 'status', `回合结束状态｜敌方：${bossText}｜我方：${catsText}。`);
  return state.log[state.log.length - 1];
}

/* -------------------------------------------------------------------------- */
/* Boss 意图                                                                  */
/* -------------------------------------------------------------------------- */

function getBossIntentForRound(round, charged = false) {
  const step = (round - 1) % 3;
  if (step === 0) {
    return {
      type: 'normal', step, name: '普攻', icon: 'attack',
      damage: RULES.BOSS_NORMAL_DAMAGE,
      target: 'highest', targetLabel: '生命值最高的猫',
      description: '攻击当前固定生命值最高的猫。',
    };
  }
  if (step === 1) {
    return {
      type: 'charge', step, name: '蓄力', icon: 'charge',
      damage: 0, target: null, targetLabel: '本回合不攻击',
      description: '蓄力，下回合重击伤害 +50%。',
      chargeTo: RULES.BOSS_HEAVY_CHARGED,
    };
  }
  return {
    type: 'heavy', step, name: '重击', icon: 'heavy',
    damage: charged ? RULES.BOSS_HEAVY_CHARGED : RULES.BOSS_HEAVY_BASE,
    baseDamage: RULES.BOSS_HEAVY_BASE,
    target: 'lowest', targetLabel: '生命值最低的猫',
    description: '攻击当前固定生命值最低的猫。',
    charged: Boolean(charged),
  };
}

function getBossIntent(state) {
  return getBossIntentForRound(state.round, Boolean(state.boss.charged));
}

/** 下一回合意图的预告（用于界面上的“下回合”提示）。 */
function getNextIntent(state) {
  if (state.round >= RULES.MAX_ROUNDS) return null;
  const nextRound = state.round + 1;
  const nextStep = (nextRound - 1) % 3;
  return getBossIntentForRound(nextRound, nextStep === 2);
}

/**
 * 在回合开始时（意图亮出的同时）选定本回合的攻击目标：
 * - 按固定生命值（不是百分比）比较：普攻取最高，重击取最低；
 * - 若并列则用对局种子随机数在并列猫中等概率选一只，并记录 targetTied；
 * - 本回合内若有猫的生命值因治疗发生变化，会立即重新判定目标（见 refreshBossTargetOnHpChange），
 *   保证预告与实际落点一致。
 */
function rollBossTarget(state, options = {}) {
  const { silent = false } = options;
  const intent = getBossIntent(state);
  if (!intent.target) {
    state.boss.targetId = null;
    state.boss.targetRound = state.round;
    state.boss.targetTied = false;
    if (!silent) logCurrentIntent(state);
    return null;
  }
  const cats = livingCats(state);
  if (!cats.length) {
    state.boss.targetId = null;
    state.boss.targetRound = state.round;
    state.boss.targetTied = false;
    if (!silent) logCurrentIntent(state);
    return null;
  }
  const values = cats.map((cat) => cat.hp);
  const targetValue = intent.target === 'highest' ? Math.max(...values) : Math.min(...values);
  const tied = cats.filter((cat) => cat.hp === targetValue);
  // 浏览器默认对局（无 ?seed=）用独立的真随机源破平，避免固定默认种子的
  // 伪随机序列让某只猫在每次重开时都被选中；显式 ?seed= 与测试/模拟仍用种子序列。
  let selected = tied[0];
  if (tied.length > 1) {
    const roll = state.freshTieRandom ? Math.random() : nextRandom(state);
    selected = tied[Math.min(tied.length - 1, Math.floor(roll * tied.length))];
  }
  state.boss.targetId = selected.id;
  state.boss.targetRound = state.round;
  state.boss.targetTied = tied.length > 1;
  if (!silent) logCurrentIntent(state);
  return selected;
}

/**
 * 玩家回合内治疗改变了某只猫的生命值时，立即重新判定 Boss 攻击目标。
 * 目标是动态的：原本最低血（重击）或最高血（普攻）的目标被奶到不再是极值后，
 * 会改选新的极值；并列时重新随机。若目标发生变化则写一条日志。
 */
function refreshBossTargetOnHpChange(state) {
  if (state.phase !== 'player' || state.result) return;
  const beforeId = state.boss.targetId;
  rollBossTarget(state, { silent: true });
  if (state.boss.targetId === beforeId) return;
  const intent = getBossIntent(state);
  if (!intent.target) return;
  const target = getIntentTarget(state);
  const targetName = target ? (CAT_DEFS.find((cat) => cat.id === target.id)?.name ?? target.id) : '无';
  const tieText = isBossTargetTied(state) ? '（生命值并列，随机选中）' : '';
  log(
    state, 'boss',
    `目标更新：${BOSS_DEF.name}重新锁定${intent.target === 'highest' ? '生命最高' : '生命最低'}的${targetName}${tieText}。`,
  );
}

/** 当前回合锁定的意图目标；未锁定或蓄力回合返回 null。 */
function getIntentTarget(state) {
  const intent = getBossIntent(state);
  if (!intent.target) return null;
  if (state.boss.targetRound !== state.round || !state.boss.targetId) return null;
  return getCat(state, state.boss.targetId);
}

/** 本回合的攻击目标是否由“生命值并列 → 随机选中”产生。 */
function isBossTargetTied(state) {
  const intent = getBossIntent(state);
  return Boolean(intent.target && state.boss.targetRound === state.round && state.boss.targetTied);
}

function logCurrentIntent(state) {
  const intent = getBossIntent(state);
  if (!intent.target) {
    log(state, 'boss', `${BOSS_DEF.name}本回合意图：${intent.name}（不造成伤害）。`);
    return;
  }
  const target = getIntentTarget(state);
  const targetName = target ? (CAT_DEFS.find((cat) => cat.id === target.id)?.name ?? target.id) : '无';
  const tieText = isBossTargetTied(state) ? '（生命值并列，随机选中）' : '';
  log(state, 'boss', `${BOSS_DEF.name}本回合意图：${intent.name} ${intent.damage}，目标：${targetName}${tieText}。`);
}

/**
 * 治愈呼噜的自动目标（最新规则）：
 * 存活猫按固定生命值从低到高排序（并列按 橘猫战士 → 黑猫刺客 → 白猫祭司），
 * 依次跳过满血目标：给“血量最低”的单位加血；若最低者满血则给倒数第二，
 * 若倒数第二也满血则给第三个；只有所有存活单位都满血时才返回 null（该卡牌失效）。
 */
function getHealTarget(state) {
  const cats = livingCats(state);
  if (!cats.length) return null;
  const sorted = [...cats].sort((a, b) => a.hp - b.hp);
  return sorted.find((cat) => cat.hp < cat.maxHp) ?? null;
}

/* -------------------------------------------------------------------------- */
/* 伤害 / 治疗预览                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 返回一张伤害牌在“现在立刻打出”时的可能伤害区间（不消耗随机数）。
 * 随机浮动为 0.95–1.05 的整数百分比档位（95%..105%，共 11 档等概率）。
 * 固定加伤（喵神燃烧 +10、黑猫狩猎 +3、连击 +5）都在随机结算之后相加。
 */
function previewCardDamage(state, defId) {
  const def = typeof defId === 'string' ? CARD_DEFS[defId] : defId;
  if (!def || def.kind !== 'damage') return null;

  const multiplier = elementMultiplier(def.element, RULES.BOSS_ELEMENT);
  const burningNow = isBossBurning(state);
  const burningBonus = def.bonusVsBurning && burningNow ? def.bonusVsBurning : 0;
  const hunterBonus = isHunterActive(state) ? RULES.HUNTER_BONUS : 0;
  const comboBonus = comboBonusForNextDamage(state);
  const rolled = [];
  for (let percent = 95; percent <= 105; percent += 1) {
    rolled.push(Math.round(def.baseDamage * multiplier * (percent / 100)));
  }
  const minBase = Math.min(...rolled);
  const maxBase = Math.max(...rolled);
  const expectedBase = rolled.reduce((sum, value) => sum + value, 0) / rolled.length;
  const flat = burningBonus + hunterBonus + comboBonus;

  return {
    base: def.baseDamage,
    multiplier,
    minBase,
    maxBase,
    expectedBase,
    burningBonus,
    hunterBonus,
    comboBonus,
    flat,
    minTotal: minBase + flat,
    maxTotal: maxBase + flat,
    expectedTotal: expectedBase + flat,
    damageCardNumber: state.damageCardsThisTurn + 1,
    relation: elementRelation(def.element),
  };
}

/** 治疗牌当前会恢复多少（考虑白猫祭司的赐福）。 */
function previewHealAmount(state, defId) {
  const def = typeof defId === 'string' ? CARD_DEFS[defId] : defId;
  if (!def || def.kind !== 'heal') return 0;
  if (!getHealTarget(state)) return 0;
  const white = getCat(state, 'white');
  return def.heal + (white && white.alive ? RULES.PRIEST_BONUS : 0);
}

function damageDetail(def, preview, roll) {
  const parts = [];
  if (preview.multiplier !== 1) {
    const relation = elementRelation(def.element);
    parts.push(`${relation.label} ×${preview.multiplier}`);
  }
  parts.push(`随机 ×${roll.factor.toFixed(2)}`);
  if (preview.burningBonus) parts.push(`燃烧增伤 +${preview.burningBonus}`);
  if (preview.hunterBonus) parts.push(`狩猎 +${preview.hunterBonus}`);
  if (preview.comboBonus) parts.push(`连击 +${preview.comboBonus}`);
  return parts.length ? `（${parts.join('，')}）` : '';
}

/** 伤害随机浮动：等概率取 95%..105%（11 个整数百分比档位），消耗种子随机数。 */
function rollDamageFactor(state) {
  const percent = 95 + Math.floor(nextRandom(state) * 11);
  return { percent, factor: percent / 100 };
}

/* -------------------------------------------------------------------------- */
/* 创建对局 / 抽牌                                                            */
/* -------------------------------------------------------------------------- */

function createDeck(state) {
  const deck = [];
  DECK_LIST.forEach((defId, index) => {
    const uid = `c${String(index + 1).padStart(2, '0')}`;
    state.cards[uid] = { uid, defId };
    deck.push(uid);
  });
  return shuffleInPlace(deck, state);
}

function newGame(seed = RULES.DEFAULT_SEED, options = {}) {
  const seedText = String(seed ?? RULES.DEFAULT_SEED);
  const state = {
    seed: seedText,
    rngState: hashSeed(seedText),
    // true 时：并列目标改用非种子的独立随机数（浏览器默认对局用）；测试/模拟保持种子模式。
    freshTieRandom: Boolean(options.freshTieRandom),
    round: 1,
    phase: 'player',
    result: null,
    resultReason: null,
    damageCardsThisTurn: 0,
    lastStatusRound: 0,
    energy: RULES.MAX_ENERGY,
    maxEnergy: RULES.MAX_ENERGY,
    cards: {},
    deck: [],
    discard: [],
    hand: [],
    boss: {
      hp: BOSS_DEF.maxHp,
      maxHp: BOSS_DEF.maxHp,
      element: BOSS_DEF.element,
      burnTurns: 0,
      charged: false,
      targetId: null,
      targetRound: 0,
      targetTied: false,
    },
    cats: CAT_DEFS.map((def) => ({
      id: def.id,
      hp: def.maxHp,
      maxHp: def.maxHp,
      shield: 0,
      burnStacks: 0,
      burnTurns: 0,
      hitThisRound: false,
      alive: true,
    })),
    log: [],
    stats: {
      cardsPlayed: 0,
      damageDealt: 0,
      damageTaken: 0,
      hpLost: 0,
      shieldAbsorbed: 0,
      shieldGained: 0,
      healingDone: 0,
      burnDamage: 0,
      cardsDrawn: 0,
      cardsBurned: 0,
      cardsReplaced: 0,
      reshuffles: 0,
      turnsPlayed: 0,
    },
  };

  state.deck = createDeck(state);
  const events = [];
  log(state, 'system', '游戏开始。牌库已洗牌，起手抽取 5 张。');
  for (let i = 0; i < RULES.START_HAND; i += 1) drawOne(state, events, { quiet: true });
  rollBossTarget(state);
  events.push({ type: 'turnStart', round: 1, opening: true, drawn: RULES.START_HAND, replaced: 0, burned: 0 });
  return { state, events };
}

/**
 * 抽 count 张牌：先把可以抽到的牌全部从牌堆取出（必要时洗回弃牌堆），
 * 再检查手牌溢出。若会超过上限，移除原手牌最右边的牌（进入弃牌堆），
 * 再把新抽到的牌按原顺序补到右侧。新抽到的牌永远不会被直接爆掉。
 */
function drawCards(state, events, count, options = {}) {
  const { quiet = false } = options;
  const pending = [];

  for (let i = 0; i < count; i += 1) {
    if (state.deck.length === 0) {
      if (state.discard.length === 0) {
        log(state, 'warn', '牌库与弃牌堆都已空，没有牌可以抽。');
        break;
      }
      const reshuffled = state.discard.length;
      state.deck = shuffleInPlace(state.discard, state);
      state.discard = [];
      state.stats.reshuffles += 1;
      log(state, 'system', `牌库耗尽，弃牌堆的 ${reshuffled} 张牌洗回牌库。`);
      pushEvent(events, { type: 'reshuffle', count: reshuffled });
    }
    pending.push(state.deck.pop());
  }

  const overflow = Math.max(0, state.hand.length + pending.length - RULES.HAND_LIMIT);
  const replaced = [];
  // hand 末尾就是画面里手牌最右边；先移走溢出数量的旧牌，再追加新抽到的牌。
  for (let i = 0; i < overflow; i += 1) {
    const oldUid = state.hand.pop();
    replaced.push(oldUid);
    state.discard.push(oldUid);
    state.stats.cardsReplaced += 1;
  }
  for (const uid of pending) {
    state.hand.push(uid);
    state.stats.cardsDrawn += 1;
  }

  if (replaced.length > 0) {
    const newNames = pending.map((uid) => `「${cardOf(state, uid).name}」`).join('');
    const oldNames = replaced.map((uid) => `「${cardOf(state, uid).name}」`).join('');
    log(
      state, 'warn',
      `手牌上限（${RULES.HAND_LIMIT}）：用新抽到的${newNames}替换原最右边的${oldNames}；被替换的牌进入弃牌堆。`,
    );
  }

  for (const uid of pending) {
    const def = cardOf(state, uid);
    pushEvent(events, { type: 'draw', uid, defId: def.id, burned: false, replaced: overflow > 0 });
    if (!quiet) log(state, 'system', `抽到「${def.name}」。`);
  }
  return { uids: pending, replaced };
}

function drawOne(state, events, options = {}) {
  const { uids } = drawCards(state, events, 1, options);
  return uids[0] ?? null;
}

/* -------------------------------------------------------------------------- */
/* 出牌                                                                       */
/* -------------------------------------------------------------------------- */

function canPlayCard(state, uid, targetCatId = null) {
  if (state.phase !== 'player' || state.result) {
    return { ok: false, error: '现在不是你的出牌阶段。' };
  }
  if (!state.hand.includes(uid)) return { ok: false, error: '这张牌不在手牌中。' };
  const def = cardOf(state, uid);
  if (!def) return { ok: false, error: '未知的卡牌。' };
  if (state.energy < def.cost) return { ok: false, error: `能量不足，需要 ${def.cost} 点能量。` };
  if (def.target === 'cat') {
    const target = getCat(state, targetCatId);
    if (!target) return { ok: false, error: '请选择一只存活的猫作为目标。' };
    if (!target.alive) return { ok: false, error: '倒下的猫不能成为目标。' };
  }
  if (def.kind === 'heal' && !getHealTarget(state)) {
    return { ok: false, error: '所有存活单位都处于满血状态，治愈呼噜失效。' };
  }
  return { ok: true, def };
}

function playCard(state, uid, targetCatId = null) {
  const check = canPlayCard(state, uid, targetCatId);
  if (!check.ok) return { ok: false, error: check.error, events: [] };
  const def = check.def;
  const events = [];

  const handIndex = state.hand.indexOf(uid);
  state.hand.splice(handIndex, 1);
  // 打出的牌立刻进入弃牌堆；若本次出牌触发洗牌，它会成为新牌库的一部分。
  state.discard.push(uid);
  state.energy -= def.cost;
  state.stats.cardsPlayed += 1;
  pushEvent(events, { type: 'cardPlayed', defId: def.id, target: targetCatId });

  if (def.kind === 'damage') {
    const preview = previewCardDamage(state, def.id);
    const roll = rollDamageFactor(state);
    const rolledBase = Math.round(def.baseDamage * preview.multiplier * roll.factor);
    const raw = rolledBase + preview.burningBonus + preview.hunterBonus + preview.comboBonus;
    const actual = Math.min(state.boss.hp, raw);
    state.damageCardsThisTurn += 1;
    state.boss.hp -= actual;
    state.stats.damageDealt += actual;

    const detail = damageDetail(def, preview, roll);
    // 连击生效的伤害牌用独立的醒目标色（tone=combo），便于在日志里一眼看到。
    log(state, preview.comboBonus > 0 ? 'combo' : 'player', `「${def.name}」命中${BOSS_DEF.name}：${actual} 点伤害${detail}。`);
    pushEvent(events, {
      type: 'bossDamage', amount: actual, raw, hpAfter: state.boss.hp,
      element: def.element, defId: def.id,
      baseDamage: def.baseDamage,
      multiplier: preview.multiplier,
      factorPercent: roll.percent,
      factor: roll.factor,
      rolledBase,
      burningBonus: preview.burningBonus,
      hunterBonus: preview.hunterBonus,
      comboBonus: preview.comboBonus,
      comboIndex: preview.damageCardNumber,
    });

    if (state.boss.hp <= 0) {
      finishGame(state, 'win', 'boss-defeated', events);
      return { ok: true, events, def };
    }

    if (def.applyBurn) applyBurnToBoss(state, events);
    if (def.draw) for (let i = 0; i < def.draw; i += 1) drawOne(state, events);
    return { ok: true, events, def };
  }

  if (def.kind === 'shield') {
    const target = getCat(state, targetCatId);
    const before = target.shield;
    target.shield = Math.min(RULES.SHIELD_CAP, before + def.shield);
    const gained = target.shield - before;
    state.stats.shieldGained += gained;
    const targetDef = CAT_DEFS.find((cat) => cat.id === target.id);
    if (gained > 0) {
      log(state, 'shield', `「${def.name}」为${targetDef.name}添加 ${gained} 点护盾（当前 ${target.shield}/${RULES.SHIELD_CAP}）。`);
    } else {
      log(state, 'shield', `${targetDef.name}的护盾已达上限 ${RULES.SHIELD_CAP}，没有获得新护盾。`);
    }
    pushEvent(events, { type: 'catShield', target: target.id, amount: gained, shieldAfter: target.shield });

    if (def.cleanseBurn) {
      if (target.burnTurns > 0) {
        target.burnTurns = 0;
        target.burnStacks = 0;
        log(state, 'system', `「${def.name}」清除了${targetDef.name}的燃烧。`);
        pushEvent(events, { type: 'catCleanse', target: target.id });
      }
    }
    return { ok: true, events, def };
  }

  if (def.kind === 'heal') {
    const target = getHealTarget(state);
    if (!target) return { ok: true, events, def };
    const amount = previewHealAmount(state, def.id);
    const before = target.hp;
    target.hp = Math.min(target.maxHp, before + amount);
    const actual = target.hp - before;
    state.stats.healingDone += actual;
    const targetDef = CAT_DEFS.find((cat) => cat.id === target.id);
    if (actual > 0) {
      const bonusText = amount > def.heal ? `（含白猫祭司赐福 +${RULES.PRIEST_BONUS}）` : '';
      log(state, 'heal', `「${def.name}」为${targetDef.name}恢复 ${actual} 点生命${bonusText}（${target.hp}/${target.maxHp}）。`);
    } else {
      log(state, 'heal', `${targetDef.name}的生命已满，本次治疗没有恢复生命。`);
    }
    pushEvent(events, {
      type: 'catHeal', target: target.id, amount: actual, attempted: amount, hpAfter: target.hp,
    });
    if (actual > 0) refreshBossTargetOnHpChange(state);
    return { ok: true, events, def };
  }

  return { ok: true, events, def };
}

function applyBurnToBoss(state, events) {
  const alreadyBurning = state.boss.burnTurns > 0;
  state.boss.burnTurns = RULES.BURN_TURNS;
  log(
    state, 'burn',
    alreadyBurning
      ? `${BOSS_DEF.name}的燃烧持续时间刷新为 ${RULES.BURN_TURNS} 回合（每回合 ${RULES.BURN_DAMAGE} 点）。`
      : `${BOSS_DEF.name}被燃烧（每回合 ${RULES.BURN_DAMAGE} 点，持续 ${RULES.BURN_TURNS} 回合）。`,
  );
  pushEvent(events, { type: 'burnApply', turns: state.boss.burnTurns, perTick: RULES.BURN_DAMAGE, refreshed: alreadyBurning });
}

/* -------------------------------------------------------------------------- */
/* 回合结束 / 敌方行动 / 新回合                                                */
/* -------------------------------------------------------------------------- */

function beginEnemyPhase(state) {
  if (state.phase !== 'player' || state.result) return [];
  state.phase = 'enemy';
  log(state, 'system', '玩家结束回合。');
  return [];
}

/** 回合末的持续效果：先结算 Boss 身上的燃烧。 */
function resolveBurn(state) {
  const events = [];
  if (state.phase !== 'enemy' || state.result) return events;

  if (state.boss.burnTurns > 0) {
    const actual = Math.min(state.boss.hp, RULES.BURN_DAMAGE);
    state.boss.hp -= actual;
    state.stats.damageDealt += actual;
    state.stats.burnDamage += actual;
    state.boss.burnTurns -= 1;
    const turnsLeft = state.boss.burnTurns;

    log(state, 'burn', `燃烧结算：${BOSS_DEF.name}受到 ${actual} 点伤害（剩余 ${turnsLeft} 回合）。`);
    pushEvent(events, { type: 'burnTick', amount: actual, hpAfter: state.boss.hp, turnsLeft });

    if (state.boss.hp <= 0) finishGame(state, 'win', 'boss-defeated', events);
  }
  return events;
}

/** Boss 按照当前回合已预告的意图与已锁定的目标行动。 */
function resolveBossAction(state) {
  const events = [];
  if (state.phase !== 'enemy' || state.result) return events;

  const intent = getBossIntent(state);
  if (intent.type === 'charge') {
    state.boss.charged = true;
    log(state, 'boss', `${BOSS_DEF.name}蓄力，本回合不攻击；下回合重击伤害提升 50%（${RULES.BOSS_HEAVY_CHARGED} 点）。`);
    pushEvent(events, { type: 'bossCharge', nextDamage: RULES.BOSS_HEAVY_CHARGED });
    return events;
  }

  let target = getIntentTarget(state);
  if (!target || !target.alive) target = rollBossTarget(state);
  if (!target) {
    finishGame(state, 'lose', 'party-defeated', events);
    return events;
  }

  const targetDef = CAT_DEFS.find((cat) => cat.id === target.id);
  let reduction = 0;
  if (target.id === 'orange' && target.alive && !target.hitThisRound && intent.damage > 0) {
    reduction = Math.min(RULES.GUARDIAN_REDUCTION, intent.damage);
    target.hitThisRound = true;
  }

  const afterReduction = Math.max(0, intent.damage - reduction);
  const absorbed = Math.min(target.shield, afterReduction);
  target.shield -= absorbed;
  state.stats.shieldAbsorbed += absorbed;

  const hpLoss = Math.min(target.hp, afterReduction - absorbed);
  target.hp -= hpLoss;
  state.stats.damageTaken += absorbed + hpLoss;
  state.stats.hpLost += hpLoss;

  if (intent.type === 'heavy') state.boss.charged = false;

  const moveName = intent.type === 'heavy' ? '重击' : '普攻';
  const reductionText = reduction > 0 ? `，铁壁减伤 ${reduction}` : '';
  const absorbedText = absorbed > 0 ? `，护盾吸收 ${absorbed}` : '';
  log(
    state, 'boss',
    `${BOSS_DEF.name}发动${moveName}，命中${targetDef.name}：${intent.damage} 点伤害${reductionText}${absorbedText}，生命 -${hpLoss}（${target.hp}/${target.maxHp}）。`,
  );
  pushEvent(events, {
    type: 'catDamage', target: target.id, move: intent.type,
    nominal: intent.damage, reduction, afterReduction, absorbed, hpLoss,
    hpAfter: target.hp, shieldAfter: target.shield,
  });

  if (target.hp <= 0) {
    target.hp = 0;
    target.alive = false;
    target.shield = 0;
    log(state, 'warn', `${targetDef.name}倒下了，无法再被治疗或选为护盾目标。`);
    pushEvent(events, { type: 'catFall', target: target.id });

    if (livingCats(state).length === 0) finishGame(state, 'lose', 'party-defeated', events);
  }
  return events;
}

/** 敌方行动结束后推进回合。最后一回合（RULES.MAX_ROUNDS）结束 Boss 仍存活即超时失败。 */
function advanceRound(state) {
  const events = [];
  if (state.phase !== 'enemy' || state.result) return events;

  if (state.round >= RULES.MAX_ROUNDS) {
    finishGame(state, 'lose', 'timeout', events);
    return events;
  }

  state.round += 1;
  state.phase = 'player';
  state.energy = RULES.MAX_ENERGY;
  state.damageCardsThisTurn = 0;
  state.cats.forEach((cat) => { cat.hitThisRound = false; });

  // 新规则：回合开始时手牌已满（8 张）→ 只抽 1 张，并用它替换原本最右边的牌。
  // 手牌 7 张时仍抽 2 张；若两张都能抽到，则替换原最右一张，新抽到的两张都保留。
  const handWasFull = state.hand.length >= RULES.HAND_LIMIT;
  const drawCount = handWasFull ? 1 : RULES.DRAW_PER_TURN;
  const drawNotice = handWasFull
    ? '手牌已满：只抽 1 张并替换最右牌'
    : `抽 ${drawCount} 张牌`;
  log(state, 'turn', `—— 第 ${state.round} 回合开始 · 能量回满，${drawNotice} ——`);

  const drawResult = drawCards(state, events, drawCount, { quiet: true });

  rollBossTarget(state);
  pushEvent(events, {
    type: 'turnStart', round: state.round, opening: false,
    drawn: drawResult.uids.length, replaced: drawResult.replaced.length, burned: 0,
  });
  return events;
}

/** 一键结束回合（测试与无头模拟使用；界面会分三步播放）。 */
function endTurn(state) {
  const events = [];
  events.push(...beginEnemyPhase(state));
  events.push(...resolveBurn(state));
  events.push(...resolveBossAction(state));
  logRoundEndStatus(state);
  events.push(...advanceRound(state));
  return events;
}

function finishGame(state, result, reason, events) {
  if (state.result) return;
  state.phase = 'over';
  state.result = result;
  state.resultReason = reason;
  state.stats.turnsPlayed = state.round;

  if (reason === 'boss-defeated') log(state, 'result', `${BOSS_DEF.name}被击败——游戏胜利！`);
  else if (reason === 'party-defeated') log(state, 'result', '三只猫全部倒下——游戏失败。');
  else log(state, 'result', `第 ${RULES.MAX_ROUNDS} 回合结束，机械鼠王仍存活——游戏失败。`);
  pushEvent(events, { type: 'gameOver', result, reason });
}

/* -------------------------------------------------------------------------- */
/* 结算摘要                                                                   */
/* -------------------------------------------------------------------------- */

function getSummary(state) {
  const isWin = state.result === 'win';
  let headline = '';
  let subline = '';
  if (state.resultReason === 'boss-defeated') {
    headline = '游戏胜利';
    subline = '机械鼠王生命归零。';
  } else if (state.resultReason === 'party-defeated') {
    headline = '游戏失败';
    subline = '三只猫全部倒下。';
  } else if (state.resultReason === 'timeout') {
    headline = '游戏失败';
    subline = `第 ${RULES.MAX_ROUNDS} 回合结束，机械鼠王仍存活。`;
  }
  return {
    isWin,
    headline,
    subline,
    rounds: state.round,
    bossHp: state.boss.hp,
    bossMaxHp: state.boss.maxHp,
    aliveCats: livingCats(state).length,
    totalCatHp: totalCatHp(state),
    maxTotalCatHp: maxTotalCatHp(state),
    cardsPlayed: state.stats.cardsPlayed,
    damageDealt: state.stats.damageDealt,
    damageTaken: state.stats.damageTaken,
    hpLost: state.stats.hpLost,
    healingDone: state.stats.healingDone,
    shieldAbsorbed: state.stats.shieldAbsorbed,
    burnDamage: state.stats.burnDamage,
    resultReason: state.resultReason,
  };
}


/* 猫咪英雄demo —— 界面与交互（原生 ES Module，无外部依赖） */


const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const CAT_NAME = Object.fromEntries(CAT_DEFS.map((cat) => [cat.id, cat.name]));
const URL_SEED = (() => {
  try {
    const seed = new URLSearchParams(window.location.search).get('seed');
    return seed && seed.trim() ? seed.trim().slice(0, 32) : null;
  } catch {
    return null;
  }
})();

const els = {
  app: $('#app'),
  startScreen: $('#startScreen'),
  gameScreen: $('#gameScreen'),
  btnStart: $('#btnStart'),

  roundNow: $('#roundNow'),
  roundMax: $('#roundMax'),
  seedNow: $('#seedNow'),

  cats: $('#cats'),
  bossPanel: $('#bossPanel'),
  bossName: $('#bossName'),
  bossHpBar: $('#bossHpBar'),
  bossHpFill: $('#bossHpFill'),
  bossHpNow: $('#bossHpNow'),
  bossHpMax: $('#bossHpMax'),
  bossStatus: $('#bossStatus'),
  intentBox: $('#intentBox'),
  intentOrder: $('#intentOrder'),
  intentName: $('#intentName'),
  intentDamage: $('#intentDamage'),
  intentTarget: $('#intentTarget'),
  intentDesc: $('#intentDesc'),
  cycleSteps: $$('#cycleSteps span'),
  nextIntent: $('#nextIntent'),
  nextIntentExtra: $('#nextIntentExtra'),

  log: $('#log'),
  logRound: $('#logRound'),

  energyNow: $('#energyNow'),
  energyMax: $('#energyMax'),
  energyPips: $$('#energyPips i'),
  deckCount: $('#deckCount'),
  discardCount: $('#discardCount'),
  handCount: $('#handCount'),
  handHint: $('#handHint'),
  btnCancelTarget: $('#btnCancelTarget'),
  hand: $('#hand'),
  btnEndTurn: $('#btnEndTurn'),
  endHint: $('#endHint'),

  resultDialog: $('#resultDialog'),
  resultContent: $('#resultContent'),
  toast: $('#toast'),
  liveRegion: $('#liveRegion'),
};

let state = null;

const ui = {
  screen: 'start',
  selectedUid: null,
  busy: false,
  runId: 0,
  toastTimer: 0,
  resizeTimer: 0,
  lastAnnouncedLogId: 0,
};

/* -------------------------------------------------------------------------- */
/* 工具                                                                       */
/* -------------------------------------------------------------------------- */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function makeFreshSeed(previous) {
  let seed = String(previous ?? '');
  for (let i = 0; i < 20 && seed === String(previous ?? ''); i += 1) {
    seed = String(Math.floor(100000 + Math.random() * 900000));
  }
  return seed;
}

function showScreen(screen) {
  ui.screen = screen;
  els.startScreen.hidden = screen !== 'start';
  els.gameScreen.hidden = screen !== 'game';
  els.app.dataset.screen = screen;
}

function openDialog(dialog) {
  if (dialog && !dialog.open) dialog.showModal();
}

function closeDialog(dialog) {
  if (dialog && dialog.open) dialog.close();
}

function showToast(message, tone = 'info') {
  els.toast.textContent = message;
  els.toast.dataset.tone = tone;
  els.toast.classList.add('is-visible');
  window.clearTimeout(ui.toastTimer);
  ui.toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), 2400);
}

function announce(text) {
  els.liveRegion.textContent = text;
}

function announceNewLogs() {
  if (!state) return;
  const fresh = state.log.filter((line) => line.id > ui.lastAnnouncedLogId).slice(-2);
  ui.lastAnnouncedLogId = state.log.length ? state.log[state.log.length - 1].id : 0;
  if (fresh.length) announce(fresh.map((line) => line.text).join(' '));
}

function selectedDef() {
  if (!state || !ui.selectedUid) return null;
  const entry = state.cards[ui.selectedUid];
  return entry ? getCardDef(entry.defId) : null;
}

function hpFillClass(pct) {
  if (pct < 30) return 'is-low';
  if (pct < 60) return 'is-mid';
  return '';
}

/* -------------------------------------------------------------------------- */
/* 渲染：回合、Boss、三猫、手牌、日志                                         */
/* -------------------------------------------------------------------------- */

function renderRound() {
  els.roundNow.textContent = String(state.round);
  els.roundMax.textContent = String(RULES.MAX_ROUNDS);
}

function renderBoss() {
  const boss = state.boss;
  const pct = Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100));
  els.bossHpNow.textContent = String(boss.hp);
  els.bossHpMax.textContent = String(boss.maxHp);
  els.bossHpFill.style.width = `${pct}%`;
  els.bossHpFill.classList.toggle('is-low', pct < 30);
  els.bossHpFill.classList.toggle('is-mid', pct >= 30 && pct < 60);
  els.bossHpBar.setAttribute('aria-valuemax', String(boss.maxHp));
  els.bossHpBar.setAttribute('aria-valuenow', String(boss.hp));
  els.bossHpBar.setAttribute('aria-valuetext', `机械鼠王生命 ${boss.hp} / ${boss.maxHp}`);

  const intent = getBossIntent(state);
  const target = getIntentTarget(state);
  const chips = [];
  if (state.phase === 'enemy') {
    // 敌方行动阶段的显式提示：尤其让“蓄力（不造成伤害）”一眼可见。
    const actionText = intent.type === 'charge'
      ? `${intent.name}（不造成伤害）`
      : `${intent.name} ${intent.damage}${target ? ` → ${CAT_NAME[target.id]}` : ''}`;
    chips.push(`<span class="chip is-acting">机械鼠王行动中：${actionText}</span>`);
  }
  if (boss.burnTurns > 0) {
    chips.push(`<span class="chip is-burn">燃烧：每回合 ${RULES.BURN_DAMAGE} 点，剩余 ${boss.burnTurns} 回合</span>`);
  }
  if (boss.charged) {
    chips.push(`<span class="chip">蓄力完成：下回合重击 ${RULES.BOSS_HEAVY_CHARGED} 点</span>`);
  }
  if (isHunterActive(state)) {
    chips.push(`<span class="chip">黑猫刺客狩猎生效：伤害 +${RULES.HUNTER_BONUS}</span>`);
  }
  if (!chips.length) chips.push('<span class="chip">无状态</span>');
  els.bossStatus.innerHTML = chips.join('');

  els.intentBox.dataset.intent = intent.type;
  els.intentOrder.textContent = `第 ${intent.step + 1} / 3 步`;
  els.intentName.textContent = intent.name;
  els.intentDamage.textContent = String(intent.damage);
  if (intent.target) {
    const targetName = target ? CAT_NAME[target.id] : '无';
    const tieText = isBossTargetTied(state) ? '（生命值并列，随机选中）' : '';
    els.intentTarget.textContent = `目标：${targetName}${tieText}`;
  } else {
    els.intentTarget.textContent = '目标：本回合不攻击';
  }
  els.intentDesc.textContent = intent.type === 'charge'
    ? `蓄力，下回合重击伤害 +50%（${RULES.BOSS_HEAVY_CHARGED} 点）。`
    : intent.description;

  els.cycleSteps.forEach((step, index) => {
    step.classList.toggle('is-active', index === intent.step);
    step.classList.toggle('is-done', index < intent.step);
  });

  const next = getNextIntent(state);
  if (!next) {
    els.nextIntent.textContent = '本回合后结算';
    els.nextIntentExtra.textContent = '';
  } else {
    els.nextIntent.textContent = next.name;
    if (next.type === 'heavy') els.nextIntentExtra.textContent = `（${next.damage} 点伤害）`;
    else if (next.type === 'normal') els.nextIntentExtra.textContent = `（${next.damage} 点伤害）`;
    else els.nextIntentExtra.textContent = '（不攻击，为重击蓄力）';
  }
}

function renderCats() {
  const def = selectedDef();
  const targeting = Boolean(def && def.target === 'cat');
  els.cats.innerHTML = state.cats.map((cat) => {
    const catDef = CAT_DEFS.find((item) => item.id === cat.id);
    const pct = Math.max(0, Math.min(100, (cat.hp / cat.maxHp) * 100));
    const classes = ['cat-row'];
    if (!cat.alive) classes.push('is-dead');
    if (targeting && cat.alive) classes.push('is-targetable');
    const chips = [];
    if (!cat.alive) chips.push('<span class="chip is-dead">已倒下</span>');
    chips.push(`<span class="chip${cat.shield > 0 ? ' is-shield' : ''}">护盾 ${cat.shield}</span>`);
    chips.push(`<span class="chip${cat.burnTurns > 0 ? ' is-burn' : ''}">${cat.burnTurns > 0 ? `燃烧 ${cat.burnTurns} 回合` : '燃烧 —'}</span>`);
    const aria = `${catDef.name}，定位${catDef.role}，生命 ${cat.hp} / ${cat.maxHp}，护盾 ${cat.shield}，${cat.burnTurns > 0 ? `燃烧剩余 ${cat.burnTurns} 回合` : '无燃烧'}。${cat.alive ? '' : '已倒下。'}被动${catDef.passiveName}：${catDef.passiveText}${targeting && cat.alive ? '点击选择为护盾目标。' : ''}`;
    return `
      <button type="button" class="${classes.join(' ')}" data-cat="${cat.id}" aria-label="${escapeHtml(aria)}" ${targeting && cat.alive ? '' : 'disabled'}>
        <span class="cat-main">
          <span class="cat-head"><span class="cat-avatar" aria-hidden="true"><img src="assets/portraits/${cat.id}.png" alt=""></span><span class="cat-name">${catDef.name}</span><span class="cat-role">${catDef.role}</span></span>
          <span class="cat-hp-row">
            <span class="hp-bar" role="progressbar" aria-label="${catDef.name}生命" aria-valuemin="0" aria-valuemax="${cat.maxHp}" aria-valuenow="${cat.hp}">
              <span class="hp-fill ${hpFillClass(pct)}" style="width:${pct}%"></span>
            </span>
            <span class="cat-hp-num">${cat.hp} / ${cat.maxHp}</span>
          </span>
          <span class="cat-passive">${catDef.passiveName}：${catDef.passiveShort}</span>
        </span>
        <span class="cat-status">
          ${chips.join('')}
          <span class="cat-target-note">选择目标</span>
        </span>
      </button>`;
  }).join('');
}

function previewInfo(def) {
  if (def.kind === 'damage') {
    const preview = previewCardDamage(state, def.id);
    // 只把“最坏随机档也足以击杀”的情况标成可击败，避免把概率击杀写成确定击杀。
    const lethal = preview.minTotal >= state.boss.hp;
    return {
      text: `对风 ${preview.minTotal}–${preview.maxTotal}${lethal ? ' · 可击败' : ''}`,
      cls: `${preview.flat > 0 ? 'is-buffed' : ''} ${lethal ? 'is-lethal' : ''}`.trim(),
    };
  }
  if (def.kind === 'shield') {
    return { text: `护盾 +${def.shield}`, cls: '' };
  }
  if (!getHealTarget(state)) {
    return { text: '已失效（全员满血）', cls: 'is-unaffordable' };
  }
  const amount = previewHealAmount(state, def.id);
  const white = getCat(state, 'white');
  return { text: `恢复 ${amount}`, cls: white && white.alive ? 'is-buffed' : '' };
}

function cardHtml(uid, index, isDealt) {
  const entry = state.cards[uid];
  const def = CARD_DEFS[entry.defId];
  const info = previewInfo(def);
  const selected = ui.selectedUid === uid;
  const affordable = state.energy >= def.cost;
  const unusable = def.kind === 'heal' && !getHealTarget(state);
  const interactive = state.phase === 'player' && !state.result && !ui.busy;
  const classes = ['card'];
  if (selected) classes.push('is-selected');
  if (!affordable || unusable) classes.push('is-unaffordable');
  if (isDealt) classes.push('is-dealt');
  const aria = `${def.name}，费用 ${def.cost}，类型${def.typeLabel}，${KIND_NAME[def.kind]}牌。${def.description} 当前预览：${info.text}。${unusable ? '全员满血，已失效。' : ''}${!unusable && !affordable ? '能量不足。' : ''}${selected ? '已选中，请选择一个目标。' : ''}`;
  return `
    <button type="button" class="${classes.join(' ')}" data-uid="${uid}" data-def="${def.id}" data-element="${def.element}" data-kind="${def.kind}" style="--i:${index}" aria-label="${escapeHtml(aria)}" ${def.target === 'cat' ? `aria-pressed="${selected}"` : ''} ${interactive && (!affordable || unusable) ? 'aria-disabled="true"' : ''} ${interactive ? '' : 'disabled'}>
      <span class="card-cost" aria-hidden="true">${def.cost}</span>
      <span class="card-type">${def.typeLabel}</span>
      <span class="card-name">${def.name}</span>
      <span class="card-desc">${def.description}</span>
      <span class="card-foot">
        <span class="card-preview ${info.cls}">${escapeHtml(info.text)}</span>
        <span class="card-kind">${KIND_NAME[def.kind]}</span>
      </span>
    </button>`;
}

function renderHand(options = {}, previousScroll = 0) {
  if (ui.selectedUid && !state.hand.includes(ui.selectedUid)) ui.selectedUid = null;
  const def = selectedDef();
  const targeting = Boolean(def && def.target === 'cat');
  const isDealt = Boolean(options.deal);
  const count = state.hand.length;
  els.handCount.textContent = String(count);
  els.hand.dataset.count = String(count);
  els.hand.innerHTML = state.hand.map((uid, index) => cardHtml(uid, index, isDealt)).join('');

  els.btnCancelTarget.hidden = !targeting;
  if (targeting) {
    els.handHint.textContent = `为「${def.name}」选择一只猫`;
  } else if (!count) {
    els.handHint.textContent = '手牌已空，可以结束回合。';
  } else if (state.result) {
    els.handHint.textContent = '本局已结束。';
  } else if (state.phase !== 'player') {
    els.handHint.textContent = '机械鼠王正在行动……';
  } else if (state.damageCardsThisTurn >= RULES.COMBO_THRESHOLD) {
    els.handHint.textContent = `连击生效：本回合后续每张伤害牌 +${RULES.COMBO_BONUS}。`;
  } else if (state.damageCardsThisTurn === RULES.COMBO_THRESHOLD - 1) {
    els.handHint.textContent = `连击就绪：下一张伤害牌起 +${RULES.COMBO_BONUS}。`;
  } else if (state.energy === 0) {
    els.handHint.textContent = '能量已用尽，可以结束回合。';
  } else {
    els.handHint.textContent = '伤害或治疗牌直接打出；护盾牌需再选一只猫。';
  }

  if (options.scrollHandToEnd) {
    window.requestAnimationFrame(() => { els.hand.scrollLeft = els.hand.scrollWidth; });
  } else if (options.resetScroll) {
    els.hand.scrollLeft = 0;
  } else {
    els.hand.scrollLeft = previousScroll;
  }
  window.requestAnimationFrame(updateHandOverlap);
}

function renderControls() {
  els.energyNow.textContent = String(state.energy);
  els.energyMax.textContent = String(RULES.MAX_ENERGY);
  els.energyPips.forEach((pip, index) => pip.classList.toggle('is-on', index < state.energy));
  els.deckCount.textContent = String(state.deck.length);
  els.discardCount.textContent = String(state.discard.length);

  const canEnd = state.phase === 'player' && !state.result && !ui.busy;
  els.btnEndTurn.disabled = !canEnd;
  if (state.result) els.endHint.textContent = '本局已结束';
  else if (state.phase !== 'player') els.endHint.textContent = '机械鼠王行动中';
  else if (ui.busy) els.endHint.textContent = '正在结算';
  else if (state.round >= RULES.MAX_ROUNDS) els.endHint.textContent = '本回合后结算';
  else if (ui.selectedUid) els.endHint.textContent = '出牌或取消选择';
  else els.endHint.textContent = '让机械鼠王行动';
  els.btnEndTurn.setAttribute('aria-label', canEnd ? '结束当前回合，让机械鼠王行动' : '结束回合');
}

function renderLog() {
  els.log.innerHTML = state.log.map((line) => (
    `<div class="log-entry" data-tone="${escapeHtml(line.tone)}"><span class="log-round">T${line.round}</span><span>${escapeHtml(line.text)}</span></div>`
  )).join('');
  els.logRound.textContent = `第 ${state.round} 回合`;
  els.log.scrollTop = els.log.scrollHeight;
}

function updateHandOverlap() {
  if (!state || !els.hand) return;
  if (window.matchMedia('(max-width: 1000px)').matches) {
    els.hand.style.removeProperty('--hand-overlap');
    return;
  }
  const cards = $$('.card', els.hand);
  if (cards.length < 2) {
    els.hand.style.setProperty('--hand-overlap', '0px');
    return;
  }
  const style = window.getComputedStyle(els.hand);
  const gap = Number.parseFloat(style.columnGap) || 6;
  const padLeft = Number.parseFloat(style.paddingLeft) || 0;
  const padRight = Number.parseFloat(style.paddingRight) || 0;
  const available = els.hand.clientWidth - padLeft - padRight;
  const cardWidth = cards[0].offsetWidth;
  const total = cards.length * cardWidth + (cards.length - 1) * gap;
  let overlap = 0;
  if (total > available) {
    overlap = (available - total) / (cards.length - 1);
    // 至少露出约 58px，保证费用与牌名仍然可见；悬停/聚焦可抬起卡片看全。
    overlap = Math.max(overlap, 58 - cardWidth - gap);
  }
  els.hand.style.setProperty('--hand-overlap', `${Math.round(overlap * 10) / 10}px`);
}

function renderAll(options = {}) {
  if (!state) return;
  const previousScroll = els.hand.scrollLeft;
  renderRound();
  renderBoss();
  renderCats();
  renderControls();
  renderHand(options, previousScroll);
  renderLog();
  announceNewLogs();
}

/* -------------------------------------------------------------------------- */
/* 玩家操作                                                                   */
/* -------------------------------------------------------------------------- */

function resolveCardPlay(uid, targetCatId) {
  const result = playCard(state, uid, targetCatId);
  if (!result.ok) {
    showToast(result.error, 'error');
    return;
  }
  ui.selectedUid = null;
  if (state.result) ui.busy = true;
  renderAll();
  if (state.result) {
    const runId = ui.runId;
    window.setTimeout(() => {
      if (runId === ui.runId) showResult();
    }, 550);
  }
}

function triggerCard(uid) {
  if (!state || ui.busy || state.result || state.phase !== 'player') return;
  const entry = state.cards[uid];
  const def = entry ? getCardDef(entry.defId) : null;
  if (!def) return;

  if (state.energy < def.cost) {
    showToast(`能量不足：「${def.name}」需要 ${def.cost} 点能量。`, 'error');
    return;
  }

  if (def.target === 'cat') {
    if (ui.selectedUid === uid) {
      cancelTarget();
      return;
    }
    ui.selectedUid = uid;
    renderAll();
    announce(`已选择「${def.name}」，请选择一只存活的猫作为目标。`);
    return;
  }

  ui.selectedUid = null;
  resolveCardPlay(uid, null);
}

function cancelTarget() {
  if (!ui.selectedUid) return;
  ui.selectedUid = null;
  renderAll();
  announce('已取消目标选择。');
}

function handleCatClick(catId) {
  if (!state || ui.busy || state.result || state.phase !== 'player') return;
  const def = selectedDef();
  if (!def || def.target !== 'cat') return;
  const cat = getCat(state, catId);
  if (!cat || !cat.alive) {
    showToast('请选择一只存活的猫。', 'error');
    return;
  }
  resolveCardPlay(ui.selectedUid, catId);
}

async function handleEndTurn() {
  if (!state || ui.busy || state.result || state.phase !== 'player') return;
  const runId = ui.runId;
  ui.selectedUid = null;
  ui.busy = true;
  // 进入新回合前不再展示上一回合操作留下的提示条。
  els.toast.classList.remove('is-visible');

  beginEnemyPhase(state);
  renderAll();
  await wait(180);
  if (runId !== ui.runId) return;

  const burnEvents = resolveBurn(state);
  if (burnEvents.length) {
    renderAll();
    await wait(260);
    if (runId !== ui.runId) return;
  }

  if (!state.result) {
    const bossEvents = resolveBossAction(state);
    renderAll();
    // 蓄力回合多停留一会儿，让玩家清楚看到“本回合不造成伤害”，再进入下一回合。
    await wait(bossEvents.some((event) => event.type === 'bossCharge') ? 650 : 380);
    if (runId !== ui.runId) return;
  }

  // 每回合结束：记录并显示敌我双方剩余血量（Boss 行动/燃烧结算之后）。
  logRoundEndStatus(state);
  renderAll();
  await wait(120);
  if (runId !== ui.runId) return;

  if (state.result) {
    await wait(260);
    if (runId !== ui.runId) return;
    showResult();
    return;
  }

  advanceRound(state);
  ui.busy = false;
  if (state.result) {
    // 最后一回合结束且 Boss 仍存活时，advanceRound 会直接判定超时失败。
    renderAll();
    await wait(260);
    if (runId !== ui.runId) return;
    showResult();
    return;
  }
  renderAll({ deal: true, scrollHandToEnd: true });
}

/* -------------------------------------------------------------------------- */
/* 开始 / 退出 / 结算                                                         */
/* -------------------------------------------------------------------------- */

function startGame(seed, options = {}) {
  ui.runId += 1;
  const runId = ui.runId;
  closeDialog(els.resultDialog);
  els.resultContent.innerHTML = '';
  els.toast.classList.remove('is-visible');

  const generated = newGame(seed, options);
  state = generated.state;
  els.seedNow.textContent = state.seed;
  ui.selectedUid = null;
  ui.busy = false;
  ui.lastAnnouncedLogId = 0;
  showScreen('game');
  renderAll({ deal: true, resetScroll: true });
  window.requestAnimationFrame(() => {
    if (runId !== ui.runId) return;
    els.hand.scrollLeft = 0;
    updateHandOverlap();
  });
  announce(`游戏开始。第 1 回合，机械鼠王意图：${getBossIntent(state).name}，预计伤害 ${getBossIntent(state).damage}。`);
}

function returnToStart() {
  ui.runId += 1;
  ui.busy = false;
  ui.selectedUid = null;
  closeDialog(els.resultDialog);
  state = null;
  showScreen('start');
  announce('已返回开始界面。');
}

function showResult() {
  if (!state || !state.result) return;
  ui.busy = false;
  ui.selectedUid = null;
  const summary = getSummary(state);
  const isWin = summary.isWin;
  els.resultContent.className = `result-card ${isWin ? 'result-card--win' : 'result-card--lose'}`;
  els.resultContent.innerHTML = `
    <p class="result-kicker">回合制卡牌 · 本局结算</p>
    <h2 class="result-title" id="resultTitle">${summary.headline}</h2>
    <p class="result-sub">${escapeHtml(summary.subline)}</p>
    <div class="result-stats">
      <div class="result-stat"><span>历经回合</span><strong>${summary.rounds}<small> / ${RULES.MAX_ROUNDS}</small></strong></div>
      <div class="result-stat"><span>三猫剩余血量</span><strong>${summary.totalCatHp}<small> / ${summary.maxTotalCatHp}</small></strong></div>
      <div class="result-stat"><span>造成伤害</span><strong>${summary.damageDealt}</strong></div>
      <div class="result-stat"><span>机械鼠王剩余生命</span><strong>${summary.bossHp}<small> / ${summary.bossMaxHp}</small></strong></div>
    </div>
    <div class="result-actions">
      <button type="button" class="btn btn--primary" data-result="again">再来一局</button>
      <button type="button" class="btn btn--ghost" data-result="start">返回开始界面</button>
    </div>`;
  openDialog(els.resultDialog);
  window.setTimeout(() => {
    if (els.resultDialog.open) $('[data-result="again"]', els.resultContent)?.focus({ preventScroll: true });
  }, 60);
  announce(`${summary.headline}。${summary.subline} 历经 ${summary.rounds} 回合。`);
}

/* -------------------------------------------------------------------------- */
/* 事件                                                                       */
/* -------------------------------------------------------------------------- */

function bindEvents() {
  els.btnStart.addEventListener('click', () => {
    // 不带 ?seed 时每次“开始游戏”都用全新随机种子；并列抽签也使用全新的独立随机数。
    // 带 ?seed=xxx 时固定种子，供调试、自动化测试与复现。
    const seed = URL_SEED ?? makeFreshSeed(state ? state.seed : null);
    startGame(seed, { freshTieRandom: !URL_SEED });
  });

  els.cats.addEventListener('click', (event) => {
    const row = event.target.closest('.cat-row');
    if (!row || row.disabled) return;
    handleCatClick(row.dataset.cat);
  });

  els.hand.addEventListener('click', (event) => {
    const card = event.target.closest('.card');
    if (!card) return;
    triggerCard(card.dataset.uid);
  });

  els.btnCancelTarget.addEventListener('click', cancelTarget);
  els.btnEndTurn.addEventListener('click', handleEndTurn);

  els.resultContent.addEventListener('click', (event) => {
    const button = event.target.closest('[data-result]');
    if (!button) return;
    if (button.dataset.result === 'again') {
      startGame(makeFreshSeed(state ? state.seed : URL_SEED ?? ''), { freshTieRandom: !URL_SEED });
    } else if (button.dataset.result === 'start') {
      returnToStart();
    }
  });

  els.resultDialog.addEventListener('cancel', (event) => event.preventDefault());

  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (ui.selectedUid) {
      event.preventDefault();
      cancelTarget();
    }
  });

  window.addEventListener('resize', () => {
    window.clearTimeout(ui.resizeTimer);
    ui.resizeTimer = window.setTimeout(updateHandOverlap, 80);
  });
}

function init() {
  bindEvents();
  showScreen('start');
  try {
    Object.defineProperty(window, '__CAT_TRIAL__', {
      value: Object.freeze({
        version: '2.0.0',
        getState: () => (state ? JSON.parse(JSON.stringify(state)) : null),
        getScreen: () => ui.screen,
      }),
      configurable: true,
    });
  } catch {
    /* 仅作本地验收钩子，失败不影响游戏 */
  }
}

init();


})();
