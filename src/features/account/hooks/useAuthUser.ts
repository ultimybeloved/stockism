import { useState, useEffect, useRef, useCallback } from 'react';
import * as Sentry from '@sentry/react';
import { onAuthStateChanged, applyActionCode, signInWithCustomToken } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../../../firebase';
import type { User } from 'firebase/auth';
import type { Unsubscribe } from 'firebase/firestore';
import type { AppContextValue } from '../../../context/AppContext';
import type { UserData } from '../../../types';
import { consumeDiscordLoginState } from '../discordLoginState';
import { rememberDarkMode } from '../../../shared/hooks/useDarkMode';

// Signing out ends the subscription with a permission error; anything else is a
// player whose cash and holdings have quietly stopped updating.
const watchUserDoc = (uid: string, onData: (data: UserData) => void): Unsubscribe =>
  onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (snap.exists()) onData(snap.data() as UserData);
    },
    (error) => {
      if (auth.currentUser?.uid === uid) Sentry.captureException(error);
    },
  );

// Auth state, the user-doc subscription, and the auth-adjacent URL flows
// (Discord OAuth redirect, email verification action codes).
export function useAuthUser({
  setDarkMode,
  showNotification,
}: {
  setDarkMode: (dark: boolean) => void;
  showNotification: AppContextValue['showNotification'];
}) {
  const [user, setUser] = useState<User | null>(null);
  const [userData, setUserData] = useState<UserData | null>(null);
  const [needsUsername, setNeedsUsername] = useState(false);
  // Discord signups come back with their Discord name as a starting suggestion
  // for the name picker. Only a prefill — createUser re-validates server-side.
  const [suggestedName, setSuggestedName] = useState('');
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [loading, setLoading] = useState(true);

  // Ref to store user data listener unsubscribe function
  const userDataUnsubscribeRef = useRef<Unsubscribe | null>(null);
  const followUserDoc = (uid: string) => {
    userDataUnsubscribeRef.current?.();
    userDataUnsubscribeRef.current = watchUserDoc(uid, setUserData);
  };

  // Handle Discord OAuth redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // The sign-in token comes back after the "#", which browsers never send to
    // any server, so it stays out of hosting logs and referrers.
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const discordToken = hashParams.get('discord_token');
    const legacyToken = params.get('discord_token');
    const discordError = params.get('discord_error');
    const discordName = hashParams.get('discord_name');

    if (discordToken || legacyToken) {
      // Take the one-time sign-in token out of the address bar either way, so it
      // never sits in browser history.
      window.history.replaceState({}, document.title, window.location.pathname);
      // Only use a token that answers a login THIS browser started. A token
      // with no matching code (or one in the old "?" spot) may be a crafted
      // link trying to sign the player into someone else's account.
      if (!discordToken || !consumeDiscordLoginState(hashParams.get('discord_state'))) {
        showNotification('error', 'Discord sign-in failed. Please try again.');
        return;
      }
      if (discordName) setSuggestedName(discordName);
      signInWithCustomToken(auth, discordToken).catch((error) => {
        Sentry.captureException(error);
        showNotification('error', 'Discord sign-in failed. Please try again.');
      });
    } else if (discordError === 'email_unverified') {
      showNotification(
        'error',
        "Your Discord email belongs to a Stockism account that hasn't verified it yet. Sign in with that email and verify it first.",
      );
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (discordError) {
      showNotification('error', 'Discord sign-in failed. Please try again or use a different sign-in method.');
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [showNotification]);

  // Listen to auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      // Clean up previous user data listener
      if (userDataUnsubscribeRef.current) {
        userDataUnsubscribeRef.current();
        userDataUnsubscribeRef.current = null;
      }

      setUser(firebaseUser);
      // The account ID only, so a report can be matched to a player. Never the
      // email: the privacy page says it stays with the sign-in service.
      Sentry.setUser(firebaseUser ? { id: firebaseUser.uid } : null);
      if (firebaseUser) {
        // Check if email is verified (only for email/password providers)
        const isEmailProvider = firebaseUser.providerData.some((p) => p.providerId === 'password');
        if (isEmailProvider && !firebaseUser.emailVerified) {
          // Email not verified - block access
          setNeedsEmailVerification(true);
          setNeedsUsername(false);
          setUserData(null);
          setLoading(false);
          return;
        }

        setNeedsEmailVerification(false);

        // Listen to user data
        const userDocRef = doc(db, 'users', firebaseUser.uid);
        let userSnap;
        try {
          userSnap = await getDoc(userDocRef);
        } catch (error) {
          // Without this the app would sit on the loading screen forever.
          Sentry.captureException(error);
          showNotification('error', 'Could not load your account. Check your connection and refresh.');
          setLoading(false);
          return;
        }
        // Signed out or switched accounts while that loaded: this player's data
        // must not land on whoever is signed in now.
        if (auth.currentUser?.uid !== firebaseUser.uid) return;

        if (!userSnap.exists()) {
          // New user - prompt for username (don't auto-create yet)
          setNeedsUsername(true);
          setUserData(null);
        } else {
          setNeedsUsername(false);
          const data = userSnap.data() as UserData;
          setUserData(data);

          // Sync dark mode from Firestore if user has a saved preference
          if (data.darkMode !== undefined) {
            setDarkMode(data.darkMode);
            // Guarded: a throw here used to stop the account from loading at all
            // in a browser with storage blocked.
            rememberDarkMode(data.darkMode);
          }

          // Subscribe to user data changes - store unsubscribe for cleanup
          followUserDoc(firebaseUser.uid);
        }
      } else {
        setUserData(null);
        setNeedsUsername(false);
        setNeedsEmailVerification(false);
      }
      setLoading(false);
    });
    return () => {
      unsubscribe();
      // Clean up user data listener on unmount
      if (userDataUnsubscribeRef.current) {
        userDataUnsubscribeRef.current();
      }
    };
    // setDarkMode is a stable setState; run once on mount like the original.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle Firebase email action codes (verification links)
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const mode = urlParams.get('mode');
    const oobCode = urlParams.get('oobCode');

    if (mode === 'verifyEmail' && oobCode) {
      applyActionCode(auth, oobCode)
        .then(() => {
          // Verification successful - reload user and redirect
          if (auth.currentUser) {
            auth.currentUser.reload().then(() => {
              // Clear URL params and reload to update state
              window.history.replaceState({}, '', window.location.pathname);
              window.location.reload();
            });
          } else {
            window.history.replaceState({}, '', window.location.pathname);
            window.location.reload();
          }
        })
        .catch((error) => {
          console.error('Email verification failed:', error);
          window.history.replaceState({}, '', window.location.pathname);
          showNotification(
            'error',
            'That verification link has expired or was already used. Sign in to get a new one.',
          );
        });
    }
  }, [showNotification]);

  // After the UsernameModal creates the user doc: fetch it, adopt it, and
  // (re)subscribe to changes. Used as the modal's onComplete.
  const adoptUserDoc = useCallback(async (uid: string) => {
    setNeedsUsername(false);
    // The first snapshot is the new document itself.
    followUserDoc(uid);
  }, []);

  return { user, userData, setUserData, needsUsername, needsEmailVerification, loading, adoptUserDoc, suggestedName };
}
