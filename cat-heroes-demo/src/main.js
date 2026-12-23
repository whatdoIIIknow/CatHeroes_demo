/* 猫咪英雄demo —— 界面与交互（原生 ES Module，无外部依赖） */

import {
  RULES,
  CARD_DEFS,
  CAT_DEFS,
  KIND_NAME,
  newGame,
  getCardDef,
  getCat,
  isBossBurning,
  isHunterActive,
  getBossIntent,
  getNextIntent,
  getIntentTarget,
  isBossTargetTied,
  previewCardDamage,
  previewHealAmount,
  playCard,
  beginEnemyPhase,
  resolveBurn,
  resolveBossAction,
  advanceRound,
  logRoundEndStatus,
  getSummary,
} from './game.js';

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
          <span class="cat-head"><span class="cat-name">${catDef.name}</span><span class="cat-role">${catDef.role}</span></span>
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
  const interactive = state.phase === 'player' && !state.result && !ui.busy;
  const classes = ['card'];
  if (selected) classes.push('is-selected');
  if (!affordable) classes.push('is-unaffordable');
  if (isDealt) classes.push('is-dealt');
  const aria = `${def.name}，费用 ${def.cost}，类型${def.typeLabel}，${KIND_NAME[def.kind]}牌。${def.description} 当前预览：${info.text}。${affordable ? '' : '能量不足。'}${selected ? '已选中，请选择一个目标。' : ''}`;
  return `
    <button type="button" class="${classes.join(' ')}" data-uid="${uid}" data-def="${def.id}" data-element="${def.element}" data-kind="${def.kind}" style="--i:${index}" aria-label="${escapeHtml(aria)}" ${def.target === 'cat' ? `aria-pressed="${selected}"` : ''} ${interactive && !affordable ? 'aria-disabled="true"' : ''} ${interactive ? '' : 'disabled'}>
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
