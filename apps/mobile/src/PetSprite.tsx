import { assetsFor, clipFor, frameAt, lookFrame, type PetLook } from '@pet-agent/pet-assets';
import type { PetAnimationState } from '@pet-agent/protocol';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

interface Props {
  speciesId: string;
  state: PetAnimationState;
  label: string;
  size?: number;
  /** Stage, adult form and worn items (phase 8); default: a baby without items. */
  look?: PetLook;
  onDone?: () => void;
}

/** Sprite player with react-native-svg (ADR 0007); same manifest and timing as the web. */
export function PetSprite(props: Props) {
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
    let elapsed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      const schedule = () => {
        if (cancelled) return;
        const pos = frameAt(clip, elapsed);
        if (pos.done || pos.nextInMs === null) {
          onDoneRef.current?.();
          return;
        }
        if (reduced && clip.loop) return;
        const wait = pos.nextInMs;
        timer = setTimeout(() => {
          elapsed += wait;
          setIndex(frameAt(clip, elapsed).index);
          schedule();
        }, wait);
      };
      schedule();
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [clip]);

  const file = clip.frames[Math.min(index, clip.frames.length - 1)]!.file;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label}>
      <SvgXml
        xml={lookFrame(assets, file, look ?? { stage: 'baby' }) || null}
        width={size}
        height={size}
      />
    </View>
  );
}
