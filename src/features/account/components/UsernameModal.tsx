import { useState, useEffect } from 'react';
import { createUserFunction, checkUsernameFunction } from '../../../api/callables';
import { readRecruitRef } from '../recruitRef';
import { containsProfanity, getProfanityMessage } from '../../../utils/profanity';
import { validateUsername } from '../../../utils/username';
import { formErrorClass, themeClasses } from '../../../utils/theme';
import type { FormEvent } from 'react';
import { errorMessage } from '../../../utils/errors';
import { useModalFocus } from '../../../shared/hooks/useModalFocus';
import PixelIcon from '../../../shared/components/PixelIcon';

// Wait this long after the last keystroke before asking the server. Without it
// every character typed would be its own function call.
const CHECK_DEBOUNCE_MS = 600;

// Why a Discord name can't be carried over, or null if it can. Discord allows
// characters and lengths this site doesn't, so a signup's suggested name is
// often unusable — saying which rule it broke beats an empty box with no reason.
const suggestionProblem = (name: string) => {
  if (!name) return null;
  const formatError = validateUsername(name);
  if (formatError) return formatError;
  if (containsProfanity(name)) return getProfanityMessage();
  return null;
};

const UsernameModal = ({ onComplete, suggestedName = '' }: { onComplete: () => void; suggestedName?: string }) => {
  const suggestion = (suggestedName || '').trim();
  const rejectedReason = suggestionProblem(suggestion);
  // Prefill only a name that could actually be used; otherwise start empty and
  // explain, so they aren't left correcting something invalid.
  const [username, setUsername] = useState(rejectedReason ? '' : suggestion);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // null = nothing to say yet, otherwise 'checking' | 'available' | 'taken'
  const [availability, setAvailability] = useState<'checking' | 'available' | 'taken' | null>(null);

  const trimmedName = username.trim();
  // Only ask the server about names that already pass the local rules — a name
  // failing format or profanity is rejected anyway, so checking it wastes a call.
  const locallyValid = trimmedName.length > 0 && !validateUsername(trimmedName) && !containsProfanity(trimmedName);

  useEffect(() => {
    if (!locallyValid) {
      setAvailability(null);
      return;
    }

    setAvailability('checking');
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await checkUsernameFunction({ displayName: trimmedName });
        // A slower earlier request must not overwrite a newer answer
        if (!stale) setAvailability(data.available ? 'available' : 'taken');
      } catch {
        // Availability is a convenience — createUser is the real gate, so a
        // failed check just goes quiet rather than blocking signup.
        if (!stale) setAvailability(null);
      }
    }, CHECK_DEBOUNCE_MS);

    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [trimmedName, locallyValid]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmed = username.trim();
    if (!trimmed) {
      setError('Please enter a username');
      return;
    }
    const formatError = validateUsername(trimmed);
    if (formatError) {
      setError(formatError);
      return;
    }
    if (containsProfanity(trimmed)) {
      setError(getProfanityMessage());
      return;
    }
    if (availability === 'taken') {
      setError('This username is already taken. Please choose another.');
      return;
    }

    setLoading(true);
    try {
      // Create user via Cloud Function (ensures case-insensitive username uniqueness)
      await createUserFunction({ displayName: trimmed, ref: readRecruitRef() });
      onComplete();
    } catch (err) {
      // Handle specific error codes from Cloud Function
      const code = (err as { code?: string })?.code;
      if (code === 'functions/already-exists') {
        setError('This username is already taken. Please choose another.');
      } else if (code === 'functions/invalid-argument') {
        setError(errorMessage(err) || 'Invalid username.');
      } else {
        setError('Failed to create account. Please try again.');
        console.error(err);
      }
    }
    setLoading(false);
  };

  const { textClass, mutedClass, inputClass, overlayHeavyClass, modalShellClass } = themeClasses;
  const dialogRef = useModalFocus();

  return (
    <div className={`${overlayHeavyClass} z-50`}>
      <div ref={dialogRef} className={`${modalShellClass} max-w-md p-6`}>
        <h2 className={`text-xl font-semibold mb-2 ${textClass}`}>Welcome to Stockism!</h2>
        <p className={`text-sm ${mutedClass} mb-3`}>
          Choose a username for the leaderboard. This is the only name other players will see.
        </p>

        {suggestion && !rejectedReason && (
          <p className={`text-sm mb-4 ${mutedClass}`}>
            We've filled in your Discord name, <span className={`font-semibold ${textClass}`}>{suggestion}</span>. Keep
            it or pick something else.
          </p>
        )}
        {suggestion && rejectedReason && (
          <div className="mb-4 p-3 rounded-sm bg-amber-500/10 border border-amber-500/40">
            <p className="text-sm text-amber-500">
              Your Discord name <span className="font-semibold">{suggestion}</span> can't be used here:{' '}
              {rejectedReason.charAt(0).toLowerCase() + rejectedReason.slice(1)}
            </p>
            <p className={`text-xs mt-1 ${mutedClass}`}>Pick a different one below.</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className={`block text-xs font-semibold uppercase tracking-wide mb-1 ${mutedClass}`}>Username</label>
            <input
              aria-label="Username"
              type="text"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                setError('');
              }}
              placeholder="Enter a username..."
              className={`w-full px-3 py-2 border rounded-sm text-sm ${inputClass} focus:outline-none focus:ring-1 focus:ring-orange-600`}
              disabled={loading}
              autoFocus
              maxLength={20}
            />
            {availability && (
              <p
                className={`text-xs mt-1 font-semibold ${
                  availability === 'available'
                    ? 'text-green-500'
                    : availability === 'taken'
                      ? 'text-red-500'
                      : mutedClass
                }`}
              >
                {availability === 'checking' && 'Checking availability...'}
                {availability === 'available' && '✓ That name is free'}
                {availability === 'taken' && '✗ That name is taken'}
              </p>
            )}
            <p className={`text-xs ${mutedClass} mt-1`}>
              3-20 characters. At least 3 letters or numbers. Up to 2 underscores, not at the start or end.
            </p>
          </div>

          {error && (
            <div role="alert" className={formErrorClass}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || availability === 'taken'}
            className="w-full bg-orange-600 hover:bg-orange-700 text-white font-semibold py-2.5 px-4 rounded-sm text-sm uppercase tracking-wide transition-colors disabled:opacity-50"
          >
            {loading ? 'Creating account...' : 'Start Trading'}
          </button>
        </form>

        <p className={`text-xs ${mutedClass} mt-4 text-center`}>
          <PixelIcon name="lock" className="w-3.5 h-3.5 mr-1 align-[-2px]" />
          Other players only see your username, never your email
        </p>

        <p className={`text-xs ${mutedClass} mt-2 text-center`}>
          By creating an account, you agree to our{' '}
          <a
            href="/terms.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-orange-500 hover:text-orange-400 underline"
          >
            Terms of Service
          </a>
          {' and '}
          <a
            href="/privacy.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-orange-500 hover:text-orange-400 underline"
          >
            Privacy Policy
          </a>
        </p>
      </div>
    </div>
  );
};

export default UsernameModal;
