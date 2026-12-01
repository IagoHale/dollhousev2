import type { WorldData } from '../types';

export interface ExportedSidecar {
  name: string;
  type: string;
  data: string;
}

export interface ExportedAsset {
  id: string;
  name: string;
  type: string;
  data: string;
  sidecars?: ExportedSidecar[];
}

export interface RoomWorldPayload {
  world: WorldData;
  assets: ExportedAsset[];
}

export interface SharePayload {
  app: 'caixa';
  version: 1;
  exportedAt: string;
  world: WorldData;
  assets: ExportedAsset[];
}

export interface NetPlayerState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  moving: boolean;
  running: boolean;
}

export interface NetPlayer {
  id: string;
  name: string;
  /** PNG em data URL, já redimensionado pelo cliente. */
  avatar: string;
  /** Tamanho visual individual (0.5–2). */
  scale: number;
  host: boolean;
  state: NetPlayerState;
}

export type RoomState = 'waiting' | 'playing';

export interface JoinedMessage {
  type: 'joined';
  code: string;
  youId: string;
  hostId: string;
  state: RoomState;
  players: NetPlayer[];
  world: RoomWorldPayload | null;
}

export interface RoomStartedMessage {
  type: 'room-started';
  world: RoomWorldPayload;
}

export interface StartAckMessage {
  type: 'start-ack';
}

export interface PlayerJoinedMessage {
  type: 'player-joined';
  player: NetPlayer;
}

export interface PlayerLeftMessage {
  type: 'player-left';
  id: string;
}

export interface PlayerMovedMessage {
  type: 'player-moved';
  id: string;
  state: NetPlayerState;
}

export interface PlayerScaleMessage {
  type: 'player-scale';
  id: string;
  scale: number;
}

export interface RoomClosedMessage {
  type: 'room-closed';
  reason: string;
}

export interface ErrorMessage {
  type: 'error';
  message: string;
}

export interface PongMessage {
  type: 'pong';
  t: number;
}

export type ServerMessage =
  | JoinedMessage
  | RoomStartedMessage
  | StartAckMessage
  | PlayerJoinedMessage
  | PlayerLeftMessage
  | PlayerMovedMessage
  | PlayerScaleMessage
  | RoomClosedMessage
  | ErrorMessage
  | PongMessage
  | { type: 'hello'; id: string };

export type ClientMessage =
  | { type: 'create'; name: string; avatar: string }
  | { type: 'join'; code: string; name: string; avatar: string }
  | { type: 'start'; world: RoomWorldPayload }
  | { type: 'move'; state: NetPlayerState }
  | { type: 'set-scale'; playerId: string; scale: number }
  | { type: 'leave' }
  | { type: 'ping'; t: number };
