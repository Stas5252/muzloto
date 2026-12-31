/**
 * Unified Multi-Channel Real-time Communication Adapter for MuzLoto
 * Supports:
 * 1. Socket.IO (Local Node.js server)
 * 2. BroadcastChannel (Instant zero-latency cross-tab communication)
 * 3. MQTT WebSockets (Public cloud pub/sub broker for reliable multi-device mobile play)
 * 4. PeerJS (WebRTC P2P direct data channels)
 */

window.createComm = function(role) {
  const isGitHubPages = window.location.hostname.endsWith('github.io') || window.location.protocol === 'file:';
  const hasSocketIo = (typeof io !== 'undefined') && !isGitHubPages;

  const listeners = {};
  function emitLocal(event, data) {
    (listeners[event] || []).forEach(cb => {
      try { cb(data); } catch(e) { console.error(e); }
    });
  }

  const adapter = {
    mode: hasSocketIo ? 'socket.io' : 'cloud-mesh',
    on(event, handler) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(handler);
    },
    off(event, handler) {
      if (!listeners[event]) return;
      listeners[event] = listeners[event].filter(h => h !== handler);
    }
  };

  // ==========================================
  // MODE 1: Socket.IO (Local Server)
  // ==========================================
  if (hasSocketIo) {
    const socket = io();
    adapter.socket = socket;

    socket.on('connect', () => emitLocal('connect'));
    socket.on('state', s => emitLocal('state', s));
    socket.on('card', c => emitLocal('card', c));

    if (role === 'host') {
      adapter.hostCreate = (data, cb) => socket.emit('host:create', data, result => {
        if (result?.code && result.hostToken) {
          try { localStorage.setItem('muzloto_host_token_' + result.code, result.hostToken); } catch (e) {}
        }
        cb(result);
      });
      adapter.hostRestore = (savedCode, cb) => {
        let hostToken;
        try { hostToken = localStorage.getItem('muzloto_host_token_' + savedCode); } catch (e) {}
        socket.emit('host:restore', { code: savedCode, hostToken }, cb);
      };
      adapter.hostStart = cb => socket.emit('host:start', {}, cb);
      adapter.hostNext = cb => socket.emit('host:next', {}, cb);
      adapter.hostNewRound = cb => socket.emit('host:newround', {}, cb);
      adapter.hostUpdate = (data, cb) => socket.emit('host:update', data, cb);
      adapter.hostClose = cb => socket.emit('host:close', {}, cb || (() => {}));
      adapter.hostResume = cb => socket.emit('host:resume', {}, cb);
    } else {
      adapter.playerJoin = (data, cb) => socket.emit('player:join', data, cb);
      adapter.playerLeave = () => socket.emit('player:leave');
      adapter.playerMark = arg => socket.emit('player:mark', arg);
      adapter.playerBingo = (arg, cb) => {
        if (typeof arg === 'function') { cb = arg; arg = {}; }
        socket.emit('player:bingo', arg || {}, cb);
      };
    }
    return adapter;
  }

  // ==========================================
  // MODE 2: Multi-Channel Cloud Mesh (GitHub Pages)
  // Combines BroadcastChannel + MQTT + PeerJS
  // ==========================================
  const LOTTO_NICKNAMES = {};

  function recordLocalGameWin({ winnerName, winnerPid, roomCode, mode, size, turn, totalBarrels, winningTracks, playerCount }) {
    if (!winnerName || typeof localStorage === 'undefined') return;
    try {
      let db = { leaderboard: {}, history: [] };
      const raw = localStorage.getItem('muzloto_db_stats');
      if (raw) db = JSON.parse(raw);
      db.leaderboard = Object.assign(Object.create(null), db.leaderboard || {});
      if (!Array.isArray(db.history)) db.history = [];

      const now = Date.now();
      const rCode = roomCode || '—';

      const dateStr = new Date(now).toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });

      const modeText = mode === 'line' ? 'Линия' : (mode === 'two_lines' ? '2 Линии' : 'Вся карточка');

      const record = {
        id: 'win_' + now + '_' + Math.random().toString(36).slice(2, 6),
        roomCode: rCode,
        winnerName,
        winnerPid: winnerPid || null,
        mode: modeText,
        turn: turn || 1,
        totalBarrels: totalBarrels || 25,
        timestamp: now,
        dateStr,
        winningTracks: Array.isArray(winningTracks) ? winningTracks : [],
        playerCount: playerCount || 1
      };

      db.history.unshift(record);
      if (db.history.length > 200) db.history = db.history.slice(0, 200);

      if (!db.leaderboard[winnerName]) {
        db.leaderboard[winnerName] = {
          name: winnerName,
          wins: 0,
          games: 0,
          lastWin: now,
          lastWinDate: dateStr
        };
      }
      db.leaderboard[winnerName].wins += 1;
      db.leaderboard[winnerName].games = Math.max(db.leaderboard[winnerName].games + 1, db.leaderboard[winnerName].wins);
      db.leaderboard[winnerName].lastWin = now;
      db.leaderboard[winnerName].lastWinDate = dateStr;

      localStorage.setItem('muzloto_db_stats', JSON.stringify(db));
    } catch(e) {}
  }

  let roomCode = null;
  const players = new Map(); // pid -> { name, card, marks, conn, sendFn }
  let roomState = {
    code: '',
    state: 'lobby',
    mode: 'full',
    size: 3,
    tracks: [],
    order: [],
    called: [],
    currentTrack: null,
    winner: null,
    winnerDetails: null
  };

  function getWinInfo(r, p) {
    const n = r.size;
    const R = [...Array(n).keys()];
    const ok = idx => p.marks.has(p.card[idx]) && r.called.includes(p.card[idx]);

    if (r.mode === 'full') {
      const isFull = p.card.every((_, i) => ok(i));
      return isFull ? { win: true, winIndices: p.card.map((_, i) => i) } : { win: false, winIndices: [] };
    }
    if (r.mode === 'two_lines') {
      let completedLines = 0;
      const allWinIndices = [];
      for (let i = 0; i < n; i++) {
        if (R.every(j => ok(i * n + j))) { completedLines++; allWinIndices.push(...R.map(j => i * n + j)); }
      }
      for (let j = 0; j < n; j++) {
        if (R.every(i => ok(i * n + j))) { completedLines++; allWinIndices.push(...R.map(i => i * n + j)); }
      }
      if (R.every(j => ok(j * n + j))) { completedLines++; allWinIndices.push(...R.map(j => j * n + j)); }
      if (R.every(j => ok(j * n + (n - 1 - j)))) { completedLines++; allWinIndices.push(...R.map(j => j * n + (n - 1 - j))); }
      return completedLines >= 2 ? { win: true, winIndices: [...new Set(allWinIndices)] } : { win: false, winIndices: [] };
    }
    for (let i = 0; i < n; i++) {
      if (R.every(j => ok(i * n + j))) return { win: true, winIndices: R.map(j => i * n + j) };
    }
    for (let j = 0; j < n; j++) {
      if (R.every(i => ok(i * n + j))) return { win: true, winIndices: R.map(i => i * n + j) };
    }
    if (R.every(j => ok(j * n + j))) return { win: true, winIndices: R.map(j => j * n + j) };
    if (R.every(j => ok(j * n + (n - 1 - j)))) return { win: true, winIndices: R.map(j => j * n + (n - 1 - j)) };
    return { win: false, winIndices: [] };
  }

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.random() * (i + 1) | 0;
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function newCard(r) {
    return shuffle(r.tracks.map(t => t.id)).slice(0, r.size * r.size);
  }

  function cardOut(r, p) {
    return {
      roundId: r.roundId,
      card: p.card.map(id => {
        const tr = r.tracks.find(t => t.id === id);
        return {
          id,
          kegNum: tr ? tr.kegNum : '?',
          title: tr ? tr.title : id,
          artist: tr ? tr.artist : '',
          displayTitle: tr ? tr.displayTitle : id,
          art: tr ? tr.art : ''
        };
      }),
      marks: [...p.marks]
    };
  }

  function makePub(r) {
    return {
      code: r.code,
      version: r.version,
      roundId: r.roundId,
      state: r.state,
      mode: r.mode,
      size: r.size,
      turn: r.called.length,
      calledCount: r.called.length,
      totalCount: r.tracks.length,
      remainingCount: r.tracks.length - r.called.length,
      called: [...r.called],
      calledHistory: r.called.map((id, idx) => {
        const tr = r.tracks.find(t => t.id === id);
        return {
          turn: idx + 1,
          kegNum: tr ? tr.kegNum : '?',
          id,
          title: tr ? tr.title : id,
          artist: tr ? tr.artist : '',
          displayTitle: tr ? tr.displayTitle : id,
          art: tr ? tr.art : ''
        };
      }),
      winner: r.winner,
      winnerPid: r.winnerPid || null,
      winnerDetails: r.winnerDetails || null,
      currentTrack: r.currentTrack || null,
      players: [...players.values()].filter(p => !p.left).map(p => ({
        name: p.name,
        online: true,
        marksCount: p.marks.size
      }))
    };
  }

  let broadcastChan = null;
  let roomMqtt = null;
  let peerInstance = null;

  function broadcastState() {
    roomState.version = (roomState.version || 0) + 1;
    const pubData = makePub(roomState);
    emitLocal('state', pubData);

    // The TV renders the full draw history and winning card locally.
    const { calledHistory, currentTrack, winnerDetails, ...playerState } = pubData;
    const message = { type: 'state', data: playerState };

    // 1. BroadcastChannel
    if (broadcastChan) {
      try { broadcastChan.postMessage(message); } catch(e) {}
    }

    // 2. MQTT
    roomMqtt?.publish(`muzloto/${roomCode}/host_to_client`, message);

    // 3. PeerJS connections
    for (const p of players.values()) {
      if (p.conn && p.conn.open) {
        try { p.conn.send(message); } catch(e) {}
      }
    }

    saveMeshHostLocally();
  }

  function saveMeshHostLocally() {
    if (!roomCode || typeof localStorage === 'undefined') return;
    // An ended game must not come back after the host page reloads.
    if (roomState?.state === 'closed') {
      try {
        localStorage.removeItem('muzloto_mesh_room_' + roomCode);
        if (localStorage.getItem('muzloto_active_host_code') === roomCode) localStorage.removeItem('muzloto_active_host_code');
      } catch(e) {}
      return;
    }
    try {
      const serializablePlayers = [...players.entries()].map(([pid, p]) => [pid, {
        name: p.name,
        pid: p.pid,
        card: p.card,
        marks: [...p.marks],
        markSequence: p.markSequence ? [...p.markSequence] : undefined,
        attempt: p.attempt,
        won: p.won,
        left: p.left
      }]);
      const dataToSave = {
        roomState,
        players: serializablePlayers
      };
      localStorage.setItem('muzloto_mesh_room_' + roomCode, JSON.stringify(dataToSave));
      localStorage.setItem('muzloto_active_host_code', roomCode);
    } catch(e) {}
  }

  function sendToPlayer(targetPid, message) {
    message.targetPid = targetPid;
    // 1. BroadcastChannel (Filtered locally by targetPid on recipient)
    if (broadcastChan) {
      try { broadcastChan.postMessage(message); } catch(e) {}
    }
    // 2. MQTT (Direct to player's private topic only!)
    roomMqtt?.publish(`muzloto/${roomCode}/to_player/${targetPid}`, message);
    // 3. PeerJS
    const p = players.get(targetPid);
    if (p && p.conn && p.conn.open) {
      try { p.conn.send(message); } catch(e) {}
    }
  }

  // Common message handler for Host
  function handleHostMessage(msg, senderConn) {
    if (!msg || !msg.type || !roomState || roomState.state === 'closed') return;

    if (msg.type === 'join') {
      const { name, pid } = msg;
      const playerPid = (pid && String(pid).trim()) || ('p_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36));
      let p = players.get(playerPid);
      if (msg.attempt && p?.left && p.attempt === msg.attempt) return;
      if (!p) {
        p = { name, pid: playerPid, card: newCard(roomState), marks: new Set(), conn: senderConn };
        players.set(playerPid, p);
      } else {
        p.name = name;
        if (senderConn) p.conn = senderConn;
      }
      p.attempt = msg.attempt;
      p.left = false;
      sendToPlayer(playerPid, {
        type: 'join:ack',
        targetPid: playerPid,
        attempt: msg.attempt,
        data: {
          pid: playerPid,
          code: roomState.code,
          mode: roomState.mode,
          size: roomState.size,
          ...cardOut(roomState, p)
        }
      });
      broadcastState();
    } else if (msg.type === 'leave') {
      const p = players.get(msg.pid);
      if (!p || p.left) return;
      if (msg.attempt && p.attempt && msg.attempt !== p.attempt) return;
      p.left = true;
      p.conn = null;
      broadcastState();
    } else if (msg.type === 'mark') {
      const p = players.get(msg.pid);
      if (!p || p.left || roomState.state !== 'playing') return;
      if (msg.roundId != null && msg.roundId !== roomState.roundId) return;
      const trackId = (typeof msg.id === 'object' && msg.id !== null) ? msg.id.id : msg.id;
      if (!trackId || !p.card.includes(trackId)) return;

      // Server-side Anti-Cheat: cannot mark an uncalled barrel!
      const willAddMark = (typeof msg.marked === 'boolean') ? msg.marked : !p.marks.has(trackId);
      if (willAddMark && !roomState.called.includes(trackId)) return;
      if (msg.roundId === roomState.roundId && Number.isSafeInteger(msg.sequence) && typeof msg.marked === 'boolean') {
        p.markSequence ||= new Map();
        if (msg.sequence > (p.markSequence.get(trackId) || 0)) {
          const changed = p.marks.has(trackId) !== msg.marked;
          p.markSequence.set(trackId, msg.sequence);
          if (msg.marked) p.marks.add(trackId);
          else p.marks.delete(trackId);
          if (changed) broadcastState();
          else saveMeshHostLocally();
        }
        sendToPlayer(p.pid, {
          type: 'mark:ack', data: { id: trackId, roundId: roomState.roundId, sequence: msg.sequence }
        });
        return;
      }

      if (typeof msg.marked === 'boolean') {
        if (msg.marked) p.marks.add(trackId);
        else p.marks.delete(trackId);
      } else {
        p.marks.has(trackId) ? p.marks.delete(trackId) : p.marks.add(trackId);
      }
      broadcastState();
    } else if (msg.type === 'bingo') {
      if (msg.roundId != null && msg.roundId !== roomState.roundId) return;
      const p = players.get(msg.pid);
      const reply = data => sendToPlayer(msg.pid, { type: 'bingo:ack', request: msg.request, data });
      if (!p || p.left) {
        return reply({ ok: false, msg: 'Игрок не найден в комнате' });
      }
      if (roomState.state === 'finished') {
        if (msg.request && roomState.winnerRequest === msg.request && roomState.winnerPid === p.pid) {
          return reply({ ok: true, winner: roomState.winner, pid: p.pid });
        }
        return reply({ ok: false, msg: `Игра уже завершена! Победитель: ${roomState.winner || 'Определён'}` });
      }
      if (roomState.state !== 'playing') {
        return reply({ ok: false, msg: 'Игра сейчас не идёт' });
      }
      if (p.won) {
        return reply({ ok: false, msg: 'Вы уже победили в этом раунде' });
      }
      // Reconcile client-reported marks safely with called barrels
      if (msg.marks && Array.isArray(msg.marks)) {
        for (const mId of msg.marks) {
          if (p.card.includes(mId) && roomState.called.includes(mId)) {
            p.marks.add(mId);
          }
        }
      }
      const winInfo = getWinInfo(roomState, p);
      if (winInfo.win) {
        roomState.state = 'finished';
        roomState.winner = p.name;
        p.won = true;
        roomState.winnerPid = p.pid;
        roomState.winnerRequest = msg.request;
        roomState.winnerDetails = {
          name: p.name,
          pid: p.pid,
          card: cardOut(roomState, p),
          winIndices: winInfo.winIndices
        };
        try {
          const winTracks = (winInfo.winIndices || []).map(idx => {
            const trId = p.card[idx];
            const tr = roomState.tracks.find(t => t.id === trId);
            return tr ? `${tr.artist} — ${tr.title}` : trId;
          });
          recordLocalGameWin({
            winnerName: p.name,
            winnerPid: p.pid,
            roomCode: roomState.code,
            mode: roomState.mode,
            size: roomState.size,
            turn: roomState.called.length,
            totalBarrels: roomState.tracks.length,
            winningTracks: winTracks,
            playerCount: [...players.values()].filter(player => !player.left).length
          });
        } catch(e) {}
        broadcastState();
        reply({ ok: true, winner: p.name, pid: p.pid });
      } else {
        reply({ ok: false, msg: 'Пока не бинго: отмечены не все выпавшие бочонки!' });
      }
    }
  }

  // ==========================================
  // HOST IMPLEMENTATION
  // ==========================================
  if (role === 'host') {
    const numberTracks = rawTracks => (rawTracks || []).map((t, i) => ({
      id: String(t.id || 't' + i),
      kegNum: i + 1,
      title: String(t.title || 'Песня ' + (i + 1)),
      artist: String(t.artist || ''),
      displayTitle: String(t.displayTitle || `${t.artist || ''} — ${t.title || ''}`),
      preview: t.preview || '',
      art: t.art || ''
    }));

    const dealCards = () => {
      for (const p of players.values()) {
        p.card = newCard(roomState);
        p.marks = new Set();
        p.markSequence?.clear();
        p.won = false;
        if (p.left) continue;
        sendToPlayer(p.pid, {
          type: 'card',
          targetPid: p.pid,
          data: cardOut(roomState, p)
        });
      }
    };

    // New settings in the lobby keep the room: players stay and get new cards.
    adapter.hostUpdate = (data, cb) => {
      if (!roomState || roomState.state !== 'lobby') return cb && cb({ error: 'Настройки можно менять только до старта раунда' });
      const tracks = numberTracks(data.tracks);
      const size = data.size || 3;
      if (tracks.length < size * size) return cb && cb({ error: `Нужно минимум ${size * size} треков для сетки ${size}×${size}` });
      Object.assign(roomState, { tracks, size, mode: data.mode || 'full', roundId: Math.max(Date.now(), roomState.roundId + 1) });
      dealCards();
      broadcastState();
      if (cb) cb({ ok: true, code: roomState.code });
    };

    // The host ended the game: players see it instead of waiting forever.
    adapter.hostClose = cb => {
      if (roomState) {
        roomState.state = 'closed';
        broadcastState();
      }
      if (cb) cb({ ok: true });
    };

    adapter.hostCreate = (data, cb) => {
      const code = String(1000 + Math.random() * 9000 | 0);
      roomCode = code;
      const tracks = numberTracks(data.tracks);

      roomState = {
        code,
        roundId: Date.now(),
        tracks,
        size: data.size || 3,
        mode: data.mode || 'full',
        state: 'lobby',
        order: [],
        called: [],
        currentTrack: null,
        winner: null,
        winnerDetails: null
      };

      // Setup multi-channels and announce lobby
      setupHostChannels(code);
      if (cb) cb({ code });
      broadcastState();
    };

    function setupHostChannels(code) {
      // 1. BroadcastChannel setup (instant tab communication on same browser)
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          if (broadcastChan) try { broadcastChan.close(); } catch(e) {}
          broadcastChan = new BroadcastChannel('muzloto_' + code);
          broadcastChan.onmessage = ev => {
            handleHostMessage(ev.data);
          };
        }
      } catch(e) { console.warn('BroadcastChannel error:', e); }

      // 2. MQTT connections
      roomMqtt?.close();
      roomMqtt = window.connectRoomMqtt?.([`muzloto/${code}/client_to_host`], handleHostMessage, broadcastState);

      // 3. PeerJS WebRTC channel setup
      try {
        if (typeof Peer !== 'undefined') {
          if (peerInstance) try { peerInstance.destroy(); } catch(e) {}
          const peerId = 'muzloto_' + code;
          peerInstance = new Peer(peerId);
          peerInstance.on('connection', conn => {
            conn.on('data', msg => {
              handleHostMessage(msg, conn);
            });
          });
          peerInstance.on('error', err => console.warn('PeerJS notice:', err));
        }
      } catch(e) { console.warn('PeerJS error:', e); }
    }

    adapter.hostRestore = (savedCode, cb) => {
      const code = String(savedCode).trim();
      const savedStr = localStorage.getItem('muzloto_mesh_room_' + code);
      if (!savedStr) return cb && cb({ error: 'Сессия не найдена' });
      try {
        const data = JSON.parse(savedStr);
        roomState = data.roomState;
        roomState.roundId ??= Date.now();
        roomCode = roomState.code;
        players.clear();
        if (Array.isArray(data.players)) {
          for (const [pid, p] of data.players) {
            players.set(pid, {
              ...p,
              marks: new Set(p.marks || []),
              markSequence: new Map(p.markSequence || [])
            });
          }
        }
        setupHostChannels(roomCode);
        broadcastState();
        const nextTrack = roomState.tracks.find(track => track.id === roomState.order?.[roomState.called.length]);
        cb && cb({ ok: true, state: makePub(roomState), nextTrack });
      } catch(e) {
        cb && cb({ error: e.message });
      }
    };

    adapter.hostStart = cb => {
      if (!roomState || roomState.state !== 'lobby') return;
      roomState.state = 'playing';
      roomState.order = shuffle(roomState.tracks.map(t => t.id));
      roomState.called = [];
      roomState.currentTrack = null;
      roomState.winner = null;
      roomState.winnerPid = null;
      roomState.winnerRequest = null;
      roomState.winnerDetails = null;
      broadcastState();
      if (cb) cb();
    };

    adapter.hostNext = cb => {
      if (!roomState || roomState.state !== 'playing') return cb && cb({ error: 'not playing' });
      if (roomState.called.length >= roomState.order.length) {
        roomState.state = 'finished';
        roomState.currentTrack = null;
        broadcastState();
        return cb && cb({ end: true });
      }

      const nextId = roomState.order[roomState.called.length];
      roomState.called.push(nextId);
      const trackObj = roomState.tracks.find(t => t.id === nextId);
      const turnNumber = roomState.called.length;
      const kegNum = trackObj.kegNum;
      const nickname = null;

      roomState.currentTrack = {
        ...trackObj,
        turn: turnNumber,
        kegNum,
        nickname
      };

      broadcastState();
      if (cb) {
        cb({
          id: nextId,
          turn: turnNumber,
          n: turnNumber,
          kegNum,
          nickname,
          total: roomState.order.length,
          remaining: roomState.order.length - turnNumber,
          track: roomState.currentTrack,
          nextTrack: roomState.tracks.find(track => track.id === roomState.order[turnNumber])
        });
      }
    };

    adapter.hostNewRound = cb => {
      roomState.roundId = Math.max(Date.now(), roomState.roundId + 1);
      roomState.state = 'lobby';
      roomState.called = [];
      roomState.currentTrack = null;
      roomState.winner = null;
      roomState.winnerPid = null;
      roomState.winnerRequest = null;
      roomState.winnerDetails = null;
      dealCards();
      broadcastState();
      if (cb) cb();
    };

    adapter.hostResume = cb => {
      if (!roomState) return;
      roomState.state = 'playing';
      roomState.winner = null;
      roomState.winnerPid = null;
      roomState.winnerRequest = null;
      roomState.winnerDetails = null;
      broadcastState();
      if (cb) cb();
    };

  } else {
    // ==========================================
    // PLAYER IMPLEMENTATION
    // ==========================================
    let playerPid = null;
    let joinedRoomCode = null;
    let latestRoomState = null;
    let pendingJoinCb = null;
    let pendingBingoCb = null;
    let pendingBingoRequest = null;
    let playerConn = null;
    let joinTimer = null;
    let retryTimer = null;
    let joinPayload = null;
    let needsSync = false;
    let cardRound = null;
    let markSequence = 0;
    const pendingMarks = new Map();

    function closePlayerChannels() {
      clearTimeout(joinTimer);
      clearTimeout(retryTimer);
      joinTimer = null;
      retryTimer = null;
      needsSync = false;
      if (broadcastChan) { try { broadcastChan.close(); } catch(e) {} }
      roomMqtt?.close();
      if (peerInstance) { try { peerInstance.destroy(); } catch(e) {} }
      broadcastChan = null;
      roomMqtt = null;
      peerInstance = null;
      playerConn = null;
    }

    function getPlayerPid() {
      if (playerPid) return playerPid;
      try {
        let sp = sessionStorage.getItem('muzloto_session_pid');
        if (!sp) {
          sp = 'p_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
          sessionStorage.setItem('muzloto_session_pid', sp);
        }
        playerPid = sp;
      } catch(e) {
        playerPid = 'p_' + Math.random().toString(36).slice(2, 10);
      }
      return playerPid;
    }

    function sendToHost(msg) {
      const myPid = getPlayerPid();
      msg.pid = myPid;

      // 1. BroadcastChannel
      if (broadcastChan) {
        try { broadcastChan.postMessage(msg); } catch(e) {}
      }
      // 2. MQTT
      if (joinedRoomCode) roomMqtt?.publish(`muzloto/${joinedRoomCode}/client_to_host`, msg);
      // 3. PeerJS
      if (playerConn && playerConn.open) {
        try { playerConn.send(msg); } catch(e) {}
      }
    }

    function outboxKey() {
      return `muzloto_pending_marks_${joinedRoomCode}:${playerPid}`;
    }

    function savePendingMarks() {
      try {
        if (pendingMarks.size) localStorage.setItem(outboxKey(), JSON.stringify([...pendingMarks.values()]));
        else localStorage.removeItem(outboxKey());
      } catch(e) {}
    }

    function transmitPendingMarks() {
      if (pendingJoinCb || latestRoomState?.roundId !== cardRound || latestRoomState?.state !== 'playing') return;
      for (const mark of pendingMarks.values()) sendToHost(mark);
    }

    function scheduleRetry() {
      const canRetryMarks = pendingMarks.size > 0 && latestRoomState?.state === 'playing';
      if (retryTimer || (!pendingJoinCb && !needsSync && !canRetryMarks && pendingBingoRequest?.roundId == null)) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (pendingJoinCb || needsSync) sendToHost(joinPayload);
        else {
          transmitPendingMarks();
          if (pendingBingoRequest?.roundId != null) sendToHost(pendingBingoRequest);
        }
        scheduleRetry();
      }, 1000);
    }

    function acceptCard(card) {
      cardRound = card.roundId ?? null;
      const marks = new Set(card.marks);
      const ids = new Set(card.card.map(track => track.id));
      for (const [id, mark] of pendingMarks) {
        if (mark.roundId !== cardRound || !ids.has(id)) pendingMarks.delete(id);
        else if (mark.marked) marks.add(id);
        else marks.delete(id);
      }
      savePendingMarks();
      return { ...card, marks: [...marks] };
    }

    function handleIncomingPlayerMessage(msg) {
      if (!msg || !msg.type) return;

      // Broadcast state is for all players
      if (msg.type === 'state') {
        const state = msg.data;
        if (state?.code !== joinedRoomCode) return;
        if (Number.isSafeInteger(latestRoomState?.version) &&
            (!Number.isSafeInteger(state.version) || state.version <= latestRoomState.version)) return;
        latestRoomState = state;
        if (cardRound != null && state.roundId > cardRound) {
          pendingMarks.clear();
          savePendingMarks();
          needsSync = true;
        }
        if (pendingBingoRequest?.roundId != null && state.roundId > pendingBingoRequest.roundId) {
          pendingBingoRequest = null;
          pendingBingoCb = null;
        }
        if (!pendingJoinCb) emitLocal('state', state);
        scheduleRetry();
        return;
      }

      const myPid = getPlayerPid();
      // Drop ALL unicast messages not strictly addressed to my PID!
      if (!msg.targetPid || msg.targetPid !== myPid) {
        return;
      }

      if (msg.type === 'join:ack') {
        if (msg.data?.code !== joinedRoomCode || (msg.attempt && msg.attempt !== joinPayload?.attempt)) return;
        if (msg.data.roundId != null && msg.data.roundId < latestRoomState?.roundId) return;
        needsSync = false;
        if (!pendingJoinCb) {
          // A player can miss the new card while offline.
          if (cardRound != null && msg.data.roundId > cardRound) emitLocal('card', acceptCard(msg.data));
          transmitPendingMarks();
          return;
        }
        if (msg.data && msg.data.pid) {
          playerPid = msg.data.pid;
          try {
            sessionStorage.setItem('muzloto_session_pid', playerPid);
            if (joinedRoomCode) sessionStorage.setItem('muzloto_session_pid_' + joinedRoomCode, playerPid);
          } catch(e) {}
        }
        const callback = pendingJoinCb;
        pendingJoinCb = null;
        clearTimeout(joinTimer);
        joinTimer = null;
        callback(acceptCard(msg.data));
        if (latestRoomState) emitLocal('state', latestRoomState);
        transmitPendingMarks();
        scheduleRetry();
      } else if (msg.type === 'card') {
        if (pendingJoinCb || (cardRound != null && msg.data.roundId <= cardRound)) return;
        emitLocal('card', acceptCard(msg.data));
      } else if (msg.type === 'mark:ack') {
        const { id, roundId, sequence } = msg.data;
        const mark = pendingMarks.get(id);
        if (mark?.roundId === roundId && mark.sequence === sequence) {
          pendingMarks.delete(id);
          savePendingMarks();
        }
      } else if (msg.type === 'bingo:ack') {
        if (pendingBingoRequest && (!msg.request || msg.request === pendingBingoRequest.request)) {
          const callback = pendingBingoCb;
          pendingBingoRequest = null;
          pendingBingoCb = null;
          callback?.(msg.data);
        }
      }
    }

    adapter.playerJoin = (data, cb) => {
      closePlayerChannels();
      const code = String(data.code).trim();
      latestRoomState = null;
      joinedRoomCode = code;
      pendingJoinCb = cb;
      pendingBingoRequest = null;
      pendingBingoCb = null;
      cardRound = null;
      pendingMarks.clear();

      const myPid = (data && data.pid) || getPlayerPid();
      playerPid = myPid;
      try {
        sessionStorage.setItem('muzloto_session_pid', myPid);
        sessionStorage.setItem('muzloto_session_pid_' + code, myPid);
        for (const mark of JSON.parse(localStorage.getItem(outboxKey()) || '[]')) {
          if (!mark || !Number.isSafeInteger(mark.sequence) || !Number.isSafeInteger(mark.roundId) || typeof mark.marked !== 'boolean') continue;
          pendingMarks.set(mark.id, mark);
          markSequence = Math.max(markSequence, mark.sequence);
        }
      } catch(e) {}

      const request = { type: 'join', name: data.name, pid: myPid, attempt: Math.random().toString(36).slice(2) };
      joinPayload = request;

      // 1. BroadcastChannel (Instant on same machine/browser tabs)
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          broadcastChan = new BroadcastChannel('muzloto_' + code);
          broadcastChan.onmessage = ev => handleIncomingPlayerMessage(ev.data);
          broadcastChan.postMessage(request);
        }
      } catch(e) {}

      // 2. MQTT WebSockets (Public mobile mesh)
      const hostTopic = `muzloto/${code}/client_to_host`;
      roomMqtt = window.connectRoomMqtt?.(
        [`muzloto/${code}/host_to_client`, `muzloto/${code}/to_player/${myPid}`],
        handleIncomingPlayerMessage,
        publish => {
          needsSync = true;
          publish(hostTopic, request);
          scheduleRetry();
        }
      );

      // 3. PeerJS (WebRTC P2P fallback)
      try {
        if (typeof Peer !== 'undefined') {
          const peer = new Peer();
          peerInstance = peer;
          peer.on('open', () => {
            if (peerInstance !== peer) return;
            const connection = peer.connect('muzloto_' + code);
            playerConn = connection;
            connection.on('open', () => { if (playerConn === connection) connection.send(request); });
            connection.on('data', msg => { if (playerConn === connection) handleIncomingPlayerMessage(msg); });
          });
        }
      } catch(e) {}

      // Safety timeout in case room code does not exist
      joinTimer = setTimeout(() => {
        if (pendingJoinCb) {
          const error = roomMqtt?.connected || playerConn?.open
            ? 'Ведущий не ответил для комнаты #' + code + '. Проверьте код: возможно, эта игра уже завершена. Вкладка ведущего должна быть открыта.'
            : 'Нет связи со службой комнат. Обновите страницу на ПК ведущего и на телефоне, затем повторите вход.';
          pendingJoinCb({ error });
          pendingJoinCb = null;
          closePlayerChannels();
          pendingMarks.clear();
        }
      }, 7000);
      scheduleRetry();
    };

    adapter.playerLeave = () => {
      sendToHost({ type: 'leave', attempt: joinPayload?.attempt });
      closePlayerChannels();
      joinedRoomCode = null;
      latestRoomState = null;
      pendingJoinCb = null;
      pendingBingoCb = null;
      pendingBingoRequest = null;
      pendingMarks.clear();
      cardRound = null;
    };

    adapter.playerMark = arg => {
      let id, marked;
      if (typeof arg === 'object' && arg !== null) {
        id = arg.id;
        marked = arg.marked;
      } else {
        id = arg;
      }
      if (cardRound == null || typeof marked !== 'boolean') {
        sendToHost({ type: 'mark', id, marked });
        return;
      }
      markSequence = Math.max(Date.now(), markSequence + 1);
      const mark = { type: 'mark', id, marked, roundId: cardRound, sequence: markSequence };
      pendingMarks.set(id, mark);
      savePendingMarks();
      sendToHost(mark);
      scheduleRetry();
    };

    adapter.playerBingo = (arg, cb) => {
      let marks = [];
      let callback = cb;
      if (typeof arg === 'function') {
        callback = arg;
      } else if (arg && Array.isArray(arg.marks)) {
        marks = arg.marks;
      }
      pendingBingoCb = callback;
      pendingBingoRequest = { type: 'bingo', marks, roundId: cardRound, request: Math.random().toString(36).slice(2) };
      transmitPendingMarks();
      const request = pendingBingoRequest;
      sendToHost(request);
      // Retry the same claim promptly, even if a slower mark sync is already scheduled.
      if (request.roundId != null) {
        setTimeout(() => {
          if (pendingBingoRequest === request) sendToHost(request);
        }, 100);
      }
      scheduleRetry();
    };
  }

  return adapter;
};
