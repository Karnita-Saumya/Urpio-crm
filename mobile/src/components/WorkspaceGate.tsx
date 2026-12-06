import { ActivityIndicator, View } from 'react-native';
import { Building2, CloudOff } from 'lucide-react-native';

import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

import { Button } from './ui/Button';
import { EmptyState } from './ui/EmptyState';

/**
 * Renders its children only once the signed-in user's profile and workspace
 * are loaded. Otherwise shows a spinner, or a clear message with Retry /
 * Sign out, instead of an endless loading state.
 */
export function WorkspaceGate({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const { profileStatus, profileError, refreshProfile, signOut } = useAuth();

  if (profileStatus === 'ready') return <>{children}</>;

  if (profileStatus === 'loading' || profileStatus === 'signed-out') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const failed = profileStatus === 'error';
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <EmptyState
        icon={
          failed ? <CloudOff size={30} color={colors.primary} /> : <Building2 size={30} color={colors.primary} />
        }
        title={failed ? 'Could not load your workspace' : 'No workspace found'}
        message={
          failed
            ? (profileError ?? 'Check your connection and try again.')
            : 'This account is not linked to a URPIO workspace yet. Accept your invitation or ask your workspace owner, then try again.'
        }
        actionLabel="Try again"
        onAction={refreshProfile}
      />
      <Button title="Sign out" variant="ghost" onPress={signOut} style={{ alignSelf: 'center', paddingHorizontal: 24 }} />
    </View>
  );
}
