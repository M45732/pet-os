import type { DeviceView } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import { createRemoteLink, type RemoteLinkOptions } from './remote';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const ME = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const OTHER = '1b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const CAP = 'action.execute_approved_task';

const device = (permissions: DeviceView['permissions'] = {}, capabilities = [CAP]) =>
  ({ id: ME, capabilities, permissions }) as unknown as DeviceView;

function link(over: Partial<RemoteLinkOptions> = {}) {
  let pending = true;
  const opts = {
    keys: vi.fn(async () => ({ access: 'a', device: `${ME}.s` })),
    poll: vi.fn(async () => false),
    grantPending: () => pending,
    granted: vi.fn(() => void (pending = false)),
    grant: vi.fn(async () => undefined),
    ...over,
  };
  const remote = createRemoteLink(opts);
  const on = () => remote.setStatus({ available: true, device: ME, running: null });
  return { remote, opts, on };
}

const hint = (deviceId = ME, status = 'pending') => ({
  type: 'pc.command.changed',
  commandId: OTHER,
  deviceId,
  status,
});

describe('commands from the web', () => {
  it('does nothing while switched off or for another account', async () => {
    const { remote, opts } = link();
    await remote.onBeat(device());
    expect(remote.onHint(hint(), ME)).toBe(true);
    remote.setStatus({ available: true, device: OTHER, running: null });
    await remote.onBeat(device());
    expect(remote.capabilities(ME)).toEqual([]);
    expect(remote.capabilities(null)).toEqual([]);
    expect(opts.poll).not.toHaveBeenCalled();
    expect(opts.grant).not.toHaveBeenCalled();
  });

  it('looks after a heartbeat and again after each command', async () => {
    const answers = [true, true, false];
    const { remote, opts, on } = link({ poll: vi.fn(async () => answers.shift() ?? false) });
    on();
    expect(remote.capabilities(ME)).toEqual([CAP]);
    await remote.onBeat(device());
    expect(opts.poll).toHaveBeenCalledTimes(3);
  });

  it('looks at once for a new command for this PC only', async () => {
    const { remote, opts, on } = link();
    on();
    expect(remote.onHint({ type: 'pet.state.changed' }, ME)).toBe(false);
    remote.onHint(hint(OTHER), ME);
    remote.onHint(hint(ME, 'running'), ME);
    await Promise.resolve();
    expect(opts.keys).not.toHaveBeenCalled();
    remote.onHint(hint(), ME);
    await vi.waitFor(() => expect(opts.poll).toHaveBeenCalledTimes(1));
  });

  it('gives the permission once, never again after the user withdrew it', async () => {
    const grant = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const { remote, on } = link({ grant });
    on();
    await remote.onBeat(device({}, []));
    expect(grant).not.toHaveBeenCalled();
    await remote.onBeat(device());
    await remote.onBeat(device());
    await remote.onBeat(device({ [CAP]: false }));
    expect(grant).toHaveBeenCalledTimes(2);
  });

  it('stops looking without a session', async () => {
    const { remote, opts, on } = link({ keys: vi.fn(async () => null) });
    on();
    await remote.onBeat(device());
    expect(opts.poll).not.toHaveBeenCalled();
  });
});
