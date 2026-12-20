import type { RevealDeps, ApiResult, OpeningRecord } from "./types";

const clock = (deps: RevealDeps): Date => (deps.now ?? (() => new Date()))();
const getNow = (deps: RevealDeps): string => clock(deps).toISOString();

const error = (
  statusCode: number,
  message: string,
  extra: Record<string, unknown> = {}
): ApiResult => ({
  statusCode,
  body: { message, ...extra }
});

/**
 * Server-side time lock. The browser clock is never consulted: the gift opens
 * only when the SERVER clock has reached the room's revealAt. The first
 * request after that moment also flips the room DRAWN -> REVEALED, which is
 * what makes the matching module reject any later repair.
 *
 * Returns null when unlocked, otherwise the error response to send.
 */
async function requireUnlocked(
  deps: RevealDeps,
  roomId: string
): Promise<ApiResult | null> {
  const meta = await deps.repo.getRoomMeta(roomId);

  if (!meta) return error(404, "Room not found.");
  if (meta.phase === "REVEALED") return null;

  if (meta.phase !== "DRAWN") {
    return error(409, "Names have not been drawn yet.", { code: "NOT_DRAWN" });
  }

  const revealAt = Date.parse(meta.revealAt ?? "");

  if (!Number.isFinite(revealAt) || clock(deps).getTime() < revealAt) {
    return error(409, "Your gift is still wrapped.", {
      code: "NOT_YET",
      unlocksAt: meta.revealAt
    });
  }

  try {
    await deps.repo.markRevealed(roomId);
  } catch {
    // Unlocking must not fail because the phase bookkeeping write failed;
    // the next request retries it. Nothing private is logged.
    console.error("reveal: could not mark room as revealed");
  }

  return null;
}

// GET /rooms/{id}/me/gift
export async function getGift(
  deps: RevealDeps,
  roomId: string,
  recipientId: string
): Promise<ApiResult> {
  const locked = await requireUnlocked(deps, roomId);
  if (locked) return locked;

  const assignment = await deps.repo.getRecipientAssignment(roomId, recipientId);

  if (!assignment) {
    return error(404, "No gift assignment found.", { code: "NO_ASSIGNMENT" });
  }

  const card = await deps.repo.getCard(roomId, assignment.assignmentId);

  if (
    !card ||
    card.status !== "SEALED" ||
    card.recipientId !== recipientId ||
    card.assignmentId !== assignment.assignmentId
  ) {
    // The giver has not sealed yet: the UI shows "Still being wrapped...".
    return error(404, "Your gift is still being wrapped.", { code: "NOT_SEALED" });
  }

  const photoUrl = card.photoKey
    ? await deps.storage.createPresignedGetUrl(card.photoKey, 300)
    : null;

  const audioUrl = card.audioKey
    ? await deps.storage.createPresignedGetUrl(card.audioKey, 300)
    : null;

  // Lets a refreshed page, or a second device, resume after "open envelope".
  const opening = await deps.repo.getOpening(roomId, recipientId);
  const opened = !!opening && opening.assignmentId === assignment.assignmentId;

  return {
    statusCode: 200,
    body: {
      assignmentId: card.assignmentId,
      title: card.title,
      letter: card.letter,
      photoUrl,
      audioUrl,
      sealedAt: card.sealedAt,
      opened,
      openedAt: opened ? opening!.openedAt : null
    }
  };
}

// POST /rooms/{id}/me/open
export async function openGift(
  deps: RevealDeps,
  roomId: string,
  recipientId: string
): Promise<ApiResult> {
  const locked = await requireUnlocked(deps, roomId);
  if (locked) return locked;

  const assignment = await deps.repo.getRecipientAssignment(roomId, recipientId);

  if (!assignment) {
    return error(404, "No gift assignment found.", { code: "NO_ASSIGNMENT" });
  }

  const card = await deps.repo.getCard(roomId, assignment.assignmentId);

  if (!card || card.status !== "SEALED" || card.recipientId !== recipientId) {
    return error(409, "The sealed gift is not available.", { code: "NOT_SEALED" });
  }

  const alreadyOpened = (existing: OpeningRecord): ApiResult =>
    existing.assignmentId !== assignment.assignmentId
      ? error(409, "The gift assignment has changed.")
      : {
          statusCode: 200,
          body: { message: "Gift already opened.", openedAt: existing.openedAt }
        };

  const existing = await deps.repo.getOpening(roomId, recipientId);
  if (existing) return alreadyOpened(existing);

  const record: OpeningRecord = {
    recipientId,
    assignmentId: assignment.assignmentId,
    openedAt: getNow(deps)
  };

  const saved = await deps.repo.putOpeningIfAbsent(roomId, record);

  if (!saved) {
    // Lost a race with another tab/device: the conditional write guarantees
    // exactly one OPEN# record, so report the winner's record as success.
    const winner = await deps.repo.getOpening(roomId, recipientId);
    return winner
      ? alreadyOpened(winner)
      : error(409, "The gift opening could not be recorded.");
  }

  return {
    statusCode: 200,
    body: { message: "Gift opened successfully.", openedAt: record.openedAt }
  };
}

// GET /rooms/{id}/me/signature
export async function getSignature(
  deps: RevealDeps,
  roomId: string,
  recipientId: string
): Promise<ApiResult> {
  const opening = await deps.repo.getOpening(roomId, recipientId);

  if (!opening) {
    return error(403, "Open your gift before revealing the sender.");
  }

  const assignment = await deps.repo.getRecipientAssignment(roomId, recipientId);

  if (!assignment || assignment.assignmentId !== opening.assignmentId) {
    return error(409, "The gift assignment has changed.");
  }

  const sender = await deps.repo.getSenderProfile(roomId, assignment.giverId);

  if (!sender) {
    return error(404, "Sender profile not found.");
  }

  return {
    statusCode: 200,
    body: {
      senderName: sender.displayName,
      openedAt: opening.openedAt
    }
  };
}
