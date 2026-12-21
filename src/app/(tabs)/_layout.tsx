import Ionicons from '@expo/vector-icons/Ionicons';
import type { ColorValue } from 'react-native';
import { Tabs } from 'expo-router/js-tabs';

import { useOffline } from '@/lib/offline/OfflineProvider';
import { needsAttention } from '@/lib/stock/stock';
import { colors } from '@/theme';

type IconName = keyof typeof Ionicons.glyphMap;

function tabIcon(name: IconName, focusedName: IconName) {
  function TabIcon({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) {
    return (
      <Ionicons
        name={focused ? focusedName : name}
        size={size}
        color={typeof color === 'string' ? color : undefined}
      />
    );
  }
  return TabIcon;
}

export default function TabsLayout() {
  const alerts = needsAttention(useOffline().stock.items).length;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        // Six tabs: the longest label ("Paramètres") needs the tab's full width, padding included.
        tabBarLabelStyle: { fontWeight: '600', marginHorizontal: -5, maxWidth: '120%' },
      }}>
      <Tabs.Screen
        name="index"
        options={{ title: 'Accueil', tabBarIcon: tabIcon('home-outline', 'home') }}
      />
      <Tabs.Screen
        name="vente"
        options={{ title: 'Vente', tabBarIcon: tabIcon('cart-outline', 'cart') }}
      />
      <Tabs.Screen
        name="statistiques"
        options={{ title: 'Statistiques', tabBarLabel: 'Stats', tabBarIcon: tabIcon('stats-chart-outline', 'stats-chart') }}
      />
      <Tabs.Screen
        name="historique"
        options={{ title: 'Historique', tabBarIcon: tabIcon('time-outline', 'time') }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          title: 'Stock',
          tabBarIcon: tabIcon('cube-outline', 'cube'),
          tabBarBadge: alerts > 0 ? alerts : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.danger, color: colors.onPrimary },
        }}
      />
      <Tabs.Screen
        name="parametres"
        options={{ title: 'Paramètres', tabBarIcon: tabIcon('settings-outline', 'settings') }}
      />
    </Tabs>
  );
}
