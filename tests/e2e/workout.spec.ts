// Active workout (docs/DECISIONS.md, 2026-11-05). Playwright's fake clock jumps through rest
// time; it keeps running in real time otherwise, so timer checks allow a few seconds.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { loadDemo, sharingResult, stubSharing } from './helpers';

const START = new Date(2026, 10, 5, 18, 40);

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: START });
  await stubSharing(page);
  await loadDemo(page);
  await page.goto('./');
});

const complete = (page: Page) => page.getByRole('button', { name: /завершить подход/i }).click();
const skip = (page: Page) => page.getByRole('button', { name: /пропустить упражнение/i }).click();
const endRest = (page: Page) => page.getByRole('button', { name: /завершить отдых/i }).click();

async function startWorkout(page: Page) {
  await page.getByRole('button', { name: /начать тренировку/i }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** The rest timer in seconds: «01:30» → 90, «−00:05» → −5. */
async function timerSeconds(page: Page) {
  const text = (await page.getByRole('timer').textContent())!;
  const sign = text.startsWith('−') ? -1 : 1;
  const [m, s] = text.replace('−', '').split(':').map(Number);
  return sign * (m * 60 + s);
}

/** Expects the rest timer to show about `seconds` (it may have run a little), waiting for the screen to update. */
async function expectTimer(page: Page, seconds: number) {
  await expect
    .poll(async () => {
      const shown = await timerSeconds(page);
      return shown >= seconds - 3 && shown <= seconds ? 'ok' : shown;
    })
    .toBe('ok');
}

async function expectSet(page: Page, exercise: RegExp, set: string, reps: number) {
  await expect(page.getByRole('heading', { level: 1, name: exercise })).toBeVisible();
  const figures = page.locator('.panel.figures');
  await expect(figures).toContainText(set);
  await expect(figures).toContainText(String(reps));
}

test('starts the next day from home at its first set', async ({ page }) => {
  await startWorkout(page);
  // Demo Day 1: Жим лёжа 8 × 3, Подтягивания 10 × 3, Жим гантелей стоя 10 × 3, Тяга штанги 12 × 3.
  await expect(page.getByText(/упражнение 1 из 4/i)).toBeVisible();
  await expectSet(page, /жим лёжа/i, '1/3', 8);
  await expect(page.locator('.day-label')).toContainText(/день 1/i);
  await expect(page.locator('.day-label')).toContainText(/верх тела/i);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
});

test.describe('actual repetitions', () => {
  const reps = (page: Page) => page.getByRole('group', { name: 'Повторения' }).locator('output');
  const less = (page: Page) => page.getByRole('button', { name: 'Повторения: меньше' });
  const more = (page: Page) => page.getByRole('button', { name: 'Повторения: больше' });

  test('− and + set the repetitions done; the summary and shared text show them', async ({ page }) => {
    await startWorkout(page);
    await expect(reps(page)).toHaveText('8');
    await expect(page.getByText(/план/i)).toHaveCount(0);

    await less(page).click();
    await less(page).click();
    await expect(reps(page)).toHaveText('6');
    await expect(page.getByText('план 8')).toBeVisible();
    await complete(page);
    await endRest(page);

    await expect(reps(page)).toHaveText('8'); // the next set starts at its plan
    for (let i = 0; i < 3; i++) await more(page).click();
    await expect(reps(page)).toHaveText('11');
    await complete(page);
    await endRest(page);
    await complete(page); // third set at the plan
    await endRest(page);
    for (let i = 0; i < 3; i++) await skip(page);

    await expect(page.getByRole('listitem').first()).toContainText('6/11/8');
    await page.getByRole('button', { name: /поделиться/i }).click();
    await expect.poll(async () => (await sharingResult(page)).shared).toContain('Жим лёжа: 6/11/8');
  });

  test('the adjusted count survives closing the app', async ({ page }) => {
    await startWorkout(page);
    await less(page).click();
    await expect(reps(page)).toHaveText('7');
    await page.reload();
    await expect(reps(page)).toHaveText('7');
    await expect(page.getByText('план 8')).toBeVisible();
  });

  test('cannot go below 0', async ({ page }) => {
    await startWorkout(page);
    for (let i = 0; i < 8; i++) await less(page).click();
    await expect(reps(page)).toHaveText('0');
    await expect(less(page)).toBeDisabled();
    await complete(page);
    await endRest(page);
    for (let i = 0; i < 4; i++) await skip(page);
    await expect(page.getByRole('listitem').first()).toContainText('0/-/-');
  });
});

test.describe('exercise description and video on the set screen', () => {
  const VIDEO = 'https://www.youtube.com/watch?v=rT7DgCr-3pg';
  const DESCRIPTION = 'Лопатки сведены, ноги упираются в пол.\nОпускать штангу к нижней части груди.';

  async function describeBenchPress(page: Page, description: string, videoUrl: string) {
    await page.goto('./#/exercises');
    await page.getByRole('link', { name: 'Жим лёжа' }).click();
    await page.getByLabel('Описание').fill(description);
    await page.getByLabel('Ссылка на видео').fill(videoUrl);
    await page.getByRole('button', { name: /сохранить/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: /упражнения/i })).toBeVisible();
    await page.goto('./');
  }

  const about = (page: Page) => page.getByRole('region', { name: 'Об упражнении' });
  const videoLink = (page: Page) => page.getByRole('link', { name: /видео, откроется в браузере/i });

  test('shows the description and a link that opens outside the app', async ({ page }) => {
    await describeBenchPress(page, DESCRIPTION, VIDEO);
    await startWorkout(page);
    await expect(about(page)).toContainText('Лопатки сведены, ноги упираются в пол.');
    await expect(about(page)).toContainText('Опускать штангу к нижней части груди.');
    await expect(videoLink(page)).toHaveAttribute('href', VIDEO);
    await expect(videoLink(page)).toHaveAttribute('target', '_blank');
    await expect(videoLink(page)).toHaveAttribute('rel', /noopener/);
    // A plain text link: dotted underline in the text colour, no button outline, an arrow.
    const style = await videoLink(page).evaluate((a) => {
      const cs = getComputedStyle(a);
      return {
        decoration: cs.textDecorationLine,
        decorationStyle: cs.textDecorationStyle,
        decorationColor: cs.textDecorationColor,
        color: cs.color,
        border: cs.borderTopStyle,
      };
    });
    expect(style).toMatchObject({ decoration: 'underline', decorationStyle: 'dotted', border: 'none' });
    expect(style.decorationColor).toBe(style.color);
    await expect(videoLink(page).locator('svg[data-icon="external"]')).toHaveCount(1);
    // The link shows the address itself.
    await expect(videoLink(page).locator('.text')).toHaveText(VIDEO);
  });

  test('a long address stays on one line, ends in an ellipsis and keeps its arrow', async ({ page }) => {
    const long = `https://www.youtube.com/watch?v=rT7DgCr-3pg&list=${'PL'.repeat(40)}&index=12&t=95s`;
    await describeBenchPress(page, '', long);
    await startWorkout(page);
    const g = await videoLink(page).evaluate((a) => {
      const url = a.querySelector('.text') as HTMLElement;
      const arrow = a.querySelector('svg')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(url);
      return {
        lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
        truncated: url.scrollWidth > url.clientWidth,
        ellipsis: getComputedStyle(url).textOverflow,
        arrowRight: arrow.right,
        viewport: document.documentElement.clientWidth,
      };
    });
    expect(g.lines).toBe(1);
    expect(g.truncated).toBe(true);
    expect(g.ellipsis).toBe('ellipsis');
    expect(g.arrowRight).toBeLessThanOrEqual(g.viewport);
    await expect(videoLink(page)).toHaveAttribute('href', new URL(long).href);
    // Below the exercise name, above the set panel.
    const name = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    const block = (await about(page).boundingBox())!;
    const panel = (await page.locator('.panel.figures').boundingBox())!;
    expect(block.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
    expect(block.y + block.height).toBeLessThanOrEqual(panel.y + 1);
  });

  test('the link opens the video in a new page and the workout stays put', async ({ page, context }) => {
    await context.route('https://www.youtube.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>video</title>' }),
    );
    await describeBenchPress(page, '', VIDEO);
    await startWorkout(page);
    const popupPromise = page.waitForEvent('popup');
    await videoLink(page).click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(VIDEO);
    await expect(page).toHaveURL(/#\/workout$/);
    await expectSet(page, /жим лёжа/i, '1/3', 8);
  });

  test('the demo «Жим лёжа» has both', async ({ page }) => {
    await startWorkout(page);
    await expect(about(page)).toContainText('Лопатки сведены');
    await expect(videoLink(page)).toHaveAttribute('href', /^https:\/\/www\.youtube\.com\/results\?search_query=/);
  });

  test('shows only what the exercise has', async ({ page }) => {
    await describeBenchPress(page, '', '');
    await startWorkout(page);
    await expect(about(page)).toHaveCount(0);
    await page.getByRole('link', { name: /главная/i }).click();

    await describeBenchPress(page, 'Только описание', '');
    await page.getByRole('link', { name: /продолжить тренировку/i }).click();
    await expect(about(page)).toContainText('Только описание');
    await expect(videoLink(page)).toHaveCount(0);
  });

  test('library edits show up in a workout in progress', async ({ page }) => {
    await startWorkout(page);
    await page.getByRole('link', { name: /главная/i }).click();
    await describeBenchPress(page, DESCRIPTION, VIDEO);
    await page.getByRole('link', { name: /продолжить тренировку/i }).click();
    await expect(videoLink(page)).toBeVisible();
  });

  // The user's own exercise from the review (2026-12-08): five numbered steps under a two-line name.
  const STEPS = [
    '1. Встань спиной к стене.',
    '2. Прижми к стене таз и верхнюю часть спины.',
    '3. Подними руки, согнув локти примерно под 90°.',
    '4. Медленно скользи руками вверх, стараясь сохранять контакт со стеной.',
    '5. Вернись в исходное положение.',
  ].join('\n');
  const LONG = Array.from({ length: 4 }, () => STEPS).join('\n');

  /** The set screen's parts, once a refit has settled (a frame or two after the fonts). */
  async function layout(page: Page) {
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)?.getBoundingClientRect();
      const d = document.querySelector<HTMLElement>('.about .description');
      return {
        panel: box('.panel.figures')!.top,
        nameTop: box('main h1')!.top,
        nameBottom: box('main h1')!.bottom,
        aboutTop: box('.about')?.top,
        aboutBottom: box('.about')?.bottom,
        stripe: box('.stage-stripe')!.top,
        // Shown whole: nothing cut off, nothing hidden.
        whole: !d || (d.scrollHeight <= d.clientHeight + 1 && !d.hidden && getComputedStyle(d).display !== 'none'),
      };
    });
  }

  /** Mid-workout: gives the first exercise (the library's «Жим лёжа», renamed or not) this description and link. */
  async function describeFirst(page: Page, name: RegExp, description: string, videoUrl: string) {
    await page.getByRole('link', { name: /главная/i }).click();
    await page.goto('./#/exercises');
    await page.getByRole('link', { name }).click();
    await page.getByLabel('Описание').fill(description);
    await page.getByLabel('Ссылка на видео').fill(videoUrl);
    await page.getByRole('button', { name: /сохранить/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: /упражнения/i })).toBeVisible();
    await page.goto('./');
    await page.getByRole('link', { name: /продолжить тренировку/i }).click();
    return layout(page);
  }

  // The review's screen: a name that leaves a gap under it. The device sizes, and the user's iPhone 13 mini.
  for (const width of [undefined, 375]) {
    test(`a description fills the gap under the name; only what does not fit moves the panel down${width ? ` at ${width} px` : ''}`, async ({ page }) => {
      if (width) await page.setViewportSize({ width, height: 812 });
      await renameBenchPress(page, 'Скольжения по стене');
      await startWorkout(page);
      const name = /скольжения по стене/i;
      const shown = {
        none: await describeFirst(page, name, '', ''),
        short: await describeFirst(page, name, 'Лопатки сведены.', ''),
        long: await describeFirst(page, name, LONG, VIDEO),
      };
      for (const key of ['short', 'long'] as const) {
        const g = shown[key];
        // Shown whole, right above the panel, clear of the name; the name and the stripe stay put.
        expect(g.whole, key).toBe(true);
        expect(Math.abs(g.panel - g.aboutBottom! - 14), key).toBeLessThanOrEqual(1);
        expect(g.aboutTop!, key).toBeGreaterThanOrEqual(g.nameBottom + 6);
        expect(Math.abs(g.nameTop - shown.none.nameTop), key).toBeLessThanOrEqual(1);
        expect(Math.abs(g.stripe - shown.none.stripe), key).toBeLessThanOrEqual(1);
      }
      // A short one fits the gap: the panel stays where it is without a description.
      expect(Math.abs(shown.short.panel - shown.none.panel)).toBeLessThanOrEqual(1);
      expect(shown.short.aboutTop!).toBeGreaterThan(shown.short.nameBottom + 12);
      // A long one fills the gap up to 10 px under the name, and only the rest moves the panel down.
      expect(Math.abs(shown.long.aboutTop! - shown.long.nameBottom - 10)).toBeLessThanOrEqual(1);
      expect(shown.long.panel).toBeGreaterThan(shown.none.panel + 100);
      await expect(videoLink(page)).toBeVisible();
    });
  }

  test('with no gap under the name, the description goes right under it and the panel moves down', async ({ page }) => {
    // «Жим лёжа» on two lines at full size fills the stage: no gap to fill.
    await page.setViewportSize({ width: 393, height: 852 });
    await startWorkout(page);
    const name = /жим лёжа/i;
    const none = await describeFirst(page, name, '', '');
    const steps = await describeFirst(page, name, STEPS, VIDEO);
    expect(steps.whole).toBe(true);
    expect(Math.abs(steps.aboutTop! - steps.nameBottom - 10)).toBeLessThanOrEqual(1);
    expect(steps.panel).toBeGreaterThan(none.panel + 50);
    expect(Math.abs(steps.panel - steps.aboutBottom! - 14)).toBeLessThanOrEqual(1);
  });

  test('the rest screen does not show them', async ({ page }) => {
    await describeBenchPress(page, DESCRIPTION, VIDEO);
    await startWorkout(page);
    await complete(page);
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(about(page)).toHaveCount(0);
  });

  test('no accessibility violations with a description and video', async ({ page }) => {
    await describeBenchPress(page, DESCRIPTION, VIDEO);
    await startWorkout(page);
    await page.evaluate(() => document.fonts.ready);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

test('the set count stays on one line next to the repetitions controls', async ({ page }) => {
  await startWorkout(page);
  const count = page.locator('.panel.figures .big').first();
  await expect(count).toHaveText('1/3');
  const lines = await count.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  expect(lines).toBe(1);
});

test.describe('the set and repetitions figures fit their panel', () => {
  const more = (page: Page) => page.getByRole('button', { name: 'Повторения: больше' });

  /** How far the panel's content runs past its inner edge (0 when it fits). */
  const overrun = (page: Page) =>
    page.locator('.panel.figures').evaluate((panel) => {
      const cs = getComputedStyle(panel);
      const inner = panel.getBoundingClientRect().right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
      const plus = panel.querySelectorAll('.adjust')[1].getBoundingClientRect().right;
      return Math.max(panel.scrollWidth - panel.clientWidth, plus - inner);
    });

  // iPhone 13 mini and iPhone SE (1st generation) widths.
  for (const width of [375, 320]) {
    test(`«1/3» and two-digit repetitions at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await startWorkout(page);
      for (let i = 0; i < 4; i++) await more(page).click();
      await expect(page.getByRole('group', { name: 'Повторения' }).locator('output')).toHaveText('12');
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => overrun(page)).toBeLessThanOrEqual(1);
      // A bit smaller than the 72 px they had.
      const size = await page.locator('.panel.figures .count').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(size).toBeLessThanOrEqual(60);
    });
  }
});

test('the set screen buttons fit their labels on one line', async ({ page }) => {
  await startWorkout(page);
  for (const name of [/завершить подход/i, /пропустить упражнение/i]) {
    const button = page.getByRole('button', { name });
    // One client rect per line of the label text.
    const lines = await button.locator('.group > span').evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
  }
});

test('the set screen: no shadow under the name, «1/3» tight, the divider spaced, the repetitions centred', async ({ page }) => {
  await startWorkout(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('text-shadow', 'none');

  const g = await page.locator('.panel.figures .cols').evaluate((cols) => {
    const [setCol, repsCol] = [...cols.children] as HTMLElement[];
    const count = setCol.querySelector('.big')!;
    const range = document.createRange();
    range.selectNodeContents(count);
    const text = range.getBoundingClientRect();
    const divider = repsCol.getBoundingClientRect().left; // its left border
    const box = (el: Element) => el.getBoundingClientRect();
    const reps = box(repsCol.querySelector('.reps')!);
    const less = box(repsCol.querySelector('.adjust')!);
    const label = box(repsCol.querySelector('.label')!);
    const cs = getComputedStyle(repsCol);
    const contentLeft = box(repsCol).left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const contentRight = box(repsCol).right - parseFloat(cs.paddingRight);
    return {
      countText: count.textContent,
      gapBefore: divider - text.right,
      gapAfter: less.left - divider,
      repsOffCentre: (reps.left + reps.right) / 2 - (contentLeft + contentRight) / 2,
      labelOffCentre: (label.left + label.right) / 2 - (contentLeft + contentRight) / 2,
    };
  });
  expect(g.countText).toBe('1/3');
  // «1/3» all in one colour, cream: the current set is not red.
  const colours = await page.locator('.panel.figures .count').evaluate((el) =>
    [el, ...el.querySelectorAll('*')].map((node) => getComputedStyle(node).color),
  );
  expect(new Set(colours)).toEqual(new Set(['rgb(247, 237, 224)']));
  // Room on both sides of the line between «1/3» and the − button.
  expect(g.gapBefore).toBeGreaterThanOrEqual(12);
  expect(g.gapAfter).toBeGreaterThanOrEqual(12);
  expect(Math.abs(g.repsOffCentre)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.labelOffCentre)).toBeLessThanOrEqual(1);
});

/** Renames the demo «Жим лёжа», the first exercise of Day 1; a workout copies the name when it starts. */
async function renameBenchPress(page: Page, name: string) {
  await page.goto('./#/exercises');
  await page.getByRole('link', { name: 'Жим лёжа' }).click();
  await page.getByLabel('Название').fill(name);
  await page.getByRole('button', { name: /сохранить/i }).click();
  await expect(page.getByRole('heading', { level: 1, name: /упражнения/i })).toBeVisible();
  await page.goto('./');
}

/** The set screen's exercise name: its lines, font size, and whether it runs past its box. */
const nameLayout = (page: Page) =>
  page.getByRole('heading', { level: 1 }).evaluate((h) => {
    const range = document.createRange();
    range.selectNodeContents(h);
    return {
      lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
      size: parseFloat(getComputedStyle(h).fontSize),
      overflow: h.scrollWidth - h.clientWidth,
    };
  });

test.describe('the exercise name takes at most three lines', () => {
  // iPhone 13 mini and iPhone SE (1st generation) widths.
  for (const width of [375, 320]) {
    for (const name of ['Стойка на руках у стены', 'Шраги в стойке на руках', 'Жим гантелей сидя на наклонной скамье']) {
      test(`«${name}» at ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 812 });
        await renameBenchPress(page, name);
        await startWorkout(page);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(name, 'i'));
        await page.evaluate(() => document.fonts.ready);
        await expect.poll(async () => (await nameLayout(page)).lines).toBeLessThanOrEqual(3);
        const g = await nameLayout(page);
        expect(g.overflow).toBeLessThanOrEqual(1);
        expect(g.size).toBeGreaterThanOrEqual(20);
      });
    }
  }

  test('a short name stays large', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await renameBenchPress(page, 'Жим');
    await startWorkout(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^жим$/i);
    await page.evaluate(() => document.fonts.ready);
    const g = await nameLayout(page);
    expect(g.lines).toBe(1);
    expect(g.size).toBe(96);
  });
});

test('a name on two lines has room between them; a one-line name keeps its place', async ({ page }) => {
  // Long enough to wrap at any phone width; the workout copies the name when it starts.
  await renameBenchPress(page, 'Жим лёжа на наклонной скамье');
  await startWorkout(page);

  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText(/жим лёжа на наклонной скамье/i);
  await page.evaluate(() => document.fonts.ready);
  const g = await heading.evaluate((h) => {
    const range = document.createRange();
    range.selectNodeContents(h);
    const tops = [...new Set([...range.getClientRects()].map((r) => Math.round(r.top * 10) / 10))];
    const cs = getComputedStyle(h);
    const size = parseFloat(cs.fontSize);
    return {
      lines: tops.length,
      spacing: tops.length > 1 ? (tops[1] - tops[0]) / size : 0,
      marginTop: parseFloat(cs.marginTop) / size,
      marginBottom: parseFloat(cs.marginBottom) / size,
    };
  });
  expect(g.lines).toBeGreaterThanOrEqual(2);
  // Baseline to baseline 1.1em (was 0.95em, where «Д» and «Ё» touched the other line).
  expect(g.spacing).toBeGreaterThanOrEqual(1.08);
  // The extra half-leading is taken back above and below, so a one-line name does not move.
  expect(g.marginTop).toBeCloseTo(-0.075, 2);
  expect(g.marginBottom).toBeCloseTo(-0.075, 2);
});

test('finishing a set starts its rest; past 0:00 the timer counts on below zero and pulses', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await expect(page.getByRole('heading', { name: /отдых/i })).toBeVisible();
  await expectTimer(page, 90);
  await expect(page.locator('.panel.next')).toContainText(/следующий подход/i);
  await expect(page.locator('.panel.next')).toContainText(/жим лёжа/i);
  await expect(page.getByRole('timer')).toHaveCSS('text-shadow', 'none');
  await expect(page.getByRole('timer')).toHaveCSS('animation-name', 'none');

  await page.clock.fastForward(60_000);
  await expectTimer(page, 30);
  // The rest does not end by itself.
  await page.clock.fastForward(35_000);
  await expectTimer(page, -5);
  await expect(page.getByRole('timer')).toHaveText(/^−00:0\d$/);
  await expect(page.getByRole('timer')).toHaveAttribute('aria-label', /отдых окончен/i);
  await expect(page.getByRole('heading', { name: /отдых/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /завершить подход/i })).toHaveCount(0);
  // It blinks in its own colour, and fits the screen with the minus sign.
  const timer = page.getByRole('timer');
  await expect(timer).not.toHaveCSS('animation-name', 'none');
  // Blinks once a second by fading the text colour, each fade at most 100 ms. Not by opacity: iPhone Safari
  // composites an opacity animation and did not redraw a time that changed while hidden (stuck at −00:01).
  const pulse = await timer.evaluate((el) => {
    const effect = el.getAnimations()[0].effect as KeyframeEffect;
    const frames = effect.getKeyframes();
    return {
      duration: Number(effect.getComputedTiming().duration),
      animatesOpacity: frames.some((k) => 'opacity' in k),
      frames: frames.map((k) => ({ offset: k.computedOffset!, value: String(k.color) })),
    };
  });
  expect(pulse.animatesOpacity).toBe(false);
  expect(pulse.duration).toBe(1000);
  const fades = pulse.frames.slice(1).filter((f, i) => f.value !== pulse.frames[i].value);
  expect(fades).toHaveLength(2);
  for (const f of fades) {
    const from = pulse.frames[pulse.frames.indexOf(f) - 1];
    expect((f.offset - from.offset) * pulse.duration).toBeLessThanOrEqual(100.5);
  }
  const fit = await timer.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return { left: r.left, right: r.right, width: document.documentElement.clientWidth };
  });
  expect(fit.left).toBeGreaterThanOrEqual(0);
  expect(fit.right).toBeLessThanOrEqual(fit.width);

  await page.clock.fastForward(60_000);
  await expectTimer(page, -65);
  await endRest(page);
  await expectSet(page, /жим лёжа/i, '2/3', 8);
});

test('the timer digits each take one width, so the time stays put; it stays centred, the minus at the left', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await page.evaluate(() => document.fonts.ready);
  const timer = page.getByRole('timer');
  const layout = () =>
    timer.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return {
        text: el.textContent,
        width: text.width,
        offCentre: (text.left + text.right) / 2 - (box.left + box.right) / 2,
        digits: [...el.querySelectorAll('.digit')].map((d) => d.getBoundingClientRect().width),
        first: el.firstElementChild!.getBoundingClientRect().left - text.left,
      };
    });
  await expectTimer(page, 90);
  const a = await layout();
  // «01:30» → «01:11»: «3» and «0» become two «1», the narrowest digit; the width stays.
  await page.clock.fastForward(19_000);
  await expectTimer(page, 71);
  await expect(timer).toHaveText(/^01:1\d$/);
  const b = await layout();
  expect(new Set([...a.digits, ...b.digits]).size).toBe(1);
  expect(Math.abs(b.width - a.width)).toBeLessThan(0.5);
  for (const g of [a, b]) expect(Math.abs(g.offCentre)).toBeLessThanOrEqual(1);
  // Past 0:00 the minus comes first, at the left, and the whole time is still centred.
  await page.clock.fastForward(75_000);
  await expect(timer).toHaveText(/^−00:0\d$/);
  const c = await layout();
  expect(c.text!.startsWith('−')).toBe(true);
  expect(Math.abs(c.first)).toBeLessThanOrEqual(1);
  expect(Math.abs(c.offCentre)).toBeLessThanOrEqual(1);
  expect(c.digits.every((w) => w === a.digits[0])).toBe(true);
});

// The blink starting at 0:00 lines up with the seconds by itself; the app reopened later must line up too.
for (const [name, gap] of [['at 0:00', 0], ['after reopening the app', 1], ['after reopening, mid-second', 1.6]] as const) {
  test(`past 0:00 the time changes only while the blink hides it, ${name}`, async ({ page }) => {
    await startWorkout(page);
    await complete(page);
    await page.clock.fastForward(95_000);
    const timer = page.getByRole('timer');
    await expect(timer).toHaveText(/^−00:0\d$/);
    if (gap) {
      await page.clock.fastForward(Math.round(gap * 1000) + 330);
      await page.reload();
    }
    await expect(timer).toHaveText(/^−00:\d\d$/);
    // Every frame for 3 s: the text, its colour's alpha, and the element's opacity.
    const samples = await timer.evaluate(async (el) => {
      const out: { text: string; alpha: number; rgb: string; opacity: number }[] = [];
      const end = performance.now() + 3000;
      while (performance.now() < end) {
        const cs = getComputedStyle(el);
        const [r, g, b, a = 1] = cs.color.match(/[\d.]+/g)!.map(Number);
        out.push({ text: el.textContent!, alpha: a, rgb: `${r},${g},${b}`, opacity: Number(cs.opacity) });
        await new Promise((r) => requestAnimationFrame(r));
      }
      return out;
    });
    const changes = samples.flatMap((s, i) => (i > 0 && s.text !== samples[i - 1].text ? [i] : []));
    expect(changes.length).toBeGreaterThanOrEqual(2);
    for (const i of changes) {
      expect(samples[i - 1].alpha, `before ${samples[i].text}`).toBeLessThan(0.05);
      expect(samples[i].alpha, `at ${samples[i].text}`).toBeLessThan(0.05);
    }
    // Shown in between, in cream; the element itself never fades.
    const shown = samples.filter((s) => s.alpha === 1);
    expect(shown.length).toBeGreaterThan(0);
    expect(new Set(shown.map((s) => s.rgb))).toEqual(new Set(['247,237,224']));
    expect(samples.every((s) => s.opacity === 1)).toBe(true);
  });
}

test('the rest screen has only «Завершить отдых», right under the timer', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await expect(page.getByRole('timer')).toBeVisible();
  for (const name of [/30 секунд/i, /пауза/i, /продолжить отдых/i]) {
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(page.locator('main').getByRole('button')).toHaveCount(1);
  const [stage, button, next] = await Promise.all([
    page.locator('.stage.rest').boundingBox(),
    page.getByRole('button', { name: /завершить отдых/i }).boundingBox(),
    page.locator('.panel.next').boundingBox(),
  ]);
  // Under the timer block, above the next set.
  expect(button!.y).toBeGreaterThanOrEqual(stage!.y + stage!.height - 1);
  expect(button!.y - (stage!.y + stage!.height)).toBeLessThan(40);
  expect(next!.y).toBeGreaterThan(button!.y + button!.height);
});

test('under the timer: no «До следующего…» or «Подход N из N», but their space stays', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await expect(page.getByRole('timer')).toBeVisible();
  const stage = page.locator('.stage.rest');
  await expect(stage).not.toContainText(/до следующего/i);
  await expect(stage).not.toContainText(/подход 2 из 3/i);
  // The button stays where it was below those two lines: the timer's bottom to the button is
  // still the two 21 px lines (line-height 1.1) and their gaps.
  const g = await page.evaluate(() => {
    const timer = document.querySelector('[role=timer]')!.getBoundingClientRect();
    const button = [...document.querySelectorAll('main button')].find((b) => /завершить отдых/i.test(b.textContent!))!;
    return { gap: button.getBoundingClientRect().top - timer.bottom };
  });
  expect(g.gap).toBeGreaterThanOrEqual(2 * 1.1 * 21 + 2 * 6);
  // The next set is still named in the panel below.
  await expect(page.locator('.panel.next')).toContainText(/2 из 3/i);
});

test('an over-run rest stays on screen after closing the app', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await expectTimer(page, 90);
  await page.clock.fastForward(100_000);
  await page.reload();
  await expectTimer(page, -10);
  await endRest(page);
  await expectSet(page, /жим лёжа/i, '2/3', 8);
});

test('the last set of an exercise rests before the next exercise', async ({ page }) => {
  await startWorkout(page);
  for (let i = 0; i < 2; i++) {
    await complete(page);
    await endRest(page);
  }
  await complete(page);
  await expect(page.locator('.panel.next')).toContainText(/следующее упражнение/i);
  await expect(page.locator('.panel.next')).toContainText(/подтягивания/i);
  await endRest(page);
  await expectSet(page, /подтягивания/i, '1/3', 10);
  await expect(page.getByText(/упражнение 2 из 4/i)).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
});

test('leaving needs no confirmation; the workout resumes and its rest timer kept running', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await expectTimer(page, 90);

  await page.getByRole('link', { name: /главная/i }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(/тренировка идёт/i)).toBeVisible();
  await page.clock.fastForward(60_000);

  await page.getByRole('link', { name: /продолжить тренировку/i }).click();
  await expectTimer(page, 30);

  // Away longer than the rest: the timer has run on below zero; the next set waits for the user.
  await page.getByRole('link', { name: /главная/i }).click();
  await page.clock.fastForward(120_000);
  await page.getByRole('link', { name: /продолжить тренировку/i }).click();
  await expectTimer(page, -90);
  await endRest(page);
  await expectSet(page, /жим лёжа/i, '2/3', 8);
});

test('the workout survives closing the app', async ({ page }) => {
  await startWorkout(page);
  await complete(page);
  await endRest(page);
  // The screen updates only after the state is saved, so closing now loses nothing.
  await expectSet(page, /жим лёжа/i, '2/3', 8);
  await page.reload();
  await expectSet(page, /жим лёжа/i, '2/3', 8);
});

test('skipping goes straight to the next exercise and is recorded as -/-/-', async ({ page }) => {
  await startWorkout(page);
  await skip(page);
  await expectSet(page, /подтягивания/i, '1/3', 10);
  await expect(page.getByRole('timer')).toHaveCount(0);

  for (let i = 0; i < 3; i++) await skip(page);
  await expect(page.getByText(/тренировка завершена/i)).toBeVisible();
  const first = page.getByRole('listitem').first();
  await expect(first).toContainText(/жим лёжа/i);
  await expect(first).toContainText('-/-/-');
  await expect(first).toContainText(/пропущено/i);
});

test('a full workout ends with a summary that shares as text', async ({ page }) => {
  await startWorkout(page);
  for (let i = 0; i < 3; i++) {
    await complete(page);
    if (i < 2) await endRest(page);
  }
  await endRest(page); // rest before the next exercise
  await complete(page); // Подтягивания, set 1
  await endRest(page);
  await skip(page); // the rest of Подтягивания
  await skip(page);
  // The last exercise: finishing its final set ends the workout without rest.
  for (let i = 0; i < 3; i++) {
    await complete(page);
    if (i < 2) await endRest(page);
  }

  await expect(page.getByText(/тренировка завершена/i)).toBeVisible();
  await expect(page).toHaveURL(/#\/workout\/[0-9a-f]+\/summary$/);
  const rows = page.getByRole('listitem');
  await expect(rows.nth(0)).toContainText('8/8/8');
  await expect(rows.nth(1)).toContainText('10/-/-');
  await expect(rows.nth(2)).toContainText('-/-/-');
  await expect(rows.nth(3)).toContainText('12/12/12');

  await page.getByRole('button', { name: /поделиться/i }).click();
  await expect.poll(async () => (await sharingResult(page)).shared).toBeTruthy();
  const { shared } = await sharingResult(page);
  expect(shared!.split('\n')).toEqual([
    'Атлетика · День 1 · Верх тела',
    '5 ноя 2026 · 1 мин',
    '',
    'Жим лёжа: 8/8/8',
    'Подтягивания: 10/-/-',
    'Жим гантелей стоя: -/-/-',
    'Тяга штанги в наклоне: 12/12/12',
  ]);
});

test('after finishing, home offers the next day', async ({ page }) => {
  await startWorkout(page);
  for (let i = 0; i < 4; i++) await skip(page);
  await page.getByRole('link', { name: /на главную/i }).click();
  await expect(page.getByText(/следующая тренировка/i)).toBeVisible();
  await expect(page.locator('section.next')).toContainText(/день 2/i);
  await expect(page.locator('section.next')).toContainText(/низ тела/i);
  await expect(page.getByRole('button', { name: /начать тренировку/i })).toBeVisible();
});

test('opening the workout screen with no workout in progress points back home', async ({ page }) => {
  await page.goto('./#/workout');
  await expect(page.getByText(/тренировка не начата/i)).toBeVisible();
  await page.getByRole('link', { name: /на главную/i }).click();
  await expect(page.getByRole('button', { name: /начать тренировку/i })).toBeVisible();
});

test('a day without exercises cannot be started', async ({ page }) => {
  // Remove Day 1's exercises so it is empty.
  await page.goto('./#/days');
  await page.getByRole('link', { name: /день 1/i }).first().click();
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: /^убрать /i }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: /убрать/i }).click();
  }
  await expect(page.getByText(/пока нет упражнений/i)).toBeVisible();
  await page.goto('./');
  await page.getByRole('button', { name: /начать тренировку/i }).click();
  await expect(page.getByRole('dialog')).toContainText(/в этом дне нет упражнений/i);
});

test.describe('sharing the summary', () => {
  const shareButton = (page: Page) => page.getByRole('button', { name: /поделиться/i });
  const copyButton = (page: Page) => page.getByRole('button', { name: /скопировать итоги/i });
  const copiedLabel = (page: Page) => page.locator('.corner .copied');
  const box = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });

  /** Finishes Day 1 by skipping every exercise, then reloads with the given share sheet. */
  async function openSummary(
    page: Page,
    share: Parameters<typeof stubSharing>[1],
    clipboard?: Parameters<typeof stubSharing>[2],
  ) {
    await startWorkout(page);
    for (let i = 0; i < 4; i++) await skip(page);
    await expect(page.getByText(/тренировка завершена/i)).toBeVisible();
    await stubSharing(page, share, clipboard);
    await page.reload();
    await expect(page.getByRole('listitem').first()).toBeVisible();
  }

  test('a cream share icon in the bottom right corner, the gutter from the edges; no text buttons', async ({ page }) => {
    await openSummary(page, 'share');
    const button = shareButton(page);
    await expect(button).toBeVisible();
    await expect(button.locator('svg[data-icon="share"]')).toHaveCount(1);
    await expect(button).toHaveText('');
    await expect(button).toHaveCSS('background-color', 'rgb(247, 237, 224)');
    await expect(page.getByRole('button', { name: /^копировать$/i })).toHaveCount(0);
    const g = await button.evaluate((b) => {
      const r = b.getBoundingClientRect();
      return {
        right: document.documentElement.clientWidth - r.right,
        bottom: innerHeight - r.bottom,
        width: r.width,
        height: r.height,
      };
    });
    expect(Math.abs(g.right - 18)).toBeLessThan(1);
    expect(Math.abs(g.bottom - 18)).toBeLessThan(1);
    expect(g.width).toBe(g.height);
    expect(g.width).toBe(54); // 10% smaller than the 60 px it was
    // It stays in the corner while the results scroll, and never covers the last of them.
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const lastBottom = await page.locator('main .actions-bottom').evaluate((el) => el.getBoundingClientRect().bottom);
    const buttonTop = await button.evaluate((b) => b.getBoundingClientRect().top);
    expect(lastBottom).toBeLessThanOrEqual(buttonTop);
  });

  test('a cream copy icon left of the share icon, level with it, 11 px apart', async ({ page }) => {
    await openSummary(page, 'share');
    await expect(copyButton(page).locator('svg[data-icon="copy"]')).toHaveCount(1);
    await expect(copyButton(page)).toHaveText('');
    await expect(copyButton(page)).toHaveCSS('background-color', 'rgb(247, 237, 224)');
    const copy = (await copyButton(page).boundingBox())!;
    const share = (await shareButton(page).boundingBox())!;
    expect(Math.abs(share.x - (copy.x + copy.width) - 11)).toBeLessThan(1);
    expect(Math.abs(share.y - copy.y)).toBeLessThan(1);
    expect(copy.width).toBe(share.width);
    expect(copy.height).toBe(share.height);
  });

  test('copying shows «Скопировано!» above the buttons, from the copy button’s left edge, for 2 s; nothing moves', async ({ page }) => {
    await openSummary(page, 'share');
    const before = await Promise.all(['.corner', '.results', '.actions-bottom'].map((s) => box(page, s)));
    await expect(copiedLabel(page)).toHaveCount(0);
    await copyButton(page).click();
    await expect(copiedLabel(page)).toHaveText(/скопировано!/i);
    await expect(page.getByRole('status')).toHaveText(/скопировано/i);
    const result = await sharingResult(page);
    expect(result.copied!.split('\n')[0]).toBe('Атлетика · День 1 · Верх тела');
    expect(result.shareCalls ?? 0).toBe(0);

    const after = await Promise.all(['.corner', '.results', '.actions-bottom'].map((s) => box(page, s)));
    expect(after).toEqual(before);
    const label = await box(page, '.corner .copied');
    const corner = after[0];
    expect(label.bottom).toBeLessThanOrEqual(corner.top - 4);
    expect(Math.abs(label.left - (await copyButton(page).boundingBox())!.x)).toBeLessThanOrEqual(1);
    expect(label.right).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    // Cream text on the page background, no box of its own; Roboto Condensed, regular, as typed.
    await expect(copiedLabel(page)).toHaveCSS('color', 'rgb(247, 237, 224)');
    await expect(copiedLabel(page)).toHaveCSS('font-family', /Roboto Condensed/);
    await expect(copiedLabel(page)).toHaveCSS('font-weight', '400');
    await expect(copiedLabel(page)).toHaveCSS('text-transform', 'none');
    await expect(copiedLabel(page)).toHaveText('Скопировано!');
    await expect(copiedLabel(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    await page.clock.fastForward(2500);
    await expect(copiedLabel(page)).toHaveCount(0);
  });

  test('«На главную» follows the results with a natural gap; «Скопировано» takes no room', async ({ page }) => {
    await openSummary(page, 'none');
    const g = await page.evaluate(() => {
      const rows = document.querySelectorAll('ul.results li');
      const last = rows[rows.length - 1].getBoundingClientRect();
      const button = [...document.querySelectorAll('main a')].find((a) => /на главную/i.test(a.textContent!))!;
      const status = document.querySelector('[role=status]')!.getBoundingClientRect();
      return { gap: button.getBoundingClientRect().top - last.bottom, statusSize: [status.width, status.height] };
    });
    // It was ~51 px: a reserved line for «Скопировано» plus two gaps.
    expect(g.gap).toBeGreaterThanOrEqual(12);
    expect(g.gap).toBeLessThanOrEqual(24);
    expect(g.statusSize[0]).toBeLessThanOrEqual(1);
    expect(g.statusSize[1]).toBeLessThanOrEqual(1);
    // Screen readers still hear it after copying.
    await copyButton(page).click();
    await expect(page.getByRole('status')).toHaveText(/скопировано/i);
  });

  test('«Поделиться» opens the share sheet with the summary text, and copies nothing', async ({ page }) => {
    await openSummary(page, 'share');
    await shareButton(page).click();
    await expect.poll(async () => (await sharingResult(page)).shared).toBeTruthy();
    const result = await sharingResult(page);
    expect(result.shared!.split('\n').slice(0, 4)).toEqual([
      'Атлетика · День 1 · Верх тела',
      '5 ноя 2026 · 1 мин',
      '',
      'Жим лёжа: -/-/-',
    ]);
    expect(result.shareCalls).toBe(1);
    expect(result.copied).toBeUndefined();
    await expect(page.getByRole('status')).toHaveText('');
    await expect(copiedLabel(page)).toHaveCount(0);
  });

  test('closing the share sheet does nothing', async ({ page }) => {
    await openSummary(page, 'abort');
    await shareButton(page).click();
    await expect.poll(async () => (await sharingResult(page)).shareCalls).toBe(1);
    const result = await sharingResult(page);
    expect(result.copied).toBeUndefined();
    await expect(page.getByRole('status')).toHaveText('');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/summary$/);
    // It can be opened again.
    await shareButton(page).click();
    await expect.poll(async () => (await sharingResult(page)).shareCalls).toBe(2);
  });

  test('a second tap while the share sheet is open does not open another', async ({ page }) => {
    await openSummary(page, 'pending');
    await shareButton(page).click();
    await expect.poll(async () => (await sharingResult(page)).shareCalls).toBe(1);
    await shareButton(page).click();
    await shareButton(page).click();
    expect((await sharingResult(page)).shareCalls).toBe(1);
    expect((await sharingResult(page)).copied).toBeUndefined();
  });

  test('when sharing is refused, the text is copied instead', async ({ page }) => {
    await openSummary(page, 'fail');
    await shareButton(page).click();
    await expect(page.getByRole('status')).toHaveText(/скопировано/i);
    await expect(copiedLabel(page)).toBeVisible();
    const result = await sharingResult(page);
    expect(result.shareCalls).toBe(1);
    expect(result.copied).toContain('Атлетика · День 1 · Верх тела');
  });

  test('without a share sheet (e.g. Firefox on a PC) only the copy button, in the corner', async ({ page }) => {
    await openSummary(page, 'none');
    await expect(shareButton(page)).toHaveCount(0);
    const right = await copyButton(page).evaluate((b) => document.documentElement.clientWidth - b.getBoundingClientRect().right);
    expect(Math.abs(right - 18)).toBeLessThan(1);
    await copyButton(page).click();
    await expect(page.getByRole('status')).toHaveText(/скопировано/i);
    // Wider than the one button under it: right-aligned with it, so it stays on screen.
    const label = await box(page, '.corner .copied');
    const button = (await copyButton(page).boundingBox())!;
    expect(Math.abs(label.right - (button.x + button.width))).toBeLessThanOrEqual(1);
    const result = await sharingResult(page);
    expect(result.copied!.split('\n')[0]).toBe('Атлетика · День 1 · Верх тела');
    expect(result.shared).toBeUndefined();
  });

  test('when copying fails too, the text is shown to copy by hand', async ({ page }) => {
    await openSummary(page, 'none', 'fail');
    await copyButton(page).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(/не удалось скопировать/i);
    await expect(dialog).toContainText('Атлетика · День 1 · Верх тела');
    await expect(page.getByRole('status')).toHaveText('');
    await expect(copiedLabel(page)).toHaveCount(0);
  });

  test('no accessibility violations on the summary without a share sheet', async ({ page }) => {
    await openSummary(page, 'none');
    await page.evaluate(() => document.fonts.ready);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

for (const [name, open] of [
  ['set', async (page: Page) => startWorkout(page)],
  ['rest', async (page: Page) => (await startWorkout(page), await complete(page))],
  ['summary', async (page: Page) => (await startWorkout(page), await skip(page), await skip(page), await skip(page), await skip(page))],
] as const) {
  test(`no accessibility violations on the ${name} screen`, async ({ page }) => {
    await open(page);
    await page.evaluate(() => document.fonts.ready);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
