import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/lib/auth';
import { t } from '../src/lib/i18n';
import { useTheme } from '../src/lib/theme';

export default function RootLayout() {
  const theme = useTheme();
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.surface },
            headerTintColor: theme.text,
            contentStyle: { backgroundColor: theme.bg },
          }}
        >
          <Stack.Screen name="index" options={{ title: t('app.name') }} />
          <Stack.Screen name="login" options={{ title: t('auth.title') }} />
          <Stack.Screen name="pet" options={{ title: t('pet.title') }} />
          <Stack.Screen name="account" options={{ title: t('account.title') }} />
          <Stack.Screen name="devices" options={{ title: t('devices.title') }} />
          <Stack.Screen name="system" options={{ title: t('system.title') }} />
          <Stack.Screen name="chat" options={{ title: t('nav.chat') }} />
          <Stack.Screen name="memories" options={{ title: t('memories.title') }} />
          <Stack.Screen name="collection" options={{ title: t('collection.title') }} />
          <Stack.Screen name="friends" options={{ title: t('social.title') }} />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
