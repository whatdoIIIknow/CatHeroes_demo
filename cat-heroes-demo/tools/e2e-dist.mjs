/**
 * 独立静态版 (dist/index.html) 验收：直接用 file:// 打开，不经过本地服务器。
 * 从开始界面真实点击到默认种子整局胜利，并检查无插画/无外部字体。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CDP } from './cdp.mjs';
import { chooseCasualTurnActions } from './simulate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fileUrl = `${pathToFileURL(path.join(root, 'dist', 'index.html')).href}?seed=20261221`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stateOf = (c) => c.evaluate('window.__CAT_TRIAL__.getState()');

const c = new CDP();
try {
  await c.openPage();
  await c.setViewport(1280, 720, { mobile: false });
  await c.goto(fileUrl, { waitForSelector: '#startScreen:not([hidden])' });
  const start = await c.evaluate("({ title: document.querySelector('#startTitle').textContent, buttons: [...document.querySelectorAll('#startScreen button')].map((b) => b.textContent.trim()), hasExit: Boolean(document.querySelector('#btnExit')), protocol: location.protocol, external: [...document.querySelectorAll('img,link[rel=stylesheet],script[src]')].map((el) => el.src || el.href).filter((url) => /^https?:/i.test(url)) })");
  assert.equal(start.title, '猫咪英雄demo');
  assert.deepEqual(start.buttons, ['开始游戏']);
  assert.equal(start.hasExit, false, '退出游戏按钮应已删除');
  assert.equal(start.protocol, 'file:');
  assert.deepEqual(start.external, [], '独立版不应加载任何 http(s) 资源');
  assert.equal(await stateOf(c), null);

  await c.click('#btnStart');
  await c.waitFor('#gameScreen:not([hidden]) #hand .card');
  await c.sleep(200);
  let s = await stateOf(c);
  assert.equal(s.seed, '20261221');
  assert.equal(s.round, 1);
  assert.equal(s.hand.length, 5);
  assert.equal(await c.evaluate("document.querySelectorAll('img').length + document.querySelectorAll('#cats svg, #bossPanel svg, #hand svg').length"), 0);
  console.log('file:// 开始界面、开始游戏与无插画检查 OK');

  let guard = 0;
  while (!s.result && guard < 16) {
    guard += 1;
    const plan = chooseCasualTurnActions(s);
    for (const action of plan.actions) {
      if (s.result) break;
      const before = await stateOf(c);
      await c.click(`#hand .card[data-uid="${action.uid}"]`);
      await sleep(70);
      if (action.target) {
        await c.click(`.cat-row[data-cat="${action.target}"]`);
        await sleep(70);
      }
      await c.waitForFunction(`(() => { const st = window.__CAT_TRIAL__.getState(); return st.stats.cardsPlayed > ${before.stats.cardsPlayed} || Boolean(st.result); })()`, 6000);
      s = await stateOf(c);
    }
    if (!s.result) {
      const round = s.round;
      await c.click('#btnEndTurn');
      await c.waitForFunction(`(() => { const st = window.__CAT_TRIAL__.getState(); return Boolean(st.result) || (st.round > ${round} && st.phase === 'player'); })()`, 12000);
      s = await stateOf(c);
    }
    if (s.result) {
      await c.waitForFunction("document.querySelector('#resultDialog')?.open === true", 8000);
      break;
    }
  }
  assert.equal(s.result, 'win');
  assert.equal(s.round, 9);
  assert.equal(s.boss.hp, 0);
  const resultTitle = await c.evaluate("document.querySelector('#resultTitle')?.textContent");
  assert.equal(resultTitle, '游戏胜利');
  await c.screenshot('tools/shots/offline-result.png');
  assert.deepEqual(c.errors, [], `独立版不应有运行时错误：${JSON.stringify(c.errors)}`);
  console.log(`file:// 独立版整局通过：${s.result}，第 ${s.round} 回合，Boss HP ${s.boss.hp}`);
} finally {
  await c.close().catch(() => {});
}
