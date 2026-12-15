import type { AnimationClip, AnimationManifest, PetAnimationState } from '@pet-agent/protocol';

export interface FramePosition {
  /** Index into `clip.frames`. */
  index: number;
  /** Milliseconds until the next frame change; null when a non-looping clip has ended. */
  nextInMs: number | null;
  /** True once a non-looping clip has shown its last frame for its full duration. */
  done: boolean;
}

export function clipDuration(clip: AnimationClip): number {
  return clip.frames.reduce((sum, f) => sum + f.durationMs, 0);
}

/** Which frame of a clip is visible `elapsedMs` after it started. Pure; renderers call it on a timer. */
export function frameAt(clip: AnimationClip, elapsedMs: number): FramePosition {
  const total = clipDuration(clip);
  let t = Math.max(0, elapsedMs);
  if (clip.loop) t %= total;
  else if (t >= total) return { index: clip.frames.length - 1, nextInMs: null, done: true };
  for (let i = 0; i < clip.frames.length; i++) {
    const d = clip.frames[i]!.durationMs;
    if (t < d) return { index: i, nextInMs: d - t, done: false };
    t -= d;
  }
  return { index: 0, nextInMs: clip.frames[0]!.durationMs, done: false };
}

/** The clip for a state; falls back to `idle` for states a species does not animate. */
export function clipFor(manifest: AnimationManifest, state: PetAnimationState): AnimationClip {
  const clip = manifest.states[state] ?? manifest.states.idle;
  if (!clip) throw new Error(`species ${manifest.speciesId} has no idle clip`);
  return clip;
}
