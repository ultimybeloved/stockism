import { useState } from 'react';
import {
  CREWS,
  CREW_MAP,
  getCrewMultiplier,
  CREW_REJOIN_LOCKOUT_DAYS,
  CREW_SWITCH_PENALTY,
  CREW_SWITCH_EVENT,
  hasFreeSwitch,
  isFreeSwitchTarget,
} from '../../../crews';
import { formatCurrency } from '../../../utils/formatters';
import { formatDateTime } from '../../../utils/localTime';
import { themeClasses, getReadableCrewColor } from '../../../utils/theme';
import { useTheme, useSession, useMarket } from '../../../context/AppContext';
import { useEscapeKey } from '../../../shared/hooks/useEscapeKey';
import { useModalFocus } from '../../../shared/hooks/useModalFocus';
import CrewPin from '../../../shared/components/CrewPin';
import PixelIcon from '../../../shared/components/PixelIcon';
import { flairCrestSrc, flairCrewsOf } from '../../../rules/flairCrews';
import { pixelatedIfSvg } from '../../../constants/crests';

interface CrewSelectionModalProps {
  onClose: () => void;
  /** Resolves true once the join or switch went through. */
  onSelect: (crewId: string, isSwitch: boolean) => Promise<boolean>;
  /** True once the player has left. */
  onLeave: () => Promise<boolean>;
  isGuest?: boolean;
  leaveLoading?: boolean;
  selectLoading?: boolean;
}

const CrewSelectionModal = ({
  onClose,
  onSelect,
  onLeave,
  isGuest,
  leaveLoading,
  selectLoading,
}: CrewSelectionModalProps) => {
  useEscapeKey(onClose);
  const dialogRef = useModalFocus();
  const { darkMode } = useTheme();
  const { userData } = useSession();
  const { crewStats } = useMarket();
  const [selectedCrew, setSelectedCrew] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [leavingCrew, setLeavingCrew] = useState(false);

  const { textClass, mutedClass, overlayClass, modalShellClass, cardEdgeClass } = themeClasses;
  const crewColor = (hex: string | undefined) => getReadableCrewColor(hex, darkMode);

  const currentCrew = userData?.crew;
  const current = currentCrew ? CREW_MAP[currentCrew] : undefined;
  // Only ever read on the confirm screen, which needs a picked crew to open.
  const chosenId = selectedCrew ?? '';
  const chosen = CREW_MAP[chosenId];
  const portfolioValue = userData?.portfolioValue || 0;
  const penaltyAmount = Math.floor(portfolioValue * CREW_SWITCH_PENALTY);
  const penaltyPct = Math.round(CREW_SWITCH_PENALTY * 100);

  // Free-switch event, if one is running and this player still has their free
  // switch. Only a switch uses it (joining from no crew is free anyway). The
  // server enforces this; the UI just has to describe the same rules.
  const freeSwitchOpen = !!currentCrew && hasFreeSwitch(userData);
  const isFreeTarget = (crewId: string) => freeSwitchOpen && isFreeSwitchTarget(crewId, userData);

  // No crew head this week: the biggest active portfolio takes the crown at
  // the next Thursday reopen, so the first active member gets it.
  const crownOpen = (crewId: string) =>
    !!crewStats && !(crewStats.heads as Record<string, unknown> | undefined)?.[crewId];

  // 30-day rejoin lockout on crews you recently left. A free switch ignores it.
  const lockDaysLeft = (crewId: string) => {
    if (isFreeTarget(crewId)) return 0;
    const lockedUntil = userData?.crewLockouts?.[crewId] || 0;
    if (lockedUntil <= Date.now()) return 0;
    return Math.ceil((lockedUntil - Date.now()) / (24 * 60 * 60 * 1000));
  };

  const handleSelect = (crewId: string) => {
    if (isGuest) return; // Guests can't select
    if (crewId === currentCrew) return;
    if (lockDaysLeft(crewId) > 0) return;
    setSelectedCrew(crewId);
    setConfirming(true);
  };

  const handleConfirm = async () => {
    if (selectLoading || !selectedCrew) return;
    // Pass true if switching crews (has existing crew), false if joining fresh.
    // Wait for the result so the modal only closes once it actually went through.
    const ok = await onSelect(selectedCrew, !!currentCrew);
    if (ok) onClose();
  };

  const handleLeave = async () => {
    if (await onLeave()) onClose();
  };

  return (
    <div className={`${overlayClass} z-50`} onClick={onClose}>
      <div
        ref={dialogRef}
        className={`${modalShellClass} max-w-2xl overflow-hidden max-h-[90vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`p-4 border-b ${cardEdgeClass}`}>
          <div className="flex justify-between items-center">
            <h2 className={`text-lg font-semibold ${textClass}`}>
              <PixelIcon name="crews" className="w-5 h-5 mr-1.5 align-[-4px]" />
              {isGuest ? 'Crews' : 'Crew'}
            </h2>
            <button aria-label="Close" onClick={onClose} className={`p-2 ${mutedClass} hover:text-orange-500 text-xl`}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {isGuest && <p className="text-sm text-amber-500 mt-1">Sign in to join a crew!</p>}
          {!isGuest && currentCrew && (
            <p className={`text-sm ${mutedClass} mt-1 flex items-center gap-1`}>
              Current:
              {current?.icon ? (
                <CrewPin crew={current} className="w-4 h-4 inline" />
              ) : (
                <span style={{ color: crewColor(current?.color) }}>{current?.emblem}</span>
              )}
              <span style={{ color: crewColor(current?.color) }}>{current?.name}</span>
            </p>
          )}
          {!isGuest && !currentCrew && (
            <p className={`text-sm ${mutedClass} mt-1`}>
              Join a crew for crew missions and weekly Rivalries. Less active crews pay bonus rewards, and a crew with
              an open crown makes its first active member crew head.
            </p>
          )}
        </div>

        {/* Free-switch event banner */}
        {freeSwitchOpen && CREW_SWITCH_EVENT && !confirming && !leavingCrew && (
          <div className="p-3 light:bg-emerald-100 dark:bg-emerald-900/30 border-b border-emerald-500/30">
            <p className="text-emerald-400 text-sm text-center">
              <strong>You have one free switch</strong>
              <br />
              <span className={`text-xs ${mutedClass}`}>
                Move to any crew marked free with no {penaltyPct}% penalty and no lockout on the crew you leave. One
                switch only. Ends {formatDateTime(CREW_SWITCH_EVENT.endsAt)}.
              </span>
            </p>
          </div>
        )}

        {/* Warning Banner - show for users without a crew AND users with a crew */}
        {!isGuest && !confirming && !leavingCrew && (
          <div className="p-3 light:bg-amber-100 dark:bg-amber-900/30 border-b border-amber-500/30">
            <p className="text-amber-400 text-sm text-center">
              <PixelIcon name="warning" className="w-4 h-4 mr-1 align-[-3px]" />
              <strong>Warning:</strong> Leaving a crew costs <strong>{penaltyPct}% of your entire portfolio</strong>
              <br />
              <span className={`text-xs ${mutedClass}`}>
                {penaltyPct}% of your cash and shares will be taken if you ever leave. You also can't rejoin that crew
                for {CREW_REJOIN_LOCKOUT_DAYS} days.
              </span>
            </p>
          </div>
        )}

        {leavingCrew ? (
          <div className="p-6 text-center">
            <h3 className={`text-xl font-bold mb-2 ${textClass}`}>Leave {current?.name}?</h3>
            <div className="p-4 rounded-sm light:bg-red-50 dark:bg-red-900/20 border border-red-500/30 mb-4">
              <p className="text-red-400 font-semibold mb-2">
                You will lose approximately {formatCurrency(penaltyAmount)}
              </p>
              <p className={`text-xs ${mutedClass}`}>{penaltyPct}% of your cash and shares will be taken.</p>
            </div>
            <p className={`text-sm ${mutedClass} mb-6`}>
              You can't rejoin {current?.name} for {CREW_REJOIN_LOCKOUT_DAYS} days. Other crews stay open.
            </p>

            <div className="flex gap-3 justify-center">
              <button
                onClick={() => setLeavingCrew(false)}
                className="px-6 py-2 rounded-sm border light:border-amber-200 dark:border-zinc-700 dark:text-zinc-300"
              >
                Back
              </button>
              <button
                onClick={handleLeave}
                disabled={leaveLoading}
                className="px-6 py-2 rounded-sm bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
              >
                {leaveLoading ? 'Leaving...' : 'Leave Crew'}
              </button>
            </div>
          </div>
        ) : confirming ? (
          <div className="p-6 text-center">
            <div className="mb-4">
              {chosen?.icon ? (
                <img src={chosen?.icon} alt={chosen?.name} className="w-16 h-16 object-contain mx-auto" />
              ) : (
                <span className="text-4xl">{chosen?.emblem}</span>
              )}
            </div>
            <h3 className={`text-xl font-bold mb-2 ${textClass}`} style={{ color: crewColor(chosen?.color) }}>
              {currentCrew ? `Switch to ${chosen?.name}?` : `Join ${chosen?.name}?`}
            </h3>

            {getCrewMultiplier(crewStats, chosenId) > 1 && (
              <p className="text-sm text-orange-500 mb-3">
                This crew pays x{getCrewMultiplier(crewStats, chosenId)} mission rewards this week
              </p>
            )}

            {currentCrew && isFreeTarget(chosenId) ? (
              <div className="p-4 rounded-sm light:bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-500/30 mb-4">
                <p className="text-emerald-400 font-semibold mb-2">This switch is free</p>
                <p className={`text-xs ${mutedClass}`}>
                  This uses your one free switch. Nothing is taken from your cash or shares, and {current?.name} stays
                  open to you if you want to go back. Leaving {chosen?.name} later costs the usual {penaltyPct}%.
                </p>
              </div>
            ) : currentCrew ? (
              <div className="p-4 rounded-sm light:bg-red-50 dark:bg-red-900/20 border border-red-500/30 mb-4">
                <p className="text-red-400 font-semibold mb-2">
                  You will lose approximately {formatCurrency(penaltyAmount)}
                </p>
                <p className={`text-xs ${mutedClass}`}>
                  {penaltyPct}% of your cash and shares will be taken. You can't rejoin {current?.name} for{' '}
                  {CREW_REJOIN_LOCKOUT_DAYS} days.
                </p>
              </div>
            ) : (
              <div className="mb-4">
                <p className="text-sm text-orange-500 mb-3">✓ Joining a crew is free!</p>
                <div className="p-3 rounded-sm light:bg-amber-50 dark:bg-amber-900/20 border border-amber-500/30">
                  <p className="text-amber-400 text-sm">
                    <PixelIcon name="warning" className="w-4 h-4 mr-1 align-[-3px]" />
                    <strong>Note:</strong> If you ever leave this crew, you'll lose{' '}
                    <strong>{penaltyPct}% of your portfolio</strong>.
                  </p>
                </div>
              </div>
            )}

            <div className="flex gap-3 justify-center">
              <button
                onClick={() => setConfirming(false)}
                disabled={selectLoading}
                className="px-6 py-2 rounded-sm border disabled:opacity-50 light:border-amber-200 dark:border-zinc-700 dark:text-zinc-300"
              >
                Back
              </button>
              <button
                onClick={handleConfirm}
                disabled={selectLoading}
                className="px-6 py-2 rounded-sm bg-orange-600 hover:bg-orange-700 text-white font-semibold disabled:opacity-50"
              >
                {selectLoading
                  ? currentCrew
                    ? 'Switching...'
                    : 'Joining...'
                  : currentCrew
                    ? 'Confirm Switch'
                    : 'Join Crew'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4">
            {/* Leave Crew Button */}
            {currentCrew && (
              <button
                onClick={() => setLeavingCrew(true)}
                className="w-full mb-4 p-3 rounded-sm border-2 border-red-500/50 text-red-400 hover:bg-red-500/10 transition-all"
              >
                Leave Current Crew
              </button>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {Object.values(CREWS).map((crew) => {
                const lockedDays = lockDaysLeft(crew.id);
                const multiplier = getCrewMultiplier(crewStats, crew.id);
                const activeCount = crewStats?.activeCounts?.[crew.id];
                const disabled = crew.id === currentCrew || lockedDays > 0;
                return (
                  <button
                    key={crew.id}
                    onClick={() => handleSelect(crew.id)}
                    disabled={disabled}
                    className={`p-4 rounded-sm border-2 text-center transition-all ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed border-zinc-700'
                        : 'light:border-amber-200 light:hover:border-orange-500 light:bg-amber-50 dark:border-zinc-700 dark:hover:border-orange-500 dark:bg-zinc-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-2">
                      {crew.icon ? (
                        <img src={crew.icon} alt={crew.name} className="w-8 h-8 object-contain" />
                      ) : (
                        <span className="text-2xl">{crew.emblem}</span>
                      )}
                      <span className={`font-bold ${textClass}`} style={{ color: crewColor(crew.color) }}>
                        {crew.name}
                      </span>
                    </div>
                    {flairCrewsOf(crew.id).length > 0 && (
                      <div className="flex flex-wrap justify-center gap-x-2 gap-y-1 mt-2">
                        {flairCrewsOf(crew.id).map((f) => (
                          <span key={f.id} className={`inline-flex items-center text-xs ${mutedClass}`}>
                            <img
                              src={flairCrestSrc(f)}
                              alt=""
                              className="w-4 h-4 mr-1"
                              style={pixelatedIfSvg(flairCrestSrc(f))}
                            />
                            {f.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {isFreeTarget(crew.id) && crew.id !== currentCrew && (
                      <div className="mt-2">
                        <span className="text-xs font-bold text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 rounded-sm px-2 py-0.5">
                          FREE TO JOIN
                        </span>
                      </div>
                    )}
                    {crewStats && (
                      <div className="flex items-center justify-center gap-2 mt-2 text-xs">
                        {multiplier > 1 && <span className="text-orange-500 font-semibold">x{multiplier} rewards</span>}
                        {typeof activeCount === 'number' && <span className={mutedClass}>{activeCount} active</span>}
                      </div>
                    )}
                    {crownOpen(crew.id) && (
                      <span className="text-xs text-amber-500 mt-1 block">
                        <PixelIcon name="crew_head" className="w-3.5 h-3.5 mr-1 align-[-2px]" />
                        Crown open: be active to take it
                      </span>
                    )}
                    {crew.id === currentCrew && (
                      <span className="text-xs text-orange-500 mt-2 block">✓ Current crew</span>
                    )}
                    {lockedDays > 0 && crew.id !== currentCrew && (
                      <span className="text-xs text-red-400 mt-2 block">
                        <PixelIcon name="lock" className="w-3.5 h-3.5 mr-1 align-[-2px]" />
                        Locked for {lockedDays}d
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CrewSelectionModal;
