// clinic-services.module.ts
import { Module } from '@nestjs/common';
import { ClinicServicesController } from './clinic-services.controller';
import { ClinicServicesService } from './clinic-services.service';
import { PrismaService } from 'src/core/databases/prisma.service';

@Module({
  controllers: [ClinicServicesController],
  providers: [ClinicServicesService, PrismaService],
  exports: [ClinicServicesService],
})
export class ClinicServicesModule {}