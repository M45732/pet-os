import {
  TOOL_ARGUMENT_SCHEMAS,
  type IntegrationProvider,
  type SkillId,
  type SkillPermission,
  type ToolDefinition,
  type ToolName,
} from '@pet-agent/protocol';
import { findTool, SKILLS } from './manifests';

/**
 * Tool authorisation outside the model (plan 10, 24.2): skill installed and
 * enabled, permission granted, integration connected, kill switches, tool
 * support of the provider, call budget and confirmation rules. Pure.
 */

/** At most this many tool calls per task; then the model must answer. */
export const MAX_TOOL_CALLS = 4;
/** Approvals for tool calls expire after this long. */
export const TOOL_APPROVAL_TTL_MS = 24 * 3_600_000;

export interface InstalledSkillState {
  enabled: boolean;
  permissions: Partial<Record<SkillPermission, boolean>>;
}

export interface ToolPolicyContext {
  skills: Partial<Record<SkillId, InstalledSkillState>>;
  integrations: readonly IntegrationProvider[];
  killAgent: boolean;
  killAutonomous: boolean;
  /** The model supports tool calling (provider capability). */
  toolCalling: boolean;
  /** The task answers something the user asked just now (chat), not a schedule or check-in. */
  userInitiated: boolean;
  /** Tool calls already made in this task. */
  callsSoFar: number;
}

export type ToolDenyReason =
  | 'unknown_tool'
  | 'kill_switch'
  | 'no_tool_calling'
  | 'skill_missing'
  | 'skill_disabled'
  | 'permission_missing'
  | 'integration_missing'
  | 'too_many_calls'
  | 'invalid_arguments';

export type ToolDecision =
  | { decision: 'allow'; tool: ToolDefinition; args: Record<string, unknown> }
  | { decision: 'approve'; tool: ToolDefinition; args: Record<string, unknown> }
  | { decision: 'deny'; reason: ToolDenyReason };

/** May this tool be offered to the model at all (ignoring arguments and call count)? */
function usable(
  tool: ToolDefinition,
  skillId: SkillId,
  ctx: ToolPolicyContext,
): ToolDenyReason | null {
  if (ctx.killAgent) return 'kill_switch';
  if (!ctx.toolCalling) return 'no_tool_calling';
  const skill = ctx.skills[skillId];
  if (!skill) return 'skill_missing';
  if (!skill.enabled) return 'skill_disabled';
  if (tool.permission && skill.permissions[tool.permission] !== true) return 'permission_missing';
  if (tool.integration && !ctx.integrations.includes(tool.integration))
    return 'integration_missing';
  return null;
}

function needsApproval(tool: ToolDefinition, ctx: ToolPolicyContext): boolean {
  if (tool.risk === 'external_write' || tool.confirmation === 'always') return true;
  return tool.confirmation === 'autonomous' && !ctx.userInitiated;
}

export function authorizeToolCall(
  name: string,
  rawArgs: unknown,
  ctx: ToolPolicyContext,
): ToolDecision {
  const found = findTool(name);
  if (!found) return { decision: 'deny', reason: 'unknown_tool' };
  const denied = usable(found.tool, found.skill.id, ctx);
  if (denied) return { decision: 'deny', reason: denied };
  if (ctx.callsSoFar >= MAX_TOOL_CALLS) return { decision: 'deny', reason: 'too_many_calls' };
  const schema = TOOL_ARGUMENT_SCHEMAS[name as ToolName];
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return { decision: 'deny', reason: 'invalid_arguments' };
  const args = parsed.data as Record<string, unknown>;
  // Autonomous writes stop completely when autonomous tasks are switched off.
  if (needsApproval(found.tool, ctx) && ctx.killAutonomous && !ctx.userInitiated) {
    return { decision: 'deny', reason: 'kill_switch' };
  }
  return needsApproval(found.tool, ctx)
    ? { decision: 'approve', tool: found.tool, args }
    : { decision: 'allow', tool: found.tool, args };
}

/** Tools to offer the model in this task: only those that could run. */
export function toolsForModel(ctx: ToolPolicyContext): ToolDefinition[] {
  return Object.values(SKILLS).flatMap((skill) =>
    skill.tools.filter((t) => usable(t, skill.id, ctx) === null),
  );
}

/** Skills a new account starts with: installed, permissions not yet granted except none-needed. */
export function defaultSkillState(): Partial<Record<SkillId, InstalledSkillState>> {
  return Object.fromEntries(
    Object.values(SKILLS)
      .filter((s) => s.defaultInstalled)
      .map((s) => [s.id, { enabled: true, permissions: {} }]),
  );
}

/** Stored choices (installed_skills rows) over the manifest defaults. Unknown skills are ignored. */
export function skillStateFromRows(
  rows: readonly {
    skill_id: string;
    installed: boolean;
    enabled: boolean;
    permissions: Record<string, unknown>;
  }[],
): Partial<Record<SkillId, InstalledSkillState>> {
  const state = defaultSkillState();
  for (const row of rows) {
    if (!(row.skill_id in SKILLS)) continue;
    const id = row.skill_id as SkillId;
    if (!row.installed) {
      delete state[id];
      continue;
    }
    const permissions: Partial<Record<SkillPermission, boolean>> = {};
    for (const p of SKILLS[id].permissions) permissions[p] = row.permissions[p] === true;
    state[id] = { enabled: row.enabled, permissions };
  }
  return state;
}
