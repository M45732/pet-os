import { Column, LinearProgressIndicator, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  paddingAll,
} from '@expo/ui/jetpack-compose/modifiers';
import type { PetWidgetProps, SleepActivityProps } from '@pet-agent/core';
import { createWidget, type LiveActivityFactory, type WidgetEnvironment } from 'expo-widgets';

/**
 * Android home screen widget (Jetpack Compose Glance via expo-widgets). Same
 * props as iOS; runs outside the app, so only Expo UI components and nothing
 * from module scope. A tap opens the app.
 */
const PetWidgetLayout = (p: PetWidgetProps, env: WidgetEnvironment) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const fg = dark ? '#f1f7ef' : '#17301f';
  const muted = dark ? '#b7c9b9' : '#4d6553';
  const accent = '#3f8f5a';
  return (
    <Column
      verticalArrangement={{ spacedBy: 6 }}
      modifiers={[
        fillMaxSize(),
        background(dark ? '#1d2b22' : '#eef6ea'),
        cornerRadius(20),
        paddingAll(14),
      ]}
    >
      <Row horizontalArrangement="spaceBetween" modifiers={[fillMaxWidth()]}>
        <Text color={fg} maxLines={1} style={{ fontSize: 17, fontWeight: 'bold' }}>
          {p.title}
        </Text>
        {p.level ? (
          <Text color={muted} style={{ fontSize: 12 }}>
            {p.level}
          </Text>
        ) : null}
      </Row>
      <Text color={fg} maxLines={3} style={{ fontSize: 13 }}>
        {p.line}
      </Text>
      <Spacer />
      {p.hasPet && !p.isEgg
        ? p.needs.map((n) => (
            <Column key={n.key} verticalArrangement={{ spacedBy: 2 }} modifiers={[fillMaxWidth()]}>
              <Text color={muted} style={{ fontSize: 11 }}>
                {n.label}
              </Text>
              <LinearProgressIndicator
                progress={n.value / 100}
                color={accent}
                modifiers={[fillMaxWidth()]}
              />
            </Column>
          ))
        : null}
    </Column>
  );
};

export const petWidget = createWidget<PetWidgetProps>('PetWidget', PetWidgetLayout);

/** Live Activities are iOS only. */
export const sleepActivity: LiveActivityFactory<SleepActivityProps> | null = null;
