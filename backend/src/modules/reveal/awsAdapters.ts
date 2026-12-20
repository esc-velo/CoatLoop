
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

import { createS3MediaStorage } from '../composer/awsAdapters';

import type {
  RevealRepository,
  RevealStorage,
  RevealAssignment,
  RevealCard,
  OpeningRecord,
  RoomMeta,
  SenderProfile,
} from './types';

export function createDynamoRevealRepository(options: {
  tableName: string;
  region?: string;
  client?: DynamoDBDocumentClient;
}): RevealRepository {
  const region =
    options.region ?? process.env.AWS_REGION ?? 'ap-south-1';

  const client =
    options.client ??
    DynamoDBDocumentClient.from(
      new DynamoDBClient({ region })
    );

  const tableName = options.tableName;

  const key = (roomId: string, sortKey: string) => ({
    PK: `ROOM#${roomId}`,
    SK: sortKey,
  });

  async function getItem(
    roomId: string,
    sortKey: string
  ): Promise<Record<string, any> | null> {
    const result = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: key(roomId, sortKey),
        ConsistentRead: true,
      })
    );

    return (result.Item as Record<string, any>) ?? null;
  }

  return {
    async getRecipientAssignment(
      roomId: string,
      recipientId: string
    ): Promise<RevealAssignment | null> {
      const item = await getItem(
        roomId,
        `ASSIGN#RECIPIENT#${recipientId}`
      );

      if (
        !item ||
        item.roomId !== roomId ||
        item.recipientId !== recipientId ||
        !item.assignmentId ||
        !item.giverId
      ) {
        return null;
      }

      return {
        assignmentId: item.assignmentId,
        giverId: item.giverId,
        recipientId: item.recipientId,
      };
    },

    async getCard(
      roomId: string,
      assignmentId: string
    ): Promise<RevealCard | null> {
      const item = await getItem(
        roomId,
        `CARD#${assignmentId}`
      );

      if (
        !item ||
        item.roomId !== roomId ||
        item.assignmentId !== assignmentId ||
        (item.status !== 'DRAFT' && item.status !== 'SEALED')
      ) {
        return null;
      }

      return {
        assignmentId: item.assignmentId,
        roomId: item.roomId,
        giverId: item.giverId,
        recipientId: item.recipientId,
        title: item.title ?? '',
        letter: item.letter ?? '',
        photoKey: item.photoKey ?? null,
        photoMime: item.photoMime ?? null,
        audioKey: item.audioKey ?? null,
        audioMime: item.audioMime ?? null,
        status: item.status,
        sealedAt: item.sealedAt ?? null,
      };
    },

    async getOpening(
      roomId: string,
      recipientId: string
    ): Promise<OpeningRecord | null> {
      const item = await getItem(
        roomId,
        `OPEN#${recipientId}`
      );

      if (
        !item ||
        item.recipientId !== recipientId ||
        !item.assignmentId ||
        !item.openedAt
      ) {
        return null;
      }

      return {
        recipientId: item.recipientId,
        assignmentId: item.assignmentId,
        openedAt: item.openedAt,
      };
    },

    async putOpeningIfAbsent(
      roomId: string,
      record: OpeningRecord
    ): Promise<boolean> {
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              ...key(roomId, `OPEN#${record.recipientId}`),
              ...record,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          })
        );

        return true;
      } catch (err) {
        if (
          err instanceof Error &&
          err.name === 'ConditionalCheckFailedException'
        ) {
          return false;
        }

        throw err;
      }
    },

    async getRoomMeta(roomId: string): Promise<RoomMeta | null> {
      const item = await getItem(roomId, 'META');
      if (!item) return null;
      return {
        phase: item.phase ?? 'UNKNOWN',
        revealAt: typeof item.revealAt === 'string' ? item.revealAt : null,
      };
    },

    async markRevealed(roomId: string): Promise<void> {
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: key(roomId, 'META'),
            // Bump `version` like every other META writer so optimistic
            // locking in rooms/matching sees the change.
            UpdateExpression: 'SET #phase = :revealed, #v = #v + :one',
            ConditionExpression: '#phase = :drawn',
            ExpressionAttributeNames: { '#phase': 'phase', '#v': 'version' },
            ExpressionAttributeValues: {
              ':revealed': 'REVEALED',
              ':drawn': 'DRAWN',
              ':one': 1,
            },
          })
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return;
        throw err;
      }
    },

    async getSenderProfile(
      roomId: string,
      giverId: string
    ): Promise<SenderProfile | null> {
      const item = await getItem(
        roomId,
        `MEMBER#${giverId}`
      );

      if (!item || !item.displayName) {
        return null;
      }

      return {
        userId: giverId,
        displayName: item.displayName,
      };
    },
  };
}

export function createRevealStorage(options: {
  bucketName: string;
  region?: string;
}): RevealStorage {
  const storage = createS3MediaStorage(options);
  const createGetUrl = storage.createPresignedGetUrl;

  if (!createGetUrl) {
    throw new Error(
      'S3 presigned GET URL support is unavailable.'
    );
  }

  return {
    createPresignedGetUrl: (
      objectKey: string,
      expiresInSeconds: number
    ) => createGetUrl.call(
      storage,
      objectKey,
      expiresInSeconds
    ),
  };
}
