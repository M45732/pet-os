import { describe, expect, it } from 'vitest';
import {
  asksUser,
  browserCode,
  canTryOtherwise,
  newestCommands,
  pcCommandView,
  pcPlan,
  pcReadiness,
  waitsForAnswer,
  type PcCommandRow,
} from './commands';

const at = (s: number) => new Date(Date.UTC(2026, 11, 31, 12, 0, s));
const row = (patch: Partial<PcCommandRow> = {}): PcCommandRow => ({
  id: 'c0000000-0000-4000-8000-000000000001',
  device_id: 'd0000000-0000-4000-8000-000000000001',
  session_id: 'e0000000-0000-4000-8000-000000000001',
  text: 'Öffne Paint',
  plan: null,
  status: 'running',
  cancel_requested: false,
  steps: [],
  message: null,
  failure: null,
  question_id: 'f0000000-0000-4000-8000-000000000001',
  question: 'Darf ich?',
  question_expires_at: at(50).toISOString(),
  answer: null,
  created_at: at(0).toISOString(),
  expires_at: at(90).toISOString(),
  last_report_at: at(0).toISOString(),
  finished_at: null,
  ...patch,
});

describe('pcCommandView', () => {
  it('shows a question only while it can be answered', () => {
    expect(pcCommandView(row(), at(10)).question?.text).toBe('Darf ich?');
    expect(pcCommandView(row(), at(51)).question).toBeNull();
    expect(pcCommandView(row({ answer: false }), at(10)).question).toBeNull();
    const stopping = pcCommandView(row({ cancel_requested: true }), at(10));
    expect(stopping).toMatchObject({ question: null, stopping: true });
  });
  it('closes commands of a silent PC without a write', () => {
    expect(pcCommandView(row(), at(61))).toMatchObject({ status: 'failed', failure: 'pc_lost' });
    const waiting = row({ status: 'pending', last_report_at: null });
    expect(pcCommandView(waiting, at(89)).status).toBe('pending');
    expect(pcCommandView(waiting, at(90))).toMatchObject({
      status: 'expired',
      failure: 'pc_silent',
    });
  });
  it('drops steps it does not know', () => {
    const good = { action: { type: 'play' }, state: { kind: 'done', outcome: 'done' } };
    expect(pcCommandView(row({ steps: [good, { action: 'x' }] }), at(1)).steps).toEqual([good]);
  });
});

it('knows a task that waits for the next message', () => {
  const view = pcCommandView(
    row({ status: 'completed', failure: 'needs_input', message: 'Welche Datei?' }),
    at(1),
  );
  expect(asksUser(view)).toBe(true);
  const task = { asks: true, at: view.createdAt };
  expect(waitsForAnswer(task, at(60))).toBe(true);
  expect(waitsForAnswer(task, at(31 * 60))).toBe(false);
  expect(waitsForAnswer({ ...task, asks: false }, at(60))).toBe(false);
  expect(waitsForAnswer(null, at(60))).toBe(false);
});

it('asks for another way only where one can help', () => {
  expect(canTryOtherwise('app_ambiguous')).toBe(true);
  for (const no of ['denied', 'password', 'pc_lost', 'limit', null]) {
    expect(canTryOtherwise(no)).toBe(false);
  }
});

it('browserCode matches the code that the PC shows', () => {
  expect(browserCode('2b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11')).toBe('2B0E-7C3E');
});

it('pcPlan accepts only the closed set of actions', () => {
  expect(pcPlan([{ type: 'open', app: 'Paint' }])).toHaveLength(1);
  expect(pcPlan([{ type: 'shell', command: 'x' }])).toBeNull();
  expect(pcPlan([])).toBeNull();
});

it('pcReadiness needs the permission, then a recent heartbeat', () => {
  const pc = {
    status: 'active' as const,
    capabilities: ['action.execute_approved_task' as const],
    permissions: { 'action.execute_approved_task': true },
    lastSeenAt: at(0).toISOString(),
  };
  expect(pcReadiness(pc, at(30))).toBe('ready');
  expect(pcReadiness(pc, at(80))).toBe('offline');
  expect(pcReadiness({ ...pc, permissions: {} }, at(30))).toBe('off');
  expect(pcReadiness({ ...pc, capabilities: [] }, at(30))).toBe('off');
  expect(pcReadiness({ ...pc, status: 'disabled' }, at(30))).toBe('off');
});

it('keeps a running command in the list, however old it is', () => {
  const at = (id: string, minute: number) => ({ id, created_at: `2026-12-31T10:0${minute}:00Z` });
  const recent = [at('d', 4), at('c', 3)];
  expect(newestCommands([at('a', 1), at('d', 4)], recent).map((c) => c.id)).toEqual([
    'd',
    'c',
    'a',
  ]);
});
