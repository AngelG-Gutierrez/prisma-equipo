import { Controller, Get, Query } from '@nestjs/common';
import { ExercisesService } from './exercises.service';

@Controller('exercises')
export class ExercisesController {
  constructor(private readonly exercisesService: ExercisesService) {}

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('bodyPart') bodyPart?: string,
    @Query('equipment') equipment?: string,
    @Query('refresh') refresh?: string,
  ) {
    return this.exercisesService.getCatalog({
      search,
      bodyPart,
      equipment,
      forceRefresh: refresh === 'true',
    });
  }
}
