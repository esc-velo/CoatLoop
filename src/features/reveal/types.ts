export type RevealStage = "ENVELOPE" | "LETTER" | "SIGNATURE";

export interface RevealGift {
  assignmentId: string;
  title: string;
  letter: string;
  photoUrl: string | null;
  audioUrl: string | null;
  /** True when the server already has an OPEN# record for this recipient. */
  opened: boolean;
}

/** Result of asking the server for the caller's gift. */
export type GiftResult =
  | { kind: "ready"; gift: RevealGift }
  | { kind: "wrapping" } // unlocked, but the Secret Santa has not sealed yet
  | { kind: "locked" }; // the server clock has not reached revealAt

export interface RevealStatus {
  roomId: string;
  phase: "LOBBY" | "DRAWN" | "REVEALED";
  serverTime: string;
  revealAt: string;
  openedCount: number;
  totalGifts: number;
}

export interface RevealSignature {
  senderName: string;
}
