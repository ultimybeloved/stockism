import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { CREW_MAP } from '../../crews';

const BASE_TITLE = 'Stockism - Lookism Character Exchange';

const PAGE_NAMES = {
  '/leaderboard': 'Leaderboard',
  '/predictions': 'Predictions',
  '/ladder': 'Ladder',
  '/missions': 'Missions',
  '/portfolio': 'Portfolio',
  '/link-discord': 'Link Discord',
  '/achievements': 'Achievements',
  '/profile': 'Stats and settings',
};

// Sets the browser-tab title per route so bookmarks, history, and search
// results say which page they point at instead of one generic title.
export function usePageTitle() {
  const { pathname } = useLocation();

  useEffect(() => {
    let page = '';
    if (pathname.startsWith('/stock/')) {
      const ticker = pathname.split('/')[2];
      if (ticker) page = '$' + ticker.toUpperCase();
    } else if (pathname.startsWith('/u/')) {
      const name = pathname.split('/')[2] || '';
      try {
        page = decodeURIComponent(name);
      } catch {
        page = name; // a stray % in the address
      }
    } else if (pathname.startsWith('/crew/')) {
      page = CREW_MAP[(pathname.split('/')[2] || '').toUpperCase()]?.name || 'Crew';
    } else {
      page = (PAGE_NAMES as Record<string, string>)[pathname] || '';
    }
    document.title = page ? `${page} · Stockism` : BASE_TITLE;
  }, [pathname]);
}
