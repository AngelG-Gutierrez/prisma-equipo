import { Module } from '@nestjs/common';
import { ExerciseTranslatorService } from './exercise-translator.service';
import { ExercisesController } from './exercises.controller';
import { ExercisesService } from './exercises.service';

@Module({
  controllers: [ExercisesController],
  providers: [ExercisesService, ExerciseTranslatorService],
  exports: [ExercisesService, ExerciseTranslatorService],
})
export class ExercisesModule {}
