import { Gauge, HStack, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  activityBackgroundTint,
  containerBackground,
  font,
  foregroundStyle,
  gaugeStyle,
  lineLimit,
  padding,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import type { PetWidgetProps, SleepActivityProps } from '@pet-agent/core';
import {
  createLiveActivity,
  createWidget,
  type LiveActivityEnvironment,
  type WidgetEnvironment,
} from 'expo-widgets';

/**
 * iOS Home Screen and Lock Screen widget (WidgetKit via expo-widgets). The
 * function runs inside the widget extension: only Expo UI components, no hooks,
 * nothing from module scope. All text comes translated in the props
 * (petWidgetProps in @pet-agent/core).
 */
const PetWidgetLayout = (p: PetWidgetProps, env: WidgetEnvironment) => {
  'widget';
  const family = env.widgetFamily ?? 'systemSmall';
  const bg = env.colorScheme === 'dark' ? '#1d2b22' : '#eef6ea';
  const accent = '#3f8f5a';

  if (family === 'accessoryInline') {
    return <Text modifiers={[widgetURL(p.url)]}>{p.line}</Text>;
  }
  if (family === 'accessoryCircular') {
    return (
      <Gauge
        value={p.wellbeing}
        min={0}
        max={100}
        modifiers={[
          gaugeStyle('circularCapacity'),
          widgetURL(p.url),
          containerBackground('clear', 'widget'),
        ]}
        currentValueLabel={<Text>{String(p.wellbeing)}</Text>}
      >
        <Text>{p.title}</Text>
      </Gauge>
    );
  }
  if (family === 'accessoryRectangular') {
    return (
      <VStack
        alignment="leading"
        spacing={2}
        modifiers={[widgetURL(p.url), containerBackground('clear', 'widget')]}
      >
        <Text modifiers={[font({ weight: 'semibold', size: 14 })]}>{p.title}</Text>
        <Text modifiers={[font({ size: 12 }), lineLimit(2)]}>{p.line}</Text>
      </VStack>
    );
  }

  const needs = p.needs.map((n) => (
    <VStack key={n.key} alignment="leading" spacing={2}>
      <Text
        modifiers={[
          font({ size: 11 }),
          foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
        ]}
      >
        {n.label}
      </Text>
      <ProgressView value={n.value / 100} modifiers={[foregroundStyle(accent)]} />
    </VStack>
  ));

  return (
    <VStack
      alignment="leading"
      spacing={6}
      modifiers={[containerBackground(bg, 'widget'), widgetURL(p.url), padding({ all: 2 })]}
    >
      <HStack spacing={6}>
        <Text modifiers={[font({ weight: 'bold', design: 'rounded', size: 17 }), lineLimit(1)]}>
          {p.title}
        </Text>
        <Spacer />
        {p.level ? (
          <Text
            modifiers={[
              font({ size: 12 }),
              foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
            ]}
          >
            {p.level}
          </Text>
        ) : null}
      </HStack>
      <Text modifiers={[font({ size: 13 }), lineLimit(3)]}>{p.line}</Text>
      <Spacer />
      {p.hasPet && !p.isEgg ? (
        family === 'systemSmall' ? (
          <Gauge
            value={p.wellbeing}
            min={0}
            max={100}
            modifiers={[gaugeStyle('linearCapacity'), foregroundStyle(accent)]}
          >
            <Text modifiers={[font({ size: 11 })]}>{p.wellbeingLabel}</Text>
          </Gauge>
        ) : (
          <HStack spacing={10}>{needs}</HStack>
        )
      ) : null}
    </VStack>
  );
};

export const petWidget = createWidget<PetWidgetProps>('PetWidget', PetWidgetLayout);

/**
 * Live Activity while the pet sleeps (Lock Screen banner and Dynamic Island).
 * Started and ended by the app (src/lib/widgets.ts); ends itself when stale.
 */
const PetSleepLayout = (p: SleepActivityProps, env: LiveActivityEnvironment) => {
  'widget';
  // Past the predicted wake-up (stale date) without the app running: the pet may be
  // awake, so the activity no longer claims that it sleeps.
  if (env.isStale) {
    return {
      banner: (
        <VStack
          alignment="leading"
          modifiers={[padding({ all: 14 }), activityBackgroundTint('#1d2b22'), widgetURL(p.url)]}
        >
          <Text modifiers={[font({ size: 15 }), foregroundStyle('#ffffff')]}>{p.staleLine}</Text>
        </VStack>
      ),
      compactLeading: <Text modifiers={[font({ size: 13 })]}>?</Text>,
      compactTrailing: <Text modifiers={[font({ size: 13 })]}>{p.name}</Text>,
      minimal: <Text modifiers={[font({ size: 12 })]}>?</Text>,
      expandedLeading: <Text modifiers={[font({ weight: 'semibold', size: 15 })]}>{p.name}</Text>,
      expandedTrailing: null,
      expandedBottom: <Text modifiers={[font({ size: 13 })]}>{p.staleLine}</Text>,
    };
  }
  const wake = p.wakeAt ? new Date(p.wakeAt) : null;
  return {
    banner: (
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[padding({ all: 14 }), activityBackgroundTint('#1d2b22'), widgetURL(p.url)]}
      >
        <Text modifiers={[font({ weight: 'semibold', size: 16 }), foregroundStyle('#ffffff')]}>
          {p.line}
        </Text>
        <HStack spacing={8}>
          <Text modifiers={[font({ size: 13 }), foregroundStyle('#cfe3d3')]}>{p.energyLabel}</Text>
          <ProgressView value={p.energy / 100} modifiers={[foregroundStyle('#7cc48f')]} />
        </HStack>
        {wake ? (
          <HStack spacing={6}>
            <Text modifiers={[font({ size: 13 }), foregroundStyle('#cfe3d3')]}>{p.wakeLabel}</Text>
            <Text
              date={wake}
              dateStyle="time"
              modifiers={[font({ size: 13 }), foregroundStyle('#ffffff')]}
            />
          </HStack>
        ) : null}
      </VStack>
    ),
    compactLeading: <Text modifiers={[font({ size: 13 })]}>z</Text>,
    compactTrailing: wake ? (
      <Text date={wake} dateStyle="time" modifiers={[font({ size: 13 })]} />
    ) : (
      <Text modifiers={[font({ size: 13 })]}>{String(p.energy)}</Text>
    ),
    minimal: <Text modifiers={[font({ size: 12 })]}>z</Text>,
    expandedLeading: <Text modifiers={[font({ weight: 'semibold', size: 15 })]}>{p.name}</Text>,
    expandedTrailing: wake ? <Text date={wake} dateStyle="time" /> : null,
    expandedBottom: <ProgressView value={p.energy / 100} />,
  };
};

export const sleepActivity = createLiveActivity<SleepActivityProps>('PetSleep', PetSleepLayout);
