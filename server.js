const express = require('express');
const http = require('http');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, {
  transports: ['websocket', 'polling'],
  pingInterval: 10000,
  pingTimeout: 20000,
  connectTimeout: 10000,
  maxHttpBufferSize: 10000,
});

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const ROUND_SECONDS = 30;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_TEAMS = 30;
const colors = Array.from({ length: MAX_TEAMS }, (_, i) => `hsl(${Math.round(i * 360 / MAX_TEAMS)}, 78%, 48%)`);
const rooms = new Map();

app.use(express.static('public'));
app.get('/health', (_req, res) => res.status(200).json({ ok: true, rooms: rooms.size }));
app.get('/api/room/:code', (req, res) => {
  const room = rooms.get(normalizeCode(req.params.code));
  if (!room) return res.status(404).json({ error: 'Sala no encontrada.' });
  res.json({ code: room.code, teams: publicTeams(room), connectedCount: room.teams.filter(t => t.connected).length });
});
app.get('/api/qr/:code', async (req, res) => {
  try {
    const code = normalizeCode(req.params.code);
    if (!rooms.has(code)) return res.status(404).send('Sala no encontrada.');
    const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    const joinUrl = `${base}/?room=${encodeURIComponent(code)}`;
    const png = await QRCode.toBuffer(joinUrl, {
      type: 'png', width: 700, margin: 2, errorCorrectionLevel: 'M'
    });
    res.type('png').send(png);
  } catch (err) {
    console.error('QR error:', err);
    res.status(500).send('No se pudo generar el QR.');
  }
});

function normalizeCode(value) {
  return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}
function token() { return crypto.randomBytes(18).toString('hex'); }
function roomCode() {
  let code;
  do code = crypto.randomBytes(3).toString('base64url').slice(0, 4).toUpperCase(); while (rooms.has(code));
  return code;
}
function publicTeams(room) {
  return room.teams.map(({ id, name, points, color, connected }) => ({
    id, name, points, color, connected: !!connected
  }));
}
function snapshot(room) {
  const now = Date.now();
  let timer = 0;
  if (room.deadline && room.selected !== null) {
    timer = Math.max(0, Math.ceil((room.deadline - now) / 1000));
  }
  return {
    code: room.code,
    round: room.round,
    locked: room.locked,
    selected: room.selected,
    timer,
    message: room.message,
    teams: publicTeams(room),
    connectedCount: room.teams.filter(t => t.connected).length,
    totalTeams: room.teams.length,
  };
}
function emitState(room) { io.to(room.code).emit('state', snapshot(room)); }
function clearRoundTimer(room) {
  if (room.timerHandle) clearTimeout(room.timerHandle);
  room.timerHandle = null;
  room.deadline = 0;
}
function scheduleTimeout(room) {
  clearRoundTimer(room);
  room.deadline = Date.now() + ROUND_SECONDS * 1000;
  room.timerHandle = setTimeout(() => {
    if (!rooms.has(room.code) || room.selected === null || !room.locked) return;
    room.locked = false;
    room.selected = null;
    room.deadline = 0;
    room.timerHandle = null;
    room.message = '⏰ Se acabó el tiempo. ¡Pueden volver a tocar!';
    emitState(room);
  }, ROUND_SECONDS * 1000 + 150);
}
function safeName(name, fallback) {
  const cleaned = String(name || '').trim().replace(/[<>]/g, '').slice(0, 24);
  return cleaned || fallback;
}
function findTeamBySocket(room, socket) {
  return room.teams.find(t => t.socketId === socket.id);
}
function createRoom(socket, count) {
  count = Math.max(2, Math.min(MAX_TEAMS, Number(count) || 8));
  const code = roomCode();
  const room = {
    code,
    round: 1,
    locked: false,
    selected: null,
    deadline: 0,
    timerHandle: null,
    message: 'Esperando equipos…',
    hostSocketId: socket.id,
    hostConnected: true,
    hostToken: token(),
    createdAt: Date.now(),
    lastActivity: Date.now(),
    teams: Array.from({ length: count }, (_, i) => ({
      id: i,
      name: `Equipo ${i + 1}`,
      points: 0,
      color: colors[i],
      token: token(),
      socketId: null,
      connected: false,
    })),
  };
  rooms.set(code, room);
  socket.join(code);
  socket.data.roomCode = code;
  socket.data.role = 'host';
  return room;
}
function resumePlayer(socket, room, team) {
  if (team.socketId && team.socketId !== socket.id) {
    const old = io.sockets.sockets.get(team.socketId);
    if (old) old.disconnect(true);
  }
  team.socketId = socket.id;
  team.connected = true;
  room.lastActivity = Date.now();
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.teamId = team.id;
  socket.data.role = 'player';
  socket.emit('sessionReady', { role: 'player', teamId: team.id, state: snapshot(room) });
  emitState(room);
}
function resumeHost(socket, room) {
  if (room.hostSocketId && room.hostSocketId !== socket.id) {
    const old = io.sockets.sockets.get(room.hostSocketId);
    if (old) old.disconnect(true);
  }
  room.hostSocketId = socket.id;
  room.hostConnected = true;
  room.lastActivity = Date.now();
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.role = 'host';
  socket.emit('sessionReady', { role: 'host', state: snapshot(room) });
  emitState(room);
}
function closeRoom(room, reason = 'La partida terminó.') {
  clearRoundTimer(room);
  io.to(room.code).emit('roomClosed', reason);
  io.in(room.code).socketsLeave(room.code);
  rooms.delete(room.code);
}

io.on('connection', socket => {
  socket.on('resumeSession', ({ role, roomCode: rawCode, token: sessionToken, teamId } = {}) => {
    const code = normalizeCode(rawCode);
    const room = rooms.get(code);
    if (!room || !sessionToken) return socket.emit('sessionError', 'La sala ya no existe o la sesión expiró.');
    if (role === 'host' && sessionToken === room.hostToken) return resumeHost(socket, room);
    if (role === 'player') {
      const team = room.teams.find(t => t.id === Number(teamId) && t.token === sessionToken);
      if (team) return resumePlayer(socket, room, team);
    }
    socket.emit('sessionError', 'No pudimos recuperar tu sesión. Elegí tu equipo nuevamente.');
  });

  socket.on('createRoom', ({ count = 8 } = {}) => {
    const room = createRoom(socket, count);
    socket.emit('roomCreated', {
      role: 'host', roomCode: room.code, token: room.hostToken, state: snapshot(room)
    });
  });

  socket.on('newMatch', ({ count } = {}) => {
    const oldRoom = rooms.get(socket.data.roomCode);
    if (!oldRoom || socket.data.role !== 'host' || oldRoom.hostSocketId !== socket.id) return;
    const teamCount = count ?? oldRoom.teams.length;
    const oldCode = oldRoom.code;
    closeRoom(oldRoom, '🆕 El organizador creó una nueva partida. Entren al nuevo código o QR.');
    const room = createRoom(socket, teamCount);
    room.message = 'Esperando equipos…';
    socket.emit('roomCreated', {
      role: 'host', roomCode: room.code, token: room.hostToken, state: snapshot(room), replaced: oldCode
    });
  });

  socket.on('joinRoom', ({ code: rawCode, teamId } = {}) => {
    const code = normalizeCode(rawCode);
    const room = rooms.get(code);
    if (!room) return socket.emit('sessionError', 'No existe esa sala.');
    const team = room.teams.find(t => t.id === Number(teamId));
    if (!team) return socket.emit('sessionError', 'Equipo no válido.');
    if (team.connected && team.socketId && team.socketId !== socket.id) {
      return socket.emit('teamBusy', 'Ese equipo ya está conectado en otro celular. Elegí otro equipo.');
    }
    resumePlayer(socket, room, team);
    socket.emit('playerToken', { token: team.token, teamId: team.id, roomCode: room.code });
  });

  socket.on('claim', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'player') return;
    const team = findTeamBySocket(room, socket);
    if (!team || room.locked || !socket.connected || !team.connected) return;
    room.lastActivity = Date.now();
    // ÚNICO lugar donde un equipo puede ganar una ronda.
    room.locked = true;
    room.selected = team.id;
    room.message = `🏆 ${team.name} responde`;
    scheduleTimeout(room);
    emitState(room);
    socket.emit('claimAccepted', { teamId: team.id });
  });

  socket.on('newRound', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host') return;
    room.lastActivity = Date.now();
    clearRoundTimer(room);
    room.round++;
    room.locked = false;
    room.selected = null;
    room.message = '🎵 Nueva canción: ¡listos!';
    emitState(room);
  });

  socket.on('answer', ({ correct } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.selected === null) return;
    room.lastActivity = Date.now();
    clearRoundTimer(room);
    const team = room.teams.find(t => t.id === room.selected);
    if (correct === true && team) {
      team.points += 1;
      room.message = `✅ Punto para ${team.name}`;
    } else {
      room.message = `❌ ${team ? team.name : 'El equipo'} falló. Desbloqueá para otra oportunidad.`;
    }
    room.locked = true;
    emitState(room);
  });

  socket.on('unlock', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host') return;
    room.lastActivity = Date.now();
    clearRoundTimer(room);
    room.locked = false;
    room.selected = null;
    room.message = '🔓 Otra oportunidad: ¡toquen!';
    emitState(room);
  });

  socket.on('rename', ({ teamId, name } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host') return;
    const team = room.teams.find(t => t.id === Number(teamId));
    if (!team) return;
    team.name = safeName(name, `Equipo ${team.id + 1}`);
    room.lastActivity = Date.now();
    emitState(room);
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    if (socket.data.role === 'host' && room.hostSocketId === socket.id) {
      room.hostConnected = false;
    }
    if (socket.data.role === 'player') {
      const team = room.teams.find(t => t.id === socket.data.teamId && t.socketId === socket.id);
      if (team) {
        team.connected = false;
        team.socketId = null;
      }
    }
    room.lastActivity = Date.now();
    emitState(room);
  });
});

const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.lastActivity > ROOM_TTL_MS && !room.hostConnected && room.teams.every(t => !t.connected)) {
      clearRoundTimer(room);
      rooms.delete(code);
    }
  }
}, 60_000);

function shutdown(signal) {
  console.log(`${signal}: cerrando servidor…`);
  clearInterval(cleanup);
  for (const room of rooms.values()) clearRoundTimer(room);
  io.close(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
server.listen(PORT, HOST, () => console.log(`Adivina la canción online en ${HOST}:${PORT}`));
