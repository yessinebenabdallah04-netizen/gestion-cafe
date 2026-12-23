import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LoadingState } from '@/components/ui';
import { AuthProvider, useAuth } from '@/lib/auth/AuthProvider';
import { NotificationsProvider } from '@/lib/notifications/NotificationsProvider';
import { OfflineProvider } from '@/lib/offline/OfflineProvider';
import { colors } from '@/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <OfflineProvider>
          <NotificationsProvider>
            <RootNavigator />
          </NotificationsProvider>
        </OfflineProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

function RootNavigator() {
  const { status } = useAuth();

  if (status === 'loading') {
    return (
      <View style={styles.loading}>
        <LoadingState message="Ouverture de la session…" />
      </View>
    );
  }

  const signedIn = status === 'signedIn';
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.text,
        headerStyle: { backgroundColor: colors.background },
        headerTitleStyle: { color: colors.text, fontWeight: '700' },
        contentStyle: { backgroundColor: colors.background },
        headerBackButtonDisplayMode: 'minimal',
      }}>
      {/* Every business screen requires a signed-in owner. */}
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="produits" options={{ title: 'Produits' }} />
        <Stack.Screen name="cloture" options={{ title: 'Clôture de la journée' }} />
        <Stack.Screen name="clotures/index" options={{ title: 'Historique des clôtures' }} />
        <Stack.Screen name="clotures/[date]" options={{ title: 'Clôture' }} />
        <Stack.Screen name="achats" options={{ title: 'Achats' }} />
        <Stack.Screen name="rentabilite" options={{ title: 'Rentabilité' }} />
        <Stack.Screen name="mouvements" options={{ title: 'Historique des mouvements' }} />
        <Stack.Screen name="synchronisation" options={{ title: 'Synchronisation' }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, justifyContent: 'center', backgroundColor: colors.background },
});
