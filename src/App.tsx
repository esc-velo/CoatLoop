import { useMemo, useState } from 'react';
import { ComposerPage } from './features/composer/ComposerPage';
import { getSessionToken, USE_MOCK } from './features/composer/composerApi';
import { LiveMatchingPage } from './features/matching/LiveMatchingPage';
import { matchingApi } from './features/matching/matchingApi';
import { MatchingPage } from './features/matching/MatchingPage';
import { RevealRoom } from './features/reveal/RevealRoom';

type Page = 'matching' | 'composer' | 'reveal';

export default function App() {
  const query = new URLSearchParams(window.location.search);
  const roomId = query.get('roomId')?.trim() ?? '';

  const [page, setPage] = useState<Page>( 'matching' );
  const [editing, setEditing] = useState('');

  const api = useMemo(
    () => matchingApi(import.meta.env.VITE_API_BASE_URL ?? '', roomId, getSessionToken),
    [roomId]
  );

  return (
    <div>
      <nav className="flex flex-wrap justify-center gap-3 px-4 py-5">
        <button onClick={() => { setPage('matching'); setEditing(''); }}>
          My Match
        </button>
        <button onClick={() => { setPage('composer'); setEditing(''); }}>
          Gift Composer
        </button>
        <button onClick={() => { setPage('reveal'); setEditing(''); }}>
          Christmas Reveal
        </button>
      </nav>

      {page === 'reveal' ? (
        <RevealRoom />
      ) : USE_MOCK ? (
        page === 'matching' && query.get('preview') === 'matching' ? (
          <MatchingPage />
        ) : (
          <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
            <ComposerPage roomId="room-winter-2026" />
          </main>
        )
      ) : !roomId ? (
        <p className="text-center">Open your room link to view your exchange.</p>
      ) : page === 'composer' || editing ? (
        <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
          {editing && (
            <button className="mb-4 underline" onClick={() => setEditing('')}>
              Back to my match
            </button>
          )}
          <ComposerPage key={editing || roomId} roomId={roomId} />
        </main>
      ) : (
        <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
          <LiveMatchingPage key={roomId} api={api} open={setEditing} />
        </main>
      )}
    </div>
  );
}
