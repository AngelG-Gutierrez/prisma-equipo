import { Injectable, NotFoundException } from '@nestjs/common';
import { CreateClinicServiceDto } from './dto/create-clinic-service.dto';
import { UpdateClinicServiceDto } from './dto/update-clinic-service.dto';
import { PrismaService } from 'src/core/databases/prisma.service';

@Injectable()
export class ClinicServicesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(includeInactive = false) {
    return this.prisma.clinicService.findMany({
      where: includeInactive ? undefined : { active: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(id: string) {
    const service = await this.prisma.clinicService.findUnique({
      where: { id },
    });

    if (!service) {
      throw new NotFoundException(`Servicio con id "${id}" no encontrado.`);
    }

    return service;
  }

  create(dto: CreateClinicServiceDto) {
    return this.prisma.clinicService.create({
      data: {
        title: dto.title.trim(),
        description: dto.description.trim(),
        price: dto.price,
        active: dto.active ?? true,
      },
    });
  }

  async update(id: string, dto: UpdateClinicServiceDto) {
    await this.findOne(id);

    return this.prisma.clinicService.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() }
          : {}),
        ...(dto.price !== undefined ? { price: dto.price } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });
  }

  async remove(id: string) {
    await this.findOne(id);

    return this.prisma.clinicService.delete({
      where: { id },
    });
  }
}