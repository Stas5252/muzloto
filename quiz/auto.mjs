import { rounds } from './quick-pack.mjs';

export const autoPaces = [10, 15, 30];
export const revealSeconds = 7;

export function quickPack() {
  return {
    title: 'Вне очереди · Без ведущего',
    rounds: rounds.map(([title, themes], index) => ({
      title,
      categories: themes.map(([title, cards]) => ({
        title,
        questions: cards.map(([prompt, answer, , , , hint, image]) => ({
          prompt, answer, hint, image: image ? 'media/' + image + '.webp' : '', value: index === 2 ? 200 : 100
        }))
      }))
    }))
  };
}

function shuffle(items) {
  const values = [...items];
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

// Keep shuffled choices and unused card IDs with the host's checkpoint.
export function deal(pack, previous) {
  const used = new Set(previous?.used || []);
  const deck = pack.rounds.flatMap((round, r) => {
    const cards = round.categories.map(({ questions }, c) => {
      if (questions.every(q => used.has(q.id))) {
        for (const q of questions) used.delete(q.id);
      }
      const question = shuffle(questions.filter(q => !used.has(q.id)))[0];
      const row = rounds[r][1][c][1][questions.indexOf(question)];
      used.add(question.id);
      return { id: question.id, round: r, choices: shuffle(row.slice(1, 5)) };
    });
    return shuffle(cards);
  });
  return { deck, used: [...used], index: -1, votes: {}, gains: {}, streaks: {}, seat: previous?.seat || null };
}

function nextCard(game) {
  const auto = game.auto;
  auto.index++;
  auto.votes = {};
  auto.gains = {};
  const card = auto.deck[auto.index];
  game.ticket = String(game.revision + 1);
  game.current = card?.id ?? null;
  game.opened = Boolean(card);
  game.phase = card ? 'question' : 'results';
  if (card) game.roundIndex = card.round;
}

function reveal(game, question) {
  const { deck, index, votes, streaks, gains } = game.auto;
  const correct = deck[index].choices.indexOf(question.answer);
  for (const [id, player] of Object.entries(game.players)) {
    const right = votes[id] === correct;
    streaks[id] = right ? (streaks[id] || 0) + 1 : 0;
    gains[id] = right ? question.value + (streaks[id] >= 3 ? 50 : 0) : 0;
    player.score += gains[id];
  }
  game.opened = false;
  game.phase = 'reveal';
}

export function autoHost(game, pack, question, action) {
  if (game.paused) return false;
  if (action.type === 'again' && game.phase === 'results') {
    game.auto = deal(pack, game.auto);
    game.phase = 'lobby';
    game.roundIndex = 0;
    game.ticket = '';
    for (const player of Object.values(game.players)) player.score = 0;
    return true;
  }
  if (game.phase === 'lobby') {
    if (action.type === 'pace' && autoPaces.includes(action.seconds)) {
      game.pace = action.seconds;
      return true;
    }
    if (action.type !== 'start' || !Object.keys(game.players).length) return false;
    nextCard(game);
    return true;
  }
  if (action.type !== 'advance' || action.ticket !== game.ticket || action.phase !== game.phase) return false;
  if (game.phase === 'question') reveal(game, question);
  else if (game.phase === 'reveal') nextCard(game);
  else return false;
  return true;
}

export function choose(game, question, action) {
  const { votes } = game.auto;
  if (action.type !== 'choose' || game.phase !== 'question' || Object.hasOwn(votes, action.id) ||
      !Number.isInteger(action.choice) || action.choice < 0 || action.choice > 3) return false;
  votes[action.id] = action.choice;
  if (Object.keys(votes).length === Object.keys(game.players).length) reveal(game, question);
  return true;
}

// During voting only the identities of players who have answered are public.
export function autoView(game, question) {
  const auto = game.auto;
  if (!auto) return null;
  const card = auto.deck[auto.index];
  const view = { number: Math.min(auto.index + 1, auto.deck.length), total: auto.deck.length, seconds: game.pace,
    choices: card?.choices || [], submitted: Object.keys(auto.votes) };
  if (game.phase === 'reveal') {
    view.correct = card.choices.indexOf(question.answer);
    view.explanation = question.hint;
    view.counts = card.choices.map((_, i) => Object.values(auto.votes).filter(v => v === i).length);
    view.gains = { ...auto.gains };
    view.streaks = { ...auto.streaks };
  }
  return view;
}

export function validAuto(view, phase) {
  if (view == null) return true;
  const active = phase === 'question' || phase === 'reveal';
  return (active || phase === 'lobby' || phase === 'results') &&
    Number.isInteger(view.number) && view.number >= (active ? 1 : 0) && view.number <= view.total && view.total === 12 &&
    autoPaces.includes(view.seconds) && Array.isArray(view.choices) && view.choices.length === (active ? 4 : 0) &&
    view.choices.every(choice => typeof choice === 'string' && choice.length <= 100) &&
    Array.isArray(view.submitted) && view.submitted.length <= 12 &&
    (phase !== 'reveal' || (Number.isInteger(view.correct) && view.correct >= 0 && view.correct < 4 &&
      typeof view.explanation === 'string' && view.explanation.length <= 380 &&
      Array.isArray(view.counts) && view.counts.length === 4 &&
      view.counts.every(n => Number.isInteger(n) && n >= 0 && n <= 12)));
}
