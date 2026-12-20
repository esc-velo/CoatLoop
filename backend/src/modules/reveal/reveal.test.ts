
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getGift, openGift, getSignature } from "./handlers";
import type { RevealDeps, RevealCard } from "./types";

describe("Reveal handlers", () => {
  let deps: RevealDeps;

  const card: RevealCard = {
    assignmentId: "assignment-1",
    roomId: "room-1",
    giverId: "giver-1",
    recipientId: "recipient-1",
    title: "A little surprise",
    letter: "Happy holidays!",
    photoKey: null,
    photoMime: null,
    audioKey: null,
    audioMime: null,
    status: "SEALED",
    sealedAt: "2026-12-20T00:00:00.000Z"
  };

  beforeEach(() => {
    deps = {
      repo: {
        getRecipientAssignment: vi.fn().mockResolvedValue({
          assignmentId: "assignment-1",
          giverId: "giver-1",
          recipientId: "recipient-1"
        }),
        getCard: vi.fn().mockResolvedValue(card),
        getOpening: vi.fn().mockResolvedValue(null),
        putOpeningIfAbsent: vi.fn().mockResolvedValue(true),
        getRoomMeta: vi.fn().mockResolvedValue({
          phase: "REVEALED",
          revealAt: "2026-12-19T00:00:00.000Z"
        }),
        markRevealed: vi.fn().mockResolvedValue(undefined),
        getSenderProfile: vi.fn().mockResolvedValue({
          userId: "giver-1",
          displayName: "Alex"
        })
      },
      storage: {
        createPresignedGetUrl: vi.fn()
      },
      now: () => new Date("2026-12-20T00:00:00.000Z")
    };
  });

  it("returns gift without revealing sender identity", async () => {
    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(result.body).not.toHaveProperty("giverId");
    expect(result.body).not.toHaveProperty("senderName");
  });

  it("blocks gift access before reveal", async () => {
    vi.mocked(deps.repo.getRoomMeta).mockResolvedValue({
      phase: "DRAWN",
      revealAt: "2026-12-25T00:00:00.000Z"
    });

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(409);
    expect(result.body).toHaveProperty("code", "NOT_YET");
    expect(deps.repo.markRevealed).not.toHaveBeenCalled();
  });

  it("unlocks from the SERVER clock and flips the room to REVEALED", async () => {
    vi.mocked(deps.repo.getRoomMeta).mockResolvedValue({
      phase: "DRAWN",
      revealAt: "2026-12-19T23:00:00.000Z"
    });

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(deps.repo.markRevealed).toHaveBeenCalledWith("room-1");
  });

  it("still unlocks if the REVEALED bookkeeping write fails", async () => {
    vi.mocked(deps.repo.getRoomMeta).mockResolvedValue({
      phase: "DRAWN",
      revealAt: "2026-12-19T23:00:00.000Z"
    });
    vi.mocked(deps.repo.markRevealed).mockRejectedValue(new Error("denied"));

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
  });

  it("refuses everything before the draw", async () => {
    vi.mocked(deps.repo.getRoomMeta).mockResolvedValue({
      phase: "LOBBY",
      revealAt: "2026-12-19T00:00:00.000Z"
    });

    expect((await getGift(deps, "room-1", "recipient-1")).statusCode).toBe(409);
    expect((await openGift(deps, "room-1", "recipient-1")).statusCode).toBe(409);
  });

  it("will not open a gift before reveal time", async () => {
    vi.mocked(deps.repo.getRoomMeta).mockResolvedValue({
      phase: "DRAWN",
      revealAt: "2026-12-25T00:00:00.000Z"
    });

    const result = await openGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(409);
    expect(deps.repo.putOpeningIfAbsent).not.toHaveBeenCalled();
  });

  it("reports 'still being wrapped' when the giver has not sealed", async () => {
    vi.mocked(deps.repo.getCard).mockResolvedValue({ ...card, status: "DRAFT" });

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(404);
    expect(result.body).toHaveProperty("code", "NOT_SEALED");
  });

  it("never serves a card from an old assignment to its new recipient", async () => {
    vi.mocked(deps.repo.getCard).mockResolvedValue({
      ...card,
      recipientId: "someone-else"
    });

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(404);
    expect(JSON.stringify(result.body)).not.toContain("Happy holidays");
  });

  it("tells a refreshed page whether the envelope was already opened", async () => {
    vi.mocked(deps.repo.getOpening).mockResolvedValue({
      recipientId: "recipient-1",
      assignmentId: "assignment-1",
      openedAt: "2026-12-19T23:30:00.000Z"
    });

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.body).toHaveProperty("opened", true);
  });

  it("treats a lost open race (two tabs) as success, counted once", async () => {
    vi.mocked(deps.repo.getOpening)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        recipientId: "recipient-1",
        assignmentId: "assignment-1",
        openedAt: "2026-12-19T23:30:00.000Z"
      });
    vi.mocked(deps.repo.putOpeningIfAbsent).mockResolvedValue(false);

    const result = await openGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(result.body).toHaveProperty("openedAt", "2026-12-19T23:30:00.000Z");
  });

  it("records gift opening", async () => {
    const result = await openGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(deps.repo.putOpeningIfAbsent).toHaveBeenCalledOnce();
  });

  it("does not reveal sender before opening", async () => {
    const result = await getSignature(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(403);
  });

  it("reveals sender after opening", async () => {
    vi.mocked(deps.repo.getOpening).mockResolvedValue({
      recipientId: "recipient-1",
      assignmentId: "assignment-1",
      openedAt: "2026-12-20T00:00:00.000Z"
    });

    const result = await getSignature(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(result.body).toHaveProperty("senderName", "Alex");
  });
});