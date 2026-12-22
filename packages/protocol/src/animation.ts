import { z } from 'zod';
import {
  PET_ANIMATION_STATES,
  PetAnimationStateSchema,
  PetFormSchema,
  SpeciesIdSchema,
} from './pet';

/** Platform-neutral animation manifest, `assets/pets/<species>/manifest.json` (ADR 0007). */
const PointSchema = z.object({ x: z.number(), y: z.number() });
const FileNameSchema = z.string().regex(/^frames\/[a-z0-9_-]+\.svg$/);
const PartFileSchema = z.string().regex(/^parts\/[a-z0-9_-]+\.svg$/);

/** How a stage is drawn (schema 2, ADR 0022): scale around the feet plus a crest part. */
export const StagePresentationSchema = z.object({
  scale: z.number().min(0.5).max(1.2),
  crest: PartFileSchema,
});
export type StagePresentation = z.infer<typeof StagePresentationSchema>;

export const AnimationFrameSchema = z.object({
  file: FileNameSchema,
  durationMs: z.int().min(16).max(10_000),
});

export const AnimationClipSchema = z.object({
  frames: z.array(AnimationFrameSchema).min(1),
  loop: z.boolean(),
  /** State to continue with when a non-looping clip ends. */
  next: PetAnimationStateSchema.optional(),
});

export const AssetCreditSchema = z.object({
  /** Glob-free path or prefix of the files this credit covers. */
  files: z.string(),
  author: z.string().min(1),
  license: z.string().min(1),
  source: z.string().min(1),
});

export const AnimationManifestSchema = z
  .object({
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
    speciesId: SpeciesIdSchema,
    viewBox: z.object({ width: z.int().positive(), height: z.int().positive() }),
    anchors: z.object({ feet: PointSchema, head: PointSchema, mouth: PointSchema }),
    credits: z.array(AssetCreditSchema).min(1),
    states: z.record(PetAnimationStateSchema, AnimationClipSchema),
    /** Allowed direct transitions; any state may always return to `idle`. */
    transitions: z.record(PetAnimationStateSchema, z.array(PetAnimationStateSchema)),
    /** Schema 2: per-stage presentation; frames carry `data-slot` groups for crest and accessories. */
    stages: z
      .object({
        baby: StagePresentationSchema,
        child: StagePresentationSchema,
        adult: z.object({ forms: z.record(PetFormSchema, StagePresentationSchema) }),
      })
      .optional(),
  })
  .superRefine((m, ctx) => {
    if (m.schemaVersion === 2 && !m.stages) {
      ctx.addIssue({ code: 'custom', path: ['stages'], message: 'schema 2 needs stages' });
    }
    for (const state of PET_ANIMATION_STATES) {
      if (!m.states[state]) {
        ctx.addIssue({ code: 'custom', path: ['states', state], message: 'missing state' });
      }
    }
    for (const [state, clip] of Object.entries(m.states)) {
      if (!clip.loop && !clip.next) {
        ctx.addIssue({
          code: 'custom',
          path: ['states', state],
          message: 'non-looping clip needs next',
        });
      }
    }
  });
export type AnimationManifest = z.infer<typeof AnimationManifestSchema>;
export type AnimationClip = z.infer<typeof AnimationClipSchema>;
