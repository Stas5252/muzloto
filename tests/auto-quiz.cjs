const assert = require('node:assert/strict');

(async () => {
  const { validPack, createGame, command, publicState, findQuestion } = await import('../quiz/game.mjs');
  const { validScreenState, screenState } = await import('../quiz/screen.mjs');
  const { quickPack, deal } = await import('../quiz/auto.mjs');
  const pack = validPack(quickPack());
  let game = createGame();
  game.auto = deal(pack);
  const host = (type, options = {}) => command(game, pack, { type, ...options }, true);
  const advance = () => host('advance', { ticket: game.ticket, phase: game.phase });
  const vote = (id, choice, ticket = game.ticket) => command(game, pack, { type: 'choose', id, choice, ticket });
  assert.equal(host('start'), false);
  assert.equal(host('pace', { seconds: 0 }), false);
  assert.ok(host('pace', { seconds: 30 }));
  for (let i = 0; i < 12; i++) assert.ok(command(game, pack, { type: 'join', id: 'p' + i, name: 'Игрок ' + i }));
  game.auto.seat = 'p0';
  const seen = new Set();
  for (let match = 0; match < 3; match++) {
    assert.equal(game.phase, 'lobby');
    assert.equal(game.auto.seat, 'p0');
    assert.equal(game.players.p0.score, 0);
    assert.ok(validScreenState(screenState(game, pack)));
    assert.ok(host('start'));
    let lastTicket = '';
    for (let i = 0; i < 12; i++) {
      const current = findQuestion(pack, game.current);
      assert.equal(game.phase, 'question');
      assert.equal(game.roundIndex, Math.floor(i / 4));
      assert.ok(!seen.has(current.id));
      seen.add(current.id);
      const phone = publicState(game, pack);
      const tv = screenState(game, pack);
      assert.ok(validScreenState(tv));
      assert.equal(new Set(phone.auto.choices).size, 4);
      assert.equal(phone.auto.seconds, 30);
      const correct = phone.auto.choices.indexOf(current.answer);
      assert.ok(correct >= 0);
      assert.equal(phone.answer, '');
      assert.equal(tv.question.answer, '');
      assert.equal(tv.question.hint, '');
      assert.equal('correct' in tv.session.auto, false);
      assert.equal('counts' in phone.auto, false);
      assert.equal(vote('p0', correct, lastTicket), false);
      lastTicket = game.ticket;
      assert.equal(vote('p0', 4), false);
      assert.ok(vote('p0', correct));
      assert.equal(vote('p0', (correct + 1) % 4), false);
      assert.deepEqual(publicState(game, pack).auto.submitted, ['p0']);
      assert.ok(host('pause'));
      game = JSON.parse(JSON.stringify(game));
      assert.equal(vote('p1', correct), false);
      assert.equal(advance(), false);
      assert.ok(host('pause'));
      for (let j = 1; j <= 10; j++) assert.ok(vote('p' + j, (correct + 1) % 4));
      assert.equal(game.phase, 'question');
      if (i % 2) assert.ok(advance()); // last player timed out
      else assert.ok(vote('p11', correct)); // immediate reveal
      assert.equal(game.phase, 'reveal');
      assert.equal(vote('p11', correct), false);
      assert.equal(host('advance', { ticket: game.ticket, phase: 'question' }), false);
      const result = publicState(game, pack).auto;
      assert.ok(validScreenState(screenState(game, pack)));
      assert.equal(result.correct, correct);
      assert.equal(result.counts[correct], i % 2 ? 1 : 2);
      assert.equal(result.gains.p0, (i >= 8 ? 200 : 100) + (i >= 2 ? 50 : 0));
      assert.equal(result.streaks.p11, i % 2 ? 0 : 1);
      assert.ok(result.explanation);
      assert.ok(advance());
    }
    assert.equal(game.phase, 'results');
    assert.ok(validScreenState(screenState(game, pack)));
    assert.equal(game.players.p0.score, 2100);
    assert.equal(game.players.p1.score, 0);
    assert.equal(game.players.p11.score, 800);
    assert.ok(host('again'));
  }
  assert.equal(seen.size, 36);
  console.log('Auto quiz passed: 12 players, 3 matches, 36 unique questions, scoring, timeouts, pause and stale votes');
})().catch(error => { console.error(error); process.exitCode = 1; });
