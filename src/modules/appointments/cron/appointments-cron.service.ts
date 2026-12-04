import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from 'src/core/databases/prisma.service';
import { NotificationsService } from 'src/modules/notifications/notifications.service';

@Injectable()
export class AppointmentsCronService {
  private readonly logger = new Logger(AppointmentsCronService.name);
  private isExpiring = false;
  private isSendingReminders = false;

  constructor(
    private readonly prismaService: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private async sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async runWithRetry<T>(operation: () => Promise<T>, retries = 2, delayMs = 800): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        if (attempt < retries) {
          await this.sleep(delayMs * (attempt + 1));
        }
      }
    }
    throw lastError;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpiredAppointments() {
    if (this.isExpiring) return;
    this.isExpiring = true;

    const now = new Date();

    try {
      const result = await this.runWithRetry(() =>
        this.prismaService.appointment.updateMany({
          where: {
            status: 'activa',
            date: { lt: now },
          },
          data: {
            status: 'finalizada',
          },
        }),
      );

      if (result.count > 0) {
        this.logger.log(`Se han actualizado ${result.count} citas vencidas a estatus 'finalizada'.`);
      }
    } catch (error) {
      this.logger.error('Error al actualizar citas finalizadas:', error);
    } finally {
      this.isExpiring = false;
    }
  }

  @Cron(CronExpression.EVERY_30_MINUTES)
  async handleAppointmentReminders() {
    if (this.isSendingReminders) return;
    this.isSendingReminders = true;

    this.logger.log('Iniciando escaneo de agenda para recordatorios de 24h...');

    const now = new Date();
    const targetTime = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    try {
      const upcomingAppointments = await this.runWithRetry(() =>
        this.prismaService.appointment.findMany({
          where: {
            date: {
              gte: now,
              lte: targetTime,
            },
            status: 'activa',
            reminderSent: false,
          },
          include: {
            patients: {
              include: {
                patient: true,
              },
            },
          },
        }),
      );

      if (upcomingAppointments.length === 0) {
        this.logger.log('No hay citas pendientes de notificar en esta franja.');
        return;
      }

      for (const appointment of upcomingAppointments) {
        const patientData = appointment.patients[0]?.patient;
        const email = patientData?.['email'];

        if (!patientData || !email) continue;

        const formattedTime = appointment.date.toLocaleTimeString('es-MX', {
          timeZone: 'UTC',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });

        const formattedDate = appointment.date.toLocaleDateString('es-MX', {
          timeZone: 'UTC',
        });

        const subject = 'Sinergia App: Recordatorio de Cita Médica';
        const message = `Hola,\n\nTe recordamos que tienes una cita de fisioterapia el día ${formattedDate} a las ${formattedTime}.\n\nPor favor, recuerda llegar 10 minutos antes.\n\nSaludos,\nClínica Sinergia.`;

        const success = await this.notificationsService.sendEmail(email, subject, message);

        if (success) {
          await this.prismaService.appointment.update({
            where: { id: appointment.id },
            data: { reminderSent: true },
          });
          this.logger.log(`Recordatorio registrado en DB para cita ID: ${appointment.id}`);
        }
      }
    } catch (error) {
      this.logger.error('Falla crítica en el Cron Job de Citas:', error);
    } finally {
      this.isSendingReminders = false;
    }
  }
}