import { describe, expect, it } from 'vitest';
import { createPcWishes, PC_WISH_TTL_MS, routeText } from './route';

const both = { chat: true, pc: true, petDecides: true };

describe('one input for chat and PC', () => {
  it('sends fixed sentences to the PC and the rest to the chat', () => {
    expect(routeText('Öffne Spotify und starte die Musik', both)).toBe('pc');
    expect(routeText('Wie geht es dir?', both)).toBe('chat');
    expect(routeText('Öffne Paint und male einen Kreis', both)).toBe('chat');
  });

  it('lets the pet decide about writing, if it can', () => {
    const poem = 'Schreibe mir ein Gedicht in Reimen';
    expect(routeText(poem, both)).toBe('chat');
    expect(routeText(poem, { ...both, petDecides: false })).toBe('pc');
  });

  it('takes the answer to a question of the PC there, if no pet can hand it over', () => {
    const asked = { chat: true, pc: true, petDecides: false, answersPc: true };
    expect(routeText('Die zweite', asked)).toBe('pc');
    expect(routeText('Die zweite', { ...asked, answersPc: false })).toBe('chat');
    // The pet reads the question itself and knows whether this is the answer.
    expect(routeText('Die zweite', { ...asked, petDecides: true })).toBe('chat');
    expect(routeText('Ich will nicht mehr leben', asked)).toBe('chat');
  });

  it('uses what is available', () => {
    expect(routeText('Öffne Paint', { ...both, pc: false })).toBe('chat');
    expect(routeText('Wie geht es dir?', { ...both, chat: false })).toBe('pc');
    expect(routeText('Hallo', { chat: false, pc: false, petDecides: false })).toBeNull();
    expect(routeText(`Öffne ${'a'.repeat(500)}`, both)).toBe('chat');
  });
});

describe('messages handed over to the PC', () => {
  it('starts only own messages, once, and not late', () => {
    let now = 0;
    const wishes = createPcWishes(() => now);
    wishes.sent('a', 'male einen Kreis', 'talk');
    wishes.sent('b', 'zähle meine Dateien');
    expect(wishes.take([])).toEqual([]);
    expect(wishes.take(['a', 'other'])).toEqual([
      { text: 'male einen Kreis', conversationId: 'talk' },
    ]);
    expect(wishes.take(['a'])).toEqual([]);
    now = PC_WISH_TTL_MS;
    expect(wishes.take(['a', 'b'])).toEqual([]);
  });
});
