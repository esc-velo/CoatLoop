import { useMemo, useState } from 'react';
import { ComposerPage } from './features/composer/ComposerPage';
import { getSessionToken, setAuthTokenProvider, USE_MOCK } from './features/composer/composerApi';
import { LiveMatchingPage } from './features/matching/LiveMatchingPage';
import { matchingApi } from './features/matching/matchingApi';
import { MatchingPage } from './features/matching/MatchingPage';
import { RevealRoom } from './features/reveal/RevealRoom';
import { getCognitoJwt } from './features/rooms/auth';
import { AuthGate } from './features/rooms/AuthGate';
import { CreateRoomPage, JoinRoomPage, RoomLobby } from './features/rooms/RoomsPage';

// All authenticated modules use the same Cognito token provider.
setAuthTokenProvider(getCognitoJwt);
type Page = 'home' | 'room' | 'matching' | 'composer' | 'reveal';

export default function App() {
  const query = new URLSearchParams(window.location.search);
  const roomId = query.get('roomId')?.trim() ?? '';
  const joinCode = window.location.pathname === '/join' ? query.get('code')?.trim() ?? '' : null;
  const isDemo = USE_MOCK || query.has('demo');
  const [page, setPage] = useState<Page>(
    isDemo
      ? query.has('demo')
        ? 'reveal'
        : query.get('preview') === 'matching'
          ? 'matching'
          : 'composer'
      : roomId
        ? 'room'
        : 'home'
  );
  const [editing, setEditing] = useState('');
  const api = useMemo(() => matchingApi(import.meta.env.VITE_API_BASE_URL ?? '', roomId, getSessionToken), [roomId]);

  if (isDemo) {
    return (
      <div>
        <nav className="flex flex-wrap justify-center gap-3 px-4 py-5">
          <button onClick={() => setPage('matching')}>My Match</button>
          <button onClick={() => setPage('composer')}>Gift Composer</button>
          <button onClick={() => setPage('reveal')}>Christmas Reveal</button>
        </nav>
        {page === 'reveal' ? (
          <RevealRoom roomId={roomId || 'room-winter-2026'} />
        ) : page === 'matching' ? (
          <MatchingPage />
        ) : (
          <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
            <ComposerPage roomId={roomId || 'room-winter-2026'} />
          </main>
        )}
      </div>
    );
  }

  return (
    <AuthGate>
      {(user, signOut) => (
        <div className="min-h-screen text-ink">
          <nav className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-4 px-4 py-5 text-sm font-semibold text-pine">
            <a href="/">Home</a>
            {roomId && (
              <>
                <button onClick={() => { setPage('room'); setEditing(''); }}>Room</button>
                <button onClick={() => { setPage('matching'); setEditing(''); }}>My Match</button>
                <button onClick={() => { setPage('composer'); setEditing(''); }}>Gift Composer</button>
                <button onClick={() => { setPage('reveal'); setEditing(''); }}>Christmas Reveal</button>
              </>
            )}
            <button onClick={signOut} className="underline">Sign out</button>
          </nav>
          {joinCode !== null ? (
            <main className="mx-auto max-w-2xl px-4 py-6">
              <JoinRoomPage user={user} code={joinCode} />
            </main>
          ) : !roomId || page === 'home' ? (
            <main className="mx-auto max-w-2xl px-4 py-6">
              <CreateRoomPage user={user} />
            </main>
          ) : page === 'room' ? (
            <main className="mx-auto max-w-2xl px-4 py-6">
              <RoomLobby roomId={roomId} />
            </main>
          ) : page === 'reveal' ? (
            <RevealRoom key={roomId} roomId={roomId} />
          ) : page === 'composer' || editing ? (
            <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
              {editing && (
                <button className="mb-4 underline" onClick={() => { setEditing(''); setPage('matching'); }}>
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
      )}
    </AuthGate>
  );
}