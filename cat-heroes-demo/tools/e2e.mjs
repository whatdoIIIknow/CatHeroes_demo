/**
 * 端到端验收（本地无头 Edge + CDP）
 *
 * 前置：
 *   1. node tools/serve.mjs
 *   2. msedge --headless=new --remote-debugging-port=9222 ... （独立测试 profile）
 *   3. node tools/e2e.mjs
 *
 * 覆盖：开始界面（仅“开始游戏”）；桌面布局与我方栏收窄；固定生命值选目标；
 *       并列随机锁定并显示在预告；T2 蓄力绝不造成伤害；重击 58/普攻 26；
 *       治愈呼噜按固定生命值自动选最低；默认种子真实点击整局胜利；再来一局；手机触控。
 */
import assert from 'node:assert/strict';
import { CDP } from './cdp.mjs';
import { chooseCasualTurnActions } from './simulate.mjs';

const BASE = 'http://127.0.0.1:4173';
const SEED = '20261221';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`• ${message}`);

const stateOf = (client) => client.evaluate('window.__CAT_TRIAL__.getState()');
const screenOf = (client) => client.evaluate('window.__CAT_TRIAL__.getScreen()');

async function waitState(client, expression, timeout = 12000) {
  await client.waitForFunction(`(() => { const s = window.__CAT_TRIAL__.getState(); return Boolean(s) && (${expression}); })()`, timeout);
  return stateOf(client);
}

async function waitDialog(client, selector, open = true, timeout = 8000) {
  await client.waitForFunction(`document.querySelector(${JSON.stringify(selector)})?.open === ${String(open)}`, timeout);
}

async function openAt(client, url, { mobile = false } = {}) {
  await client.goto(url, { waitForSelector: '#startScreen:not([hidden])' });
  if (mobile) await client.tap('#btnStart');
  else await client.click('#btnStart');
  await client.waitFor('#gameScreen:not([hidden]) #hand .card');
  await client.sleep(180);
}

function uidForDef(state, defId) {
  const uid = state.hand.find((id) => state.cards[id].defId === defId);
  assert.ok(uid, `手牌中应有 ${defId}`);
  return uid;
}

async function playUiAction(client, uid, targetCatId = null) {
  const before = await stateOf(client);
  assert.ok(before.hand.includes(uid), `卡牌 ${uid} 应在手牌中`);
  const card = `#hand .card[data-uid="${uid}"]`;
  const cardInfo = await client.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(card)}); if (!el) return null; return { disabled: el.disabled, ariaDisabled: el.getAttribute('aria-disabled') }; })()`);
  assert.ok(cardInfo && !cardInfo.disabled, `卡牌按钮应可用：${JSON.stringify(cardInfo)}`);
  if (cardInfo.ariaDisabled === 'true') throw new Error(`模拟计划要打的牌能量不足：${JSON.stringify(cardInfo)}`);
  await client.click(card);
  await sleep(70);
  if (targetCatId) {
    assert.equal(
      await client.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"),
      before.cats.filter((cat) => cat.alive).length,
      '可选目标数应等于存活的猫数量',
    );
    await client.click(`.cat-row[data-cat="${targetCatId}"]`);
    await sleep(70);
  }
  await client.waitForFunction(`(() => { const s = window.__CAT_TRIAL__.getState(); return s.stats.cardsPlayed > ${before.stats.cardsPlayed} || Boolean(s.result); })()`, 6000);
  return stateOf(client);
}

async function getLayout(client) {
  return client.evaluate(`(() => {
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    return {
      innerWidth, innerHeight, docSW: document.documentElement.scrollWidth, docSH: document.documentElement.scrollHeight,
      topbar: rect('.topbar'), round: rect('.round-display'), party: rect('.party-panel'), boss: rect('.boss-panel'), right: rect('.right-column'),
      log: rect('.log-panel'), element: rect('.element-panel'), action: rect('.action-bar'), hand: rect('#hand'), endTurn: rect('#btnEndTurn'),
      images: document.querySelectorAll('img').length + document.querySelectorAll('#cats svg, #bossPanel svg, #hand svg').length,
      bodyText: document.body.innerText,
      actionPosition: getComputedStyle(document.querySelector('.action-bar')).position,
      actionFixedBottomOK: Math.abs(document.querySelector('.action-bar').getBoundingClientRect().bottom - innerHeight) <= 2,
      logAboveElement: rect('.log-panel').bottom <= rect('.element-panel').y + 1 && document.querySelector('.log-panel').nextElementSibling?.classList.contains('element-panel'),
    };
  })()`);
}

/* -------------------------------------------------------------------------- */
/* 1. 桌面：开始界面 → 布局 → 固定生命值目标 / 并列随机 / 30秒循环检查        */
/* -------------------------------------------------------------------------- */

async function testDesktopFlow() {
  log('桌面：开始界面（无退出按钮）、布局与队伍收窄、固定生命值目标、并列随机预告、T2 蓄力无伤');
  const c = new CDP();
  try {
    await c.openPage();
    await c.setViewport(1280, 720, { mobile: false });
    await c.goto(`${BASE}/?seed=${SEED}`, { waitForSelector: '#startScreen:not([hidden])' });

    assert.equal(await screenOf(c), 'start');
    assert.equal(await stateOf(c), null);
    const startInfo = await c.evaluate(`(() => ({ title: document.querySelector('#startTitle').textContent, buttons: [...document.querySelectorAll('#startScreen button')].map((b) => b.textContent.trim()), text: document.body.innerText, docSW: document.documentElement.scrollWidth, innerWidth, images: document.querySelectorAll('img').length, hasExit: Boolean(document.querySelector('#btnExit')) }))()`);
    assert.equal(startInfo.title, '猫咪英雄demo');
    assert.deepEqual(startInfo.buttons, ['开始游戏'], '开始界面只保留“开始游戏”');
    assert.equal(startInfo.hasExit, false, '退出游戏按钮应已删除');
    assert.ok(!startInfo.text.includes('退出游戏'));
    assert.ok(!startInfo.text.includes('试炼手册'));
    assert.ok(!startInfo.text.includes('原创单机 H5'));
    assert.equal(startInfo.images, 0);
    assert.ok(startInfo.docSW <= 1280);
    await c.screenshot('tools/shots/start-desktop.png');
    log('开始界面：仅保留“开始游戏”按钮（退出游戏按钮已删除）');

    await c.click('#btnStart');
    await c.waitFor('#gameScreen:not([hidden]) #hand .card');
    await c.sleep(250);
    let s = await stateOf(c);
    assert.equal(await screenOf(c), 'game');
    assert.equal(s.seed, SEED, '带 ?seed= 时应使用明确指定的种子');
    assert.equal(s.freshTieRandom, false, '带 ?seed= 时并列抽签走可复现的种子序列');
    assert.equal(s.round, 1);
    assert.equal(s.energy, 3);
    assert.equal(s.hand.length, 5);
    assert.equal(s.deck.length, 7);
    assert.equal(s.discard.length, 0);
    assert.equal(s.boss.hp, 320);
    assert.equal(s.boss.maxHp, 320);
    assert.deepEqual(s.cats.map((cat) => cat.hp), [80, 60, 60]);
    // 初始 T1：固定生命值最高的猫唯一是橘猫战士 80 > 60
    assert.equal(s.boss.targetId, 'orange');
    assert.equal(s.boss.targetTied, false);

    const layout = await getLayout(c);
    assert.equal(layout.docSW, 1280);
    assert.equal(layout.docSH, 720, '桌面 1280×720 不应出现纵向滚动');
    assert.equal(layout.images, 0, '不应渲染猫/Boss/卡牌图像或 SVG');
    assert.equal(layout.topbar.y, 0);
    assert.ok(layout.round.y >= 0 && layout.round.bottom <= layout.topbar.bottom + 1);
    assert.ok(Math.abs(layout.round.x + layout.round.w / 2 - 640) <= 2);
    assert.ok(layout.party.right <= layout.boss.x, '我方队伍应在 Boss 左侧');
    assert.ok(layout.boss.right <= layout.right.x, '战斗日志/元素提示应在 Boss 右侧');
    assert.equal(layout.logAboveElement, true);
    assert.ok(layout.action.y >= Math.max(layout.party.bottom, layout.boss.bottom, layout.right.bottom) - 1);
    assert.ok(layout.action.bottom <= 720 && layout.endTurn.bottom <= 720 && layout.hand.bottom <= layout.action.bottom + 1);
    assert.ok(layout.party.w < layout.boss.w, `我方队伍栏应明显窄于 Boss 栏（${layout.party.w} vs ${layout.boss.w}）`);
    assert.ok(layout.party.w <= 345, `1280 视口下我方队伍栏应收窄到约 332px，当前 ${layout.party.w}px`);
    assert.ok(!layout.bodyText.includes('试炼手册'));
    assert.ok(!layout.bodyText.includes('原创单机 H5'));
    assert.ok(!layout.bodyText.includes('无需登录'));
    assert.ok(!layout.bodyText.includes('退出游戏'));
    assert.ok(layout.bodyText.includes('连击') || layout.bodyText.includes('护盾牌'), '连击已是本版正式机制');

    const textNow = await c.evaluate(`(() => ({
      round: document.querySelector('.round-display').innerText.replace(/\\s+/g, ' '),
      seed: document.querySelector('#seedNow').textContent,
      boss: document.querySelector('#bossName').textContent,
      intent: document.querySelector('#intentName').textContent,
      damage: document.querySelector('#intentDamage').textContent,
      target: document.querySelector('#intentTarget').textContent,
      desc: document.querySelector('#intentDesc').textContent,
      next: document.querySelector('#nextIntent').textContent,
      cats: [...document.querySelectorAll('.cat-name')].map((el) => el.textContent),
      roles: [...document.querySelectorAll('.cat-role')].map((el) => el.textContent),
      elements: document.querySelector('.element-panel').innerText.replace(/\\s+/g, ' '),
      log: document.querySelector('#log').innerText,
      cardCount: document.querySelectorAll('#hand .card').length,
      cards: [...document.querySelectorAll('#hand .card')].map((el) => ({ cost: el.querySelector('.card-cost').textContent, name: el.querySelector('.card-name').textContent, type: el.querySelector('.card-type').textContent, kind: el.querySelector('.card-kind').textContent, preview: el.querySelector('.card-preview').textContent }))
    }))()`);
    assert.equal(textNow.round, '回合 1 / 10');
    assert.equal(textNow.seed, SEED, '右上角应显示当前对局种子号');
    assert.equal(textNow.boss, '机械鼠王');
    assert.equal(textNow.intent, '普攻');
    assert.equal(textNow.damage, '26');
    assert.equal(textNow.target, '目标：橘猫战士', '固定生命值最高时预告应显示橘猫战士');
    assert.ok(textNow.desc.includes('固定生命值最高'));
    assert.equal(textNow.next, '蓄力');
    assert.deepEqual(textNow.cats, ['橘猫战士', '黑猫刺客', '白猫祭司']);
    assert.deepEqual(textNow.roles, ['坦克', '输出', '治疗辅助']);
    assert.ok(textNow.elements.includes('火') && textNow.elements.includes('风') && textNow.elements.includes('×1.5') && textNow.elements.includes('×0.75') && textNow.elements.includes('Boss 为风元素'));
    assert.ok(textNow.log.includes('游戏开始') && textNow.log.includes('起手抽取 5 张'));
    assert.ok(textNow.log.includes('机械鼠王本回合意图：普攻 26，目标：橘猫战士'));
    assert.equal(textNow.cardCount, 5);
    assert.ok(textNow.cards.every((card) => card.kind && card.type && card.name && Number(card.cost) >= 1));
    assert.equal(textNow.cards.find((card) => card.name === '喵神降临').preview, '对风 43–47', '卡面应显示随机伤害区间');
    await c.screenshot('tools/shots/game-desktop.png');
    log(`布局与收窄：1280×720 我方队伍宽 ${layout.party.w}px，Boss 栏 ${layout.boss.w}px，右侧 ${layout.right.w}px`);

    assert.deepEqual(s.hand.map((uid) => s.cards[uid].defId), ['heal_purr', 'cat_god', 'water_veil', 'heal_purr', 'iron_tail']);

    // 目标牌：选中 → 再点同一张取消 → 再选 → Esc 取消 → 再选 → 取消按钮取消 → 再选 → 选黑猫刺客
    const wv = uidForDef(s, 'water_veil');
    await c.click(`#hand .card[data-uid="${wv}"]`);
    await sleep(70);
    assert.equal(await c.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 3);
    assert.equal(await c.evaluate("document.querySelector('#btnCancelTarget').hidden"), false);
    await c.screenshot('tools/shots/targeting-desktop.png');
    await c.click(`#hand .card[data-uid="${wv}"]`);
    await sleep(60);
    assert.equal(await c.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 0);
    await c.click(`#hand .card[data-uid="${wv}"]`);
    await sleep(60);
    await c.pressKey('Escape', { code: 'Escape', keyCode: 27 });
    await sleep(80);
    assert.equal(await c.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 0);
    await c.click(`#hand .card[data-uid="${wv}"]`);
    await sleep(60);
    await c.click('#btnCancelTarget');
    await sleep(60);
    assert.equal(await c.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 0);

    await c.click(`#hand .card[data-uid="${wv}"]`);
    await sleep(60);
    await c.click('.cat-row[data-cat="black"]');
    s = await waitState(c, 's.energy === 2 && s.cats.find((cat) => cat.id === "black").shield === 10');
    assert.ok((await c.evaluate("document.querySelector('.cat-row[data-cat=\"black\"]').innerText")).includes('护盾 10'));
    assert.ok((await c.evaluate("document.querySelector('#log').innerText")).includes('「水幕」为黑猫刺客添加 10 点护盾'));

    // 铁尾防御 → 橘猫战士
    const it = uidForDef(s, 'iron_tail');
    await c.click(`#hand .card[data-uid="${it}"]`);
    await sleep(60);
    await c.click('.cat-row[data-cat="orange"]');
    s = await waitState(c, 's.energy === 1 && s.cats.find((cat) => cat.id === "orange").shield === 12');
    assert.ok((await c.evaluate("document.querySelector('#log').innerText")).includes('「铁尾防御」为橘猫战士添加 12 点护盾'));

    // 治愈呼噜：直接打出，自动选择固定生命值最低的猫。
    // 三猫此时仍为 80/60/60，最低固定值是黑猫刺客/白猫祭司并列 60，按固定顺序选黑猫刺客（满血 → 恢复 0）
    const hp = uidForDef(s, 'heal_purr');
    await c.click(`#hand .card[data-uid="${hp}"]`);
    s = await waitState(c, 's.energy === 0 && s.stats.cardsPlayed === 3');
    assert.equal(await c.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 0, '治疗牌不应进入选目标状态');
    assert.ok(s.log.some((line) => line.text.includes('黑猫刺客的生命已满')));

    // 能量不足：3 费喵神降临在 0 能量时只提示、不改变状态
    const cg = uidForDef(s, 'cat_god');
    await c.click(`#hand .card[data-uid="${cg}"]`);
    await sleep(120);
    const afterFail = await stateOf(c);
    assert.equal(afterFail.energy, 0);
    assert.equal(afterFail.stats.cardsPlayed, 3);
    const toast = await c.evaluate("({ text: document.querySelector('#toast').textContent, visible: document.querySelector('#toast').classList.contains('is-visible') })");
    assert.equal(toast.visible, true);
    assert.ok(toast.text.includes('能量不足'));

    // 结束 T1：橙猫 80, 黑猫60, 白猫60 → 普攻固定最高为橘猫战士；26-2=24，12盾吸收12，生命 -12 → 68
    await c.click('#btnEndTurn');
    s = await waitState(c, "s.round === 2 && s.phase === 'player' && !s.result", 12000);
    const orange1 = s.cats.find((cat) => cat.id === 'orange');
    const black1 = s.cats.find((cat) => cat.id === 'black');
    assert.equal(orange1.hp, 68);
    assert.equal(orange1.shield, 0);
    assert.equal(black1.hp, 60);
    assert.equal(black1.shield, 10);
    assert.equal(s.energy, 3);
    assert.equal(s.hand.length, 4);
    assert.equal(s.round, 2);
    assert.equal(s.boss.targetId, null, '蓄力回合没有攻击目标');
    const logT1 = await c.evaluate("document.querySelector('#log').innerText");
    assert.ok(logT1.includes('玩家结束回合。'));
    assert.ok(logT1.includes('机械鼠王发动普攻'));
    assert.ok(logT1.includes('铁壁减伤 2'));
    assert.ok(logT1.includes('护盾吸收 12'));
    assert.ok(logT1.includes('生命 -12（68/80）'));
    const statusDom1 = await c.evaluate("[...document.querySelectorAll('#log .log-entry[data-tone=\"status\"]')].map((el) => el.innerText.replace(/\\s+/g, ' '))");
    assert.equal(statusDom1.length, 1, '结束第 1 回合后日志应出现一条敌我双方血量状态');
    assert.ok(statusDom1[0].includes('回合结束状态'));
    assert.ok(statusDom1[0].includes('敌方：机械鼠王 320/320'));
    assert.ok(statusDom1[0].includes('我方：橘猫战士 68/80｜黑猫刺客 60/60（护盾 10）｜白猫祭司 60/60'));
    const uiT2 = await c.evaluate("({ intent: document.querySelector('#intentName').textContent, dmg: document.querySelector('#intentDamage').textContent, target: document.querySelector('#intentTarget').textContent, next: document.querySelector('#nextIntent').textContent, extra: document.querySelector('#nextIntentExtra').textContent, desc: document.querySelector('#intentDesc').textContent, round: document.querySelector('#roundNow').textContent, energy: document.querySelector('#energyNow').textContent })");
    assert.equal(uiT2.intent, '蓄力');
    assert.equal(uiT2.dmg, '0');
    assert.equal(uiT2.target, '目标：本回合不攻击');
    assert.ok(uiT2.desc.includes('50%'));
    assert.equal(uiT2.next, '重击');
    assert.ok(uiT2.extra.includes('58'));
    assert.equal(uiT2.round, '2');
    assert.equal(uiT2.energy, '3');
    await sleep(450);
    await c.screenshot('tools/shots/round2-desktop.png');

    // T2：蓄力回合，结束时绝不能造成任何伤害；结束后进入 T3 重击意图，黑猫=白猫=60 并列最低 → 随机并显示
    const beforeT2 = s.cats.map((cat) => cat.hp);
    await c.click('#btnEndTurn');
    await c.waitForFunction("(() => { const st = window.__CAT_TRIAL__.getState(); return st.round === 2 && st.phase === 'enemy'; })()", 5000);
    const actingT2 = await c.evaluate("document.querySelector('#bossStatus').innerText");
    assert.ok(actingT2.includes('机械鼠王行动中：蓄力（不造成伤害）'), `敌方行动阶段应明确显示蓄力不造成伤害，实际：${actingT2}`);
    s = await waitState(c, "s.round === 3 && s.phase === 'player' && !s.result", 12000);
    assert.deepEqual(s.cats.map((cat) => cat.hp), beforeT2, 'T2 必须完全不造成伤害');
    assert.equal(s.boss.charged, true);
    assert.equal(s.energy, 3);
    assert.equal(s.round, 3);
    const round2Logs = s.log.filter((line) => line.round === 2).map((line) => line.text).join('\n');
    assert.ok(round2Logs.includes('机械鼠王本回合意图：蓄力（不造成伤害）。'));
    assert.ok(round2Logs.includes('机械鼠王蓄力，本回合不攻击'));
    assert.ok(!round2Logs.includes('发动普攻') && !round2Logs.includes('发动重击'), 'T2 日志不能有任何攻击行为');
    const statusDom2 = await c.evaluate("[...document.querySelectorAll('#log .log-entry[data-tone=\"status\"]')].map((el) => el.innerText.replace(/\\s+/g, ' '))");
    assert.equal(statusDom2.length, 2, '每回合结束各追加一条敌我血量状态');
    assert.ok(statusDom2[1].includes('敌方：机械鼠王 320/320'));
    assert.ok(statusDom2[1].includes('我方：橘猫战士 68/80｜黑猫刺客 60/60（护盾 10）｜白猫祭司 60/60'));
    const round3Target = s.boss.targetId;
    assert.ok(round3Target === 'black' || round3Target === 'white', `T3 并列最低应随机选黑/白猫，当前 ${round3Target}`);
    assert.equal(s.boss.targetTied, true);
    const round3TargetName = round3Target === 'black' ? '黑猫刺客' : '白猫祭司';
    const uiT3 = await c.evaluate("({ intent: document.querySelector('#intentName').textContent, dmg: document.querySelector('#intentDamage').textContent, target: document.querySelector('#intentTarget').textContent, desc: document.querySelector('#intentDesc').textContent, next: document.querySelector('#nextIntent').textContent, active: document.querySelector('#cycleSteps .is-active')?.textContent, status: document.querySelector('#bossStatus').innerText })");
    assert.equal(uiT3.intent, '重击');
    assert.equal(uiT3.dmg, '58');
    assert.ok(uiT3.target.includes(`目标：${round3TargetName}`) && uiT3.target.includes('并列，随机选中'), `并列目标应在预告中显示名字与随机标注，实际：${uiT3.target}`);
    assert.ok(uiT3.desc.includes('固定生命值最低'));
    assert.equal(uiT3.next, '普攻');
    assert.equal(uiT3.active, '重击');
    assert.ok(uiT3.status.includes('蓄力完成') && uiT3.status.includes('58'));
    assert.ok(s.log.some((line) => line.round === 3 && line.text.includes('随机选中') && line.text.includes(round3TargetName)));
    await sleep(450);
    await c.screenshot('tools/shots/round3-desktop.png');
    log(`T2 蓄力验证通过：三猫血量保持 ${beforeT2.join('/')} 且日志无攻击；T3 重击目标在并列中随机锁定为 ${round3TargetName}，并已显示在预告`);

    // T3：重击 58 命中已预告的 round3Target；盾与掉血按规则结算
    await c.click('#btnEndTurn');
    s = await waitState(c, "s.round === 4 && s.phase === 'player' && !s.result", 12000);
    assert.equal(s.boss.charged, false);
    const orange3 = s.cats.find((cat) => cat.id === 'orange');
    const black3 = s.cats.find((cat) => cat.id === 'black');
    const white3 = s.cats.find((cat) => cat.id === 'white');
    assert.equal(orange3.hp, 68, 'T3 重击不应命中血量最低之外的橘猫战士');
    if (round3Target === 'black') {
      assert.equal(black3.hp, 12, '黑猫刺客 60 血 + 10 盾承受 58 重击 → 生命 -48');
      assert.equal(black3.shield, 0);
      assert.equal(white3.hp, 60);
    } else {
      assert.equal(white3.hp, 2, '白猫祭司 60 血无盾承受 58 重击 → 2');
      assert.equal(white3.alive, true);
      assert.equal(black3.hp, 60);
      assert.equal(black3.shield, 10);
    }
    const logT3 = await c.evaluate("document.querySelector('#log').innerText");
    assert.ok(logT3.includes(`机械鼠王发动重击，命中${round3TargetName}`));
    assert.ok(logT3.includes(round3Target === 'black' ? '护盾吸收 10，生命 -48（12/60）' : '生命 -58（2/60）'));

    // T4：普攻按固定生命值最高选择——橘猫 66 > 黑猫/白猫 ≤ 60，所以必定锁定橘猫（不是按百分比）
    assert.equal(s.boss.targetId, 'orange', 'T4 普攻应选固定生命值最高的橘猫战士 68 > 60');
    assert.equal(s.boss.targetTied, false);
    const uiT4 = await c.evaluate("({ intent: document.querySelector('#intentName').textContent, dmg: document.querySelector('#intentDamage').textContent, target: document.querySelector('#intentTarget').textContent, desc: document.querySelector('#intentDesc').textContent })");
    assert.equal(uiT4.intent, '普攻');
    assert.equal(uiT4.dmg, '26');
    assert.equal(uiT4.target, '目标：橘猫战士');
    assert.ok(!uiT4.target.includes('随机'));
    assert.ok(uiT4.desc.includes('固定生命值最高'));

    // T4 不治疗，直接结束：普攻 26 → 铁壁 -2 → 橘猫 68→44；第 4 回合的高血目标确实被普攻命中
    await c.click('#btnEndTurn');
    s = await waitState(c, "s.round === 5 && s.phase === 'player' && !s.result", 12000);
    assert.equal(s.cats.find((cat) => cat.id === 'orange').hp, 44, 'T4 普攻 26 经铁壁 -2 后应使橘猫 68→44');
    assert.equal(s.cats.find((cat) => cat.id === 'black').hp, 60);
    assert.equal(s.cats.find((cat) => cat.id === 'black').shield, 10);
    assert.equal(s.cats.find((cat) => cat.id === 'white').hp, 2);
    assert.equal(s.cats.find((cat) => cat.id === 'white').alive, true);
    assert.equal(await c.evaluate("document.querySelector('#intentName').textContent"), '蓄力');
    assert.ok((await c.evaluate("document.querySelector('#log').innerText")).includes('机械鼠王发动普攻，命中橘猫战士：26 点伤害，铁壁减伤 2'));

    // T5（蓄力回合）：治愈呼噜自动选固定生命值最低的白猫祭司（2），白猫祭司存活 → 恢复 12
    const heal5 = uidForDef(s, 'heal_purr');
    await c.click(`#hand .card[data-uid="${heal5}"]`);
    s = await waitState(c, 's.stats.cardsPlayed === 4 && s.energy === 2 && s.stats.healingDone === 12');
    assert.equal(s.cats.find((cat) => cat.id === 'white').hp, 14);
    assert.equal(s.cats.find((cat) => cat.id === 'orange').hp, 44);
    assert.ok(s.log.some((line) => line.text.includes('「治愈呼噜」为白猫祭司恢复 12 点生命') && line.text.includes('白猫祭司赐福 +2')));
    await sleep(220);
    await c.screenshot('tools/shots/round4-desktop.png');
    log('固定数值目标验证通过：T4 橘猫 68 > 其余 ≤60 时普攻锁定并命中橘猫（68→44）；T5 治愈呼噜自动治疗血量最低的白猫祭司 2→14');

    assert.deepEqual(c.errors, [], `桌面流程不应有运行时错误：${JSON.stringify(c.errors)}`);
  } finally {
    await c.close().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* 1.5 连击 UI：用含三张 1 费爪击的种子真实点击触发第 3 张 +5 高亮             */
/* -------------------------------------------------------------------------- */

async function testComboUi() {
  log('连击 UI：三张爪击同回合，第 3 张预览 16–18（随机档位 + 连击 5），日志用醒目颜色高亮');
  const c = new CDP();
  try {
    await c.openPage();
    await c.setViewport(1280, 720, { mobile: false });
    await openAt(c, `${BASE}/?seed=combo-36`);
    let s = await stateOf(c);
    assert.equal(s.round, 1);
    assert.equal(s.hand.filter((uid) => s.cards[uid].defId === 'claw').length, 3, 'combo-36 起手应有 3 张爪击');
    assert.equal(s.energy, 3);

    for (let index = 1; index <= 2; index += 1) {
      const current = await stateOf(c);
      const uid = current.hand.find((id) => current.cards[id].defId === 'claw');
      await c.click(`#hand .card[data-uid="${uid}"]`);
      await c.waitForFunction(`window.__CAT_TRIAL__.getState().stats.cardsPlayed === ${index}`, 4000);
      await sleep(80);
    }
    s = await stateOf(c);
    assert.equal(s.damageCardsThisTurn, 2);
    assert.equal(s.energy, 1);
    const beforeThird = await c.evaluate("({ preview: document.querySelector('#hand .card[data-def=\"claw\"] .card-preview').textContent, hint: document.querySelector('#handHint').textContent })");
    assert.equal(beforeThird.preview, '对风 16–18', '第 3 张爪击预览应为 11–13 的区间再加连击 5');
    assert.ok(beforeThird.hint.includes('连击就绪'), `第 3 张伤害牌前提示应显示连击就绪，实际：${beforeThird.hint}`);

    await c.click('#hand .card[data-def="claw"]');
    await c.waitForFunction('window.__CAT_TRIAL__.getState().stats.cardsPlayed === 3', 4000);
    s = await stateOf(c);
    assert.equal(s.damageCardsThisTurn, 3);
    assert.equal(s.energy, 0);
    const comboLogs = s.log.filter((line) => line.tone === 'combo');
    assert.equal(comboLogs.length, 1, '第 3 张伤害牌应产生一条 combo 色调的日志');
    assert.ok(comboLogs[0].text.includes('连击 +5') && comboLogs[0].text.includes('随机 ×'), `连击日志应写明随机倍率与 +5：${comboLogs[0].text}`);
    assert.ok(s.stats.damageDealt >= 38 && s.stats.damageDealt <= 44, `三爪击伤害应落在 38–44，实际 ${s.stats.damageDealt}`);
    assert.equal(s.log.filter((line) => line.tone === 'player' && line.text.includes('命中机械鼠王')).length, 2);
    const dom = await c.evaluate(`(() => {
      const combo = document.querySelector('#log .log-entry[data-tone="combo"]');
      const player = document.querySelector('#log .log-entry[data-tone="player"]');
      return {
        comboCount: document.querySelectorAll('#log .log-entry[data-tone="combo"]').length,
        comboText: combo?.innerText ?? '',
        comboColor: combo ? getComputedStyle(combo).color : '',
        playerColor: player ? getComputedStyle(player).color : '',
        comboWeight: combo ? Number(getComputedStyle(combo).fontWeight) : 0,
        comboBorder: combo ? getComputedStyle(combo).borderLeftWidth : '',
        hint: document.querySelector('#handHint').textContent,
      };
    })()`);
    assert.equal(dom.comboCount, 1);
    assert.ok(dom.comboText.includes('连击 +5'));
    assert.notEqual(dom.comboColor, dom.playerColor, '连击日志应有独立于普通出牌的醒目颜色');
    assert.ok(dom.comboWeight >= 700, `连击日志应加粗，实际字重 ${dom.comboWeight}`);
    assert.ok(parseFloat(dom.comboBorder) >= 3, '连击日志左边框应更醒目');
    assert.ok(dom.hint.includes('连击生效'), `连击生效后提示应更新，实际：${dom.hint}`);
    await sleep(250);
    await c.screenshot('tools/shots/combo-desktop.png');
    assert.deepEqual(c.errors, [], `连击流程不应有运行时错误：${JSON.stringify(c.errors)}`);
    log(`连击日志已高亮：${comboLogs[0].text.slice(0, 80)}……`);
  } finally {
    await c.close().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* 2. 默认种子整局真实点击胜利 + 再来一局                                     */
/* -------------------------------------------------------------------------- */

async function testFullGame() {
  log('整局：默认种子从开始界面真实点击到胜利，并验证“再来一局”');
  const g = new CDP();
  try {
    await g.openPage();
    await g.setViewport(1280, 720, { mobile: false });
    await openAt(g, `${BASE}/?seed=${SEED}`);
    let s = await stateOf(g);
    let guard = 0;
    let midShot = false;

    while (!s.result && guard < 16) {
      guard += 1;
      assert.equal(s.phase, 'player');
      assert.equal(s.energy, 3);
      const plan = chooseCasualTurnActions(s);
      for (const action of plan.actions) {
        if (s.result) break;
        s = await playUiAction(g, action.uid, action.target);
      }
      if (!s.result && s.round === 4 && !midShot) {
        await sleep(450);
        await g.screenshot('tools/shots/midgame-desktop.png');
        midShot = true;
      }
      if (!s.result) {
        const round = s.round;
        await g.click('#btnEndTurn');
        await g.waitForFunction(`(() => { const st = window.__CAT_TRIAL__.getState(); return Boolean(st.result) || (st.round > ${round} && st.phase === 'player'); })()`, 12000);
        s = await stateOf(g);
      }
      if (s.result) {
        await waitDialog(g, '#resultDialog', true, 8000);
        break;
      }
    }

    assert.ok(midShot, '应截取到中局画面');
    assert.equal(s.result, 'win', '默认种子按常规策略应获胜');
    assert.equal(s.resultReason, 'boss-defeated');
    assert.equal(s.round, 9, '默认种子在 Boss 320/26/58 + 动态重选目标下应在第 9 回合获胜');
    assert.equal(s.boss.hp, 0);
    assert.equal(s.stats.cardsPlayed > 0, true);
    assert.equal(s.log.filter((line) => line.tone === 'status').length, 8, '胜利前经历了 8 个完整结束的回合，每回合末都有敌我血量状态');
    const result = await g.evaluate(`(() => { const d = document.querySelector('#resultDialog'); return { open: d.open, title: d.querySelector('#resultTitle').textContent, text: d.innerText.replace(/\\s+/g, ' '), cls: d.querySelector('#resultContent').className, buttons: [...d.querySelectorAll('[data-result]')].map((b) => b.textContent.trim()) }; })()`);
    assert.equal(result.open, true);
    assert.equal(result.title, '游戏胜利');
    assert.ok(result.cls.includes('result-card--win'));
    assert.ok(result.text.includes('历经回合 9 / 10'));
    assert.ok(result.text.includes('机械鼠王剩余生命 0 / 320'));
    assert.ok(result.buttons.includes('再来一局') && result.buttons.includes('返回开始界面'));
    await g.screenshot('tools/shots/result-win.png');
    log(`默认种子真实对局胜利：第 ${s.round} 回合，Boss HP 0，造成伤害 ${s.stats.damageDealt}，三猫剩余血量 ${s.cats.reduce((sum, cat) => sum + cat.hp, 0)}/200`);

    await g.click('[data-result="again"]');
    await waitDialog(g, '#resultDialog', false);
    s = await waitState(g, 's.round === 1 && s.energy === 3 && s.hand.length === 5 && !s.result');
    assert.notEqual(s.seed, SEED);
    assert.equal(s.boss.hp, 320);
    assert.deepEqual(s.cats.map((cat) => cat.hp), [80, 60, 60]);
    assert.equal(await g.evaluate("document.querySelectorAll('#hand .card').length"), 5);
    assert.equal(await g.evaluate("document.querySelector('#roundNow').textContent"), '1');
    log('“再来一局”已重置回合/血量/能量/手牌并换新种子');

    assert.deepEqual(g.errors, [], `整局流程不应有运行时错误：${JSON.stringify(g.errors)}`);
  } finally {
    await g.close().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* 3. 手机 390×844：开始界面、触控出牌、固定底部操作条与下一回合              */
/* -------------------------------------------------------------------------- */

async function testMobile() {
  log('手机 390×844：开始界面（无退出按钮）、触控选护盾目标、固定底部操作条与下一回合');
  const m = new CDP();
  try {
    await m.openPage();
    await m.setViewport(390, 844, { mobile: true });
    await m.goto(`${BASE}/?seed=${SEED}`, { waitForSelector: '#startScreen:not([hidden])' });
    const startLayout = await m.evaluate("({ docSW: document.documentElement.scrollWidth, innerWidth, title: document.querySelector('#startTitle').textContent, buttons: [...document.querySelectorAll('#startScreen button')].map((b) => b.innerText.trim()), hasExit: Boolean(document.querySelector('#btnExit')), text: document.querySelector('#startScreen').innerText })");
    assert.equal(startLayout.docSW, 390);
    assert.equal(startLayout.title, '猫咪英雄demo');
    assert.deepEqual(startLayout.buttons, ['开始游戏']);
    assert.equal(startLayout.hasExit, false);
    assert.ok(!startLayout.text.includes('退出游戏'));
    await m.screenshot('tools/shots/start-mobile.png');

    await m.tap('#btnStart');
    await m.waitFor('#gameScreen:not([hidden]) #hand .card');
    await m.sleep(220);
    const info = await getLayout(m);
    assert.equal(await screenOf(m), 'game');
    assert.ok(info.docSW <= 390);
    assert.equal(info.images, 0);
    assert.equal(info.actionPosition, 'fixed');
    assert.equal(info.actionFixedBottomOK, true);
    assert.ok(info.endTurn.x >= 0 && info.endTurn.right <= 390);
    assert.equal(info.logAboveElement, true);
    assert.ok(!info.bodyText.includes('试炼手册'));
    assert.ok(!info.bodyText.includes('原创单机 H5'));
    assert.ok(!info.bodyText.includes('退出游戏'));
    assert.ok((await m.evaluate("document.querySelector('#intentTarget').textContent")).includes('橘猫战士'));
    await m.screenshot('tools/shots/mobile-initial.png');

    const handScroll = await m.evaluate("(() => { const h = document.querySelector('#hand'); h.scrollLeft = h.scrollWidth; return { sw: h.scrollWidth, cw: h.clientWidth, sl: h.scrollLeft }; })()");
    assert.ok(handScroll.sw > handScroll.cw, '手机手牌应可横向滑动');
    assert.ok(handScroll.sl > 0);
    await m.evaluate("document.querySelector('#hand').scrollLeft = 0; true");

    let s = await stateOf(m);
    const wv = uidForDef(s, 'water_veil');
    await m.tap(`#hand .card[data-uid="${wv}"]`);
    await m.sleep(120);
    assert.equal(await m.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 3);
    assert.equal(await m.evaluate("document.querySelector('#btnCancelTarget').hidden"), false);
    await m.screenshot('tools/shots/mobile-targeting.png');
    await m.evaluate("document.querySelector('.cat-row[data-cat=\"black\"]').scrollIntoView({ block: 'center' }); true");
    await m.sleep(180);
    await m.tap('.cat-row[data-cat="black"]');
    s = await waitState(m, 's.energy === 2 && s.cats.find((cat) => cat.id === "black").shield === 10');
    assert.equal(s.stats.cardsPlayed, 1);
    assert.equal(await m.evaluate("document.querySelectorAll('.cat-row.is-targetable').length"), 0);

    await m.evaluate("window.scrollTo(0, document.documentElement.scrollHeight); true");
    await m.sleep(200);
    const bottom = await m.evaluate("(() => { const a = document.querySelector('.action-bar').getBoundingClientRect(); const l = document.querySelector('.log-panel').getBoundingClientRect(); const e = document.querySelector('.element-panel').getBoundingClientRect(); return { sy: scrollY, actionBottom: Math.round(a.bottom), innerHeight, logVisible: l.top < innerHeight && l.bottom > 0, elementVisible: e.top < innerHeight && e.bottom > 0 }; })()");
    assert.ok(bottom.sy > 0);
    assert.ok(bottom.logVisible && bottom.elementVisible);
    assert.ok(Math.abs(bottom.actionBottom - 844) <= 2);
    await m.screenshot('tools/shots/mobile-bottom.png');

    s = await stateOf(m);
    const cg = uidForDef(s, 'cat_god');
    await m.tap(`#hand .card[data-uid="${cg}"]`);
    await m.sleep(120);
    assert.equal((await stateOf(m)).energy, 2);
    assert.ok((await m.evaluate("document.querySelector('#toast').textContent")).includes('能量不足'));

    await m.tap('#btnEndTurn');
    s = await waitState(m, "s.round === 2 && s.phase === 'player' && !s.result", 12000);
    assert.equal(s.energy, 3);
    const orange = s.cats.find((cat) => cat.id === 'orange');
    assert.equal(orange.hp, 56, 'T1 普攻固定最高为橘猫战士：26-2=24 → 80→56');
    assert.equal(s.cats.find((cat) => cat.id === 'black').shield, 10);
    assert.equal(await m.evaluate("document.querySelector('#roundNow').textContent"), '2');
    assert.equal(await m.evaluate("document.querySelector('#intentName').textContent"), '蓄力');
    assert.equal(await m.evaluate("document.querySelector('#intentDamage').textContent"), '0');
    await m.sleep(450);
    await m.screenshot('tools/shots/mobile-round2.png');

    assert.deepEqual(m.errors, [], `手机流程不应有运行时错误：${JSON.stringify(m.errors)}`);
  } finally {
    await m.close().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* 3.3 手牌已满时的抽牌：只抽 1 张替换最右牌；7 张时抽 2 张也替换原最右一张     */
/* -------------------------------------------------------------------------- */

async function testHandFullReplacementUi() {
  log('手牌已满抽牌：真实点击结束回合，验证只抽 1 张并替换最右牌，旧牌进弃牌堆');
  const c = new CDP();
  try {
    await c.openPage();
    await c.setViewport(1280, 720, { mobile: false });
    await openAt(c, `${BASE}/?seed=${SEED}`);
    let s = await stateOf(c);
    assert.equal(s.hand.length, 5);

    await c.click('#btnEndTurn');
    s = await waitState(c, "s.round === 2 && s.phase === 'player' && !s.result", 12000);
    assert.equal(s.hand.length, 7, '第二回合开始后手牌 5+2=7');
    assert.equal(s.stats.cardsReplaced, 0);
    const deckR2 = s.deck.slice();

    await c.click('#btnEndTurn');
    s = await waitState(c, "s.round === 3 && s.phase === 'player' && !s.result", 12000);
    assert.equal(s.hand.length, 8, '7 张起手加抽 2 张后手牌 8');
    assert.equal(s.stats.cardsReplaced, 1, '7 张时抽 2 张替换原最右一张');
    assert.equal(s.hand.at(-2), deckR2.at(-1));
    assert.equal(s.hand.at(-1), deckR2.at(-2));
    assert.equal(s.stats.cardsBurned, 0, '不能再把新抽到的牌直接爆掉');
    assert.ok(s.log.some((line) => line.text.includes('手牌上限（8）') && line.text.includes('替换原最右边的')));

    const oldRightmost = s.hand.at(-1);
    const rightmostUid = oldRightmost;
    const topCard = s.deck.at(-1);
    const deckBefore = s.deck.length;
    const drawnBefore = s.stats.cardsDrawn;
    const replacedBefore = s.stats.cardsReplaced;
    await c.click('#btnEndTurn');
    s = await waitState(c, "s.round === 4 && s.phase === 'player' && !s.result", 12000);
    assert.equal(s.hand.length, 8);
    assert.equal(s.hand.at(-1), topCard, '满手牌时只抽 1 张，放到最右');
    assert.equal(s.hand.includes(rightmostUid), false, '原最右牌被替换出手牌');
    assert.equal(s.discard.includes(rightmostUid), true, '原最右牌进入弃牌堆');
    assert.equal(s.deck.length, deckBefore - 1, '满手牌只消耗 1 张牌库');
    assert.equal(s.stats.cardsDrawn, drawnBefore + 1);
    assert.equal(s.stats.cardsReplaced, replacedBefore + 1);
    assert.equal(s.stats.cardsBurned, 0);
    const round4Logs = s.log.filter((line) => line.round === 4).map((line) => line.text).join('\n');
    assert.ok(round4Logs.includes('手牌已满：只抽 1 张并替换最右牌'));
    assert.ok(round4Logs.includes('手牌上限（8）：用新抽到的') && round4Logs.includes('替换原最右边的') && round4Logs.includes('被替换的牌进入弃牌堆'));
    assert.ok(!round4Logs.includes('刚抽到的'));
    const dom = await c.evaluate("(() => ({ cardCount: document.querySelectorAll('#hand .card').length, lastUid: document.querySelector('#hand .card:last-child')?.dataset.uid, handCount: document.querySelector('#handCount').textContent, log: document.querySelector('#log').innerText }))()");
    assert.equal(dom.cardCount, 8);
    assert.equal(dom.lastUid, topCard);
    assert.equal(dom.handCount, '8');
    assert.ok(dom.log.includes('手牌已满：只抽 1 张并替换最右牌'));
    await sleep(450);
    await c.screenshot('tools/shots/hand-full-desktop.png');
    assert.deepEqual(c.errors, [], `满手牌抽牌流程不应有运行时错误：${JSON.stringify(c.errors)}`);
    log(`满手牌替换通过：旧最右牌 → 弃牌堆，新抽到的牌位于最右；牌库 ${deckBefore}→${s.deck.length}，已替换累计 ${s.stats.cardsReplaced}`);
  } finally {
    await c.close().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* 3.5 默认入口（无 ?seed=）每次开始都是新随机种子 + 独立随机破平               */
/* -------------------------------------------------------------------------- */

async function testFreshRandomSession() {
  log('默认入口随机性：无 ?seed 时每次“开始游戏”使用新种子，并列抽签使用独立的真随机源');
  const c = new CDP();
  try {
    await c.openPage();
    await c.setViewport(1280, 720, { mobile: false });
    const seeds = [];
    for (let i = 0; i < 3; i += 1) {
      await c.goto(`${BASE}/`, { waitForSelector: '#startScreen:not([hidden])' });
      await c.click('#btnStart');
      await c.waitFor('#gameScreen:not([hidden]) #hand .card');
      const s = await stateOf(c);
      seeds.push(s.seed);
      assert.match(s.seed, /^\d{6}$/, '无 ?seed 时应生成全新的随机种子');
      assert.equal(s.freshTieRandom, true, '无 ?seed 时并列抽签应使用独立随机源');
      assert.equal(await c.evaluate("document.querySelector('#seedNow').textContent"), s.seed, '右上角种子号应等于当前对局种子');
    }
    assert.equal(new Set(seeds).size, 3, `三次开始游戏应得到不同种子，实际：${seeds.join(', ')}`);
    log(`默认入口三次开始游戏种子：${seeds.join(' / ')}（freshTieRandom=true）`);
    assert.deepEqual(c.errors, [], `随机入口流程不应有运行时错误：${JSON.stringify(c.errors)}`);
  } finally {
    await c.close().catch(() => {});
  }
}

await testDesktopFlow();
await testComboUi();
await testFullGame();
await testMobile();
await testHandFullReplacementUi();
await testFreshRandomSession();
console.log('\n全部端到端验收通过。');
