const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright-core');

const site = process.env.QUIZ_URL || 'http://localhost:3000/quiz/';
const chrome = process.env.MUZLOTO_CHROME || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const names = Array.from({ length: 11 }, (_, index) => `Участник ${index + 1} из команды`);
const button = (page, name) => page.getByRole('button', { name, exact: true });
// During a game the service buttons of the host fold into «Меню».
// A tap that lands on a new button under the finger sooner than this is ignored as a double tap.
const unhurried = page => page.waitForTimeout(450);

async function closeRoom(page) {
  if (!await button(page, 'Закрыть комнату').isVisible()) await page.locator('.room-menu summary').click();
  await button(page, 'Закрыть комнату').click();
}

async function run() {
  const browser = await chromium.launch({ executablePath: chrome });
  const errors = [];
  async function open(context, url) {
    const page = await context.newPage();
    page.setDefaultTimeout(18000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    return page;
  }
  try {
    const phoneHost = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const bigScreen = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await bigScreen.addInitScript(() => { delete window.BroadcastChannel; });
    const host = await open(phoneHost, site);
    await host.evaluate(async image => {
      const { demoPack } = await import('./game.mjs?v=22');
      const { write } = await import('./storage.mjs');
      const draft = structuredClone(demoPack);
      draft.rounds[0].categories[0].questions[3].image = image;
      await write('draft', draft);
    }, 'data:image/webp;base64,' + fs.readFileSync(require('node:path').join(__dirname, '../quiz/media/new-bag-amber.webp')).toString('base64'));
    await host.reload({ waitUntil: 'domcontentloaded' });
    await button(host, 'Создать комнату').click();
    await host.locator('#join-qr canvas').waitFor({ state: 'attached' });
    const joinUrl = await host.getByRole('link', { name: /Открыть игрока/ }).getAttribute('href');
    const tvUrl = await host.getByRole('link', { name: /Экран ТВ/ }).getAttribute('href');
    assert.notEqual(new URL(joinUrl).searchParams.get('play'), new URL(tvUrl).searchParams.get('tv'));
    const tv = await open(bigScreen, tvUrl);
    await tv.getByText('Собираем игроков', { exact: true }).waitFor();
    await tv.locator('#join-qr canvas').waitFor({ state: 'attached' });
    assert.match(await tv.locator('.join-link').textContent(), /\?play=[a-f0-9]{24}$/, 'The TV lobby shows the player link');
    assert.equal(await tv.getByRole('button', { name: 'Начать игру', exact: true }).count(), 0);
    const players = [];

    for (let index = 0; index < names.length; index += 4) {
      const batch = await Promise.all(names.slice(index, index + 4).map(async name => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const phone = await open(context, joinUrl);
        await phone.getByRole('textbox', { name: 'Имя на табло' }).fill(name);
        await button(phone, 'Войти').click();
        await phone.getByRole('heading', { name: 'Ты в игре' }).waitFor();
        return phone;
      }));
      players.push(...batch);
    }
    await host.getByText('11/12', { exact: true }).waitFor();
    console.log('11 players joined');

    await button(host, 'Начать игру').click();
    await tv.locator('.round-board').waitFor();
    assert.equal(await tv.locator('.round-board .value').count(), 24);
    await tv.getByRole('heading', { name: 'Договори фразу' }).waitFor();
    const scores = tv.locator('.score-panel');
    const boardNames = await scores.locator('.scores li span').allTextContents();
    assert.deepEqual([...boardNames].sort(), [...names].sort());
    const scoreBottom = await scores.evaluate(element => element.getBoundingClientRect().bottom);
    if (process.env.QUIZ_SCREENSHOT) await tv.screenshot({ path: process.env.QUIZ_SCREENSHOT });
    await host.locator('[data-id=c0q0]').click();
    await tv.waitForFunction(() => document.querySelector('.question-image[src="media/new-bag-phone.webp"]')?.naturalWidth > 0);
    await Promise.all(players.map(phone => button(phone, 'Жди сигнала').waitFor()));
    assert.equal(await tv.getByText('Жмите кнопку!', { exact: true }).count(), 0);
    // A square picture is the tallest case: two rows of scores must still fit a 720p screen.
    const overflow = await tv.evaluate(async () => {
      const image = document.querySelector('.question-image');
      const before = image.src;
      image.src = 'packs/media/7852f39d392e.webp';
      await image.decode();
      const extra = Math.round(document.querySelector('.score-panel').getBoundingClientRect().bottom + scrollY - innerHeight);
      image.src = before;
      await image.decode();
      return extra;
    });
    assert.ok(overflow <= 0, `The TV question with a square picture and 11 players fits the screen (${overflow}px over)`);
    await players[1].locator('.buzzer').click({ force: true });
    await button(players[1], 'Рано! Подожди').waitFor();
    assert.equal(await host.locator('.answering').count(), 0, 'A press before the signal does not reach the host');
    await button(host, 'Принимать ответы').click();
    await tv.getByText('Жмите кнопку!', { exact: true }).waitFor();
    await Promise.all(players.map(phone => button(phone, 'Ответить').waitFor()));
    assert.equal(await players[1].locator('.buzzer').getAttribute('aria-disabled'), 'false', 'The false start block ends after a second');
    const held = players[0].locator('.buzzer');
    await held.evaluate(element => { window.heldBuzzer = element; });
    const rect = await held.boundingBox();
    await players[0].mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await players[0].mouse.down();
    await Promise.all(players.slice(1).map(phone => phone.evaluate(() => document.querySelector('.buzzer').click())));
    await Promise.all(players.slice(1).map(phone => phone.getByRole('button', { name: /^(Отвечай вслух|Ты в очереди)$/ }).waitFor()));
    assert.equal(await held.evaluate(element => element === window.heldBuzzer), true, 'A press in progress must survive other players buzzing');
    // Over a real network another press may reach the host first: the held one is then queued, but still counted.
    assert.equal(await players[0].getByRole('button', { name: /^(Отвечай вслух|Ты в очереди)$/ }).count(), 1, 'The touch counts when the finger lands, before it lifts');
    await players[0].mouse.up();
    await Promise.all(players.map(phone => phone.getByRole('button', { name: /^(Отвечай вслух|Ты в очереди)$/ }).waitFor()));
    const labels = await Promise.all(players.map(phone => phone.locator('.buzzer').textContent()));
    assert.equal(labels.filter(label => label.includes('Отвечай вслух')).length, 1);
    assert.equal(labels.filter(label => label.includes('Ты в очереди')).length, 10);
    const firstName = (await host.locator('.answering').innerText()).trim();
    await button(host, '−100 · Неверно').click();
    await host.waitForFunction(previous => document.querySelector('.answering')?.textContent !== previous, firstName);
    const winnerName = (await host.locator('.answering').innerText()).trim();
    await button(host, '+100 · Верно').click();
    const winner = players[names.indexOf(winnerName)];
    await winner.getByText('100 очков', { exact: true }).waitFor();
    await winner.reload({ waitUntil: 'domcontentloaded' });
    await winner.getByText('100 очков', { exact: true }).waitFor();
    assert.equal(await winner.locator('.player-seat strong').textContent(), winnerName);
    assert.equal(await host.locator('.score-panel .scores li').count(), names.length);
    console.log('11 presses, queue, scoring and player reconnect verified');

    await button(host, 'К табло').click();
    await tv.locator('.player-cards li.choosing', { hasText: winnerName }).waitFor();
    await tv.getByText('Выбирает вопрос:').waitFor();
    await host.locator('[data-id=c0q3]').click();
    // «Кот в мешке»: the question stays closed on the TV and on the phones until the host hands it over.
    await tv.getByRole('heading', { name: 'Кот в мешке' }).waitFor();
    await tv.getByText(`${winnerName} отдаёт вопрос другому игроку`, { exact: true }).waitFor();
    assert.equal(await tv.locator('.question-image').count(), 0);
    await players[0].getByRole('heading', { name: 'Кот в мешке' }).waitFor();
    assert.equal(await players[0].locator('.buzzer').count(), 0);
    assert.equal(await host.locator('.heirs [data-action=assign]').count(), names.length - 1, 'The chooser cannot keep the cat');
    await button(host, 'Дать ответить всем').click();
    await tv.waitForFunction(() => document.querySelector('.question-image[src^="data:image/webp;base64,"]')?.naturalWidth > 0);
    await tv.reload({ waitUntil: 'domcontentloaded' });
    await tv.waitForFunction(() => document.querySelector('.question-image[src^="data:image/webp;base64,"]')?.naturalWidth > 0);
    await Promise.all(players.map(phone => button(phone, 'Ответить').waitFor()));
    await tv.locator('#timer[data-kind=buzz]:not([hidden])').waitFor();
    // A pause stops the buttons and the clock on every screen.
    await button(host, 'Пауза').click();
    await tv.locator('.pause-veil').waitFor();
    await button(players[0], 'Пауза').waitFor();
    assert.equal(await button(players[0], 'Пауза').isDisabled(), true);
    await button(host, 'Продолжить игру').click();
    await tv.locator('.pause-veil').waitFor({ state: 'detached' });
    await button(players[0], 'Ответить').waitFor();
    await button(host, 'Открыть ответ').click();
    await button(host, 'К табло').click();
    for (const [title, next, category] of [['К раунду 2', 'Знакомые лица и звуки', 'Угадай инструмент'], ['К раунду 3', 'Всё знакомое', 'Пословица по картинке']]) {
      host.once('dialog', dialog => dialog.accept());
      await button(host, title).click();
      await button(host, 'Начать раунд').click();
      await tv.getByRole('heading', { name: next, exact: true }).waitFor();
      await tv.getByRole('heading', { name: category, exact: true }).waitFor();
      if (category === 'Угадай инструмент') {
        await host.locator('[data-id=r1c5q3]').click();
        await tv.waitForFunction(() => document.querySelector('.question-image[src="media/family-sax.webp"]')?.naturalWidth > 0);
        const image = await tv.locator('.question-image').elementHandle();
        await host.reload({ waitUntil: 'domcontentloaded' });
        await button(host, 'Открыть ответ').waitFor();
        await host.waitForFunction(link => document.querySelector('[data-tv]')?.href === link, tvUrl);
        const sameBrowserTv = await open(phoneHost, tvUrl);
        await sameBrowserTv.waitForFunction(() => document.querySelector('.question-image[src="media/family-sax.webp"]')?.naturalWidth > 0);
        await sameBrowserTv.close();
        assert.equal(await image.evaluate(element => element.isConnected), true, 'An unchanged TV refresh keeps the image in place');
        assert.equal(await tv.getByText('Саксофон.', { exact: true }).count(), 0);
        await host.getByRole('button', { name: 'Дать подсказку', exact: true }).click();
        await tv.getByText('Знаменитое соло в песне «Кэрлесс виспер» сыграно на этом инструменте.', { exact: true }).waitFor();
        await button(host, 'Открыть ответ').click();
        await tv.getByText('Саксофон.', { exact: true }).waitFor();
        await button(host, 'К табло').click();
      }
    }
    host.once('dialog', dialog => dialog.accept());
    await button(host, 'Перейти в финал').click();
    await tv.getByText('Финал · Игрушка из детства', { exact: true }).waitFor();
    const writer = players.find(phone => phone !== winner);
    const writerInput = writer.getByRole('textbox', { name: 'Твой ответ' });
    await writerInput.fill('Пишу ответ');
    await writerInput.evaluate(input => {
      window.savedQuizInput = input;
      window.previousQuizScores = document.querySelector('.scores');
      input.setSelectionRange(4, 4);
    });

    async function submit(phone, answer, wager = 0) {
      await phone.getByRole('textbox', { name: 'Твой ответ' }).fill(answer);
      await phone.getByRole('spinbutton').fill(String(wager));
      await button(phone, 'Зафиксировать ответ').click();
      await phone.getByRole('heading', { name: 'Ответ принят' }).waitFor();
    }

    await submit(winner, 'Кубик Рубика', 50);
    await writer.waitForFunction(() => document.querySelector('.scores') !== window.previousQuizScores);
    assert.equal(await writerInput.evaluate(input => input === window.savedQuizInput && input === document.activeElement &&
      input.selectionStart === 4 && input.value === 'Пишу ответ'), true, 'Another player submitting must not replace a focused answer field');
    assert.equal(await tv.getByText('Кубик Рубика', { exact: true }).count(), 0);
    await Promise.all(players.filter(phone => phone !== winner).map((phone, index) => submit(phone, `Ответ ${index + 1}`)));
    await host.getByText('11/11', { exact: true }).waitFor();
    await host.getByRole('checkbox', { name: /Кубик Рубика/ }).check();
    const wrong = host.getByRole('checkbox', { name: /Ответ 1$/ });
    const wrongId = await wrong.getAttribute('data-correct');
    const savedGrade = checked => host.waitForFunction(async ({ id, checked }) => {
      const { read } = await import('./storage.mjs');
      return (await read('live')).finalChecks.includes(id) === checked;
    }, { id: wrongId, checked });
    await wrong.check();
    await savedGrade(true);
    await wrong.uncheck();
    await savedGrade(false);
    await host.reload({ waitUntil: 'domcontentloaded' });
    await host.getByText('11/11', { exact: true }).waitFor();
    assert.equal(await host.getByRole('checkbox', { name: /Кубик Рубика/ }).isChecked(), true);
    assert.equal(await wrong.isChecked(), false);
    const locker = await open(phoneHost, site);
    await locker.evaluate(() => new Promise(resolve => {
      const request = indexedDB.open('vne-ocheredi');
      request.onsuccess = () => {
        const store = request.result.transaction('drafts', 'readwrite').objectStore('drafts');
        const hold = () => {
          if (!window.unlockFinalChecks) store.get('live').onsuccess = hold;
        };
        hold();
        resolve();
      };
    }));
    const reloaded = host.waitForEvent('domcontentloaded');
    await wrong.evaluate(input => {
      input.click();
      location.reload();
    });
    await reloaded;
    await locker.evaluate(() => { window.unlockFinalChecks = true; });
    await locker.close();
    await wrong.waitFor();
    assert.equal(await wrong.isChecked(), true);
    await wrong.uncheck();
    await savedGrade(false);
    const staleHost = await open(phoneHost, host.url());
    const staleGrade = staleHost.getByRole('checkbox', { name: /Кубик Рубика/ });
    await staleGrade.waitFor();
    assert.equal(await staleGrade.isChecked(), true);
    await button(host, 'Открыть ставки').click();
    await tv.getByRole('heading', { name: 'Открываем ставки' }).waitFor();
    assert.equal(await tv.getByText('Кубик Рубика').count(), 0, 'A stake stays closed until the host opens it');
    await unhurried(host);
    await button(host, 'Сразу итоги').click();
    await tv.getByText('150 очков', { exact: true }).waitFor();
    await staleGrade.uncheck();
    await host.reload({ waitUntil: 'domcontentloaded' });
    await host.locator('.result').getByText('150 очков', { exact: true }).waitFor();
    await staleHost.close();
    assert.equal(await tv.locator('.scores li').count(), names.length);
    assert.equal(await tv.locator('.verdicts li').count(), names.length);
    assert.ok(scoreBottom <= 720, `TV scores should all fit at 1280×720, found bottom at ${scoreBottom}px`);
    host.once('dialog', dialog => dialog.accept());
    await closeRoom(host);
    await tv.getByText('Комната закрыта.', { exact: true }).waitFor();

    // A converted pack: picture question, picture answer, and answering in turns.
    await host.getByRole('radio', { name: /Знаки зодиака, кроссовки и бренды/ }).click();
    await host.locator('.home-deck').getByText('Нарисовали кроссовки', { exact: true }).waitFor();
    await button(host, 'Создать комнату').click();
    await host.locator('#join-qr canvas').waitFor({ state: 'attached' });
    assert.equal(await host.locator('.lobby-copy h1').textContent(), 'Знаки зодиака, кроссовки и бренды');
    const packTv = await open(bigScreen, await host.getByRole('link', { name: /Экран ТВ/ }).getAttribute('href'));
    const packJoin = await host.getByRole('link', { name: /Открыть игрока/ }).getAttribute('href');
    const seats = [];
    for (const name of ['Аня', 'Боря']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const phone = await open(context, packJoin);
      await phone.getByRole('textbox', { name: 'Имя на табло' }).fill(name);
      await button(phone, 'Войти').click();
      await phone.getByRole('heading', { name: 'Ты в игре' }).waitFor();
      seats.push(phone);
    }
    await host.getByText('2/12', { exact: true }).waitFor();
    await button(host, 'По очереди').click();
    await host.getByRole('button', { name: 'По очереди', exact: true, pressed: true }).waitFor();
    await button(host, 'Начать игру').click();
    await packTv.getByText('Выбирает и отвечает первым:').waitFor();
    await seats[0].getByRole('heading', { name: 'Твой ход' }).waitFor();
    await seats[1].getByRole('heading', { name: 'Ход: Аня' }).waitFor();
    await host.locator('[data-id=c1q0]').click();
    await packTv.waitForFunction(() => /^packs\/media\/[a-f0-9]{12}\.webp$/.test(document.querySelector('.question-image')?.getAttribute('src')) &&
      document.querySelector('.question-image').naturalWidth > 0);
    const questionPhoto = await packTv.locator('.question-image').getAttribute('src');
    await button(seats[0], 'Отвечай вслух').waitFor();
    assert.equal(await button(seats[1], 'Отвечает Аня').isDisabled(), true);
    assert.equal(await button(host, 'Принимать ответы').count(), 0);
    await button(host, '−100 · Неверно').click();
    await button(seats[1], 'Отвечай вслух').waitFor();
    await packTv.getByText('Отвечает Боря', { exact: true }).waitFor();
    await button(host, '+100 · Верно').click();
    await packTv.waitForFunction(previous => document.querySelector('.question-image')?.getAttribute('src') !== previous &&
      document.querySelector('.question-image')?.naturalWidth > 0, questionPhoto);
    await packTv.getByText('adidas (Gazelle)', { exact: true }).waitFor();
    await button(host, 'К табло').click();
    await seats[1].getByRole('heading', { name: 'Твой ход' }).waitFor();

    // A modifier card: nobody answers, the host applies it to the score by hand.
    await host.locator('[data-id=c4q4]').click();
    await packTv.getByRole('heading', { name: 'Плюс на минус' }).waitFor();
    await packTv.getByText('Модификатор получает Боря', { exact: true }).waitFor();
    for (const seat of seats) {
      await seat.getByRole('heading', { name: 'Модификатор' }).waitFor();
      assert.equal(await seat.locator('.buzzer').count(), 0, 'A modifier shows no answer button');
    }
    assert.equal(await host.locator('[data-action=open], [data-action=judge], .answer-detail').count(), 0);
    await host.getByRole('button', { name: 'Изменить счёт: Боря' }).click();
    const sheet = host.locator('.score-dialog');
    assert.equal(await sheet.getByRole('spinbutton', { name: 'Новый счёт' }).inputValue(), '100');
    await sheet.getByRole('button', { name: 'Плюс на минус' }).click();
    await sheet.getByRole('button', { name: '−500' }).click();
    assert.equal(await sheet.getByRole('spinbutton', { name: 'Новый счёт' }).inputValue(), '-600');
    await sheet.getByRole('button', { name: 'Сохранить' }).click();
    await seats[1].locator('.player-seat span', { hasText: '-600 очков' }).waitFor();
    await unhurried(host);
    await host.getByRole('button', { name: 'Изменить счёт: Аня' }).click();
    await host.locator('.score-dialog').getByRole('button', { name: '+1000' }).click();
    await host.mouse.click(4, 4);
    await host.locator('.score-dialog').waitFor({ state: 'detached' });
    await seats[0].locator('.player-seat span', { hasText: '-100 очков' }).waitFor();
    await button(host, 'К табло').click();
    await packTv.locator('.scores li', { hasText: 'Боря' }).filter({ hasText: '-600' }).waitFor();
    assert.equal(await host.locator('[data-id=c4q4]').isDisabled(), true, 'A played modifier is spent');
    await seats[0].getByRole('heading', { name: 'Твой ход' }).waitFor();

    // A sign drawn in black on a transparent background must not turn into a black square.
    await host.locator('[data-id=c0q1]').click();
    await packTv.waitForFunction(() => document.querySelector('.question-image')?.naturalWidth > 0);
    const [corner, ink] = await packTv.locator('.question-image').evaluate(image => {
      const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let i = 0; i < pixels.length; i += 4) dark += pixels[i] < 60;
      return [pixels[0], dark / (pixels.length / 4)];
    });
    assert.ok(corner > 200 && ink > .03 && ink < .6, `The zodiac sign is visible on its sheet (corner ${corner}, ink ${ink.toFixed(2)})`);
    await button(seats[0], 'Отвечай вслух').waitFor();
    assert.equal(await seats[1].locator('.player-photo').getAttribute('src'), await packTv.locator('.question-image').getAttribute('src'),
      'The phone repeats the picture for those who sit far from the TV');
    await button(host, 'Открыть ответ').click();
    await packTv.locator('.question.answered h1.revealed').waitFor();
    await seats[0].getByRole('heading', { name: 'Ответ', exact: true }).waitFor();
    await button(host, 'К табло').click();

    // The final: themes are struck out in turn, on a phone or by the host, and the stakes open one by one.
    for (const title of ['К раунду 2', 'К раунду 3']) {
      host.once('dialog', dialog => dialog.accept());
      await button(host, title).click();
      await button(host, 'Начать раунд').click();
    }
    host.once('dialog', dialog => dialog.accept());
    await unhurried(host);
    await button(host, 'Перейти в финал').click();
    await packTv.getByRole('heading', { name: 'Убирает тему: Боря' }).waitFor();
    const themes = await packTv.locator('.theme-list li').count();
    assert.ok(themes > 2);
    assert.equal(await seats[0].locator('[data-action=strike]').count(), 0, 'Only the player whose turn it is strikes a theme');
    await seats[1].locator('[data-action=strike]').first().click();
    await packTv.getByRole('heading', { name: 'Убирает тему: Аня' }).waitFor();
    assert.equal(await packTv.locator('.theme-list li.out').count(), 1);
    for (let left = themes - 1; left > 1; left--) await host.locator('[data-action=strike]').first().click();
    const lastTheme = await host.locator('.question .eyebrow').innerText();
    await packTv.locator('.question .eyebrow', { hasText: lastTheme.replace(/^Финал · /i, '') }).waitFor();
    await submit(seats[0], 'Ответ на отменённую тему');
    await host.getByRole('checkbox', { name: /Ответ на отменённую тему/ }).check();
    await unhurried(host);
    await button(host, 'Отмена').click();
    await unhurried(host);
    await host.locator('[data-action=final-topic]').first().click();
    assert.notEqual(await host.locator('.question .eyebrow').innerText(), lastTheme);
    for (const [index, seat] of seats.entries()) {
      await seat.getByRole('textbox', { name: 'Твой ответ' }).fill('Версия ' + (index + 1));
      await button(seat, 'Зафиксировать ответ').click();
    }
    await host.getByText('2/2', { exact: true }).waitFor();
    await host.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await host.getByRole('checkbox', { name: /Версия 1/ }).isChecked(), false);
    await button(host, 'Открыть ставки').click();
    await packTv.getByRole('heading', { name: 'Открываем ставки' }).waitFor();
    await button(host, 'Открыть: Боря').click();
    await packTv.getByRole('heading', { name: 'Боря' }).waitFor();
    await packTv.getByText('«Версия 2»', { exact: true }).waitFor();
    assert.equal(await packTv.getByText('«Версия 1»').count(), 0);
    await button(host, 'Открыть: Аня').click();
    await packTv.getByText('Правильный ответ', { exact: true }).waitFor();
    await button(host, 'Показать итоги').click();
    await packTv.locator('.result').waitFor();
    host.once('dialog', dialog => dialog.accept());
    await closeRoom(host);
    await packTv.getByText('Комната закрыта.', { exact: true }).waitFor();

    // The editor launches its own draft even though a bundled pack is still chosen on the home screen.
    const tune = require('../quiz/packs/dota.json').rounds[1].categories[1].questions[0].audio;
    const finalTopic = topic => ({ topic, prompt: 'Вопрос финала', answer: 'Ответ финала' });
    await button(host, 'Редактор вопросов').click();
    host.once('dialog', dialog => dialog.accept());
    await host.locator('input[data-import]').setInputFiles({ name: 'deck.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      title: 'Проверка редактора', finals: [finalTopic('Первая тема'), finalTopic('Вторая тема')],
      rounds: [{ title: 'Раунд со звуком', categories: [{ title: 'Мелодии', questions: [{ prompt: 'Что звучит?', answer: 'Мелодия', value: 100, audio: tune }] }] }]
    })) });
    await host.getByRole('heading', { name: 'Финал · тема 1 из 2' }).waitFor();
    await unhurried(host);
    await button(host, 'Убрать тему').click();
    assert.equal(await host.getByRole('textbox', { name: 'Тема финала' }).inputValue(), 'Вторая тема');
    await button(host, 'Убрать финал').click();
    await button(host, 'Добавить финал').waitFor();
    await button(host, 'Создать комнату').click();
    await host.locator('#join-qr canvas').waitFor({ state: 'attached' });
    assert.equal(await host.locator('.lobby-copy h1').textContent(), 'Проверка редактора', 'The room uses the deck shown in the editor');
    assert.equal(await host.evaluate(async () => {
      const { validPack } = await import('./game.mjs?v=22');
      const { read } = await import('./storage.mjs?v=2');
      return validPack(await read('draft')).finals.length;
    }), 0, 'A final removed in the editor stays removed');
    const door = await host.getByRole('link', { name: /Открыть игрока/ }).getAttribute('href');
    const listener = await open(await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), door);
    await listener.getByRole('textbox', { name: 'Имя на табло' }).fill('Аня<b id=x>');
    await button(listener, 'Войти').click();
    await host.getByText('1/12', { exact: true }).waitFor();
    const watcher = await open(await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), door);
    await watcher.getByRole('textbox', { name: 'Имя на табло' }).fill('Боря');
    await button(watcher, 'Войти').click();
    await host.getByText('2/12', { exact: true }).waitFor();
    await host.getByRole('button', { name: 'По очереди', exact: true, pressed: true }).waitFor();
    await button(host, 'Кто быстрее').click();
    await button(host, '7 секунд').click();
    await button(host, 'Начать игру').click();
    // The name of whoever chooses is text on the other phones, never markup.
    await watcher.getByRole('heading', { name: 'Выбирает: Аня<b id=x>' }).waitFor();
    assert.equal(await watcher.locator('#x').count() + await host.locator('#x').count(), 0);
    await unhurried(host);
    await host.locator('[data-id=c0q0]').click();
    await host.locator('.host-sound audio').evaluate(async audio => {
      window.heardTrack = audio;
      await audio.play();
    });
    await host.waitForFunction(() => window.heardTrack.currentTime > 0);
    await button(host, 'Принимать ответы').click();
    await button(listener, 'Ответить').waitFor();
    await listener.locator('.buzzer').click();
    await host.locator('.answering', { hasText: 'Аня' }).waitFor();
    assert.equal(await host.evaluate(() => window.heardTrack.isConnected && !window.heardTrack.paused &&
      document.querySelectorAll('.host-sound audio').length === 1), true, 'Opening the buttons and a buzz keep the host preview playing');
    // Nobody presses before the clock runs out: the answer opens by itself.
    await host.locator('#timer[data-kind=answer]:not([hidden])').waitFor();
    await button(host, '−100 · Неверно').click();
    await host.locator('#timer[data-kind=buzz]:not([hidden])').waitFor();
    const opened = Date.now();
    // The host reloads the phone mid-clock: the deadline stays where the TV strip shows it.
    await host.waitForTimeout(2000);
    await host.reload({ waitUntil: 'domcontentloaded' });
    await button(host, 'К табло').waitFor({ timeout: 12000 });
    assert.ok(Date.now() - opened > 5000, 'The answer opens after the seven seconds, not before');
    assert.ok(Date.now() - opened < 8500, 'A reload of the host phone does not restart the clock');
    await listener.getByRole('heading', { name: 'Ответ', exact: true }).waitFor();
    host.once('dialog', dialog => dialog.accept());
    await closeRoom(host);
    assert.deepEqual(errors, []);
    console.log('PASS mobile host, separate TV, photo and link recovery, 11 players, false start, «кот в мешке», pause, timers, converted pack in turns mode, final themes and stakes, modifier card with a manual score, editor launch, host audio preview and private final answers');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
