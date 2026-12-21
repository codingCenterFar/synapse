import { expect, test, type Page } from '@playwright/test';
import { DEMO_ROUTES } from '../src/data/routes';

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const send = async (page: Page, text: string, label = '分支指令或问题') => {
  const box = page.getByLabel(label, { exact: true });
  await box.fill(text);
  await box.press('Enter');
};
const study = (p: Page) =>
  p.evaluate(() => JSON.parse(sessionStorage.getItem('synapse.parallel.session.v1') || 'null'));
const phase = (p: Page, value: string) => expect(p.locator('.ps-shell')).toHaveAttribute('data-phase', value);
async function install(page: Page, script: string[]) {
  const errors: string[] = [],
    calls: string[] = [],
    lookups: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/__synapse/assistant', async (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({ json: { local: true, available: true, provider: 'local', model: 'Qwen3 1.7B' } });
    const q = r.request().postDataJSON();
    const { phase, summary } = JSON.parse(q.context);
    if (q.purpose === 'council') {
      const members = [
        {
          role: '来源核查员',
          brief: '比较每步专利与题录的覆盖',
          strategy: '来源与分数加权',
          primary: 'exact',
          secondary: 'score',
          weight: 72,
        },
        {
          role: '路径分析员',
          brief: '优先比较步骤和原料种类',
          strategy: '短路径精简原料',
          primary: 'steps',
          secondary: 'simplicity',
          weight: 60,
        },
      ];
      calls.push(phase);
      if (phase === 'respond') {
        expect(summary).toContain('研究者意见');
        expect(q.history).toBe('');
      }
      const value =
        phase === 'design'
          ? { members }
          : {
              choice: q.choices[0].id,
              text:
                phase === 'respond'
                  ? '需要核查原始出处。'
                  : phase === 'challenge'
                    ? '覆盖相同能证明适用性吗？'
                    : '建议核实每步来源。',
            };
      return r.fulfill({
        headers: { 'x-synapse-llm': 'local', 'content-type': 'application/x-ndjson' },
        body:
          JSON.stringify({ type: 'council', text: JSON.stringify(value) }) +
          '\n' +
          JSON.stringify({ type: 'done' }) +
          '\n',
      });
    }
    expect(q.purpose).toBe('study');
    const choice = script.shift() ?? (phase === 'recommend' ? 'PickA' : 'Keep');
    calls.push(choice);
    expect(q.choices.map((c: { id: string }) => c.id)).toContain(choice);
    await r.fulfill({
      headers: { 'x-synapse-llm': 'local', 'content-type': 'application/x-ndjson' },
      body: [{ type: 'decision', text: choice }, { type: 'done' }].map((v) => JSON.stringify(v)).join('\n'),
    });
  });
  let next = 0;
  await page.route('**/__synapse/retro', async (r) => {
    const routes = structuredClone(DEMO_ROUTES.aspirin);
    for (const route of routes) {
      const leaves = route.nodes.filter((n) => n.kind === 'starting');
      for (const node of leaves) node.referenceStock = true;
      route.model = { solved: true, matched: leaves.length, total: leaves.length };
      for (const step of route.reactions) step.prediction = { template: 1, prior: 0.4, filter: 0.2 };
    }
    await r.fulfill({
      json: {
        id: 'test-result-' + ++next,
        source: 'api',
        createdAt: new Date().toISOString(),
        routes,
        model: { name: 'test', version: '1', dataset: 'fixture', stock: 'test', elapsedMs: 1 },
      },
    });
  });
  await page.route('**/__synapse/evidence', async (r) => {
    const q = r.request().postDataJSON();
    lookups.push(q.routeId);
    await r.fulfill({
      json: {
        ...q,
        steps: q.steps.map(({ reactionId }: { reactionId: string }) => ({
          reactionId,
          model: 'fixture',
          topic: 'test',
          literature: 'empty',
          state: 'weak',
          retrievedAt: new Date().toISOString(),
          neighbors: 1,
          papers: [],
          predictions: [],
          patents: [{ id: 'US1234567', row: 1, match: 'exact', similarity: 1, conditions: {} }],
        })),
      },
    });
  });
  return { errors, calls, lookups };
}
test('one goal through chat grows an actual child, merges a duplicate and restores decision provenance', async ({
  page,
}) => {
  const { errors, calls, lookups } = await install(page, ['P12', 'MergeBA', 'ForkA3', 'Keep', 'PickC']);
  await page.goto('/#editor');
  await click(page, '打开研究助理');
  await send(page, '研究阿司匹林，五策略模式', '向研究助理提问');
  await phase(page, 'complete');
  expect(calls).toEqual(['P12', 'MergeBA', 'ForkA3', 'Keep', 'PickC']);
  const project = await study(page);
  expect(project.branches.map((b: { strategy: string }) => b.strategy)).toEqual([
    'score',
    'shortest',
    'available',
  ]);
  expect(lookups).toHaveLength(3);
  await expect(page.locator('.gd-rec')).toContainText('US1234567');
  await expect(page.locator('.bs-card[data-branch=B]')).toHaveAttribute('data-disposition', 'merged');
  await expect(page.locator('.bs-card[data-branch=C]')).toHaveAttribute('data-parent', 'A');
  await expect(page.locator('.bs-card[data-branch=C]')).toHaveAttribute('data-recommended', 'true');
  await click(page, '问推荐');
  await expect(page.locator('.ai-turn').last()).toContainText('建议优先评审 C');
  await page.keyboard.press('Escape');
  await click(page, '优势对照');
  await expect(page.locator('.ps-profile')).toHaveCount(2);
  await page.locator('.gd-excluded').click();
  await expect(page.locator('.ps-profile')).toHaveCount(3);
  await click(page, '三维全景');
  await click(page, '保留到工作台');
  await click(page, '确认保留 2 个分支');
  await expect(page.locator('.ps-dialog')).toHaveCount(0);
  await page.reload();
  await phase(page, 'complete');
  expect(calls).toHaveLength(5);
  await page.locator('.bs-card[data-branch="C"]').click();
  await click(page, '时间轴');
  await expect(page.locator('.rl-current')).toContainText('C · 原料可得性');
  expect(errors).toEqual([]);
});

test('manual pause, locked fork, retirement, restore, focus and bounded recommendations work on a phone', async ({
  page,
}) => {
  const { errors } = await install(page, ['P1']);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#space/branches');
  await click(page, '五策略决策');
  await send(page, '研究阿司匹林', '多分支研究目标');
  await phase(page, 'complete');
  await page.locator('.bs-card').first().click();
  await click(page, '锁定');
  await click(page, '衍生');
  await page.getByLabel('新分支策略').selectOption('diverse');
  await click(page, '确认衍生');
  await click(page, '暂停全部');
  await phase(page, 'paused');
  await page.reload();
  await phase(page, 'paused');
  await click(page, '继续全部');
  await phase(page, 'complete');
  const p = await study(page);
  expect(p.branches[1]).toMatchObject({ parentId: 'A', locked: true, strategy: 'diverse' });
  await send(page, '解锁 B');
  await send(page, '淘汰 B');
  await phase(page, 'complete');
  expect((await study(page)).branches[1].disposition).toBe('retired');
  await send(page, '恢复已淘汰 B');
  await phase(page, 'complete');
  expect((await study(page)).branches[1].disposition).toBeUndefined();
  await click(page, '引导模型');
  await page.getByLabel('最新研究偏好').fill('更看重评分');
  await click(page, '更新研究方向');
  await phase(page, 'complete');
  await expect(page.locator('.gd-goal')).toContainText('更看重评分');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      1,
    );
  }
  expect(errors).toEqual([]);
});
test('unavailable model does not silently switch, retry resumes only planning', async ({ page }) => {
  const { errors, calls } = await install(page, ['P1']);
  let unavailable = true;
  await page.route('**/__synapse/assistant', (r) =>
    unavailable ? r.fulfill({ json: { provider: 'unavailable', available: false } }) : r.fallback(),
  );
  await page.goto('/#space/branches');
  await click(page, '五策略决策');
  await click(page, '启动多分支研究');
  await phase(page, 'error');
  await expect(page.locator('.bs-card')).toHaveCount(0);
  unavailable = false;
  await click(page, '重试本次决策');
  await phase(page, 'complete');
  expect(calls).toEqual(['P1', 'Keep', 'PickA']);
  expect(errors).toEqual([]);
});

test('team mode links independent proposals, replies and citations to the right roles and revisions', async ({
  page,
}) => {
  const { errors, calls } = await install(page, []);
  await page.goto('/#editor');
  await click(page, '打开研究助理');
  await send(page, '研究阿司匹林，关注专利匹配和原料易得性', '向研究助理提问');
  await phase(page, 'complete');
  expect(calls).toEqual([
    'design',
    'propose',
    'propose',
    'challenge',
    'verify',
    'challenge',
    'verify',
    'Keep',
    'decide',
  ]);
  const record = await study(page);
  expect(record.branches.map((b: any) => b.author)).toEqual(['R1', 'R2']);
  await expect(page.locator('.bc-seat')).toHaveCount(2);
  await expect(page.locator('.cv-fact[data-verified=match]')).toHaveCount(2);
  await page.locator('.bc-seat[data-member=R2]').click();
  await click(page, '加入讨论');
  await expect(page.getByLabel('发言对象')).toHaveValue('R2');
  await send(page, '能否复核原始出处？');
  await expect(page.locator('.cv-feed article').last()).toContainText('需要核查原始出处');
  let latest = (await study(page)).council.messages.at(-1);
  expect(latest).toMatchObject({ speaker: 'R2', phase: 'respond', target: 'user' });
  await page.locator('.cv-feed article[data-kind=challenge] button[title=回复此发言]').first().click();
  await expect(page.getByRole('button', { name: '取消引用' })).toBeVisible();
  await send(page, '我想看出处关联');
  await expect.poll(async () => (await study(page)).council.messages.at(-1).phase).toBe('respond');
  const lines = (await study(page)).council.messages;
  expect(lines.at(-2).replyTo).toBe(lines.find((m: any) => m.phase === 'challenge').id);
  await page.locator('.cv-feed article[data-kind=verify] button.cv-fact').first().click();
  await expect(page.locator('.ps-review')).toContainText('US1234567');
  await click(page, '保留到工作台');
  await click(page, '确认保留 2 个分支');
  await expect(page.locator('.ps-dialog')).toHaveCount(0);
  const durable = await page.evaluate(() => JSON.stringify(localStorage));
  expect(durable).not.toContain('我想看出处关联');
  const before = calls.length;
  await page.reload();
  await phase(page, 'complete');
  expect(calls.length).toBe(before);
  expect((await study(page)).council.messages).toEqual(lines);
  expect(errors).toEqual([]);
});

test('a researcher can join while paused and continue from a phone without replaying the plan', async ({
  page,
}) => {
  const { errors, calls } = await install(page, []);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#space/branches');
  await click(page, '启动多分支研究');
  await page.locator('.bc-seat').first().waitFor();
  await click(page, '暂停全部');
  await phase(page, 'paused');
  await page.locator('.bc-seat').first().click();
  await send(page, '先核对文献来源');
  expect((await study(page)).council.agenda[0].phase).toEqual('respond');
  await page.reload();
  await phase(page, 'paused');
  await click(page, '继续全部');
  await phase(page, 'complete');
  expect(calls.filter((p) => p === 'design')).toHaveLength(1);
  expect(calls.filter((p) => p === 'respond')).toHaveLength(1);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(page.locator('.bc-seat')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      1,
    );
  }
  await click(page, '2 人分工');
  await expect(page.locator('.cv-profile').first()).toContainText('72%');
  await page.locator('.cv-profile footer button').last().click();
  await phase(page, 'complete');
  const child = (await study(page)).branches.at(-1);
  expect(child).toMatchObject({ parentId: 'A', author: 'R2', locked: true });
  expect(errors).toEqual([]);
});

test('a named reviewer answers a scoped objection and the receipt survives restoration', async ({ page }) => {
  const { lookups, calls, errors } = await install(page, []);
  await page.goto('/#space/branches');
  await click(page, '启动多分支研究');
  await phase(page, 'complete');
  const studyBefore = await study(page);
  const decision = studyBefore.council.messages.at(-1);
  const lookupsBefore = lookups.length;
  await page.locator('.bc-review').click();
  const dialog = page.getByRole('dialog', { name: '指定另一位成员复核' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name=reviewer]')).toHaveCount(1);
  const reviewer = await dialog.locator('input[name=reviewer]:checked').inputValue();
  expect(reviewer).not.toEqual(decision.speaker);
  await click(page, '实际工时');
  await click(page, '提交复核');
  await expect(page.locator('.cr-verified')).toContainText('缺少实际工时');
  await phase(page, 'complete');
  await expect(page.locator('.cr-outcome')).toContainText('复核后');
  const after = await study(page);
  expect(after.council.messages.at(-2)).toMatchObject({
    reviewOf: decision.id,
    speaker: reviewer,
    verification: 'gap',
    target: 'user',
    branch: decision.branch,
    revision: decision.revision,
  });
  expect(after.branches).toEqual(studyBefore.branches);
  expect(after.director.recommendation.caveat).toContain('指定复核仍有证据缺口');
  expect(lookups).toHaveLength(lookupsBefore + 1);
  expect(calls.slice(-2)).toEqual(['verify', 'decide']);
  await page.locator('.cr-source').click();
  await expect(page.locator('#comment-' + decision.id)).toBeFocused();
  await click(page, '复核记录');
  await page.locator('.cr-record footer button').first().click();
  await expect(page.locator('.ps-review')).toContainText('US1234567');
  await click(page, '保留到工作台');
  await click(page, '确认保留 2 个分支');
  await expect(page.locator('.ps-dialog')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('节省实际工时');
  const prior = calls.length;
  await page.reload();
  await phase(page, 'complete');
  await click(page, '复核记录');
  await expect(page.locator('.cr-record')).toHaveCount(1);
  expect(calls.length).toBe(prior);
  expect(errors).toEqual([]);
});

test('source conflict withdraws the former winner and keeps the original draft intact', async ({
  page,
}, info) => {
  const { errors } = await install(page, []);
  await page.goto('/#space/branches');
  await click(page, '启动多分支研究');
  await phase(page, 'complete');
  const initial = await study(page);
  const original = initial.branches[0];
  const changed = structuredClone(original.run.bundle);
  changed.steps[0].patents[0].similarity = 0.8;
  changed.steps[0].patents[0].row += 1;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/__synapse/evidence', async (r) => {
    if (r.request().postDataJSON().resultId !== changed.resultId) return r.fallback();
    await gate;
    return r.fulfill({ json: changed });
  });
  await send(page, '复核分支 A');
  await click(page, '提交复核');
  await phase(page, 'reviewing');
  await expect(page.locator('.cv-winner')).toHaveCount(0);
  expect((await study(page)).director.recommendation).toBeUndefined();
  release();
  await phase(page, 'complete');
  await expect(page.locator('.cr-record[data-status=conflict]')).toHaveCount(1);
  await expect(page.locator('.cr-outcome')).toContainText('B · R1');
  const after = await study(page);
  expect(after.director.recommendation.id).toBe('B');
  expect(after.branches[0].run.draft).toEqual(original.run.draft);
  await page.screenshot({ path: info.outputPath('controlled-conflict.png'), animations: 'disabled' });
  await page.locator('.cr-record footer button').first().click();
  await expect(page.locator('.ps-scroll')).toContainText('来源记录冲突');
  await click(page, '优势对照');
  await expect(page.locator('.ps-advantages')).toContainText('不参与自动推荐');
  expect(errors).toEqual([]);
});

test('an objection queued on a narrow screen can be cancelled or resumed across reload without duplicate replies', async ({
  page,
}) => {
  const { errors, calls } = await install(page, []);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/#space/branches');
  await click(page, '启动多分支研究');
  await phase(page, 'complete');
  const count = calls.length;
  await page.locator('.cr-flag').first().click();
  await click(page, '取消');
  expect(calls.length).toBe(count);
  await page.locator('.bc-review').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  let held = true;
  await page.route('**/__synapse/evidence', async (r) =>
    held
      ? new Promise<void>((resolve) =>
          r
            .request()
            .frame()
            .page()
            .once('framenavigated', () => resolve()),
        )
      : r.fallback(),
  );
  await click(page, '实际库存');
  await click(page, '提交复核');
  await phase(page, 'reviewing');
  await click(page, '暂停全部');
  await phase(page, 'paused');
  await page.reload();
  await phase(page, 'paused');
  held = false;
  await click(page, '继续全部');
  await phase(page, 'complete');
  await click(page, '复核记录');
  await expect(page.locator('.cr-record')).toHaveCount(1);
  await expect(page.locator('.cr-verified')).toContainText('缺少实时库存');
  expect(calls.slice(count)).toEqual(['verify', 'decide']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
