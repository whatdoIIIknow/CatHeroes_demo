/**
 * 自动对局模拟器（猫咪英雄demo）
 *
 *   node tools/simulate.mjs 20 --policy casual        # 20 局常规策略
 *   node tools/simulate.mjs --seed 20261221 --verbose
 *   node tools/simulate.mjs 200 --policy search       # 搜索策略上限
 *
 * 两种策略：
 * - casual：固定规则逐张出牌，不做牌序搜索，模拟普通玩家；
 * - search：枚举当前回合所有出牌顺序，评估“结束回合后”的局面，代表认真算牌序的上限。
 */
import {
  RULES,
  CARD_DEFS,
  CAT_DEFS,
  BOSS_DEF,
  newGame,
  playCard,
  endTurn,
  getBossIntent,
  getIntentTarget,
  getCardDef,
  previewCardDamage,
  handCards,
  livingCats,
  totalCatHp,
} from '../src/game.js';

const clone = (state) => structuredClone(state);

function evaluate(state) {
  if (state.result === 'win') return 1_000_000 - state.round * 1000;
  if (state.result === 'lose') return -1_000_000 + (state.boss.maxHp - state.boss.hp);
  const live = livingCats(state);
  const effectiveHp = live.reduce((sum, cat) => sum + cat.hp + Math.min(cat.shield, RULES.SHIELD_CAP) * 0.45, 0);
  let score = (state.boss.maxHp - state.boss.hp) + effectiveHp * 1.35;
  score += live.length * 240;
  for (const cat of live) {
    if (cat.hp < cat.maxHp * 0.25) score -= 25;
  }
  score += state.energy * 4;
  if (state.boss.burnTurns > 0) score += 4;
  return score;
}

function expandActions(state) {
  const actions = [];
  const seen = new Set();
  for (const uid of state.hand) {
    if (seen.has(uid)) continue;
    seen.add(uid);
    const def = getCardDef(state.cards[uid].defId);
    if (!def || state.energy < def.cost) continue;
    if (def.target === 'cat') {
      for (const cat of livingCats(state)) actions.push({ uid, target: cat.id });
    } else {
      actions.push({ uid, target: null });
    }
  }
  return actions;
}

/** 搜索策略：枚举本回合牌序并选择结束回合后评估最高的一条路径。 */
export function chooseSearchTurnActions(rootState, options = {}) {
  const beamWidth = options.beamWidth ?? 28;
  const maxDepth = options.maxDepth ?? 3;

  let beam = [{ state: clone(rootState), actions: [] }];
  let best = null;
  let bestScore = -Infinity;
  {
    const ended = clone(rootState);
    endTurn(ended);
    best = { state: ended, actions: [] };
    bestScore = evaluate(ended);
  }

  for (let depth = 0; depth < maxDepth && beam.length; depth += 1) {
    const next = [];
    for (const node of beam) {
      if (node.state.result) continue;

      const ended = clone(node.state);
      endTurn(ended);
      const endedScore = evaluate(ended);
      if (endedScore > bestScore) {
        bestScore = endedScore;
        best = { state: ended, actions: node.actions };
      }

      for (const action of expandActions(node.state)) {
        const child = clone(node.state);
        const result = playCard(child, action.uid, action.target);
        if (!result.ok) continue;
        const entry = { state: child, actions: node.actions.concat([{ ...action, defId: result.def.id }]) };
        if (child.result) {
          const score = evaluate(child);
          if (score > bestScore) {
            bestScore = score;
            best = { state: child, actions: entry.actions };
          }
        } else {
          next.push(entry);
        }
      }
    }

    next.sort((a, b) => evaluate(b.state) - evaluate(a.state));
    const unique = [];
    const seen = new Set();
    for (const node of next) {
      const key = `${node.state.energy}|${node.state.hand.slice().sort().join(',')}|${node.state.boss.hp}|${node.state.cats.map((cat) => `${cat.hp}:${cat.shield}:${cat.alive ? 1 : 0}`).join('/')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(node);
      if (unique.length >= beamWidth) break;
    }
    beam = unique;
  }
  return best;
}

/** 常规策略：固定优先级逐张出牌，不做牌序搜索。 */
export function chooseCasualTurnActions(rootState) {
  const state = clone(rootState);
  const actions = [];

  const uniquePlayableDefs = () => {
    const defs = handCards(state)
      .filter((card) => card.def.cost <= state.energy)
      .map((card) => card.def);
    return [...new Map(defs.map((def) => [def.id, def])).values()];
  };

  const act = (defId, target = null) => {
    const uid = state.hand.find((id) => state.cards[id].defId === defId);
    if (!uid) return false;
    const res = playCard(state, uid, target);
    if (!res.ok) return false;
    actions.push({ uid, target, defId });
    return true;
  };

  for (let guard = 0; guard < 12 && !state.result && state.phase === 'player'; guard += 1) {
    const defs = uniquePlayableDefs();
    if (!defs.length) break;
    const intent = getBossIntent(state);

    // 1) 能斩杀就斩杀（优先低费）
    const lethal = defs
      .filter((def) => def.kind === 'damage')
      .map((def) => ({ def, preview: previewCardDamage(state, def.id) }))
      .filter(({ preview }) => preview.minTotal >= state.boss.hp)
      .sort((a, b) => a.def.cost - b.def.cost)[0];
    if (lethal && act(lethal.def.id)) continue;

    // 2) 当前即将被击倒的猫：先尝试治疗（自动选最低血），再给它护盾
    if (intent.type !== 'charge') {
      const target = getIntentTarget(state);
      if (target) {
        const reduction = target.id === 'orange' && !target.hitThisRound ? RULES.GUARDIAN_REDUCTION : 0;
        const incoming = Math.max(0, intent.damage - reduction);
        const effectiveHp = target.hp + target.shield;
        if (effectiveHp <= incoming) {
          const healDef = defs.find((def) => def.kind === 'heal');
          if (healDef && act(healDef.id)) continue;
          const shieldDef = defs
            .filter((def) => def.kind === 'shield')
            .sort((a, b) => b.shield - a.shield)[0];
          if (shieldDef && target.alive && act(shieldDef.id, target.id)) continue;
        }
      }
    }

    // 3) 蓄力回合顺手治疗重伤单位
    if (intent.type === 'charge') {
      const healDef = defs.find((def) => def.kind === 'heal');
      const injured = livingCats(state).some((cat) => cat.hp < cat.maxHp * 0.55);
      if (healDef && injured && act(healDef.id)) continue;
    }

    // 4) 先打抽牌伤害（风刃）
    const drawDef = defs.find((def) => def.kind === 'damage' && def.draw > 0);
    if (drawDef && act(drawDef.id)) continue;

    // 5) 伤害牌按“预览伤害 / 费用”贪心选择
    const damage = defs
      .filter((def) => def.kind === 'damage')
      .map((def) => ({ def, ratio: previewCardDamage(state, def.id).expectedTotal / def.cost }))
      .sort((a, b) => b.ratio - a.ratio);
    if (damage.length) {
      act(damage[0].def.id);
      continue;
    }

    // 6) 有余力就治疗最残的猫
    const healDef = defs.find((def) => def.kind === 'heal');
    if (healDef && livingCats(state).some((cat) => cat.hp < cat.maxHp) && act(healDef.id)) continue;

    // 7) 还有费用就补盾给下一次攻击的预计目标；没有攻击意图时给护盾最低的存活猫
    const shieldDef = defs.find((def) => def.kind === 'shield');
    const guardTarget = getIntentTarget(state) ?? livingCats(state)[0];
    if (shieldDef && guardTarget && guardTarget.shield < RULES.SHIELD_CAP && act(shieldDef.id, guardTarget.id)) continue;
    break;
  }

  return { actions, state };
}

export function playGame(seed, options = {}) {
  const { state } = newGame(seed);
  const usedCards = new Map();
  const turns = [];
  let safety = 0;

  while (!state.result && safety < 30) {
    safety += 1;
    if (state.phase !== 'player') throw new Error('模拟器期待玩家阶段');
    const before = clone(state);
    const plan = options.policy === 'search'
      ? chooseSearchTurnActions(state, options)
      : chooseCasualTurnActions(state);

    for (const action of plan.actions) {
      const res = playCard(state, action.uid, action.target);
      if (!res.ok) throw new Error(`模拟动作失败: ${res.error}`);
      usedCards.set(res.def.id, (usedCards.get(res.def.id) ?? 0) + 1);
    }

    turns.push({
      round: before.round,
      intent: getBossIntent(before).name,
      energyBefore: before.energy,
      bossHpBefore: before.boss.hp,
      actions: plan.actions.map((action) => ({
        card: CARD_DEFS[action.defId].name,
        target: action.target,
      })),
      resultAfterCards: state.result,
    });

    if (!state.result) endTurn(state);
  }

  if (!state.result) throw new Error('模拟超过安全步数仍未结束');
  return {
    seed: String(seed),
    result: state.result,
    reason: state.resultReason,
    rounds: state.round,
    bossHp: state.boss.hp,
    totalCatHp: totalCatHp(state),
    stats: state.stats,
    usedCards: Object.fromEntries(usedCards),
    turns,
    state,
  };
}

function parseArgs(argv) {
  const opts = { games: 200, verbose: false, seed: null, beamWidth: 28, policy: 'casual' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--verbose' || arg === '-v') opts.verbose = true;
    else if (arg === '--seed') { opts.seed = argv[i + 1]; i += 1; }
    else if (arg === '--beam') { opts.beamWidth = Number(argv[i + 1]); i += 1; }
    else if (arg === '--policy') { opts.policy = argv[i + 1]; i += 1; }
    else if (!Number.isNaN(Number(arg))) opts.games = Number(arg);
  }
  return opts;
}

function formatActionList(actions) {
  if (!actions.length) return '（不出牌，直接结束回合）';
  return actions
    .map((action) => {
      const target = action.target
        ? `→${CAT_DEFS.find((cat) => cat.id === action.target)?.name ?? action.target}`
        : '';
      return `${action.card}${target}`;
    })
    .join(' → ');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.seed !== null) {
    const game = playGame(opts.seed, { policy: opts.policy, beamWidth: opts.beamWidth });
    console.log(`种子 ${game.seed}：${game.result === 'win' ? '胜利' : '失败'}（${game.reason}），第 ${game.rounds} 回合，Boss 剩余 ${game.bossHp}/${BOSS_DEF.maxHp}，三猫总血量 ${game.totalCatHp}/${CAT_DEFS.reduce((sum, cat) => sum + cat.maxHp, 0)}`);
    if (opts.verbose) {
      for (const turn of game.turns) {
        console.log(`  T${turn.round} [${turn.intent}] Boss HP ${turn.bossHpBefore}`);
        console.log(`    ${formatActionList(turn.actions)}`);
      }
      console.log(`  猫：${game.state.cats.map((cat) => `${CAT_DEFS.find((def) => def.id === cat.id).name} ${cat.hp}/${cat.maxHp}${cat.alive ? '' : '（倒下）'}`).join('，')}`);
    }
    return;
  }

  const started = Date.now();
  const outcomes = [];
  for (let seed = 1; seed <= opts.games; seed += 1) {
    outcomes.push(playGame(seed, { policy: opts.policy, beamWidth: opts.beamWidth }));
  }
  const wins = outcomes.filter((game) => game.result === 'win');
  const winRate = wins.length / outcomes.length;
  const avgRounds = outcomes.reduce((sum, game) => sum + game.rounds, 0) / outcomes.length;
  const avgCatHp = outcomes.reduce((sum, game) => sum + game.totalCatHp, 0) / outcomes.length;
  const losses = outcomes.filter((game) => game.result !== 'win');
  const avgLossBossHp = losses.length ? losses.reduce((sum, game) => sum + game.bossHp, 0) / losses.length : 0;
  const counts = new Map();
  for (const game of outcomes) {
    for (const [id, count] of Object.entries(game.usedCards)) counts.set(id, (counts.get(id) ?? 0) + count);
  }
  const topCards = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const reasons = {};
  for (const game of outcomes) reasons[game.reason] = (reasons[game.reason] ?? 0) + 1;

  console.log(`自动对局：${outcomes.length} 局（种子 1..${opts.games}，策略=${opts.policy}，beam=${opts.beamWidth}）`);
  console.log(`胜率：${(winRate * 100).toFixed(1)}%（${wins.length} 胜 / ${outcomes.length - wins.length} 负）`);
  console.log(`平均回合：${avgRounds.toFixed(2)}`);
  console.log(`平均剩余猫血：${avgCatHp.toFixed(1)}/${CAT_DEFS.reduce((sum, cat) => sum + cat.maxHp, 0)}；失败局平均 Boss 剩余：${avgLossBossHp.toFixed(1)}`);
  console.log('结局分布：', reasons);
  console.log('最常用卡牌：', topCards.slice(0, 8).map(([id, n]) => `${CARD_DEFS[id].name}×${n}`).join('，'));
  console.log(`平均每局：造成伤害 ${(outcomes.reduce((sum, game) => sum + game.stats.damageDealt, 0) / outcomes.length).toFixed(1)}，承受伤害 ${(outcomes.reduce((sum, game) => sum + game.stats.damageTaken, 0) / outcomes.length).toFixed(1)}，治疗 ${(outcomes.reduce((sum, game) => sum + game.stats.healingDone, 0) / outcomes.length).toFixed(1)}`);
  console.log(`耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);

  if (opts.verbose) console.log('\n胜负序列：', outcomes.map((game) => (game.result === 'win' ? 'W' : 'L')).join(''));
}

import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
