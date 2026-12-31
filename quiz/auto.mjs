import { rounds } from './quick-pack.mjs';

export const autoPaces = [10, 15, 30];
export const revealSeconds = 7;
export const maxTypedAnswer = 650;
const maxChoiceLength = 180;
const maxQuestions = 3 * 8 * 8 + 1;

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

function quickDeck(pack, used) {
  return pack.rounds.flatMap((round, r) => {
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
}

const normalize = answer => answer.toLowerCase().replaceAll('ё', 'е').replaceAll('−', '-')
  .replace(/(\d)[.,](?=\d)/gu, '$1.').replace(/[^\p{L}\p{N}.+\-]|[.+\-](?!\d)/gu, '');
const trivia = q => q.kind !== 'modifier' && normalize(q.answer) !== 'оцениваетведущий';
function aliases(answer) {
  const withExplanation = /^Ответ:\s*([^.]+)\.\s+/iu.exec(answer);
  return withExplanation ? [withExplanation[1], answer] : answer.split(/\s+[\\/]\s+|\.\s*Подойд[её]т\s+/iu);
}
const finalAliases = new Map([
  ['Досуг, отдых, свободное время', ['Досуг', 'Отдых', 'Свободное время']],
  ['«Мой маленький пони» (My Little Pony)', ['Мой маленький пони', 'My Little Pony']],
  ['Brain rot («брейнрот», «гниение мозга»)', ['Brain rot', 'Брейнрот', 'Гниение мозга']],
  ['«История игрушек» (1995)', ['История игрушек', 'Toy Story']],
  ['PSY — «Gangnam Style»', ['PSY', 'Gangnam Style']],
  ['Лионель Месси', ['Месси', 'Lionel Messi', 'Messi']],
  ['Анджей Сапковский', ['Сапковский', 'Andrzej Sapkowski']],
  ['Канада (Ричмонд)', ['Канада', 'Canada']],
  ['Eul', ["Eul's Scepter", "Eul's Scepter of Divinity", 'Еул', 'Еулс', 'Еул скипетр']],
  ["Aghanim's Shard", ['Aghanim Shard', 'Шард', 'Аганим шард']],
  ['shiva', ["Shiva's Guard", 'Шива']]
]);

function choicesFor(question, questions) {
  // Use answers from the same theme. Keep naturally binary themes binary.
  const boolean = /^(да|нет)(?:[.!]|$)/iu;
  const binary = questions.every(q => boolean.test(q.answer));
  const label = answer => binary ? (boolean.exec(answer)[1].toLowerCase() === 'да' ? 'Да' : 'Нет') : aliases(answer)[0];
  const correct = label(question.answer);
  if (correct.length > maxChoiceLength) return { choices: [] };
  const seen = new Set(aliases(question.answer).map(normalize));
  seen.add(normalize(correct));
  const options = [correct];
  for (const q of shuffle(questions)) {
    const option = label(q.answer);
    const key = normalize(option);
    if (!key || seen.has(key) || option.length > maxChoiceLength ||
        aliases(q.answer).some(answer => seen.has(normalize(answer)))) continue;
    seen.add(key);
    options.push(option);
    if (options.length === 4) break;
  }
  if (options.length === 1) return { choices: [] };
  const choices = shuffle(options);
  return { choices, correct: choices.indexOf(correct) };
}

function packDeck(pack, used, full) {
  const deck = pack.rounds.flatMap((round, index) => {
    const themes = shuffle(round.categories).map(category => category.questions.filter(trivia)).filter(cards => cards.length);
    const all = themes.flat();
    const count = full ? all.length : Math.min(4, all.length);
    const unused = all.filter(q => !used.has(q.id));
    const pool = new Set(unused.map(q => q.id));
    if (unused.length < count) {
      for (const q of all) used.delete(q.id);
    }
    // Take one question per theme before taking seconds. Finish the unused set first.
    const candidates = themes.map(cards => shuffle(cards));
    const selected = [];
    for (const filter of [q => pool.has(q.id), q => !pool.has(q.id)]) {
      const queues = candidates.map(cards => cards.filter(filter));
      while (selected.length < count && queues.some(queue => queue.length)) {
        for (const queue of queues) {
          if (queue.length) selected.push(queue.shift());
          if (selected.length === count) break;
        }
      }
    }
    return selected.map(question => {
      used.add(question.id);
      return { id: question.id, round: index, ...choicesFor(question, themes.find(cards => cards.includes(question))) };
    });
  });
  const finals = (pack.finals || []).flatMap((q, index) => trivia(q) ? ['f' + index] : []);
  if (finals.length) {
    if (finals.every(id => used.has(id))) for (const id of finals) used.delete(id);
    const id = shuffle(finals.filter(id => !used.has(id)))[0];
    used.add(id);
    deck.push({ id, round: pack.rounds.length - 1, choices: [], final: true });
  }
  return deck;
}

// Keep the shuffled deck in the checkpoint, including the format chosen for rematches.
export function deal(pack, previous = {}) {
  const { format = 'quick', used: played = [], seat = null, style = 'all', voiceTarget = 'host', answerStyle = style==='race'&&format!=='quick'?'open':'options' } = previous;
  const used = new Set(played);
  const deck = format === 'quick' ? quickDeck(pack, used) : packDeck(pack, used, format === 'full');
  for (const card of deck) {
    const category = pack.rounds[card.round].categories.find(c => c.questions.some(q => q.id === card.id));
    const q = category?.questions.find(q => q.id === card.id);
    card.topic = card.final ? pack.finals[Number(card.id.slice(1))].topic : category?.title || '';
    card.value = card.final ? 200 : (q?.value || 100) * (q?.kind === 'double' ? 2 : 1);
  }
  return { format, style, voiceTarget, answerStyle, deck, used: [...used], index: -1, votes: {}, gains: {}, streaks: {}, seat };
}

export function autoFinal(pack, id) {
  if (!/^f\d{1,2}$/.test(id || '')) return null;
  const q = pack.finals?.[Number(id.slice(1))];
  return q && { ...q, id, category: q.topic, value: 200, kind: 'normal', answerAudio: '', hint: '' };
}

const answerChoices = (auto,card) => auto.style==='race'&&auto.answerStyle==='open' ? [] : card?.choices || [];
function acceptedText(question,card,input){
  const full=question.answer;
  const values=[full,...aliases(full),...(card.final?finalAliases.get(full)||[]:[])];
  // Many packs include a short answer followed by a parenthetical fact or explanation.
  // Keep the full label as well as the actual answer, without accepting unrelated fragments.
  for(const answer of [...values]){
    const core=answer.replace(/\s*\([^()]+\)/gu,'').trim();
    if(core && core!==answer)values.push(core);
    const parenthesis=/^(.+?)\s*\(([^()]+)\)/u.exec(answer);
    if(parenthesis){
      const base=parenthesis[1].trim(), alt=parenthesis[2].trim();
      if(base)values.push(base);
      if(alt.split(/\s+/u).length<=3 && ((/\p{Script=Cyrillic}/u.test(base)&&/^[\p{Script=Latin}\p{N}\s'’.-]+$/u.test(alt))||(/\p{Script=Latin}/u.test(base)&&/^[\p{Script=Cyrillic}\p{N}\s'’.-]+$/u.test(alt))))values.push(alt);
    }
    const colon=/^([^:]{2,100}):\s+.+/u.exec(core);
    if(colon && !/^(ответ|верно|правильно)$/iu.test(colon[1].trim()))values.push(colon[1].trim());
  }
  const value=normalize(input);
  if(values.some(v=>normalize(v)===value))return true;
  // Accept a single unmistakable Russian/Latin surname for a full proper name.
  return values.some(v=>{const words=v.trim().split(/\s+/u);return words.length>=2&&words.length<=3&&words.every(w=>/^\p{Lu}[\p{L}-]+$/u.test(w))&&words.at(-1).length>=5&&normalize(words.at(-1))===value;});
}
const correctChoice = (card, question) => card.correct ?? card.choices.indexOf(question.answer);

export function autoPoints(auto, question) {
  if (auto.style === 'race') return question.value * (question.kind === 'double' ? 2 : 1);
  if (!auto.format || auto.format === 'quick') return question.value;
  return auto.deck[auto.index]?.final ? 200 : 100;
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
  const card = deck[index];
  const choices = answerChoices(game.auto,card);
  const correct = correctChoice(card, question);
  const alternate = card.final ? finalAliases.get(question.answer) || [] : [];
  const accepted = choices.length ? [] : [...aliases(question.answer), ...alternate].map(normalize).filter(Boolean);
  for (const [id, player] of Object.entries(game.players)) {
    const right = choices.length ? votes[id] === correct :
      typeof votes[id] === 'string' && (game.auto.style==='race'?acceptedText(question,card,votes[id]):accepted.includes(normalize(votes[id])));
    if (game.auto.style === 'race') {
      if (card.final) {
        const wager = game.auto.wagers?.[id] || 0;
        gains[id] = right ? wager : -wager;
        player.score += gains[id];
      } else if (right) { gains[id] = autoPoints(game.auto,question); player.score += gains[id]; }
      else gains[id] ||= 0;
      continue;
    }
    streaks[id] = right ? (streaks[id] || 0) + 1 : 0;
    gains[id] = right ? autoPoints(game.auto, question) + (streaks[id] >= 3 ? 50 : 0) : 0;
    player.score += gains[id];
  }
  game.opened = false;
  game.phase = 'reveal';
}

function raceTopics(auto) {
  const next = auto.deck[auto.index + 1];
  if (!next) return [];
  const cards = auto.deck.slice(auto.index + 1).filter(c => c.round === next.round && !c.final);
  const items = cards.length ? cards : [next];
  return items.map(c => ({ id: c.id, title: c.topic, value: c.value || 100, final: Boolean(c.final) }));
}
function raceBoard(game) {
  const auto = game.auto;
  Object.assign(game, { current: null, opened: false, answering: null, race: [], queue: [], buzzed: [],
    ticket: String(game.revision + 1), phase: auto.index + 1 < auto.deck.length ? 'board' : 'results' });
  auto.stage = 'pick';
  auto.votes = {}; auto.gains = {}; auto.wagers = {}; auto.lastMiss = null;
  if (game.phase === 'board') game.roundIndex = auto.deck[auto.index + 1].round;
}
function racePick(game, topic) {
  const auto = game.auto;
  if (!raceTopics(auto).some(t => t.id === topic)) return false;
  const i = auto.deck.findIndex(c => c.id === topic);
  [auto.deck[auto.index + 1], auto.deck[i]] = [auto.deck[i], auto.deck[auto.index + 1]];
  nextCard(game);
  game.opened = false;
  auto.stage = 'read';
  return true;
}
function raceMiss(game, question) {
  const id = game.answering;
  if (id && !Object.hasOwn(game.auto.votes,id)) game.auto.votes[id] = null;
  if (id) game.auto.lastMiss = { id, name: game.players[id]?.name || '', timeout: game.auto.votes[id] === null, penalty: Math.max(0,-(game.auto.gains[id]||0)) };
  game.answering = game.queue.shift() || null;
  if (!game.answering && Object.keys(game.players).every(p => game.buzzed.includes(p))) {
    reveal(game, question); game.queue = []; game.race = []; return;
  }
  game.opened = false;
  if (!game.answering) game.auto.stage = 'retry';
  game.ticket = String(game.revision + 1);
}
function raceHost(game, pack, question, action) {
  if (game.phase === 'lobby') {
    if (action.type === 'pace' && autoPaces.includes(action.seconds)) { game.pace = action.seconds; return true; }
    if (action.type !== 'start' || !game.auto.deck.length || !Object.keys(game.players).length) return false;
    game.chooser = shuffle(Object.keys(game.players))[0];
    raceBoard(game); return true;
  }
  if (action.type === 'topic' && game.phase === 'board' && action.id === game.auto.seat && action.id === game.chooser)
    return racePick(game, action.topic);
  if (action.type !== 'advance' || action.ticket !== game.ticket || action.phase !== game.phase) return false;
  if (game.phase === 'board') return racePick(game, shuffle(raceTopics(game.auto))[0]?.id);
  if (game.phase === 'reveal') { raceBoard(game); return true; }
  if (game.phase !== 'question') return false;
  if (game.auto.stage === 'read') { game.auto.stage = game.auto.deck[game.auto.index]?.final ? 'final' : 'buzz'; game.opened = game.auto.stage === 'buzz'; game.ticket = String(game.revision + 1); return true; }
  if (game.auto.stage === 'retry') { game.auto.stage = 'buzz'; game.opened = true; game.ticket = String(game.revision + 1); return true; }
  if (game.auto.stage === 'final') { reveal(game,question); return true; }
  if (game.answering) { raceMiss(game,question); return true; }
  if (game.race.length) return false;
  reveal(game,question); return true;
}
function racePlayer(game, question, action) {
  const auto = game.auto;
  if (game.phase === 'board') return action.type === 'topic' && action.id === game.chooser && racePick(game, action.topic);
  if (game.phase === 'question' && auto.stage === 'final') {
    if (action.type !== 'choose' || Object.hasOwn(auto.votes,action.id) || typeof action.choice !== 'string' ||
      !normalize(action.choice) || action.choice.length > maxTypedAnswer || !Number.isInteger(action.wager) ||
      action.wager < 0 || action.wager > Math.max(0,game.players[action.id].score)) return false;
    auto.votes[action.id] = action.choice;
    (auto.wagers ||= {})[action.id] = action.wager;
    if (Object.keys(auto.votes).length === Object.keys(game.players).length) reveal(game,question);
    return true;
  }
  if (game.phase !== 'question' || auto.stage !== 'buzz') return false;
  if (action.type === 'buzz' && game.opened && !game.answering && !game.buzzed.includes(action.id)) {
    game.buzzed.push(action.id);
    game.race.push({ id: action.id, ms: Number.isInteger(action.ms) && action.ms >= 0 && action.ms < 60000 ? action.ms : 60000 });
    return true;
  }
  if (action.type !== 'choose' || action.id !== game.answering || !question || Object.hasOwn(auto.votes,action.id)) return false;
  const card = auto.deck[auto.index];const choices=answerChoices(auto,card);
  if (choices.length ? !Number.isInteger(action.choice) || action.choice < 0 || action.choice >= choices.length :
      typeof action.choice !== 'string' || action.choice.length > maxTypedAnswer || !normalize(action.choice)) return false;
  auto.votes[action.id] = action.choice;
  const correct = choices.length ? action.choice === correctChoice(card,question) : acceptedText(question,card,action.choice);
  if (correct) {
    game.chooser = action.id; reveal(game,question); game.answering = null; game.queue = []; game.race = [];
  } else {
    const penalty = autoPoints(auto,question);
    auto.gains[action.id] = -penalty;
    game.players[action.id].score -= penalty;
    raceMiss(game,question);
  }
  return true;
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
  if (game.auto.style === 'race') return raceHost(game,pack,question,action);
  if (game.phase === 'lobby') {
    if (action.type === 'pace' && autoPaces.includes(action.seconds)) {
      game.pace = action.seconds;
      return true;
    }
    if (action.type !== 'start' || !game.auto.deck.length || !Object.keys(game.players).length) return false;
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
  if (game.auto.style === 'race') return racePlayer(game,question,action);
  const { votes } = game.auto;
  if (action.type !== 'choose' || game.phase !== 'question' || !question || Object.hasOwn(votes, action.id)) return false;
  const { choices } = game.auto.deck[game.auto.index];
  if (choices.length) {
    if (!Number.isInteger(action.choice) || action.choice < 0 || action.choice >= choices.length) return false;
  } else if (typeof action.choice !== 'string' || action.choice.length > maxTypedAnswer || !normalize(action.choice)) return false;
  votes[action.id] = action.choice;
  if (Object.keys(votes).length === Object.keys(game.players).length) reveal(game, question);
  return true;
}

// During voting only the identities of players who have answered are public.
export function autoView(game, question) {
  const auto = game.auto;
  if (!auto) return null;
  const card = auto.deck[auto.index];
  const quick = !auto.format || auto.format === 'quick';
  const view = { number: Math.min(auto.index + 1, auto.deck.length), total: auto.deck.length, seconds: game.pace,
    round: (game.phase === 'board' ? game.roundIndex : card?.round ?? game.roundIndex) + 1, final: card?.final === true || (quick && card?.round === 2),
    choices: answerChoices(auto,card), submitted: Object.keys(auto.votes) };
  if (auto.style === 'race') Object.assign(view, {
    style: 'race', stage: game.phase === 'board' ? 'pick' : auto.stage, chooser: game.chooser,
    name: game.players[game.chooser]?.name || '', answering: game.answering, answeringName: game.players[game.answering]?.name || '',
    opened: game.opened && !game.answering, buzzed: [...game.buzzed], racing: Boolean(game.race.length),
    topics: game.phase === 'board' ? raceTopics(auto) : [],
    value: card?.value || question?.value || 100, finalBet: Boolean(card?.final),
    presenter: auto.presenter || null,
    maxWagers: Object.fromEntries(Object.entries(game.players).map(([id,p])=>[id,Math.max(0,p.score)]))
  });
  if (auto.style === 'race' && ['board','results'].includes(game.phase)) view.choices = [];
  if (game.phase === 'reveal') {
    view.correct = view.choices.length ? correctChoice(card, question) : null;
    view.explanation = question.hint;
    view.counts = view.choices.map((_, i) => Object.values(auto.votes).filter(v => v === i).length);
    view.gains = { ...auto.gains };
    view.streaks = { ...auto.streaks };
  }
  return view;
}

export function validAuto(view, phase) {
  if (view == null) return true;
  const active = phase === 'question' || phase === 'reveal';
  return (active || phase === 'lobby' || phase === 'results' || (phase === 'board' && view.style === 'race')) &&
    Number.isInteger(view.total) && view.total >= 1 && view.total <= maxQuestions &&
    Number.isInteger(view.number) && view.number >= (active ? 1 : 0) && view.number <= view.total &&
    (view.round === undefined || [1, 2, 3].includes(view.round)) &&
    (view.final === undefined || typeof view.final === 'boolean') &&
    autoPaces.includes(view.seconds) && Array.isArray(view.choices) &&
    (active ? [0, 2, 3, 4].includes(view.choices.length) : view.choices.length === 0) &&
    view.choices.every(choice => typeof choice === 'string' && choice.length <= maxChoiceLength) &&
    Array.isArray(view.submitted) && view.submitted.length <= 12 &&
    (phase !== 'reveal' || ((view.choices.length ? Number.isInteger(view.correct) && view.correct >= 0 &&
      view.correct < view.choices.length : view.correct === null) &&
      typeof view.explanation === 'string' && view.explanation.length <= 380 &&
      Array.isArray(view.counts) && view.counts.length === view.choices.length &&
      view.counts.every(n => Number.isInteger(n) && n >= 0 && n <= 12)));
}
