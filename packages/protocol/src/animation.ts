import { z } from 'zod';
import { PET_ANIMATION_STATES, PetAnimationStateSchema, SpeciesIdSchema } from './pet';

/** Platform-neutral animation manifest, `assets/pets/<species>/manifest.json` (ADR 0007). */
const PointSchema = z.object({ x: z.number(), y: z.number() });
const FileNameSchema = z.string().regex(/^frames\/[a-z0-9_-]+\.svg$/);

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
    schemaVersion: z.literal(1),
    speciesId: SpeciesIdSchema,
    viewBox: z.object({ width: z.int().positive(), height: z.int().positive() }),
    anchors: z.object({ feet: PointSchema, head: PointSchema, mouth: PointSchema }),
    credits: z.array(AssetCreditSchema).min(1),
    states: z.record(PetAnimationStateSchema, AnimationClipSchema),
    /** Allowed direct transitions; any state may always return to `idle`. */
    transitions: z.record(PetAnimationStateSchema, z.array(PetAnimationStateSchema)),
  })
  .superRefine((m, ctx) => {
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
