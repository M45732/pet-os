'use client';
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
  size?: number;
  /** Stage, adult form and worn items (phase 8); default: a baby without items. */
  look?: PetLook;
  /** Called once when a non-looping clip (e.g. hatching) has finished. */
  onDone?: () => void;
}

/** Small sprite player for SVG frames (ADR 0007): one <img>, one timer, no canvas. */
export function PetSprite(props: Props) {
  // A new clip starts from its first frame: remount the player per species and state.
  return <SpritePlayer key={`${props.speciesId}:${props.state}`} {...props} />;
}

function SpritePlayer({ speciesId, state, label, size = 192, look, onDone }: Props) {
  const assets = assetsFor(speciesId);
  const { manifest } = assets;
  const clip = clipFor(manifest, state);
  const [index, setIndex] = useState(0);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let elapsed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const pos = frameAt(clip, elapsed);
      if (pos.done || pos.nextInMs === null) {
        onDoneRef.current?.();
        return;
      }
      if (reducedMotion && clip.loop) return;
      const wait = pos.nextInMs;
      timer = setTimeout(() => {
        elapsed += wait;
        setIndex(frameAt(clip, elapsed).index);
        schedule();
      }, wait);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [clip]);

  const file = clip.frames[Math.min(index, clip.frames.length - 1)]!.file;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny inline SVG data URLs, nothing to optimise
    <img
      src={svgDataUrl(lookFrame(assets, file, look ?? { stage: 'baby' }))}
      alt={label}
      width={size}
      height={size}
      className="select-none"
      draggable={false}
    />
  );
}
