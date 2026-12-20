import { getSessionToken } from "../../composer/composerApi";
import type { GiftResult, RevealGift, RevealSignature, RevealStatus } from "../types";

let cachedUserId = "local";

function decodeSub(token: string): string | null {
  try {
    const payload = token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
    if (!payload) return null;
    const parsed = JSON.parse(atob(payload)) as { sub?: unknown };
    return typeof parsed.sub === "string" && parsed.sub ? parsed.sub : null;
  } catch {
    return null;
  }
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "");

/**
 * Offline demo: only when no API is configured AND we are running locally
 * (npm run dev) or the URL has ?demo=1. A production build without an API URL
 * shows a clear error instead of silently serving fake data.
 */
const MOCK =
  !API_BASE_URL &&
  (import.meta.env.DEV || new URLSearchParams(window.location.search).has("demo"));

export class RevealApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

async function apiRequest<T>(roomId: string, path: string, method = "GET"): Promise<T> {
  if (!API_BASE_URL) throw new RevealApiError(0, "The AWS API URL is not configured.");

  const token = await getSessionToken();
  if (!token) throw new RevealApiError(401, "Please sign in again.");
  const sub = decodeSub(token);
  if (sub) cachedUserId = sub;

  const response = await fetch(`${API_BASE_URL}/rooms/${encodeURIComponent(roomId)}${path}`, {
    method,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new RevealApiError(response.status, data.message || `Request failed (${response.status})`, data.code);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Offline demo data (?demo=1 or npm run dev with no API URL)
// ---------------------------------------------------------------------------
const DEMO_REVEAL_AT = Date.now() + 12_000;
let demoOpened = false;

const demoGift = (): RevealGift => ({
  assignmentId: "demo-assign-1",
  title: "The memories we made",
  letter:
    "I still remember those random evenings when we would sit together, laugh about absolutely nothing and somehow make the best memories.\n\nMerry Christmas!",
  photoUrl: null,
  audioUrl: null,
  opened: demoOpened,
});

// ---------------------------------------------------------------------------
// Server calls
// ---------------------------------------------------------------------------

/** Shape returned by the rooms module: GET /rooms/{id}/status. */
interface RoomsStatus {
  room: { phase: RevealStatus["phase"]; revealAt: string };
  members: { status: string }[];
  progress: { sealed: number; opened: number };
  serverTime: string;
}

export async function getRevealStatus(roomId: string): Promise<RevealStatus> {
  if (MOCK) {
    return {
      roomId,
      phase: "DRAWN",
      serverTime: new Date().toISOString(),
      revealAt: new Date(DEMO_REVEAL_AT).toISOString(),
      openedCount: demoOpened ? 3 : 2,
      totalGifts: 4,
    };
  }

  const s = await apiRequest<RoomsStatus>(roomId, "/status");
  return {
    roomId,
    phase: s.room.phase,
    serverTime: s.serverTime,
    revealAt: s.room.revealAt,
    openedCount: s.progress.opened,
    totalGifts: s.members.filter((m) => m.status === "ACTIVE").length,
  };
}

export async function getMyGift(roomId: string): Promise<GiftResult> {
  if (MOCK) {
    return Date.now() < DEMO_REVEAL_AT ? { kind: "locked" } : { kind: "ready", gift: demoGift() };
  }

  try {
    const gift = await apiRequest<RevealGift>(roomId, "/me/gift");
    return { kind: "ready", gift };
  } catch (e) {
    if (e instanceof RevealApiError) {
      if (e.code === "NOT_SEALED") return { kind: "wrapping" };
      if (e.code === "NOT_YET" || e.code === "NOT_DRAWN") return { kind: "locked" };
    }
    throw e;
  }
}

export async function openMyGift(roomId: string): Promise<void> {
  if (MOCK) {
    demoOpened = true;
    return;
  }
  await apiRequest(roomId, "/me/open", "POST");
}

export async function getMySignature(roomId: string): Promise<RevealSignature> {
  if (MOCK) return { senderName: "Rahini 🎅" };
  // No client-side gate here on purpose: the server refuses with 403 until the gift is opened.
  return apiRequest<RevealSignature>(roomId, "/me/signature");
}

// ---------------------------------------------------------------------------
// Which of the three unwrapping steps this browser last reached.
// Purely cosmetic: the server decides what the person may actually see.
// Namespaced by room AND user so two accounts on one laptop never share state.
// ---------------------------------------------------------------------------
const stageKey = (roomId: string) => `coatloop:reveal:${roomId}:${cachedUserId}`;

export function readStage(roomId: string): number {
  try {
    const n = Number(localStorage.getItem(stageKey(roomId)));
    return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 0;
  } catch {
    return 0;
  }
}

export function saveStage(roomId: string, stage: number) {
  try {
    localStorage.setItem(stageKey(roomId), String(Math.max(readStage(roomId), stage)));
  } catch {
    // Private mode: the page still works, it just cannot resume mid-way.
  }
}
