// Plain words for the sign-in service's errors. Its own text reads like
// "Firebase: Error (auth/network-request-failed)."
const TEXT: Record<string, string> = {
  'auth/network-request-failed': 'Could not connect. Check your internet and try again.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
  'auth/cancelled-popup-request': 'Another sign-in window is already open.',
  'auth/invalid-email': "That email address doesn't look right.",
  'auth/weak-password': 'That password is too easy to guess. Try a longer one.',
  'auth/user-disabled': 'This account has been turned off.',
  'auth/account-exists-with-different-credential':
    'An account already exists with this email. Try the way you signed in before.',
  'auth/unauthorized-domain': "Sign-in isn't allowed from this address. Go to stockism.app.",
};

export const signInErrorText = (code: string | undefined): string =>
  TEXT[code ?? ''] ?? 'Sign-in failed. Please try again.';
