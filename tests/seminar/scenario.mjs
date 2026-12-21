// Test-only, two independent loopback endpoints, deliberately split on the
// second round. No reply, document or credential here comes from a user.
import { expect } from '@playwright/test';
import { setTimeout as wait } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const exchanges = [];
const check = (ok, message) => {
  if (!ok) throw Error(message);
};
export async function simulate(q, slot, offline, linked) {
  const { phase, round } = q;
  check(q.passages.length && q.passages.every((x) => x.text && x.id && !x.sourceId), 'No source excerpts');
  check(!JSON.stringify(q).includes('DEMO-') && !JSON.stringify(q).includes('src-'), 'metadata leak');
  check(
    q.observations.some((x) => x.id.startsWith('H')),
    'No historical input',
  );
  if (linked)
    check(
      q.observations.some((x) => x.id.startsWith('E') && x.value === 91),
      'No verified observation',
    );
  if (round > 1) check(q.previous.length > 0, 'missing prior evaluation');
  const passage = q.passages[slot % q.passages.length];
  const citations = [{ passageId: passage.id, quote: passage.text.slice(0, 26).trim() }];
  const agent = 'S' + (slot + 1),
    id = 'R' + round + '-' + agent;
  exchanges.push({
    agent,
    round,
    phase,
    offline,
    at: Date.now(),
    documents: q.passages.length,
    records: q.observations.length,
  });
  console.log(new Date().toISOString(), 'model', agent, phase, round, offline ? 'closed' : 'open');
  await wait(slot ? 650 : 450);
  if (phase === 'deciding') {
    check(q.proposals.length === 2 && q.challenges.length === 2, 'vote without debate');
    return {
      proposalId: q.proposals[round === 2 ? slot : 0].id,
      reason: slot ? '保留来源可追溯的结构差异，需补充对照记录。' : '优先核查结构变化与性能记录的一致性。',
      citations,
    };
  }
  if (phase === 'debating') {
    check(q.targetId !== id && q.proposals.length === 2, 'self review');
    return {
      proposalId: q.targetId,
      verdict: 'revise',
      text: slot
        ? '文献中的尺寸稳定性和历史纯度并非同一指标，能否区分两者？'
        : '专利片段缺少独立对照，请标明哪些判断尚待验证。',
      citations,
    };
  }
  const revised = phase === 'revising';
  check(
    revised ? q.targetId === id && q.challenges.some((c) => c.proposalId === id) : !q.proposals.length,
    'improper initial information',
  );
  const parent = 'OCc1ccc(CO)cc1';
  check(q.parents.includes(parent), 'expected parent');
  const tail = [
    ['C', 'OC'],
    ['CC', 'CO'],
    ['CCC', 'CCO'],
    ['CCCC', 'CCCO'],
  ][round - 1][slot];
  return {
    title: slot ? '侧链极性与薄膜稳定性' : '取代结构与光学一致性',
    hypothesis: slot
      ? '在相近材料系列中，极性侧链可能改变薄膜尺寸稳定性。'
      : '同一材料系列内，侧链形态差异可能与透光性离散程度相关。',
    test: slot
      ? '在可比历史样本中，若尺寸变动未缩小则不支持该假设。'
      : '若同一评价口径下透光性离散程度未缩小，则不支持该假设。',
    smiles: 'OCc1ccc(CO)c(' + tail + ')c1',
    parent,
    rationale: revised
      ? slot
        ? '接受质疑，专利只支持结构线索，缺少可比实验。'
        : '采纳对方意见，分开讨论纯度与透光性，不将相关性当作因果。'
      : '从导入材料中提取结构线索，性能仍需独立检验。',
    citations,
    observationIds: q.observations.slice(0, 2).map((x) => x.id),
  };
}

export async function walk({
  getPage,
  openBrowser,
  closeBrowser,
  start,
  stop,
  go,
  field,
  btn,
  shot,
  base,
  events,
  alarms,
  posts,
  browserErrors,
  until,
  out,
  linked,
  seed,
  login,
}) {
  const writes = posts.length;
  let page = getPage();
  if (!linked) {
    await seed();
    await page.goto(base + '/#space/frontier');
    if (await btn('切换为深色玻璃态').isVisible()) await go('切换为深色玻璃态');
    await go('导入资料');
    await go('载入示例');
    await go('确认导入');
    await expect(page.locator('.uf-topic')).toHaveCount(2, { timeout: 20000 });
  }
  await go('持续研讨');
  await btn('新建研讨').waitFor();
  await shot('20-entry');
  await go('新建研讨');
  await field('研讨目标').fill('从薄膜的光学一致性与历史记录中提出可证伪的材料假设');
  await field('最大轮数').fill('4');
  await field('间隔分钟').fill('1');
  if (linked) {
    await page.locator('.sg-programs summary').click();
    await field('绑定方向 聚酯薄膜').check();
  }
  await expect(btn('确认并启动研讨')).toBeDisabled();
  await field('已核对持续研讨授权').check();
  await shot('21-grant');
  const launch = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/seminars'),
  );
  await go('确认并启动研讨');
  const res = await launch;
  const { id, error } = await res.json();
  check(res.status() === 201 && id, '启动失败 ' + error);
  const path = '/__synapse/station/seminars/' + id;
  const read = () =>
    page.evaluate(
      async (p) => (await fetch(p, { headers: { 'x-synapse-station': '1' }, cache: 'no-store' })).json(),
      path,
    );
  const stage = async (condition, ms = 52000) =>
    until(
      '等待研讨进展',
      async () => {
        const s = await read();
        if (s.issue && s.issue !== 'dispute') throw Error(s.title);
        return condition(s) ? s : null;
      },
      ms,
      400,
    );
  await stage((s) => s.rounds[0]?.proposals.length === 2);
  await shot('22-reading', 900);
  await stage((s) => s.phase === 'waiting' && s.rounds[0]?.completedAt);
  await expect(btn('立即下一轮')).toBeVisible({ timeout: 15000 });
  await shot('23-first');
  console.log(new Date().toISOString(), '关闭浏览器并重启服务器');
  await closeBrowser();
  await stop();
  await start();
  await until(
    '后台自主研读、互评和分歧通知',
    () => {
      if (events.some((e) => e.kind === 'scope')) throw Error('后台证据或模型异常');
      return events.some((e) => e.kind === 'decision' && e.offline);
    },
    115000,
    600,
  );
  check(exchanges.filter((e) => e.round === 2 && e.offline).length === 8, '后台调用不完整');
  console.log(new Date().toISOString(), '恢复研讨页面');
  await openBrowser();
  page = getPage();
  await page.goto(base + '/#space/seminar');
  await field('值守口令').fill(login);
  await go('进入研讨台');
  await field('裁决修订案').waitFor({ timeout: 20000 });
  const space = page.locator('.seminar-space'),
    side = page.locator('.sd-panel');
  await expect(space).toHaveAttribute('data-renderer', 'spatial');
  await expect
    .poll(async () => +(await space.getAttribute('data-models')), { timeout: 20000 })
    .toBeGreaterThan(0);
  await shot('24-dispute');
  await go('质询', space);
  await go('质疑', side);
  await shot('25-challenges');
  await side.locator('.sd-citation button').first().click();
  await expect(side.locator('mark').first()).toBeVisible();
  await shot('26-citation');
  await go('修订', side);
  await space.locator('.sm-node[data-kind="proposal"]').first().click();
  await go('聚焦选中节点', space);
  await shot('27-focus', 1000);
  await go('返回上层', space);
  await go('票向', space);
  await go('表决', side);
  await field('裁决修订案').selectOption('R2-S2');
  await shot('28-vote');
  await go('确认裁决', side);
  await stage((s) => s.phase === 'waiting' && s.rounds[1]?.byUser);
  await go('暂停研讨');
  await btn('恢复研讨').waitFor();
  await go('加入讨论');
  await field('研究者意见').fill('下一轮优先核对两个来源是否具有可比样本，区分纯度和透光性。');
  await shot('29-steering');
  await go('确认加入讨论');
  await stage((s) => s.phase === 'paused' && !!s.instruction);
  await go('恢复研讨');
  await stage((s) => s.rounds[2]?.completedAt);
  await expect(btn('立即下一轮')).toBeVisible({ timeout: 15000 });
  await go('立即下一轮');
  const final = await stage((s) => s.phase === 'complete', 95000);
  check(
    final.rounds.length === 4 &&
      final.rounds[2].instruction &&
      final.rounds[1].byUser &&
      final.rounds.every(
        (r) =>
          r.votes.length === 2 &&
          r.result?.model &&
          r.revisions.every((p) =>
            p.citations.every((c) =>
              r.passages.some((v) => v.id === c.passageId && v.text.includes(c.quote)),
            ),
          ),
      ),
    '复核链不完整',
  );
  check(
    posts.length === writes && exchanges.length === 32 && !alarms.length && !browserErrors.length,
    '重复派发或页面异常',
  );
  await writeFile(join(out, 'trace.json'), JSON.stringify(final));
  await expect(page.locator('.sr-state')).toContainText('达到上限', { timeout: 15000 });
  await go('证据链', space);
  await shot('30-tree', 1600);
  await go('前一轮');
  await shot('31-history');
  await go('返回实时');
  await go('活动记录');
  await shot('32-log');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('33-mobile', 1200);
  await side.scrollIntoViewIfNeeded();
  await shot('34-mobile-details');
  await page.setViewportSize({ width: 1536, height: 978 });
  await page.evaluate(() => window.scrollTo(0, 0));
  if (await btn('切换为浅色玻璃态').isVisible()) await go('切换为浅色玻璃态');
  await shot('35-light');
  check(!alarms.length && !browserErrors.length, '页面错误');
  return {
    id,
    phase: final.phase,
    linked,
    rounds: final.rounds.length,
    exchanges,
    notices: events.length,
    seminarWrites: posts.length - writes,
  };
}
