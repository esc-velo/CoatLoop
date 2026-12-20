
export interface RevealAssignment {
  assignmentId: string;
  giverId: string;
  recipientId: string;
}

export interface RevealCard {
  assignmentId: string;
  roomId: string;
  giverId: string;
  recipientId: string;
  title: string;
  letter: string;
  photoKey: string | null;
  photoMime: string | null;
  audioKey: string | null;
  audioMime: string | null;
  status: "DRAFT" | "SEALED";
  sealedAt: string | null;
}

export interface OpeningRecord {
  recipientId: string;
  assignmentId: string;
  openedAt: string;
}

export interface RoomMeta {
  phase: string;
  revealAt: string | null;
}

export interface SenderProfile {
  userId: string;
  displayName: string;
}

export interface RevealRepository {
  getRecipientAssignment(
    roomId: string,
    recipientId: string
  ): Promise<RevealAssignment | null>;

  getCard(
    roomId: string,
    assignmentId: string
  ): Promise<RevealCard | null>;

  getOpening(
    roomId: string,
    recipientId: string
  ): Promise<OpeningRecord | null>;

  putOpeningIfAbsent(
    roomId: string,
    record: OpeningRecord
  ): Promise<boolean>;

  /** Room phase plus the reveal moment; null when the room does not exist. */
  getRoomMeta(roomId: string): Promise<RoomMeta | null>;

  /** Idempotently moves DRAWN -> REVEALED (no-op in any other phase). */
  markRevealed(roomId: string): Promise<void>;

  getSenderProfile(
    roomId: string,
    giverId: string
  ): Promise<SenderProfile | null>;
}

export interface RevealStorage {
  createPresignedGetUrl(objectKey: string, expiresInSeconds: number): Promise<string>;
}

export interface RevealDeps {
  repo: RevealRepository;
  storage: RevealStorage;
  now?: () => Date;
}

export interface ApiResult<T = Record<string, unknown>> {
  statusCode: number;
  body: T;
}
