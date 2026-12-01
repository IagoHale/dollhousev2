import { WebSocketServer } from 'ws';
import { randomUUID } from 'node:crypto';

const MAX_PLAYERS = 12;
const MAX_AVATAR_BYTES = 1.5 * 1024 * 1024;
const MAX_WORLD_BYTES = 90 * 1024 * 1024;
const MAX_NAME_LENGTH = 20;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 4;

const rooms = new Map();
const attachedServers = new WeakSet();

function send(client, message) {
  if (client.ws.readyState === 1) {
    client.ws.send(JSON.stringify(message));
  }
}

function sendError(client, message) {
  send(client, { type: 'error', message });
}

function publicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    avatar: player.avatar,
    scale: player.pedScale,
    host: player.host,
    state: player.state,
  };
}

function publicPlayers(room) {
  return [...room.players.values()].map(publicPlayer);
}

function broadcast(room, message, exceptId = null) {
  const data = JSON.stringify(message);
  for (const player of room.players.values()) {
    if (player.id === exceptId) continue;
    if (player.ws.readyState === 1) player.ws.send(data);
  }
}

function sanitizeAvatar(value) {
  if (typeof value !== 'string') return '';
  const avatar = value.trim();
  if (!avatar.startsWith('data:image/')) return '';
  if (Buffer.byteLength(avatar) > MAX_AVATAR_BYTES) return '';
  return avatar;
}

function sanitizeName(value) {
  if (typeof value !== 'string') return 'jogador';
  const clean = value
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return clean || 'jogador';
}

function uniqueName(room, base) {
  const taken = new Set([...room.players.values()].map((player) => player.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let index = 2;
  while (taken.has(`${base} ${index}`.toLowerCase())) index += 1;
  return `${base} ${index}`;
}

function makeRoomCode() {
  let code = '';
  do {
    code = '';
    for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
      code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
  } while (rooms.has(code));
  return code;
}

function validateRoomWorld(world) {
  if (
    !world ||
    typeof world !== 'object' ||
    !world.world ||
    typeof world.world !== 'object' ||
    world.world.version !== 1 ||
    !Array.isArray(world.assets)
  ) {
    return { ok: false, error: 'O mundo da sala é inválido.' };
  }

  let size = 0;
  try {
    size = Buffer.byteLength(JSON.stringify(world));
  } catch {
    return { ok: false, error: 'Não foi possível ler o mundo da sala.' };
  }
  if (size > MAX_WORLD_BYTES) {
    return {
      ok: false,
      error:
        'Este mundo é grande demais para uma sala (limite de ~90 MB). Exporte e use menos modelos.',
    };
  }
  return {
    ok: true,
    payload: { world: world.world, assets: world.assets },
    size,
  };
}

function spawnFor(room) {
  const index = room.spawnIndex;
  room.spawnIndex += 1;
  const angle = index * 2.399963229728653;
  const radius = 4.8 + (index % 3) * 1.4;
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  return {
    x: Number(x.toFixed(3)),
    y: 0,
    z: Number(z.toFixed(3)),
    yaw: Number(Math.atan2(-x, -z).toFixed(3)),
    moving: false,
    running: false,
  };
}

function addPlayer(client, room, name, avatar) {
  const player = {
    id: client.id,
    name: uniqueName(room, name),
    avatar,
    pedScale: 1,
    host: client.id === room.hostId,
    state: spawnFor(room),
    ws: client.ws,
  };
  room.players.set(player.id, player);
  client.roomCode = room.code;
  client.player = player;
  return publicPlayer(player);
}

function addClientToRoom(client, room, name, avatar) {
  return addPlayer(client, room, name, avatar);
}

function cleanupClient(client, reason = 'disconnect') {
  if (client.closed) return;
  client.closed = true;
  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  client.roomCode = null;
  client.player = null;
  if (!room) return;

  const wasHost = room.hostId === client.id;
  room.players.delete(client.id);

  if (wasHost) {
    rooms.delete(room.code);
    const remaining = [...room.players.values()];
    const data = JSON.stringify({
      type: 'room-closed',
      reason: 'O admin saiu da sala.',
    });
    for (const player of remaining) {
      if (player.ws.readyState === 1) {
        player.ws.send(data);
        setTimeout(() => player.ws.close(4001, 'host-left'), 80);
      }
    }
    room.players.clear();
    console.log(`[caixa] sala ${room.code} encerrada (${reason})`);
    return;
  }

  broadcast(room, { type: 'player-left', id: client.id });
  if (room.players.size === 0) {
    rooms.delete(room.code);
    console.log(`[caixa] sala ${room.code} vazia`);
  }
}

function handleCreate(client, message) {
  if (client.roomCode) {
    sendError(client, 'Você já está em uma sala.');
    return;
  }

  const name = sanitizeName(message.name);
  const avatar = sanitizeAvatar(message.avatar);
  const code = makeRoomCode();
  const room = {
    code,
    hostId: client.id,
    state: 'waiting',
    world: null,
    players: new Map(),
    spawnIndex: 0,
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  const player = addClientToRoom(client, room, name, avatar);

  send(client, {
    type: 'joined',
    code,
    youId: client.id,
    hostId: room.hostId,
    state: room.state,
    players: [player],
    world: null,
  });
  console.log(`[caixa] sala ${code} criada por ${player.name} (aguardando início)`);
}

function handleJoin(client, message) {
  if (client.roomCode) {
    sendError(client, 'Você já está em uma sala.');
    return;
  }
  const code = typeof message.code === 'string' ? message.code.trim().toUpperCase() : '';
  const room = rooms.get(code);
  if (!room) {
    sendError(client, 'Sala não encontrada. Confira o código.');
    return;
  }
  if (room.players.size >= MAX_PLAYERS) {
    sendError(client, 'A sala está cheia.');
    return;
  }

  const name = sanitizeName(message.name);
  const avatar = sanitizeAvatar(message.avatar);
  const player = addClientToRoom(client, room, name, avatar);

  send(client, {
    type: 'joined',
    code: room.code,
    youId: client.id,
    hostId: room.hostId,
    state: room.state,
    players: publicPlayers(room),
    world: room.state === 'playing' ? room.world : null,
  });
  broadcast(room, { type: 'player-joined', player }, client.id);
  console.log(
    `[caixa] ${player.name} entrou na sala ${room.code} (${room.state})`,
  );
}

function handleStart(client, message) {
  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  if (!room) {
    sendError(client, 'Você não está em uma sala.');
    return;
  }
  if (client.id !== room.hostId) {
    sendError(client, 'Só o admin pode começar a partida.');
    return;
  }
  if (room.state !== 'waiting') {
    sendError(client, 'A partida já começou.');
    return;
  }

  const validation = validateRoomWorld(message.world);
  if (!validation.ok) {
    sendError(client, validation.error);
    return;
  }

  room.world = validation.payload;
  room.state = 'playing';

  send(client, { type: 'start-ack' });
  broadcast(room, { type: 'room-started', world: room.world }, client.id);
  console.log(
    `[caixa] sala ${room.code} começou (${(validation.size / 1024).toFixed(0)} kB, ${room.players.size} jogadores)`,
  );
}

function handleMove(client, message) {
  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  const player = room?.players.get(client.id);
  if (!room || !player || room.state !== 'playing') return;
  const state = message.state;
  if (!state || typeof state !== 'object') return;

  const x = Number(state.x);
  const y = Number(state.y);
  const z = Number(state.z);
  const yaw = Number(state.yaw);
  if (![x, y, z, yaw].every(Number.isFinite)) return;
  if (Math.abs(x) > 500 || Math.abs(z) > 500 || y < -3 || y > 40) return;

  player.state = {
    x: Number(x.toFixed(3)),
    y: Number(y.toFixed(3)),
    z: Number(z.toFixed(3)),
    yaw: Number(yaw.toFixed(3)),
    moving: state.moving === true,
    running: state.running === true,
  };
  broadcast(room, { type: 'player-moved', id: player.id, state: player.state }, player.id);
}

function handleSetScale(client, message) {
  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  const player = room?.players.get(client.id);
  if (!room || !player) return;
  if (room.hostId !== client.id) {
    sendError(client, 'Só o admin pode alterar o tamanho dos peds.');
    return;
  }
  const target = room.players.get(String(message.playerId || ''));
  if (!target) return;
  const scale = Number(message.scale);
  if (!Number.isFinite(scale)) return;
  target.pedScale = Math.min(2, Math.max(0.5, scale));
  broadcast(room, {
    type: 'player-scale',
    id: target.id,
    scale: target.pedScale,
  });
}

function handleMessage(client, message) {
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
    sendError(client, 'Mensagem inválida.');
    return;
  }

  switch (message.type) {
    case 'create':
      handleCreate(client, message);
      break;
    case 'join':
      handleJoin(client, message);
      break;
    case 'start':
      handleStart(client, message);
      break;
    case 'move':
      handleMove(client, message);
      break;
    case 'set-scale':
      handleSetScale(client, message);
      break;
    case 'leave':
      cleanupClient(client, 'leave');
      break;
    case 'ping':
      send(client, { type: 'pong', t: message.t });
      break;
    default:
      sendError(client, 'Ação desconhecida.');
      break;
  }
}

/**
 * Anexa o servidor de salas a um http.Server existente, no caminho /ws.
 * Pode ser usado pelo Vite (dev/preview) e pelo servidor de produção.
 */
export function attachRoomServer(server) {
  if (!server || attachedServers.has(server)) return null;
  attachedServers.add(server);

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WORLD_BYTES + 2 * 1024 * 1024,
    perMessageDeflate: false,
  });

  const onUpgrade = (request, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    } catch {
      return;
    }
    if (pathname !== '/ws') return;
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  };

  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws) => {
    const client = {
      id: randomUUID().slice(0, 8),
      ws,
      roomCode: null,
      player: null,
      closed: false,
      rateStart: Date.now(),
      rateCount: 0,
    };
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        sendError(client, 'Formato de mensagem não suportado.');
        return;
      }
      const now = Date.now();
      if (now - client.rateStart > 1000) {
        client.rateStart = now;
        client.rateCount = 0;
      }
      client.rateCount += 1;
      if (client.rateCount > 120) {
        ws.close(1008, 'rate-limit');
        return;
      }

      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        sendError(client, 'Mensagem inválida.');
        return;
      }
      handleMessage(client, message);
    });

    ws.on('close', () => cleanupClient(client, 'close'));
    ws.on('error', () => cleanupClient(client, 'error'));

    send(client, { type: 'hello', id: client.id });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState !== 1) continue;
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  wss.on('close', () => clearInterval(heartbeat));
  wss.on('error', (error) => console.error('[caixa] erro no servidor de salas', error));

  return wss;
}

export function getRoomStats() {
  let players = 0;
  for (const room of rooms.values()) players += room.players.size;
  return { rooms: rooms.size, players };
}
