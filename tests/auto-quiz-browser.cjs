const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const chrome = process.env.MUZLOTO_CHROME || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const site = process.env.QUIZ_URL || 'http://localhost:3000/quiz/';
const button = (page, name) => page.getByRole('button', { name, exact: true });
(async () => {
  const browser = await chromium.launch({ executablePath: chrome });
  const errors = [];
  try {
    async function open(url, screen = false) {
      const page = await browser.newPage(
        screen
          ? { viewport: { width: 1280, height: 720 } }
          : { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
      );
      page.setDefaultTimeout(15500);
      page.on('pageerror', (err) => {
        errors.push(err.message);
        console.log('page error', err.message);
      });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      return page;
    }
    const host = await open(site);
    await host.locator('.auto-entry').waitFor();
    await host.locator('.auto-entry').click();
    const setup = host.getByRole('dialog', { name: 'Без ведущего' });
    await setup.locator('select[name=pack]').selectOption('quick');
    await button(setup, 'Создать комнату').click();
    await host.locator('.auto-lobby').waitFor();
    await button(host, 'Я тоже играю').click();
    await host.locator('dialog input').fill('Стас');
    await button(host, 'Войти').click();
    await button(host, '10 с').click();
    const join = await host.locator('a[href*="?play="]').first().getAttribute('href');
    const tv = await open(site, true);
    await tv.getByRole('link', { name: 'Это экран ТВ' }).click();
    await tv.locator('#pair-code').filter({ hasText: /^[0-9]{4}$/ }).waitFor();
    await button(host, 'Подключить ТВ').click();
    await host.locator('input[name=pin]').fill(await tv.locator('#pair-code').innerText());
    await button(host, 'Подключить').click();
    await tv.locator('#join-qr').waitFor();
    const phone = await open(join);
    await phone.locator('input[name=name]').fill('Катя');
    await button(phone, 'Войти').click();
    await phone.getByText('Ты в игре', { exact: true }).waitFor();
    await host.getByText('2/12', { exact: true }).waitFor();
    await button(host, 'Начать игру').click();
    const live = () => host.evaluate(async () => (await (await import('./storage.mjs')).read('live')).game);
    const screens = [host, tv, phone];
    for (let n = 1; n <= 12; n++) {
      await Promise.all(screens.map((p) => p.locator('.auto-card[data-number="' + n + '"] .auto-options').waitFor()));
      const game = await live();
      const card = game.auto.deck[n - 1];
      const correct = await host.evaluate(async (id) => {
        const { read } = await import('./storage.mjs');
        const state = await read('live');
        const { findQuestion } = await import('./game.mjs?v=24');
        return findQuestion(await read('live-pack-' + state.room), id).answer;
      }, card.id);
      const pick = card.choices.indexOf(correct);
      assert.ok(pick >= 0);
      if (n === 1) {
        await button(host, 'Пауза').click();
        await phone.getByText('Игра на паузе', { exact: true }).waitFor();
        assert(await phone.locator('.auto-option').first().isDisabled());
        await host.reload({ waitUntil: 'domcontentloaded' });
        await button(host, 'Продолжить игру').click();
        await phone.locator('.auto-option:enabled').first().waitFor();
        await phone.context().setOffline(true);
        await phone.locator('.auto-option').nth(pick).click();
        await phone.waitForTimeout(500);
        await phone.context().setOffline(false);
        await phone.getByText('Ответ принят', { exact: true }).waitFor();
        await phone.reload({ waitUntil: 'domcontentloaded' });
        await phone.getByText('Ответ принят', { exact: true }).waitFor();
        assert.equal(await phone.locator('.auto-option.picked').count(), 1);
      } else if (n === 3) {
        // Another player's vote arrives before the creator lifts their finger.
        const option = host.locator('.auto-option').nth(pick);
        const box = await option.boundingBox();
        await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await host.mouse.down();
        await phone
          .locator('.auto-option')
          .nth((pick + 1) % 4)
          .click();
        await host.getByText('Ответили 1 из 2', { exact: true }).waitFor();
        await host.mouse.up();
      } else if (n !== 2) {
        await phone
          .locator('.auto-option')
          .nth((pick + 1) % 4)
          .click();
      }
      if (n !== 3) await host.locator('.auto-option').nth(pick).click();
      await Promise.all(screens.map((p) => p.locator('.auto-fact').waitFor()));
      for (const p of screens) {
        await p
          .locator('[data-seconds-left]')
          .filter({ hasText: /[0-7] с/ })
          .waitFor();
        assert.equal(await p.locator('.auto-option.correct').count(), 1);
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }
      assert(await tv.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'TV overflow ' + n);
      console.log('Revealed', n, (await live()).players[game.auto.seat].score);
    }
    await Promise.all(screens.map((p) => p.locator('.result, .player-panel h1').first().waitFor()));
    const end = await live();
    assert.equal(end.phase, 'results');
    assert.equal(end.players[end.auto.seat].score, 2100);
    assert.equal(Object.values(end.players).find((p) => p.name === 'Катя').score, 100);
    await button(host, 'Сыграть ещё').click();
    await phone.getByText('Ты в игре', { exact: true }).waitFor();
    const next = await live();
    assert.equal(next.phase, 'lobby');
    assert.equal(next.auto.seat, end.auto.seat);
    assert.equal(
      next.auto.deck.some((q) => end.auto.deck.some((o) => o.id === q.id)),
      false
    );
    assert.deepEqual(errors, []);
    console.log('PASS 12 questions, offline, timeout, pause/reload, scoring and rematch');

    // The setup must store the library pack and the selected length, not deal the warm-up.
    const libraryHost = await open(site);
    await libraryHost.getByRole('radio', { name: /Dota 2 и видеоигры/ }).click();
    await button(libraryHost, 'Играть без ведущего').click();
    const librarySetup = libraryHost.getByRole('dialog', { name: 'Без ведущего' });
    const packSelect = librarySetup.locator('select[name=pack]');
    await packSelect.locator('option[value=dota]').waitFor({ state: 'attached' });
    assert.equal(await packSelect.inputValue(), 'dota');
    await librarySetup.locator('select[name=length]').selectOption('full');
    await button(librarySetup, 'Создать комнату').click();
    await libraryHost.locator('.auto-lobby').getByRole('heading', { name: 'Dota 2 и видеоигры' }).waitFor();
    const libraryGame = await libraryHost.evaluate(async () => (await (await import('./storage.mjs')).read('live')).game.auto);
    assert.equal(libraryGame.format, 'full');
    assert.equal(libraryGame.deck.length, 73);
    assert.deepEqual(errors, []);
    console.log('PASS full library pack selected from the home screen');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err.stack);
  process.exitCode = 1;
});
