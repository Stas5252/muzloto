// Live quiz announcer: deterministic lines and a cancellable device voice.
const pick = (items, n) => items[Math.abs(Number(n)||0) % items.length];
const scores = game => Object.entries(game.players).sort((a,b)=>b[1].score-a[1].score);
export function presenterLine(stage, game, pack, question) {
  const a=game.auto, n=game.revision, chooser=game.players[game.chooser]?.name || 'игрок';
  const who=game.players[game.answering]?.name || '';
  const count=Object.keys(game.players).length;
  const miss=a.lastMiss;
  const missLine=miss && !miss.announced ? (miss.timeout ? 'Время вышло. ' : pick(['Не совсем! ','Увы, это неверно. ','Нет, правильный ответ другой. '],n) + (miss.penalty ? miss.name + ', минус ' + miss.penalty + ' очков. ' : '')) : '';
  const card=a.deck[a.index], next=a.deck[a.index+1];
  switch(stage) {
    case 'pick': {
      if (a.index<0) return 'Всем привет! Добро пожаловать в квиз «Вне очереди»! Сегодня с нами '+count+' '+(count%10===1&&count%100!==11?'участник':count%10>=2&&count%10<=4&&(count%100<12||count%100>14)?'участника':'участников')+'. После вопроса ждём сигнала. Кто быстрее нажмёт, тот и отвечает. Начинаем! Жребий выпал на игрока: '+chooser+'. Тема и стоимость на выбор!';
      if (next?.final) return 'Ну что, друзья, обычные раунды позади. Впереди финал со ставками! '+chooser+', открывай финальный вопрос.';
      if (next && card && next.round!==card.round) {
        const leader=scores(game)[0];
        return 'Закончился раунд! Сейчас впереди '+leader[1].name+', '+leader[1].score+' очков. Переходим к следующему раунду. '+chooser+', выбирай.';
      }
      return pick([chooser+', твой выбор. Что берём дальше?', 'Идём дальше! '+chooser+', тема и стоимость?', 'Следующий вопрос выбирает '+chooser+'.', 'Ну что, '+chooser+', какую тему открываем?'],n);
    }
    case 'read': {
      if (!question) return 'Итак, внимательно слушаем.';
      const cat=question.category ? 'Тема «'+question.category+'». ' : '';
      const intro=card?.final?'Финальный вопрос. ':pick(['Итак. ','Внимание. ','Поехали! ','Слушаем вопрос. '],n)+cat+(card?.value ? card.value+' очков. ' : '');
      return intro+(question.audio && question.prompt===question.category ? 'Внимание на звук.' : question.prompt);
    }
    case 'retry': return missLine + 'У остальных есть шанс. Приготовились…';
    case 'buzz': return pick(['Время пошло!','Можно нажимать!','Кто быстрее?','Кнопки открыты!'],n);
    case 'answer': return (miss && miss.id!==game.answering ? missLine : '')+pick([who+', слушаем твой ответ.', who+', право ответа твоё!', 'Первый ответ за игроком '+who+'.', who+', твоя версия?'],n);
    case 'final': return 'А теперь сделайте ставки и запишите ответ на телефонах. У вас сорок пять секунд. Удачи!';
    case 'reveal': {
      const winners=Object.entries(a.gains).filter(([,v])=>v>0);
      if (card?.final) return 'Время! Правильный ответ: '+question.answer+'. '+(winners.length?'Ставки сыграли у: '+winners.map(([id,v])=>game.players[id].name+', плюс '+v).join('; ')+'. ':'Никто не прибавил очков. ')+'Смотрим итоговый счёт!';
      if (winners.length) { const [id,v]=winners[0]; return pick(['Верно!','Абсолютно правильно!','Так и есть!','Отличный ответ!'],n)+' '+game.players[id].name+', плюс '+v+' очков. Ответ: '+question.answer+'.'; }
      return (miss?missLine:pick(['Время! ','В этот раз никто не угадал. ','Хорошая попытка, но не совсем. '],n))+'Правильный ответ: '+question.answer+'.';
    }
    case 'results': {
      const ranking=scores(game); if(!ranking.length)return 'Вот и всё! Спасибо за игру.';
      const winners=ranking.filter(([,p])=>p.score===ranking[0][1].score);
      return 'Друзья, это была игра «Вне очереди»! '+(winners.length>1?'У нас ничья! Победители: '+winners.map(([,p])=>p.name).join(', ')+'. ':'Сегодня побеждает '+winners[0][1].name+'! ')+ranking[0][1].score+' очков! Всем спасибо, отлично сыграли. До следующей встречи!';
    }
    default:return '';
  }
}
export function speechBudget(line, track='') {
  return Math.min(115000, Math.max(4500, Math.ceil(String(line).length/8)*1000+3000)+(track?45000:0));
}
export function speechChunks(line) {
  const words=String(line).trim().split(/\s+/u), chunks=[]; let current='';
  for(const word of words){
    if(current.length+word.length>155 && current){chunks.push(current);current='';}
    current+=(current?' ':'')+word;
    if(current.length>=60 && /[.!?…]$/u.test(word)){chunks.push(current);current='';}
  }
  if(current)chunks.push(current);return chunks;
}
export function createPresenter() {
  let seq=0, media=null, utter=null;
  function cancel(){seq++;try{globalThis.speechSynthesis?.cancel();}catch{} if(media){media.pause();media=null;}utter=null;}
  function say(line,track='',done=()=>{}){
    cancel();const run=seq,chunks=speechChunks(line);let spoken=false,finished=false;
    const finish=ok=>{if(run!==seq||finished)return;finished=true;done(Boolean(ok));};
    const trackAfter=()=>{
      if(run!==seq)return;
      if(!track){finish(spoken);return;}
      try {media=new Audio(track);media.onended=()=>finish(true);media.onerror=()=>finish(false);media.play().catch(()=>finish(false));} catch {finish(false);}
    };
    const next=()=>{
      if(run!==seq)return;
      if(!chunks.length){trackAfter();return;}
      if(!globalThis.speechSynthesis||!globalThis.SpeechSynthesisUtterance){trackAfter();return;}
      try{
        const voices=speechSynthesis.getVoices().filter(v=>v.lang.toLowerCase().startsWith('ru'));
        const preferred=voices.find(v=>/pavel|dmitr|yuri|maxim|алекс|павел|дмитр|юрий|максим/iu.test(v.name))||voices.find(v=>/natural|neural|premium|enhanced/iu.test(v.name))||voices[0];
        if(speechSynthesis.getVoices().length && !preferred){trackAfter();return;}
        utter=new SpeechSynthesisUtterance(chunks.shift());utter.lang='ru-RU';utter.rate=.99;utter.pitch=.94;if(preferred)utter.voice=preferred;
        utter.onend=()=>{if(run===seq){spoken=true;next();}};
        utter.onerror=()=>{if(run===seq)trackAfter();};
        speechSynthesis.speak(utter);
      }catch{trackAfter();}
    };
    next();
  }
  return {say,cancel};
}
