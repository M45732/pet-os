import type { PcAction, PcAiAction } from '@pet-agent/protocol';

/** Message keys of `desktop.pc.step` (`packages/i18n`), without depending on it. */
export type PcStepKey = `desktop.pc.step.${PcAction['type'] | PcAiAction['type'] | 'typeField'}`;

export function stepLabel(action: PcAction | PcAiAction): {
  key: PcStepKey;
  params: Record<string, string>;
} {
  switch (action.type) {
    case 'play':
    case 'pause':
      return { key: `desktop.pc.step.${action.type}`, params: {} };
    case 'open':
    case 'screenshot':
    case 'look':
      return { key: `desktop.pc.step.${action.type}`, params: { app: action.app } };
    case 'draw':
      return { key: 'desktop.pc.step.draw', params: { what: action.what } };
    case 'tool':
      return {
        key: 'desktop.pc.step.tool',
        params: { server: action.server, tool: action.tool },
      };
    case 'click':
      return { key: 'desktop.pc.step.click', params: { app: action.app, label: action.label } };
    case 'type': {
      const { app, text, field } = action;
      return field
        ? { key: 'desktop.pc.step.typeField', params: { app, text, field } }
        : { key: 'desktop.pc.step.type', params: { app, text } };
    }
  }
}
