import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '../../../firebase';
import { errorMessage } from '../../../utils/errors';
import { withUserDefaults } from '../utils/adminShared';
import { logPanelAction } from '../utils/panelLog';
import type { AdminHookDeps, AdminUser } from '../utils/adminShared';
import type { UserData } from '../../../types';

// Users tab: per-user portfolio value recalculation. Operates on the
// list state owned by useAdminUserList, passed in as deps.
export function useAdminPortfolioSync({
  showMessage,
  setLoading,
  prices,
  selectedUser,
  setSelectedUser,
  calculateLivePortfolioValue,
  handleLoadAllUsers,
}: Pick<AdminHookDeps, 'showMessage' | 'setLoading' | 'prices' | 'setSelectedUser'> & {
  selectedUser: AdminUser | null;
  calculateLivePortfolioValue: (userData: UserData) => number | null;
  handleLoadAllUsers: () => Promise<void>;
}) {
  // Sync portfolio value for a single user
  const handleSyncSingleUser = async (userId: string) => {
    if (!prices || Object.keys(prices).length === 0) {
      showMessage('error', 'No price data available');
      return;
    }

    setLoading(true);
    try {
      const userRef = doc(db, 'users', userId);
      const userSnap = await getDoc(userRef);

      if (!userSnap.exists()) {
        showMessage('error', 'User not found');
        return;
      }

      const userData = userSnap.data() as UserData;
      const newPortfolioValue = calculateLivePortfolioValue(userData);

      if (newPortfolioValue === null) {
        showMessage('error', 'Cannot calculate portfolio value');
        return;
      }

      await updateDoc(userRef, {
        portfolioValue: newPortfolioValue,
        lastSyncedAt: new Date(),
      });
      await logPanelAction({
        action: 'sync_portfolio',
        uid: userId,
        name: userData.displayName,
        before: { portfolioValue: userData.portfolioValue ?? null },
        after: { portfolioValue: newPortfolioValue },
      });

      showMessage('success', `Synced ${userData.displayName}'s portfolio`);

      // Update selected user and reload users list
      if (selectedUser && selectedUser.id === userId) {
        setSelectedUser({
          ...userData,
          id: userId,
          ...withUserDefaults(userData),
          portfolioValue: newPortfolioValue,
          lastSyncedAt: new Date(),
        });
      }
      await handleLoadAllUsers();
    } catch (err) {
      console.error(err);
      showMessage('error', `Failed to sync: ${errorMessage(err)}`);
    }
    setLoading(false);
  };

  return { handleSyncSingleUser };
}
