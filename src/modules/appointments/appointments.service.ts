import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { PrismaService } from '../../core/databases/prisma.service';
import { Appointment } from './appointment';
import { PushNotificationsService } from '../notifications/push-notifications.service';
import { AppointmentsGateway } from './appointments.gateway';

@Injectable()
export class AppointmentsService {
  private readonly logger = new Logger(AppointmentsService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly pushNotificationsService: PushNotificationsService,
    private readonly appointmentsGateway: AppointmentsGateway,
  ) {}

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private normalizeSlotDate(rawDate: string): Date {
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) {
      return parsed;
    }
    parsed.setSeconds(0, 0);
    return parsed;
  }

  /**
   * Crea una nueva cita para un paciente validando de forma atómica
   * la disponibilidad del horario (RNF_04) y notificando el cambio en tiempo real.
   */
  async create(patientId: string, dto: CreateAppointmentDto) {
    const appointmentDate = this.normalizeSlotDate(dto.date);

    if (Number.isNaN(appointmentDate.getTime())) {
      throw new BadRequestException('El formato de la fecha no es válido.');
    }

    try {
      const created = await this.prismaService.$transaction(async (tx) => {
        const existingAppointment = await tx.appointment.findFirst({
          where: {
            date: appointmentDate,
            status: 'activa',
          },
          select: { id: true },
        });

        if (existingAppointment) {
          throw new ConflictException(
            'El horario seleccionado ya no está disponible.',
          );
        }

        return tx.appointment.create({
          data: {
            date: appointmentDate,
            reason: dto.reason,
            status: 'activa',
            patients: {
              create: {
                patient: {
                  connect: { id: patientId },
                },
              },
            },
          },
        });
      });

      this.appointmentsGateway.emitSlotUpdated({
        date: created.date.toISOString(),
        status: created.status,
      });

      return created;
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'El horario seleccionado ya no está disponible.',
        );
      }
      throw error;
    }
  }

  /**
   * Cancela una cita existente verificando que pertenezca al paciente solicitante
   * y que se realice con al menos 24 horas de anticipación.
   */
  async cancel(patientId: string, appointmentId: string) {
    const appointment = await this.prismaService.appointment.findUnique({
      where: { id: appointmentId },
      include: { patients: true },
    });

    if (!appointment) throw new NotFoundException('Cita no encontrada.');

    const isOwner = appointment.patients.some((p) => p.patientId === patientId);
    if (!isOwner) {
      throw new ForbiddenException(
        'No tienes permiso para cancelar esta cita.',
      );
    }

    const now = new Date();
    const appointmentDate = new Date(appointment.date);
    const diffInHours =
      (appointmentDate.getTime() - now.getTime()) / (1000 * 60 * 60);

    if (diffInHours < 24) {
      throw new BadRequestException(
        'Las citas solo pueden cancelarse con al menos 24 horas de anticipación.',
      );
    }

    const updated = await this.prismaService.appointment.update({
      where: { id: appointmentId },
      data: { status: 'cancelada' },
    });

    this.appointmentsGateway.emitSlotUpdated({
      date: updated.date.toISOString(),
      status: updated.status,
    });

    return updated;
  }

  /**
   * Obtiene un listado general de todas las citas registradas en el sistema.
   */
  async findAll() {
    return this.prismaService.appointment.findMany({
      include: {
        patients: {
          include: {
            patient: {
              select: {
                id: true,
                name: true,
                email: true,
                birthDate: true,
              },
            },
          },
        },
      },
      orderBy: {
        date: 'asc',
      },
    });
  }

  /**
   * Obtiene todo el historial de citas de un paciente (activas, canceladas y finalizadas).
   */
  async findAllByPatient(patientId: string) {
    return this.prismaService.appointment.findMany({
      where: {
        patients: {
          some: { patientId },
        },
      },
      orderBy: { date: 'desc' },
    });
  }

  /**
   * Obtiene las citas de un paciente ordenadas cronológicamente.
   */
  async findUpcomingByPatient(patientId: string) {
    return this.prismaService.appointment.findMany({
      where: {
        patients: {
          some: { patientId },
        },
      },
      orderBy: { date: 'asc' },
    });
  }

  /**
   * Obtiene únicamente la próxima cita activa y vigente más cercana del paciente.
   */
  async findNextByPatient(patientId: string): Promise<Appointment | null> {
    const now = new Date();
    return this.prismaService.appointment.findFirst({
      where: {
        status: 'activa',
        date: {
          gte: now,
        },
        patients: {
          some: { patientId },
        },
      },
      orderBy: { date: 'asc' },
    });
  }

  async assignDoctor(appointmentId: string, doctorId: string) {
    const appointment = await this.prismaService.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patients: true,
        doctors: true,
      },
    });

    if (!appointment) {
      throw new NotFoundException('La cita no existe.');
    }

    if (appointment.status !== 'activa') {
      throw new BadRequestException('Solo se pueden asignar citas activas.');
    }

    if (appointment.patients.length === 0) {
      throw new BadRequestException('La cita no tiene un paciente asociado.');
    }

    if (appointment.doctors.length > 0) {
      throw new BadRequestException(
        'La cita ya tiene un fisioterapeuta asignado.',
      );
    }

    const doctor = await this.prismaService.user.findUnique({
      where: { id: doctorId },
    });

    if (!doctor || !doctor.active || doctor.role !== 'Administrador') {
      throw new BadRequestException(
        'El fisioterapeuta no existe o no está autorizado.',
      );
    }

    const assignedDoctor = await this.prismaService.doctorAppointment.create({
      data: {
        appointmentId,
        doctorId,
      },
    });

    try {
      await this.pushNotificationsService.sendNotification({
        userId: doctor.id,
        type: 'APPOINTMENT_CREATED',
        title: 'Nueva cita asignada',
        body: `Se te ha asignado una cita para el ${appointment.date.toLocaleString(
          'es-MX',
          {
            timeZone: 'America/Mexico_City',
          },
        )}.`,
        referenceId: appointment.id,
      });
    } catch (error) {
      this.logger.error(
        'La cita fue asignada, pero no se pudo generar la notificación.',
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      message: 'Fisioterapeuta asignado correctamente.',
      appointmentId,
      doctorId: assignedDoctor.doctorId,
    };
  }

  async createByDoctor(
    doctorId: string,
    patientId: string,
    date: string,
    reason: string,
  ) {
    const doctor = await this.prismaService.user.findUnique({
      where: { id: doctorId },
    });

    if (!doctor || !doctor.active || doctor.role !== 'Administrador') {
      throw new ForbiddenException('No tienes permisos para programar citas.');
    }

    const patient = await this.prismaService.user.findUnique({
      where: { id: patientId },
    });

    if (!patient || !patient.active || patient.role !== 'Paciente') {
      throw new NotFoundException('El paciente no existe o no está activo.');
    }

    const appointmentDate = this.normalizeSlotDate(date);

    if (
      Number.isNaN(appointmentDate.getTime()) ||
      appointmentDate <= new Date()
    ) {
      throw new BadRequestException(
        'Debes seleccionar una fecha futura válida.',
      );
    }

    try {
      const appointment = await this.prismaService.$transaction(async (tx) => {
        const existingAppointment = await tx.appointment.findFirst({
          where: {
            date: appointmentDate,
            status: 'activa',
          },
          select: { id: true },
        });

        if (existingAppointment) {
          throw new ConflictException(
            'El horario seleccionado ya está ocupado.',
          );
        }

        return tx.appointment.create({
          data: {
            date: appointmentDate,
            reason,
            status: 'activa',
            patients: {
              create: {
                patient: {
                  connect: { id: patientId },
                },
              },
            },
            doctors: {
              create: {
                doctor: {
                  connect: { id: doctorId },
                },
              },
            },
          },
        });
      });

      this.appointmentsGateway.emitSlotUpdated({
        date: appointment.date.toISOString(),
        status: appointment.status,
      });

      try {
        await this.pushNotificationsService.sendNotification({
          userId: patientId,
          type: 'APPOINTMENT_ASSIGNED',
          title: 'Nueva cita programada',
          body: `Tu fisioterapeuta te programó una cita para el ${appointmentDate.toLocaleString(
            'es-MX',
            { timeZone: 'America/Mexico_City' },
          )}.`,
          referenceId: appointment.id,
        });
      } catch (error) {
        this.logger.error(
          'La cita se creó, pero falló la notificación al paciente.',
          error instanceof Error ? error.stack : String(error),
        );
      }

      return appointment;
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'El horario seleccionado ya está ocupado.',
        );
      }
      throw error;
    }
  }
}