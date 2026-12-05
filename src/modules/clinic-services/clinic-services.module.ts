// clinic-services.module.ts
import { Module } from '@nestjs/common';
import { ClinicServicesController } from './clinic-services.controller';
import { ClinicServicesService } from './clinic-services.service';

@Module({
  controllers: [ClinicServicesController],
  providers: [ClinicServicesService],
  exports: [ClinicServicesService],
})
export class ClinicServicesModule {}