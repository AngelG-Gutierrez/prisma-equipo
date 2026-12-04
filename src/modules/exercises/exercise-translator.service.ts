import { Injectable } from '@nestjs/common';
import { ExerciseCatalogDto } from './exercises.service';

const BODY_PART_MAP: Record<string, string> = {
  chest: 'Pecho',
  back: 'Espalda',
  shoulders: 'Hombros',
  'upper arms': 'Brazos',
  'lower arms': 'Antebrazos',
  'upper legs': 'Piernas',
  'lower legs': 'Pantorrillas',
  waist: 'Abdomen / Zona media',
  neck: 'Cuello',
  cardio: 'Cardio',
};

const EQUIPMENT_MAP: Record<string, string> = {
  'body weight': 'Peso corporal',
  dumbbell: 'Mancuerna',
  barbell: 'Barra',
  cable: 'Polea',
  band: 'Banda elástica',
  kettlebell: 'Pesa rusa',
  machine: 'Máquina',
  assisted: 'Asistido',
  'stability ball': 'Pelota de estabilidad',
  roller: 'Rodillo de espuma',
  'medicine ball': 'Balón medicinal',
  'ez barbell': 'Barra Z',
  smith: 'Máquina Smith',
  'leverage machine': 'Máquina de palanca',
  weighted: 'Con lastre',
  wheel: 'Rueda abdominal',
};

const MUSCLE_MAP: Record<string, string> = {
  pectorals: 'Pectorales',
  lats: 'Dorsales',
  'upper back': 'Espalda alta',
  traps: 'Trapecio',
  delts: 'Deltoides',
  'anterior deltoid': 'Deltoides anterior',
  'lateral deltoid': 'Deltoides lateral',
  'posterior deltoid': 'Deltoides posterior',
  biceps: 'Bíceps',
  triceps: 'Tríceps',
  forearms: 'Antebrazos',
  quads: 'Cuádriceps',
  hamstrings: 'Isquiotibiales',
  glutes: 'Glúteos',
  calves: 'Pantorrillas',
  abs: 'Abdominales',
  obliques: 'Oblicuos',
  'cardiovascular system': 'Sistema cardiovascular',
  adductors: 'Aductores',
  abductors: 'Abductores',
};

const PHRASE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bpush-?up\b/gi, 'Flexión de brazos'],
  [/\bpull-?up\b/gi, 'Dominada'],
  [/\bsquat\b/gi, 'Sentadilla'],
  [/\blunge\b/gi, 'Zancada'],
  [/\bplank\b/gi, 'Plancha'],
  [/\bcurl\b/gi, 'Curl'],
  [/\bextension\b/gi, 'Extensión'],
  [/\bpress\b/gi, 'Press'],
  [/\braise\b/gi, 'Elevación'],
  [/\brow\b/gi, 'Remo'],
  [/\bstretch\b/gi, 'Estiramiento'],
  [/\bcrunch\b/gi, 'Abdominal'],
  [/\bdeadlift\b/gi, 'Peso muerto'],
  [/\bwith\b/gi, 'con'],
  [/\band\b/gi, 'y'],
  [/\bon\b/gi, 'en'],
  [/\bseated\b/gi, 'sentado'],
  [/\bstanding\b/gi, 'de pie'],
  [/\blyings?\b/gi, 'acostado'],
  [/\bsingle arm\b/gi, 'a un brazo'],
  [/\bsingle leg\b/gi, 'a una pierna'],
  [/\bkeep your back straight\b/gi, 'mantén la espalda recta'],
  [/\bslowly lower\b/gi, 'baja lentamente'],
  [/\brepeat\b/gi, 'repite'],
  [/\breturn to (the )?starting position\b/gi, 'regresa a la posición inicial'],
];

@Injectable()
export class ExerciseTranslatorService {
  private readonly textCache = new Map<string, string>();
  private readonly enableExternalTranslation =
    process.env.ENABLE_EXERCISE_EXTERNAL_TRANSLATION !== 'false';

  private capitalize(text: string): string {
    const trimmed = text.trim();
    if (!trimmed) return '';
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  private cleanStep(step: string): string {
    return step.replace(/^Step:\d+\s*/i, '').trim();
  }

  translateBodyPart(value: string): string {
    const key = value.toLowerCase().trim();
    return BODY_PART_MAP[key] || this.capitalize(value);
  }

  translateEquipment(value: string): string {
    const key = value.toLowerCase().trim();
    return EQUIPMENT_MAP[key] || this.capitalize(value);
  }

  translateMuscle(value: string): string {
    const key = value.toLowerCase().trim();
    return MUSCLE_MAP[key] || this.capitalize(value);
  }

  translateLocalFallback(text: string): string {
    let result = this.cleanStep(text);
    for (const [pattern, replacement] of PHRASE_REPLACEMENTS) {
      result = result.replace(pattern, replacement);
    }
    return this.capitalize(result);
  }

  async translateText(text: string): Promise<string> {
    const cleaned = this.cleanStep(text);
    if (!cleaned) return '';

    const cacheKey = cleaned.toLowerCase();
    const cached = this.textCache.get(cacheKey);
    if (cached) return cached;

    const fallback = this.translateLocalFallback(cleaned);

    if (!this.enableExternalTranslation) {
      this.textCache.set(cacheKey, fallback);
      return fallback;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);

      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
        cleaned,
      )}&langpair=en|es`;

      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (response.ok) {
        const data = (await response.json()) as {
          responseData?: { translatedText?: string };
        };
        const translatedRaw = data?.responseData?.translatedText?.trim();
        const isValid =
          translatedRaw &&
          !/MYMEMORY WARNING/i.test(translatedRaw) &&
          !/QUERY LENGTH LIMIT/i.test(translatedRaw);

        if (isValid) {
          const finalText = this.capitalize(translatedRaw);
          this.textCache.set(cacheKey, finalText);
          return finalText;
        }
      }
    } catch {
      // Respaldo local si falla la traducción externa
    }

    this.textCache.set(cacheKey, fallback);
    return fallback;
  }

  async translateExercise(raw: {
    exerciseId: string;
    name: string;
    gifUrl: string;
    targetMuscles?: string[];
    bodyParts?: string[];
    equipments?: string[];
    secondaryMuscles?: string[];
    instructions?: string[];
  }): Promise<ExerciseCatalogDto> {
    const name = raw.name || '';
    const bodyParts = Array.isArray(raw.bodyParts) ? raw.bodyParts : [];
    const equipments = Array.isArray(raw.equipments) ? raw.equipments : [];
    const targetMuscles = Array.isArray(raw.targetMuscles) ? raw.targetMuscles : [];
    const secondaryMuscles = Array.isArray(raw.secondaryMuscles)
      ? raw.secondaryMuscles
      : [];
    const instructions = Array.isArray(raw.instructions)
      ? raw.instructions.map((step) => this.cleanStep(step))
      : [];

    const nameEs = await this.translateText(name);
    const instructionsEs = await Promise.all(
      instructions.map((step) => this.translateText(step)),
    );

    return {
      exerciseId: raw.exerciseId,
      name,
      nameEs,
      gifUrl: raw.gifUrl,
      targetMuscles,
      targetMusclesEs: targetMuscles.map((m) => this.translateMuscle(m)),
      bodyParts,
      bodyPartsEs: bodyParts.map((b) => this.translateBodyPart(b)),
      equipments,
      equipmentsEs: equipments.map((e) => this.translateEquipment(e)),
      secondaryMuscles,
      secondaryMusclesEs: secondaryMuscles.map((m) => this.translateMuscle(m)),
      instructions,
      instructionsEs,
    };
  }
}
