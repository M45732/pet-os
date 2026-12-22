import { ACHIEVEMENT_IDS, type AchievementId, type AchievementView } from '@pet-agent/protocol';
import { ACHIEVEMENTS, type ProgressFacts } from './catalogue';

/** All achievements with progress; `unlocked` maps id to unlock time. */
export function achievementViews(
  facts: ProgressFacts,
  unlocked: ReadonlyMap<string, string>,
): AchievementView[] {
  return ACHIEVEMENT_IDS.map((id) => {
    const def = ACHIEVEMENTS[id];
    const at = unlocked.get(id) ?? null;
    return {
      id,
      unlockedAt: at ? new Date(at).toISOString() : null,
      progress: Math.min(def.goal, at ? def.goal : Math.max(0, def.measure(facts))),
      goal: def.goal,
      reward: def.reward,
    };
  });
}

/** Achievements reached by these facts that are not unlocked yet. */
export function newlyReached(
  facts: ProgressFacts,
  unlocked: ReadonlySet<string>,
): { id: AchievementId; reward: string | null }[] {
  return ACHIEVEMENT_IDS.filter(
    (id) => !unlocked.has(id) && ACHIEVEMENTS[id].measure(facts) >= ACHIEVEMENTS[id].goal,
  ).map((id) => ({ id, reward: ACHIEVEMENTS[id].reward }));
}
