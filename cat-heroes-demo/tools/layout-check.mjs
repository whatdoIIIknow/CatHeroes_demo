/**
 * 多视口布局检查（需要本地服务器 + 9222 端口的无头 Edge）：
 *   node tools/layout-check.mjs
 *
 * 检查：开始界面可打开游戏；最顶回合；左猫 / 中 Boss / 右日志+元素提示；
 * 日志在元素提示上方；底部操作条；桌面首屏无需滚动；手机无横向溢出等。
 */
import { CDP } from './cdp.mjs';

const sizes = [
  [1440, 900],
  [1366, 768],
  [1280, 720],
  [1024, 768],
  [768, 1024],
  [414, 896],
  [390, 844],
  [360, 780],
];

let failed = 0;

for (const [width, height] of sizes) {
  const mobile = width <= 1000;
  const c = new CDP();
  try {
    await c.openPage();
    await c.setViewport(width, height, { mobile });
    await c.goto('http://127.0.0.1:4173/?seed=20261221', { waitForSelector: '#startScreen:not([hidden])' });
    const start = await c.evaluate(`(() => {
      const t = document.querySelector('#startTitle').textContent;
      const b = [...document.querySelectorAll('#startScreen .btn')].map((el) => el.textContent.trim());
      return { title: t, buttons: b, docSW: document.documentElement.scrollWidth, innerWidth, hidden: document.querySelector('#startScreen').hidden, exitButton: Boolean(document.querySelector('#btnExit')), text: document.querySelector('#startScreen').innerText };
    })()`);
    const problems = [];
    if (start.hidden) problems.push('开始界面不可见');
    if (start.title !== '猫咪英雄demo') problems.push(`标题不符：${start.title}`);
    if (JSON.stringify(start.buttons) !== JSON.stringify(['开始游戏'])) problems.push(`开始按钮不符：${start.buttons.join(',')}`);
    if (start.exitButton || start.text.includes('退出游戏')) problems.push('退出游戏按钮应已删除');

    await c.evaluate("document.querySelector('#btnStart').click(); true");
    await c.waitFor('#gameScreen:not([hidden]) #hand .card');
    await c.sleep(300);
    const info = await c.evaluate(`(() => {
      const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
      const style = (sel) => getComputedStyle(document.querySelector(sel));
      const text = (sel) => document.querySelector(sel)?.textContent.trim() ?? '';
      return {
        innerWidth, innerHeight, docSW: document.documentElement.scrollWidth, docSH: document.documentElement.scrollHeight,
        topbar: rect('.topbar'), round: rect('.round-display'), seed: rect('.seed-display'), party: rect('.party-panel'), boss: rect('.boss-panel'),
        right: rect('.right-column'), log: rect('.log-panel'), element: rect('.element-panel'), action: rect('.action-bar'),
        endTurn: rect('#btnEndTurn'), hand: rect('#hand'), cats: [...document.querySelectorAll('.cat-row')].map((el) => ({ text: el.innerText.replace(/\\s+/g, ' '), rect: (() => { const r = el.getBoundingClientRect(); return { y: Math.round(r.y), bottom: Math.round(r.bottom) }; })() })),
        images: document.querySelectorAll('img').length + document.querySelectorAll('#cats svg, #bossPanel svg, #hand svg').length,
        gameOverflow: style('#gameScreen').overflowY, gamePaddingBottom: Math.round(parseFloat(style('#gameScreen').paddingBottom)),
        actionPosition: style('.action-bar').position,
        texts: {
          round: document.querySelector('.round-display').innerText.replace(/\\s+/g, ' '), seed: text('#seedNow'), boss: text('#bossName'), intent: text('#intentName'), damage: text('#intentDamage'),
          cats: [...document.querySelectorAll('.cat-name')].map((el) => el.textContent), roles: [...document.querySelectorAll('.cat-role')].map((el) => el.textContent),
          hint: text('#handHint'), forbiddenA: document.body.innerText.includes('原创单机'), forbiddenB: document.body.innerText.includes('试炼手册'),
        },
        logSiblings: document.querySelector('.log-panel').nextElementSibling?.classList.contains('element-panel'),
      };
    })()`);

    if (info.docSW > width + 1) problems.push(`横向溢出 ${info.docSW} > ${width}`);
    if (!(info.topbar.y === 0 && info.round.y >= 0 && info.round.bottom <= info.topbar.bottom + 1)) problems.push('回合未在最顶部');
    if (!(info.seed.y >= info.topbar.y && info.seed.bottom <= info.topbar.bottom + 1 && info.seed.right <= info.topbar.right - 1 && info.seed.x >= info.round.right)) problems.push('种子号未显示在右上角');
    if (info.round.x + info.round.w / 2 < width / 2 - 2 || info.round.x + info.round.w / 2 > width / 2 + 2) problems.push('回合未在顶部水平居中');
    if (!mobile && !(info.party.x < info.boss.x && info.boss.right <= info.right.x + 1)) problems.push('左猫 / 中 Boss / 右信息三栏水平顺序不符');
    if (!mobile && info.party.w >= info.boss.w) problems.push(`我方队伍栏宽度未收窄：${info.party.w} >= Boss 栏 ${info.boss.w}`);
    if (width === 1280 && !mobile && info.party.w > 345) problems.push(`1280 视口下我方队伍栏应明显变窄（当前 ${info.party.w}px）`);
    if (!(info.log.bottom <= info.element.y + 1)) problems.push('元素提示不在日志正下方');
    if (!info.logSiblings) problems.push('元素提示不是日志的紧邻下方元素');
    if (info.images !== 0) problems.push(`存在猫/Boss/卡牌图像或 SVG：${info.images}`);
    if (info.texts.forbiddenA || info.texts.forbiddenB) problems.push('界面仍包含已要求删除的小字或试炼手册');
    if (info.texts.boss !== '机械鼠王') problems.push(`Boss 名称不符：${info.texts.boss}`);
    if (JSON.stringify(info.texts.cats) !== JSON.stringify(['橘猫战士', '黑猫刺客', '白猫祭司'])) problems.push(`三猫名称不符：${info.texts.cats.join(',')}`);
    if (JSON.stringify(info.texts.roles) !== JSON.stringify(['坦克', '输出', '治疗辅助'])) problems.push(`三猫定位不符：${info.texts.roles.join(',')}`);
    if (info.texts.intent !== '普攻' || info.texts.damage !== '26') problems.push(`初始意图/预计伤害不符：${info.texts.intent} ${info.texts.damage}`);
    if (info.texts.seed !== '20261221') problems.push(`右上角种子号不符：${info.texts.seed}`);
    if (info.cats.length !== 3) problems.push('左侧应有三个猫单位');
    if (!(info.action.y >= Math.max(info.party.bottom, info.boss.bottom, info.right.bottom) - 1 || mobile)) problems.push('桌面底部操作条不在三栏下方');
    if (!mobile) {
      if (info.docSH > height + 1) problems.push(`桌面出现纵向滚动 ${info.docSH} > ${height}`);
      if (info.endTurn.bottom > height + 1 || info.endTurn.right > width + 1) problems.push('桌面结束回合按钮不在首屏内');
      if (!(info.hand.bottom <= info.action.bottom + 1)) problems.push('手牌超出底部操作条');
      if (info.action.bottom > height + 1) problems.push('底部操作条超出首屏');
    } else {
      if (info.actionPosition !== 'fixed') problems.push('手机底部操作条未固定在底部');
      if (Math.abs(info.action.bottom - height) > 2) problems.push(`手机底部操作条未贴底：${info.action.bottom} vs ${height}`);
      if (info.gamePaddingBottom + 1 < info.action.h) problems.push(`手机内容底部留白 ${info.gamePaddingBottom} 小于操作条高度 ${info.action.h}`);
      if (info.endTurn.x < 0 || info.endTurn.right > width + 1) problems.push('手机结束回合按钮横向越界');
    }
    const label = mobile ? '手机布局' : '桌面布局';
    console.log(`${width}x${height} ${label}：docSW ${info.docSW}，页面高 ${info.docSH}，操作条 ${info.action.y}~${info.action.bottom}（高 ${info.action.h}），${problems.length ? 'FAIL — ' + problems.join('；') : 'OK'}`);
    if (problems.length) failed += 1;
    if (c.errors.length) { console.log('  运行时报错：', c.errors); failed += 1; }
  } catch (error) {
    console.error(`${width}x${height} 检查异常：${error.message}`);
    failed += 1;
  } finally {
    await c.close().catch(() => {});
  }
}

if (failed) {
  console.error(`\n布局检查失败：${failed} 项有问题。`);
  process.exit(1);
}
console.log('\n布局检查通过：所有视口均满足新布局要求。');
