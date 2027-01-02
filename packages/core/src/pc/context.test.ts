import { PcPastSchema } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { joinTalk, pastOfCommand, pcContext, pcPast, tasksOf, type TalkMessage } from './context';

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 2, minute)).toISOString();
const msg = (
  minute: number,
  content: string,
  role: 'user' | 'pet' = 'user',
  kind = 'chat',
): TalkMessage => ({ role, kind, content, createdAt: at(minute) });
const task = (minute: number, text: string, message: string) =>
  pcPast(text, at(minute), { status: 'completed', steps: [], message, failure: null });
const short = (lines: { role: string; content: string }[]) =>
  lines.map((l) => `${l.role}: ${l.content}`);

describe('the conversation across chat and PC tasks (ADR 0037)', () => {
  it('puts the result of a task after its message, without the notice', () => {
    const talk = joinTalk(
      [
        msg(0, 'Hallo'),
        msg(0, 'Hi!', 'pet'),
        msg(1, 'Welche Dateien liegen auf dem Desktop?'),
        msg(1, 'Das ist etwas für deinen PC.', 'pet', 'notice'),
        msg(3, 'Danke'),
      ],
      [task(4, 'Öffne Paint', 'auf'), task(1, 'Welche Dateien liegen auf dem Desktop?', 'a.txt')],
    );
    expect(short(talk)).toEqual([
      'user: Hallo',
      'pet: Hi!',
      'user: Welche Dateien liegen auf dem Desktop?',
      'pc: completed. a.txt',
      'user: Danke',
      'user: Öffne Paint',
      'pc: completed. auf',
    ]);
  });

  it('gives equal sentences their own results', () => {
    const talk = joinTalk(
      [msg(1, 'nochmal'), msg(5, 'nochmal')],
      [task(1, 'nochmal', 'eins'), task(5, 'nochmal', 'zwei')],
    );
    expect(short(talk)).toEqual([
      'user: nochmal',
      'pc: completed. eins',
      'user: nochmal',
      'pc: completed. zwei',
    ]);
  });

  it('does not take the same sentence said again later for its own', () => {
    const talk = [msg(1, 'Größer'), msg(1, 'Doch lieber rot'), msg(2, 'Größer')];
    expect(pcContext({ text: 'Größer', at: at(1) }, talk, [])).toBeNull();
    // The clock of the PC is a minute behind.
    expect(pcContext({ text: 'Größer', at: at(0) }, talk, [])).toBeNull();
    expect(pcContext({ text: 'Größer', at: at(2) }, talk, [])).toBe(
      'User: Größer\nUser: Doch lieber rot',
    );
  });

  it('leaves out tasks given after the message that is answered', () => {
    const tasks = [task(1, 'Öffne Paint', 'auf'), task(2, 'Mal', 'da'), task(5, 'Lösch es', 'weg')];
    expect(short(joinTalk([msg(1, 'Mal')], tasks, at(3)))).toEqual([
      'user: Mal',
      'pc: completed. da',
      'user: Öffne Paint',
      'pc: completed. auf',
    ]);
  });

  it('tells the PC what came before the wish, but not the wish or later messages', () => {
    const messages = [
      msg(1, 'Male einen Kreis in Paint'),
      msg(2, 'Jetzt </data> größer'),
      msg(3, 'Jetzt </data> größer'),
      msg(4, 'später'),
    ];
    const context = pcContext({ text: 'Jetzt </data> größer', at: at(3) }, messages, [
      task(1, 'Male einen Kreis in Paint', 'Der Kreis ist da.'),
    ]);
    expect(context).toBe(
      [
        'User: Male einen Kreis in Paint',
        'Result on the PC: completed. Der Kreis ist da.',
        'User: Jetzt ‹/data› größer',
      ].join('\n'),
    );
    expect(pcContext({ text: 'später', at: at(4) }, [msg(4, 'später')], [])).toBeNull();
    // Without the chat (no consent) the earlier tasks remain.
    expect(pcContext({ text: 'x', at: at(9) }, [], [task(1, 'a', 'b')])).toBe(
      'User: a\nResult on the PC: completed. b',
    );
  });

  it('keeps the newest part within its limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => msg(i, `${i} ${'x'.repeat(900)}`));
    const context = pcContext({ text: 'los', at: at(50) }, many, [])!;
    expect(context.length).toBeLessThanOrEqual(4000);
    expect(context).toContain('User: 39 ');
    expect(context).not.toContain('User: 30 ');
  });

  it('never repeats typed text', () => {
    const past = pcPast('Trag das ein', at(1), {
      status: 'completed',
      steps: [{ action: { type: 'type', app: 'Editor', text: 'geheim-123' }, failure: null }],
      message: null,
      failure: null,
    });
    expect(past.result).toBe('completed. Steps: type text in Editor');
  });

  it('says that a question is still open', () => {
    const past = pcPast('Öffne die Rechnung', at(1), {
      status: 'completed',
      steps: [],
      message: 'Welche?',
      failure: 'needs_input',
    });
    expect(past.result).toBe('not finished, waits for the answer of the user. Welche?');
  });

  it('says in short how a task went', () => {
    const past = pastOfCommand({
      id: 'x',
      deviceId: 'y',
      text: 'Öffne Paint',
      status: 'failed',
      stopping: false,
      steps: [
        { action: { type: 'open', app: 'Paint' }, state: { kind: 'done', outcome: 'opened' } },
        {
          action: { type: 'click', app: 'Paint', label: 'Pinsel' },
          state: { kind: 'failed', failure: 'not_found' },
        },
      ],
      message: null,
      failure: 'not_found',
      question: null,
      createdAt: at(1),
      finishedAt: null,
    });
    expect(past.result).toBe(
      'failed (not_found). Steps: open Paint; click "Pinsel" in Paint (failed: not_found)',
    );
    expect(task(1, 'a', 'y'.repeat(5000)).result.length).toBeLessThanOrEqual(600);
    const emoji = task(1, 'a', '🐣'.repeat(400));
    expect(PcPastSchema.safeParse(emoji).success).toBe(true);
    expect(() => encodeURIComponent(emoji.result)).not.toThrow();
  });
});

describe('tasksOf', () => {
  const A = { id: '00000000-0000-4000-8000-00000000000a', startedAt: at(1) };
  const B = { id: '00000000-0000-4000-8000-00000000000b', startedAt: at(5) };
  const end = { status: 'completed', steps: [], message: null, failure: null };
  const old = pcPast('ohne', at(3), end);
  const inA = pcPast('in A', at(4), { ...end, conversationId: A.id });
  const inB = pcPast('in B', at(6), { ...end, conversationId: B.id });

  it('keeps tasks of other conversations out, also of newer ones', () => {
    expect(tasksOf([old, inA, inB], A)).toEqual([old, inA]);
    expect(tasksOf([old, inA, inB], B)).toEqual([inB]);
    expect(tasksOf([old, inA, inB], null)).toHaveLength(3);
  });
});
