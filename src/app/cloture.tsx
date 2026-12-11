import { EmptyState, Screen } from '@/components/ui';

export default function ClosingScreen() {
  return (
    <Screen>
      <EmptyState
        icon="lock-closed-outline"
        title="Clôture bientôt disponible"
        message="La clôture journalière et le rapport PDF arrivent en phase 9."
      />
    </Screen>
  );
}
