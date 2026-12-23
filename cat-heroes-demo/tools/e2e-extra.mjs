/**
 * 额外端到端验收：连续不出牌 → 第 9 回合三只猫全部倒下失败（Boss 320/26/58）；
 * 结算“返回开始界面”；日志逐步记录玩家回合结束操作。
 * 前置同 tools/e2e.mjs（本地服务器 + 9222 无头 Edge）。
 */
import assert from 'node:assert/strict';
import { CDP } from './cdp.mjs';

const BASE = 'http://127.0.0.1:4173';
const SEED = '20261221';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stateOf = (c) => c.evaluate('window.__CAT_TRIAL__.getState()');

const c = new CDP();
try {
  await c.openPage();
  await c.setViewport(1280, 720, { mobile: false });
  await c.goto(`${BASE}/?seed=${SEED}`, { waitForSelector: '#startScreen:not([hidden])' });
  await c.click('#btnStart');
  await c.waitFor('#gameScreen:not([hidden]) #hand .card');
  await c.sleep(150);

  let s = await stateOf(c);
  assert.equal(s.round, 1);
  let turnsEnded = 0;
  let heavyTarget = null;
  let normalT4Target = null;

  // 连续不出牌，直接点结束回合。Boss 320/26/58 下无牌路径会在第 9 回合三猫全灭。
  while (!s.result && turnsEnded < 12) {
    assert.equal(s.phase, 'player');
    assert.equal(s.energy, 3);
    const round = s.round;
    await c.click('#btnEndTurn');
    turnsEnded += 1;
    await c.waitForFunction(`(() => { const st = window.__CAT_TRIAL__.getState(); return Boolean(st.result) || (st.round > ${round} && st.phase === 'player'); })()`, 12000);
    s = await stateOf(c);
    if (turnsEnded === 1) {
      assert.equal(s.round, 2);
      assert.equal(s.cats.find((cat) => cat.id === 'orange').hp, 56, 'T1 普攻 26 经铁壁 -2 后扣 24');
    }
    if (turnsEnded === 2) {
      assert.equal(s.round, 3);
      assert.deepEqual(s.cats.map((cat) => cat.hp), [56, 60, 60], 'T2 是蓄力，结束时三猫仍应保持 56/60/60');
      const round2Logs = s.log.filter((line) => line.round === 2).map((line) => line.text).join('\n');
      assert.ok(round2Logs.includes('机械鼠王本回合意图：蓄力（不造成伤害）。'));
      assert.ok(round2Logs.includes('机械鼠王蓄力，本回合不攻击'));
      assert.ok(!round2Logs.includes('发动普攻') && !round2Logs.includes('发动重击'));
      heavyTarget = s.boss.targetId;
      assert.equal(heavyTarget, 'orange', 'T3 重击应按固定生命值最低锁定橘猫 56 < 60');
      assert.equal(s.boss.targetTied, false);
      assert.ok(s.log.some((line) => line.round === 3 && line.text.includes('意图：重击 58，目标：橘猫战士')));
    }
    if (turnsEnded === 3) {
      assert.equal(s.round, 4);
      assert.equal(s.cats.find((cat) => cat.id === 'orange').hp, 0, 'T3 重击 58 经铁壁 -2 后击倒橘猫');
      assert.equal(s.cats.find((cat) => cat.id === 'orange').alive, false);
      assert.equal(s.cats.find((cat) => cat.id === 'black').hp, 60);
      assert.equal(s.cats.find((cat) => cat.id === 'white').hp, 60);
      normalT4Target = s.boss.targetId;
      assert.ok(normalT4Target === 'black' || normalT4Target === 'white', 'T4 普攻应在 60/60 并列的黑白猫中随机');
      assert.equal(s.boss.targetTied, true);
    }
    if (turnsEnded === 5) {
      assert.equal(s.round, 6);
      const otherId = normalT4Target === 'black' ? 'white' : 'black';
      assert.equal(s.cats.find((cat) => cat.id === normalT4Target).hp, 34, 'T4 普攻 26 命中 60 血猫 → 34');
      assert.equal(s.cats.find((cat) => cat.id === otherId).hp, 60);
      assert.equal(s.cats.find((cat) => cat.id === 'orange').alive, false);
    }
  }

  // 等结算弹窗出现后再读取状态，确保最后一回合的回合末血量状态已写入日志。
  await c.waitForFunction("document.querySelector('#resultDialog')?.open === true", 8000);
  await sleep(120);
  s = await stateOf(c);
  assert.equal(s.result, 'lose');
  assert.equal(s.resultReason, 'party-defeated');
  assert.equal(s.round, 9);
  assert.equal(s.boss.hp, 320);
  assert.ok(s.cats.every((cat) => !cat.alive), '第 9 回合应为三猫全灭失败');
  const statusLines = s.log.filter((line) => line.tone === 'status');
  assert.equal(statusLines.length, 9, '9 个回合末各有一条敌我双方血量状态');
  assert.ok(statusLines[8].text.includes('敌方：机械鼠王 320/320'));
  assert.ok(statusLines[8].text.includes('我方：橘猫战士 0/80（倒下）｜黑猫刺客 0/60（倒下）｜白猫祭司 0/60（倒下）'));
  const result = await c.evaluate(`(() => { const d = document.querySelector('#resultDialog'); return { title: d.querySelector('#resultTitle').textContent, text: d.innerText.replace(/\\s+/g, ' '), buttons: [...d.querySelectorAll('[data-result]')].map((b) => b.textContent.trim()) }; })()`);
  assert.equal(result.title, '游戏失败');
  assert.ok(result.text.includes('三只猫全部倒下。'));
  assert.ok(result.text.includes('历经回合 9 / 10'));
  assert.ok(result.buttons.includes('再来一局') && result.buttons.includes('返回开始界面'));
  const logText = await c.evaluate("document.querySelector('#log').innerText");
  assert.ok((logText.match(/玩家结束回合。/g) || []).length >= 9, '每一步结束回合操作都应写入战斗日志');
  assert.ok(logText.includes('三只猫全部倒下——游戏失败。'));
  assert.equal(await c.evaluate("document.querySelectorAll('#log .log-entry[data-tone=\"status\"]').length"), 9, '失败时日志也应保留每回合末敌我血量');
  await c.screenshot('tools/shots/result-lose.png');
  console.log(`• 连续不出牌到第 ${s.round} 回合：结果 ${s.result}（${s.resultReason}），Boss 剩余 ${s.boss.hp}/320，日志含 ${(logText.match(/玩家结束回合。/g) || []).length} 次玩家结束回合记录、9 条回合末血量状态`);

  // 结算 → 返回开始界面
  await c.click('[data-result="start"]');
  await c.waitForFunction("document.querySelector('#resultDialog').open === false && document.querySelector('#startScreen').hidden === false", 4000);
  assert.equal(await c.evaluate('window.__CAT_TRIAL__.getScreen()'), 'start');
  assert.equal(await stateOf(c), null);
  assert.deepEqual(await c.evaluate("[...document.querySelectorAll('#startScreen button')].map((b) => b.textContent.trim())"), ['开始游戏']);
  assert.equal(await c.evaluate("Boolean(document.querySelector('#btnExit'))"), false, '退出游戏按钮应已删除');

  // 返回后再开始，应是一局全新的游戏
  await c.click('#btnStart');
  await c.waitFor('#gameScreen:not([hidden]) #hand .card');
  s = await stateOf(c);
  assert.equal(s.round, 1);
  assert.equal(s.result, null);
  assert.deepEqual(s.cats.map((cat) => cat.hp), [80, 60, 60]);
  assert.equal(s.energy, 3);
  console.log('• 失败结算“返回开始界面”以及返回后重新开始均通过');
  assert.deepEqual(c.errors, [], `超时流程不应有运行时错误：${JSON.stringify(c.errors)}`);
} finally {
  await c.close().catch(() => {});
}
console.log('\n额外端到端验收通过。');
