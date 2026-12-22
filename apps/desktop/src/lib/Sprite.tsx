import {
  assetsFor,
  clipFor,
  frameAt,
  lookFrame,
  svgDataUrl,
  type PetLook,
} from '@pet-agent/pet-assets';
import type { PetAnimationState } from '@pet-agent/protocol';
import { useEffect, useRef, useState } from 'react';

interface Props {
  speciesId: string;
  state: PetAnimationState;
  /** Text alternative describing what the pet does. */
  label: string;
  size: number;
  /** Performance mode "reduced": show the first frame only, no timers. */
  still?: boolean;
  /** Called once when a non-looping clip (e.g. hatching) has finished. */
  /** Stage, adult form and worn items (phase 8); default: a baby without items. */
  look?: PetLook;
  onDone?: () => void;
}

/**
 * Sprite player for SVG frames (ADR 0007), same approach as the web client:
 * one <img>, one timer, no canvas. It stops while the window is hidden, so a
 * hidden pet costs no animation work.
 */
export function Sprite(props: Props) {
  return <Player key={`${props.speciesId}:${props.state}:${props.still ? 1 : 0}`} {...props} />;
}

function Player({ speciesId, state, label, size, still, look, onDone }: Props) {
  const assets = assetsFor(speciesId);
  const { manifest } = assets;
  const clip = clipFor(manifest, state);
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(document.visibilityState === 'visible');
  const elapsed = useRef(0);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!visible) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const pos = frameAt(clip, elapsed.current);
      if (pos.done || pos.nextInMs === null) {
        onDoneRef.current?.();
        return;
      }
      if ((still || reducedMotion) && clip.loop) return;
      const wait = pos.nextInMs;
      timer = setTimeout(() => {
        elapsed.current += wait;
        setIndex(frameAt(clip, elapsed.current).index);
        schedule();
      }, wait);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [clip, still, visible]);

  const file = clip.frames[Math.min(index, clip.frames.length - 1)]!.file;
  return (
    <img
      src={svgDataUrl(lookFrame(assets, file, look ?? { stage: 'baby' }))}
      alt={label}
      width={size}
      height={size}
      draggable={false}
      className="sprite"
    />
  );
}
