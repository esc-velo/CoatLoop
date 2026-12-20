import { useEffect, useRef, useState } from "react";

import type { RevealGift, RevealStatus } from "./types";

import {
  getRevealStatus,
  getMyGift,
  openMyGift,
  getMySignature,
  readStage,
  saveStage,
  RevealApiError,
} from "./services/revealAPI";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const describe = (e: unknown) =>
  e instanceof RevealApiError && e.status === 401
    ? "Your session expired. Please sign in again."
    : e instanceof Error
      ? e.message
      : "Something went wrong. Please try again.";

function Snow() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: 28 }, (_, i) => (
        <span
          key={i}
          className="snowflake"
          style={{
            left: `${(i * 37) % 100}%`,
            fontSize: `${10 + ((i * 7) % 14)}px`,
            animationDuration: `${7 + ((i * 3) % 7)}s`,
            animationDelay: `${-((i * 5) % 9)}s`,
            ["--drift" as string]: `${((i % 5) - 2) * 24}px`,
          }}
        >
          ❄
        </span>
      ))}
    </div>
  );
}

export function RevealRoom({ roomId }: { roomId: string }) {
  const [status, setStatus] = useState<RevealStatus | null>(null);
  const [serverOffset, setServerOffset] = useState(0);
  const [remaining, setRemaining] = useState(Number.POSITIVE_INFINITY);

  const [gift, setGift] = useState<RevealGift | null>(null);
  const [giftState, setGiftState] = useState<"checking" | "wrapping" | "ready">("checking");
  const [stage, setStage] = useState(() => readStage(roomId));
  const [sender, setSender] = useState("");
  const [flipped, setFlipped] = useState(false);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState("");
  const [error, setError] = useState("");
  const refreshing = useRef(false);

  // ---- Room status: poll every 5 s, and re-sync to the SERVER clock each time.
  useEffect(() => {
    let alive = true;

    async function poll(first: boolean) {
      try {
        const s = await getRevealStatus(roomId);
        if (!alive) return;
        setStatus(s);
        setServerOffset(new Date(s.serverTime).getTime() - Date.now());
        setFatal("");
      } catch (e) {
        if (alive && (first || (e instanceof RevealApiError && e.status === 403))) {
          setFatal(describe(e));
        }
        // otherwise keep the last good status
      } finally {
        if (alive && first) setLoading(false);
      }
    }

    void poll(true);
    const id = setInterval(() => void poll(false), 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [roomId]);

  // ---- Countdown from the server-clock offset (the device clock is never trusted).
  useEffect(() => {
    if (!status) return;
    const tick = () =>
      setRemaining(Math.max(0, new Date(status.revealAt).getTime() - (Date.now() + serverOffset)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [status, serverOffset]);

  const notDrawn = status?.phase === "LOBBY";
  const unlocked = !!status && !notDrawn && (status.phase === "REVEALED" || remaining <= 0);
  const giftReady = giftState === "ready";

  // ---- Once unlocked, ask the server for the gift (it re-checks its own clock).
  //      "Still being wrapped" keeps retrying until the Secret Santa seals.
  useEffect(() => {
    if (!unlocked || giftReady) return;
    let alive = true;

    async function load() {
      try {
        const result = await getMyGift(roomId);
        if (!alive) return;

        if (result.kind === "wrapping") return setGiftState("wrapping");
        if (result.kind === "locked") return setGiftState("checking");

        const g = result.gift;
        setGift(g);
        setGiftState("ready");

        // The server is the source of truth for "opened"; local storage only
        // remembers how far through the three steps this browser got.
        const local = readStage(roomId);
        setStage(g.opened ? Math.max(local, 1) : 0);

        if (g.opened && local >= 3) {
          const sig = await getMySignature(roomId);
          if (alive) setSender(sig.senderName);
        }
      } catch (e) {
        if (alive && e instanceof RevealApiError && (e.status === 401 || e.status === 403)) {
          setFatal(describe(e));
        }
      }
    }

    void load();
    const id = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [roomId, unlocked, giftReady]);

  // Flip the sender card a moment after the name arrives.
  useEffect(() => {
    if (stage !== 3 || !sender) return;
    const id = setTimeout(() => setFlipped(true), 600);
    return () => clearTimeout(id);
  }, [stage, sender]);

  // Presigned photo/audio links last 5 minutes; fetch fresh ones if one has lapsed.
  async function refreshGift() {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const r = await getMyGift(roomId);
      if (r.kind === "ready") setGift(r.gift);
    } catch {
      // keep what we have
    } finally {
      setTimeout(() => (refreshing.current = false), 5000);
    }
  }

  async function nextStep() {
    if (busy) return;
    setBusy(true);
    setError("");

    try {
      if (stage === 0) {
        setOpening(true);
        await Promise.all([openMyGift(roomId), sleep(1100)]);
        await refreshGift(); // fresh photo links for the next step
        setStage(1);
        saveStage(roomId, 1);
      } else if (stage === 1) {
        setStage(2);
        saveStage(roomId, 2);
      } else if (stage === 2) {
        const signature = await getMySignature(roomId);
        setSender(signature.senderName);
        setStage(3);
        saveStage(roomId, 3);
      }
    } catch (e) {
      setOpening(false);
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }

  const progress =
    status && status.totalGifts > 0
      ? Math.round((status.openedCount / status.totalGifts) * 100)
      : 0;

  const days = Math.floor(remaining / 86400000);
  const hours = Math.floor((remaining / 3600000) % 24);
  const minutes = Math.floor((remaining / 60000) % 60);
  const seconds = Math.floor((remaining / 1000) % 60);

  if (loading) {
    return (
      <main className="min-h-screen grid place-items-center text-pine">
        <p className="text-xl font-serif">Preparing your Christmas surprise...</p>
      </main>
    );
  }

  if (fatal || !status) {
    return (
      <main className="min-h-screen grid place-items-center px-6 text-center">
        <div>
          <p className="text-ink">{fatal || "Unable to load your Christmas room."}</p>
          <button
            className="mt-5 rounded-full bg-pine px-6 py-3 font-semibold text-white"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  const stepDots = (
    <div className="flex justify-center gap-2 mt-2" aria-hidden="true">
      {[1, 2, 3].map((n) => (
        <span key={n} className={`h-2 w-8 rounded-full ${n <= stage ? "bg-gold" : "bg-line"}`} />
      ))}
    </div>
  );

  return (
    <main className="min-h-screen px-4 py-10 sm:px-8">
      {stage === 3 && <Snow />}

      <div className="mx-auto max-w-5xl">
        <header className="text-center mb-10">
          <p className="text-berry uppercase tracking-[0.3em] text-xs font-bold">A little Christmas magic</p>
          <h1 className="font-serif text-4xl sm:text-6xl text-pine mt-4">The Christmas Reveal</h1>
          <p className="text-muted mt-3">Some memories deserve to be unwrapped.</p>
        </header>

        {/* Countdown */}
        <section className="bg-pine text-white rounded-3xl p-7 sm:p-10 text-center shadow-xl">
          <p className="uppercase tracking-[0.25em] text-xs text-amber-200">
            {notDrawn ? "Waiting for the draw" : unlocked ? "The moment has arrived" : "Until the big reveal"}
          </p>

          {notDrawn ? (
            <h2 className="font-serif text-2xl mt-5">Names haven't been drawn yet. Check back soon.</h2>
          ) : unlocked ? (
            <h2 className="font-serif text-3xl mt-5">It's time to unwrap your surprise! 🎄</h2>
          ) : (
            <div className="grid grid-cols-4 gap-3 mt-7 max-w-xl mx-auto">
              {(
                [
                  [days, "Days"],
                  [hours, "Hours"],
                  [minutes, "Minutes"],
                  [seconds, "Seconds"],
                ] as const
              ).map(([value, label]) => (
                <div key={label} className="bg-white/10 rounded-2xl py-4">
                  <p className="text-3xl sm:text-4xl font-serif">{String(value).padStart(2, "0")}</p>
                  <p className="text-xs text-amber-100 mt-2">{label}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Group progress */}
        <section className="bg-paper border border-line rounded-2xl p-6 mt-6">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold text-ink">Christmas room progress</h2>
            <span className="text-pine font-bold">
              {status.openedCount} of {status.totalGifts} gifts opened
            </span>
          </div>
          <div className="h-3 bg-line rounded-full overflow-hidden">
            <div
              className="h-full bg-pine rounded-full transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-muted text-sm mt-3">Every gift holds a different memory. ❤️</p>
        </section>

        {/* Gift area */}
        <section className="bg-paper border border-line rounded-3xl mt-6 p-6 sm:p-12 text-center shadow-sm">
          <p className="text-berry uppercase text-xs tracking-[0.25em] font-bold">Your personal keepsake</p>

          {/* Stage 0: envelope (locked, wrapping, or ready to open) */}
          {stage === 0 && (
            <div className="py-10">
              <div className={`envelope ${opening ? "is-open" : giftReady ? "is-ready" : ""}`} aria-hidden="true">
                <div className="envelope-back" />
                <div className="envelope-letter" />
                <div className="envelope-front" />
                <div className="envelope-flap" />
                <div className="envelope-seal">🎄</div>
              </div>

              <h2 className="font-serif text-3xl text-pine mt-10">
                {unlocked && giftState === "wrapping" ? "Still being wrapped..." : "A gift made just for you"}
              </h2>

              <p className="text-muted max-w-md mx-auto mt-4">
                {unlocked && giftState === "wrapping"
                  ? "Your Secret Santa hasn't sealed your keepsake yet. This page checks again by itself."
                  : "Someone has taken the time to collect a memory, write a letter and create something special."}
              </p>

              <button
                onClick={nextStep}
                disabled={!giftReady || busy}
                className="mt-9 px-9 py-4 rounded-full bg-berry text-white font-semibold hover:bg-red-900 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                {giftReady ? (busy ? "Opening…" : "Open your envelope ✨") : unlocked ? "Almost ready…" : "Waiting for reveal day"}
              </button>
            </div>
          )}

          {/* Stage 1: photograph */}
          {stage === 1 && gift && (
            <div className="py-8 animate-rise" key="stage-1">
              <p className="text-gold text-sm uppercase tracking-widest">Step 1 of 3</p>
              {stepDots}
              <h2 className="font-serif text-3xl text-pine mt-4">A memory captured forever</h2>

              {gift.photoUrl ? (
                <img
                  src={gift.photoUrl}
                  alt="A shared memory"
                  onError={() => void refreshGift()}
                  className="polaroid max-h-80 mx-auto mt-7 object-contain"
                />
              ) : (
                <div className="max-w-md mx-auto mt-7 rounded-2xl bg-cream border border-line p-12">
                  <span className="text-7xl">📸</span>
                  <p className="text-muted mt-4">This keepsake came without a photograph. The words are the gift.</p>
                </div>
              )}

              <button
                onClick={nextStep}
                disabled={busy}
                className="mt-9 px-9 py-4 rounded-full bg-pine text-white font-semibold hover:bg-pine-dark transition disabled:opacity-50"
              >
                Read the letter →
              </button>
            </div>
          )}

          {/* Stage 2: letter */}
          {stage === 2 && gift && (
            <div className="py-8 animate-rise" key="stage-2">
              <p className="text-gold text-sm uppercase tracking-widest">Step 2 of 3</p>
              {stepDots}
              <h2 className="font-serif text-3xl text-pine mt-4">{gift.title}</h2>

              <div className="max-w-2xl mx-auto bg-cream border border-line rounded-xl p-7 sm:p-10 mt-7 text-left shadow-inner">
                <p className="font-serif text-xl text-ink leading-9 whitespace-pre-line">{gift.letter}</p>
                <p className="text-right text-berry text-2xl mt-8 font-hand">With love ❤️</p>
              </div>

              {gift.audioUrl && (
                <div className="mt-6">
                  <p className="text-sm text-muted mb-2">A voice note for you</p>
                  <audio controls src={gift.audioUrl} onError={() => void refreshGift()} />
                </div>
              )}

              <button
                onClick={nextStep}
                disabled={busy}
                className="mt-9 px-9 py-4 rounded-full bg-pine text-white font-semibold hover:bg-pine-dark transition disabled:opacity-50"
              >
                {busy ? "Checking the tag…" : "Reveal my Secret Santa 🎅"}
              </button>
            </div>
          )}

          {/* Stage 3: flip the card to see who made it */}
          {stage === 3 && (
            <div className="py-12 animate-rise" key="stage-3">
              <p className="text-gold text-sm uppercase tracking-widest">Step 3 of 3</p>
              {stepDots}
              <h2 className="font-serif text-3xl sm:text-4xl text-pine mt-7">Your Secret Santa is...</h2>

              <div className={`flip ${flipped ? "is-flipped" : ""}`}>
                <div className="flip-inner">
                  <div className="flip-face bg-pine text-white">
                    <span className="text-7xl">🎁</span>
                  </div>
                  <div className="flip-face flip-back bg-cream border border-gold">
                    <div>
                      <p className="font-serif text-4xl text-berry px-4">{sender || "…"}</p>
                      <p className="text-muted mt-3 px-4">Someone who wanted to make you smile this Christmas. ❤️</p>
                    </div>
                  </div>
                </div>
              </div>

              <p className="text-gold text-lg mt-8">Merry Christmas! ✨</p>
            </div>
          )}

          {error && (
            <p className="text-berry text-sm mt-5" role="alert">
              {error}
            </p>
          )}
        </section>

        <footer className="text-center text-muted text-sm mt-8">
          Made with love, memories and a little Christmas magic.
        </footer>
      </div>
    </main>
  );
}
