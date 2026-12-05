import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

export interface AppointmentSlotUpdatedPayload {
  date: string;
  status: 'activa' | 'cancelada' | 'finalizada' | string;
}

export interface SlotHoldPayload {
  slotKey: string; // ej. "2026-12-06T09:00:00.000Z" o "2026-12-06|09:00 a.m"
  date: string;
  time?: string;
  socketId?: string;
  expiresAt?: number;
}

interface ActiveHold {
  socketId: string;
  date: string;
  time?: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

const HOLD_TTL_MS = 180 * 1000; // 3 minutos de retención temporal

@WebSocketGateway({
  cors: {
    origin: '*',
  },
})
export class AppointmentsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(AppointmentsGateway.name);
  private readonly holds = new Map<string, ActiveHold>();

  @WebSocketServer()
  server!: Server;

  handleConnection(client: Socket) {
    this.logger.debug(`Cliente conectado a agenda: ${client.id}`);
    // Envía los bloqueos temporales activos al conectarse
    const currentHolds: SlotHoldPayload[] = [];
    const now = Date.now();
    for (const [slotKey, hold] of this.holds.entries()) {
      if (hold.expiresAt > now) {
        currentHolds.push({
          slotKey,
          date: hold.date,
          time: hold.time,
          socketId: hold.socketId,
          expiresAt: hold.expiresAt,
        });
      }
    }
    client.emit('appointments:holds-sync', currentHolds);
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Cliente desconectado de agenda: ${client.id}`);
    this.releaseAllBySocket(client.id);
  }

  @SubscribeMessage('appointments:hold-slot')
  handleHoldSlot(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { slotKey: string; date: string; time?: string },
  ) {
    if (!payload?.slotKey) return;

    // Libera cualquier retención previa de este mismo socket antes de tomar otra
    this.releaseAllBySocket(client.id);

    const existing = this.holds.get(payload.slotKey);
    if (existing && existing.socketId !== client.id && existing.expiresAt > Date.now()) {
      client.emit('appointments:hold-rejected', {
        slotKey: payload.slotKey,
        reason: 'El horario está siendo seleccionado por otra persona.',
      });
      return;
    }

    const expiresAt = Date.now() + HOLD_TTL_MS;
    const timer = setTimeout(() => {
      this.holds.delete(payload.slotKey);
      this.server.emit('appointments:slot-released', {
        slotKey: payload.slotKey,
        date: payload.date,
        time: payload.time,
      });
    }, HOLD_TTL_MS);

    this.holds.set(payload.slotKey, {
      socketId: client.id,
      date: payload.date,
      time: payload.time,
      expiresAt,
      timer,
    });

    this.server.emit('appointments:slot-held', {
      slotKey: payload.slotKey,
      date: payload.date,
      time: payload.time,
      socketId: client.id,
      expiresAt,
    });
  }

  @SubscribeMessage('appointments:release-slot')
  handleReleaseSlot(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { slotKey?: string },
  ) {
    if (payload?.slotKey) {
      const hold = this.holds.get(payload.slotKey);
      if (hold && hold.socketId === client.id) {
        clearTimeout(hold.timer);
        this.holds.delete(payload.slotKey);
        this.server.emit('appointments:slot-released', {
          slotKey: payload.slotKey,
          date: hold.date,
          time: hold.time,
        });
      }
      return;
    }
    this.releaseAllBySocket(client.id);
  }

  releaseSlotByKey(slotKey: string) {
    const hold = this.holds.get(slotKey);
    if (hold) {
      clearTimeout(hold.timer);
      this.holds.delete(slotKey);
      this.server.emit('appointments:slot-released', {
        slotKey,
        date: hold.date,
        time: hold.time,
      });
    }
  }

  private releaseAllBySocket(socketId: string) {
    for (const [slotKey, hold] of this.holds.entries()) {
      if (hold.socketId === socketId) {
        clearTimeout(hold.timer);
        this.holds.delete(slotKey);
        this.server.emit('appointments:slot-released', {
          slotKey,
          date: hold.date,
          time: hold.time,
        });
      }
    }
  }

  emitSlotUpdated(payload: AppointmentSlotUpdatedPayload) {
    this.server.emit('appointments:slot-updated', payload);
  }
}