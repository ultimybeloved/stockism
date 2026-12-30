import { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../../firebase';
import { themeClasses } from '../../../utils/theme';
import { STARTING_CASH } from '../../../constants/economy';
import { WELCOME_STREAK_TOTAL } from '../../../rules/welcome';
import { useDiscordLink } from '../hooks/useDiscordLink';
import { playSound, setSoundVolume, setSoundsEnabled, soundVolume } from '../../../utils/sounds';
import { useSoundsEnabled } from '../../../shared/hooks/useSoundsEnabled';
import type { User } from 'firebase/auth';
import type { UserData } from '../../../types';
import PixelIcon from '../../../shared/components/PixelIcon';

// Profile settings card: color-blind mode, sounds, public profile toggle, Discord link.
const ProfileSettings = ({ userData, user }: { userData: UserData; user: User }) => {
  const { textClass, mutedClass } = themeClasses;
  const { beginDiscordLink, unlinkDiscord, linking, error: linkError } = useDiscordLink();
  // Sounds are a per-device choice, kept in this browser rather than the account.
  const soundOn = useSoundsEnabled();
  const [volume, setVolume] = useState(soundVolume);

  return (
    <div className="p-4 rounded-sm border light:bg-amber-50 light:border-amber-200 dark:bg-zinc-800/50 dark:border-zinc-700">
      <h3 className={`font-semibold ${textClass} mb-3`}>Settings</h3>
      <div className="flex items-center justify-between">
        <div>
          <p className={`text-sm font-semibold ${textClass}`}>Color Blind Mode</p>
          <p className={`text-xs ${mutedClass}`}>Use teal/purple instead of green/red</p>
        </div>
        <button
          onClick={async () => {
            const newMode = !userData?.colorBlindMode;
            try {
              await updateDoc(doc(db, 'users', user.uid), {
                colorBlindMode: newMode,
              });
            } catch (err) {
              console.error('Failed to update color blind mode:', err);
            }
          }}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
            userData?.colorBlindMode ? 'bg-orange-600' : 'light:bg-slate-300 dark:bg-zinc-700'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              userData?.colorBlindMode ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {/* Sounds */}
      <div className="mt-3 pt-3 border-t border-zinc-700/50">
        <div className="flex items-center justify-between">
          <div>
            <p className={`text-sm font-semibold ${textClass}`}>Sound Effects</p>
            <p className={`text-xs ${mutedClass}`}>Sounds for trades, rewards, and alerts on this device</p>
          </div>
          <button
            role="switch"
            aria-checked={soundOn}
            aria-label="Sound effects"
            onClick={() => {
              const next = !soundOn;
              setSoundsEnabled(next);
              if (next) playSound('coin');
            }}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              soundOn ? 'bg-orange-600' : 'light:bg-slate-300 dark:bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                soundOn ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
        {soundOn && (
          <label className={`flex items-center gap-3 mt-2 text-xs ${mutedClass}`}>
            Volume
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setSoundVolume(v);
                setVolume(v);
              }}
              onPointerUp={() => playSound('coin')}
              onKeyUp={() => playSound('coin')}
              className="flex-1 accent-orange-600"
            />
          </label>
        )}
      </div>

      {/* Public Profile */}
      <div className="mt-3 pt-3 border-t border-zinc-700/50">
        <div className="flex items-center justify-between">
          <div>
            <p className={`text-sm font-semibold ${textClass}`}>Public Profile</p>
            <p className={`text-xs ${mutedClass}`}>
              {userData?.isPublic ? 'Anyone can view your profile' : 'Your profile is private'}
            </p>
          </div>
          <button
            onClick={async () => {
              try {
                await updateDoc(doc(db, 'users', user.uid), { isPublic: !userData?.isPublic });
              } catch (err) {
                console.error('Failed to update profile visibility:', err);
              }
            }}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              userData?.isPublic ? 'bg-orange-600' : 'light:bg-slate-300 dark:bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${userData?.isPublic ? 'translate-x-6' : 'translate-x-1'}`}
            />
          </button>
        </div>
        {userData?.isPublic && userData?.displayName && (
          <div className={`mt-2 flex items-center gap-2 text-xs ${mutedClass}`}>
            <PixelIcon name="link" set="discord" className="w-4 h-4" />
            <a
              href={`/u/${userData.displayName.toLowerCase()}`}
              className="text-orange-500 hover:underline break-all"
              target="_blank"
              rel="noreferrer"
            >
              stockism.app/u/{userData.displayName.toLowerCase()}
            </a>
          </div>
        )}
      </div>

      {/* Discord Link */}
      <div className="flex items-center justify-between gap-3 mt-3 pt-3 border-t border-zinc-700/50">
        <div>
          <p className={`text-sm font-semibold ${textClass}`}>Discord</p>
          <p className={`text-xs ${mutedClass}`}>
            {userData?.discordId
              ? `Linked${userData?.discordUsername ? ` as ${userData.discordUsername}` : ''}`
              : userData?.startingCashUnlocked
                ? `Link to claim daily free stocks and up to $${WELCOME_STREAK_TOTAL.toLocaleString()} in welcome bonuses`
                : `Link Discord to unlock your full $${STARTING_CASH.toLocaleString()} starting balance, plus up to $${WELCOME_STREAK_TOTAL.toLocaleString()} more with /welcome`}
          </p>
        </div>
        {userData?.discordId ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-green-500 font-semibold">Connected</span>
            <button
              onClick={() => unlinkDiscord({ walled: !!userData?.requiresDiscordLink })}
              disabled={linking}
              className="px-2 py-1 text-xs font-semibold rounded-sm transition-colors disabled:opacity-60 light:bg-amber-100 light:hover:bg-amber-200 light:text-amber-900 dark:bg-zinc-700 dark:hover:bg-zinc-600 dark:text-zinc-200"
            >
              {linking ? '...' : 'Unlink'}
            </button>
          </div>
        ) : (
          <button
            onClick={beginDiscordLink}
            disabled={linking}
            className="shrink-0 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold rounded-sm transition-colors"
          >
            {linking ? 'Opening...' : 'Link Discord'}
          </button>
        )}
      </div>
      {linkError && (
        <p role="alert" className="text-xs text-red-400 mt-2">
          {linkError}
        </p>
      )}

      {/* Season titles — earned by finishing a season at a tier, never bought.
          Only ownedTitles (server-written) can be equipped; the rule allowlist
          lets the client set activeTitle and nothing else. */}
      {(userData?.ownedTitles || []).length > 0 && (
        <div className="mt-3 pt-3 border-t border-zinc-700/50">
          <p className={`text-sm font-semibold ${textClass}`}>Title</p>
          <p className={`text-xs ${mutedClass} mb-2`}>Shown under your name.</p>
          <select
            aria-label="Title"
            value={userData.activeTitle || ''}
            onChange={async (e) => {
              const value = e.target.value || null;
              try {
                await updateDoc(doc(db, 'users', user.uid), { activeTitle: value });
              } catch (err) {
                console.error('Failed to set title:', err);
              }
            }}
            className="w-full px-2 py-1 text-sm rounded-sm border light:bg-white light:border-amber-200 light:text-zinc-900 dark:bg-zinc-900 dark:border-zinc-700 dark:text-white"
          >
            <option value="">No title</option>
            {(userData.ownedTitles || []).map((id) => (
              <option key={id} value={id}>
                {userData.titleMeta?.[id] || id}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

export default ProfileSettings;
