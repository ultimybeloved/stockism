import { useEffect, useMemo, useState } from 'react';
import { useSession } from '../../../context/AppContext';
import { loadBoard, withoutLeaver, type RankedLeader } from '../../leaderboard/hooks/boardCache';

// A crew's players by net worth: the leaderboard's crew board, through the same
// session cache, so opening the crew page after the leaderboard costs nothing.
export function useCrewPlayers(crewId: string | null) {
  const { user, userData } = useSession();
  const [board, setBoard] = useState<RankedLeader[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!crewId) return undefined;
    let live = true;
    setLoading(true);
    setFailed(false);
    loadBoard('value', crewId, user?.uid ?? null)
      .then((loaded) => live && setBoard(loaded.leaders))
      .catch(() => live && setFailed(true))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [crewId, user?.uid]);

  const uid = user?.uid ?? null;
  const userCrew = userData ? (userData.crew ?? null) : undefined;
  const players = useMemo(() => withoutLeaver(board, crewId, uid, userCrew), [board, crewId, uid, userCrew]);

  return { players, loading, failed };
}
