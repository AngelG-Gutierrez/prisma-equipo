import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ExerciseTranslatorService } from './exercise-translator.service';

export interface ExerciseCatalogDto {
  exerciseId: string;
  name: string;
  nameEs: string;
  gifUrl: string;
  targetMuscles: string[];
  targetMusclesEs: string[];
  bodyParts: string[];
  bodyPartsEs: string[];
  equipments: string[];
  equipmentsEs: string[];
  secondaryMuscles?: string[];
  secondaryMusclesEs?: string[];
  instructions?: string[];
  instructionsEs?: string[];
}

interface RawExerciseItem {
  exerciseId?: string;
  name?: string;
  gifUrl?: string;
  targetMuscles?: string[];
  bodyParts?: string[];
  equipments?: string[];
  secondaryMuscles?: string[];
  instructions?: string[];
}

@Injectable()
export class ExercisesService {
  private readonly apiUrl = 'https://oss.exercisedb.dev/api/v1/exercises';
  private readonly pageSize = 100;
  private readonly maxPages = 50;
  private readonly cacheTtlMs = 1000 * 60 * 60 * 12;

  private cachedCatalog: ExerciseCatalogDto[] = [];
  private lastFetchedAt = 0;
  private inFlightPromise: Promise<ExerciseCatalogDto[]> | null = null;

  constructor(private readonly translator: ExerciseTranslatorService) {}

  private normalize(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  async getCatalog(filters?: {
    search?: string;
    bodyPart?: string;
    equipment?: string;
    forceRefresh?: boolean;
  }): Promise<ExerciseCatalogDto[]> {
    const items = await this.loadCatalogWithCache(Boolean(filters?.forceRefresh));

    const searchTerm = filters?.search ? this.normalize(filters.search) : '';
    const bodyPartTerm = filters?.bodyPart ? this.normalize(filters.bodyPart) : '';
    const equipmentTerm = filters?.equipment ? this.normalize(filters.equipment) : '';

    return items.filter((item) => {
      const matchesSearch =
        !searchTerm ||
        [
          item.nameEs,
          item.name,
          ...(item.bodyPartsEs || []),
          ...(item.bodyParts || []),
          ...(item.equipmentsEs || []),
          ...(item.equipments || []),
        ].some((field) => this.normalize(field).includes(searchTerm));

      const matchesBodyPart =
        !bodyPartTerm ||
        (item.bodyPartsEs || []).some((bp) => this.normalize(bp) === bodyPartTerm) ||
        (item.bodyParts || []).some((bp) => this.normalize(bp) === bodyPartTerm);

      const matchesEquipment =
        !equipmentTerm ||
        (item.equipmentsEs || []).some((eq) => this.normalize(eq) === equipmentTerm) ||
        (item.equipments || []).some((eq) => this.normalize(eq) === equipmentTerm);

      return matchesSearch && matchesBodyPart && matchesEquipment;
    });
  }

  private async loadCatalogWithCache(
    forceRefresh: boolean,
  ): Promise<ExerciseCatalogDto[]> {
    const isFresh =
      !forceRefresh &&
      this.cachedCatalog.length > 0 &&
      Date.now() - this.lastFetchedAt < this.cacheTtlMs;

    if (isFresh) {
      return this.cachedCatalog;
    }

    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    this.inFlightPromise = this.fetchAndTranslateAll()
      .then((translated) => {
        this.cachedCatalog = translated;
        this.lastFetchedAt = Date.now();
        return translated;
      })
      .finally(() => {
        this.inFlightPromise = null;
      });

    return this.inFlightPromise;
  }

  private async fetchAndTranslateAll(): Promise<ExerciseCatalogDto[]> {
    try {
      let offset = 0;
      let page = 0;
      const rawMap = new Map<string, RawExerciseItem>();

      while (page < this.maxPages) {
        const res = await fetch(
          `${this.apiUrl}?limit=${this.pageSize}&offset=${offset}`,
        );
        if (!res.ok) {
          throw new Error(`ExerciseDB respondió con estado ${res.status}`);
        }

        const json: unknown = await res.json();
        const batch: RawExerciseItem[] = Array.isArray(json)
          ? (json as RawExerciseItem[])
          : json && typeof json === 'object'
            ? Array.isArray((json as { data?: unknown }).data)
              ? ((json as { data: RawExerciseItem[] }).data)
              : Array.isArray((json as { exercises?: unknown }).exercises)
                ? ((json as { exercises: RawExerciseItem[] }).exercises)
                : []
            : [];

        if (batch.length === 0) break;

        let addedInBatch = 0;
        for (const ex of batch) {
          if (ex?.exerciseId && !rawMap.has(ex.exerciseId)) {
            rawMap.set(ex.exerciseId, ex);
            addedInBatch += 1;
          }
        }

        if (addedInBatch === 0 || batch.length < this.pageSize) break;

        offset += batch.length;
        page += 1;
      }

      const rawList = Array.from(rawMap.values()).filter(
        (ex): ex is Required<Pick<RawExerciseItem, 'exerciseId' | 'name' | 'gifUrl'>> &
          RawExerciseItem => Boolean(ex.exerciseId && ex.name && ex.gifUrl),
      );

      const results: ExerciseCatalogDto[] = [];
      const concurrency = 10;

      for (let i = 0; i < rawList.length; i += concurrency) {
        const chunk = rawList.slice(i, i + concurrency);
        const translatedChunk = await Promise.all(
          chunk.map((ex) => this.translator.translateExercise(ex)),
        );
        results.push(...translatedChunk);
      }

      return results;
    } catch (error) {
      if (this.cachedCatalog.length > 0) {
        return this.cachedCatalog;
      }
      throw new InternalServerErrorException(
        error instanceof Error
          ? error.message
          : 'No se pudo obtener el catálogo de ejercicios.',
      );
    }
  }
}
