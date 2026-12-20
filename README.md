# CoatLoop — a Secret Santa for memories

Friends in different cities exchange **sealed digital keepsakes** (a photo, a handwritten-style letter, optionally a voice note) instead of — or alongside — physical gifts. Nobody, not even the host, can open a gift before the reveal moment, and the sender's name stays hidden until the recipient has unwrapped it.

> Built for Amazon Winter Hacks. Live demo: https://w9j2u2h9lg--coatloop.amplify.app/

## How it works
1. **Create / join a room** (budget, invite link, reveal time) — Cognito sign-in.
2. **Draw** — constraint-aware matching; nobody sees the full pairing list.
3. **Dropout repair** — if someone leaves after gifts were written, the matching is repaired with the *fewest* changes; sealed gifts of unaffected pairs are never touched and a letter can never reach a new recipient.
4. **Craft & seal** — letter, photo (private S3), autosaved drafts.
5. **Unwrap together** — shared countdown on the **server clock**, animated envelope, 3 steps (photo → letter → flip the card to see who made it).

## Architecture
```mermaid
flowchart TD
    A[React + Vite app] --> B[AWS Amplify Hosting]
    A --> C[Amazon Cognito]
    A -->|JWT| D[API Gateway HTTP API + JWT authorizer]
    D --> E[AWS Lambda]
    E --> F[Rooms]
    E --> G[Matching + dropout repair]
    E --> H[Composer]
    E --> I[Reveal]
    F & G & H & I --> J[(DynamoDB: MemoryExchangeTable)]
    H & I --> K[(Private S3 bucket)]
```

| Layer | AWS service |
|---|---|
| Hosting | Amplify Hosting |
| Auth | Cognito user pool + API Gateway JWT authorizer (identity always comes from the verified token, never from the browser) |
| API / compute | API Gateway (HTTP API) → one Lambda (Node.js) |
| Data | DynamoDB single table (`PK = ROOM#<id>`), transactional writes for draw/repair |
| Media | S3, public access blocked, uploads via presigned PUT, reads via 5-minute presigned GET |

## The reveal engine (server-enforced)
- **Time lock on the server clock.** `GET /me/gift` and `POST /me/open` compare the room's `revealAt` with the Lambda's clock. Changing the device time only changes the countdown display; the API still answers `409 NOT_YET`.
- **First request after `revealAt` flips the room `DRAWN → REVEALED`** (conditional write), which also makes the matching module refuse any later repair.
- **Exactly-once opening.** `OPEN#<recipientId>` is written with `attribute_not_exists`; a second tab or device loses the race and gets the same success response, counted once.
- **Sender identity** is only returned by `GET /me/signature`, and only after an `OPEN#` record exists for the current assignment. The gift endpoint never contains the giver.
- **Old assignments can't leak.** The card is looked up through the recipient's *current* assignment id and double-checked against `recipientId`.
- **Late arrivals and refresh** work: the server reports `opened`, the browser remembers which of the three steps it reached.

## Run locally
```bash
npm ci
npm run dev            # offline demo data; add ?demo=1 to see the reveal flow
npm test               # backend + frontend unit tests
npm run build:lambda   # bundles backend/src/shared/lambdaEntry.ts → lambda-dist/index.mjs
```

### Environment (Amplify → App settings → Environment variables)
| Variable | Meaning |
|---|---|
| `VITE_API_BASE_URL` | API Gateway invoke URL (no trailing slash) |
| `VITE_USE_MOCK` | `false` for the live backend |
| `VITE_COGNITO_CLIENT_ID` | Cognito app client id (no secret, `ALLOW_USER_PASSWORD_AUTH` on) |
| `VITE_COGNITO_REGION` | defaults to `ap-south-1` |

Lambda environment: `TABLE_NAME`, `MEDIA_BUCKET_NAME`.

## Privacy rules we enforce
No endpoint returns the full list of pairings; no names, wishlists, letters or photo URLs are logged; media is never public.
