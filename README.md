<div align="center">

# ❄️ santa.exe

**A Secret Santa memory exchange for friends spending winter apart.**

[Live demo](https://w9j2u2h9lg--coatloop.amplify.app/) · [Architecture](#architecture) · [Technical details](#technical-details) · [Usability guidelines](#usability-guidelines)

</div>

## The problem

Winter of ’26 is here. The last exam is over, the hostel corridors are quiet, and the friends who spent every evening together are back in six different cities.

Someone drops *“Secret Santa this year?”* into the group chat. By midnight, everyone has a name, a budget and a delivery address. By Christmas, half the gifts have arrived early and someone’s already guessed their Santa from the shipping label.

Then a message pops up. *“Wait, did you open mine already?”*

That was the part everyone wanted to be there for.

## The idea

This year, a blue travel mug arrives at your door a few days before Christmas. It’s the one you put on your wishlist.

On Christmas evening, everyone joins the same room in **santa.exe**. The countdown ends. You open a card and find a blurry photo of two paper cups on a bus stop bench.

> Remember when we missed the last bus out of campus? You said you’d stay until my cab came. I found out later you’d cancelled yours.
>
> This time, the chai might actually stay warm.

You flip the card. There’s your Santa.

That’s the exchange. The wishlist helps you choose a physical gift. A letter and an optional photo give you a way to tell the person why you remember that day, and a shared reveal gives everyone a chance to be there when they read it.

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

## Technical details

The React frontend and the shared Node.js Lambda use TypeScript. Vite builds the web app, Tailwind CSS provides the styling, and Vitest runs the frontend and backend tests.

### Authentication, rooms and wishlists

- **Authentication:** Users sign up and sign in with Amazon Cognito. API Gateway verifies their JWT before allowing access to protected routes.
- **Rooms:** A host can create a room and share an invitation link. Participants can join and view the lobby.
- **Wishlists:** Everyone, including the host, can submit a wishlist before the draw. The lobby shows whether each person is ready without exposing their wishlist. Wishlist updates are allowed only in the lobby and atomically update the room version.

### Room lifecycle

| State | Available actions | Rule enforced by the backend |
|---|---|---|
| `LOBBY` | Join, edit a wishlist, check readiness and start the draw | Every active participant, including the host, needs at least one non-blank wishlist item. |
| `DRAWN` | View a match, prepare a gift, seal it or handle a dropout | Wishlists are locked. Each giver can retrieve their own assignment and their recipient’s wishlist. |
| `REVEALED` | Open a gift and discover the sender | The reveal uses server time. The matching service rejects further repairs. |

### Matching and dropout repair

- **Private draw.** Each participant gives once and receives once. Nobody draws themselves. The lobby exposes readiness flags, and the draw endpoint returns no public pairing list.
- **Concurrent updates.** Wishlist edits increment the room version. The draw uses a conditional DynamoDB transaction so a stale view of the lobby cannot overwrite newer changes.
- **Minimum-change repair.** If a participant leaves, the repair algorithm assigns a cost of zero to keeping an existing pair and one to changing it. Memoized bitmask dynamic programming finds a valid assignment with the fewest changes among the remaining participants.
- **Sealed gifts.** If a repair requires consent, the host must resolve that step before proceeding. A card written for one recipient never transfers to another.

### Gift composer and media uploads

- **Composer experience.** Each giver writes a short title (up to 60 characters) and a letter (up to 2,000 characters) with five optional writing prompts, a collapsible recipient wishlist hint, a handwritten/classic style toggle, and a live preview that keeps the sender’s signature hidden.
- **Assignment-bound drafts.** Drafts autosave roughly one second after typing stops under `PK = ROOM#<id>`, `SK = CARD#<assignmentId>`. Text state is kept separate from upload state so a failed photo upload never clears the letter. Saving, uploading, or sealing against an obsolete `assignmentId` or an already-sealed card returns `409`.
- **Private S3 uploads.** Photos (JPEG, PNG, or WebP up to 5 MB) are validated on both client and server and uploaded directly to the private, encrypted S3 bucket via 5-minute presigned `PUT` URLs under immutable random keys (`rooms/{roomId}/{assignmentId}/{uuid}.{ext}`). The upload route also supports optional audio validation up to 2 MB.
- **Verified sealing.** Before sealing, Lambda checks S3 with `HeadObject` to confirm the uploaded photo exists and meets type and size limits, then transitions the card to `SEALED` with a conditional DynamoDB update on `status` and `version`. Sealed cards are read-only, while late sealing after `revealAt` stays allowed for unfinished gifts.

### Gift storage and reveal

Drafts autosave against the active assignment. Photos upload directly to private S3 storage through presigned URLs. The reveal service checks both the current assignment and recipient before returning a card.

Lambda compares the room’s `revealAt` timestamp with its own clock. Early requests return `409 NOT_YET`. The first qualifying request after the deadline conditionally moves the room to `REVEALED`.

Opening a gift creates an `OPEN#<recipientId>` record with a conditional write. Two tabs opening the same gift count as one opening. The signature endpoint checks that record against the current assignment before returning the sender’s identity.

### HTTP API

The live client sends a Cognito JWT with each request. Room-specific paths below use `{id}` for the room ID.

| Module | Method and path | Purpose |
|---|---|---|
| Rooms | `POST /rooms` · `POST /join` | Create a room or accept an invitation |
| Rooms | `GET /rooms/{id}/status` · `PUT /rooms/{id}/me/wishlist` | Read room progress or update your wishlist |
| Matching | `POST /rooms/{id}/draw` · `GET /rooms/{id}/me/draw` | Start the draw or retrieve your match |
| Matching | `POST /rooms/{id}/repair` | Handle a post-draw departure |
| Composer | `GET /rooms/{id}/me/draft` · `PUT /rooms/{id}/me/draft` | Load or save a draft |
| Composer | `POST /rooms/{id}/me/upload` · `POST /rooms/{id}/me/seal` | Request a photo upload or seal a gift |
| Reveal | `GET /rooms/{id}/me/gift` · `POST /rooms/{id}/me/open` | Retrieve a gift or record its opening |
| Reveal | `GET /rooms/{id}/me/signature` | Retrieve the sender after opening |

## Usability guidelines

### Host an exchange

1. Sign in, create a room and set the invitation expiry, gift budget and reveal time. A budget of ₹0 allows a digital-only exchange.
2. Share the invitation link privately. Add your own wishlist and check the lobby’s readiness count.
3. Start the draw once everyone has joined and submitted a wishlist. Confirm the participant list first, since the draw locks wishlist editing.
4. If someone leaves after the draw, preview the repair before applying it. Review any consent request with the affected giver.

### Take part

1. Follow the invite link, sign in or register, and verify your email if prompted.
2. Add at least one wishlist item within the room budget. You can edit it until the draw.
3. Open **My Match** to see your recipient and their wishlist. Arrange any physical delivery separately.
4. Open **Gift Composer**, add a title and letter, and optionally attach a photo. Preview the card before sealing it.
5. Open **Christmas Reveal** at the scheduled time. Read the card and flip it to see the sender. You can also open it later.

### Run locally

Use Node.js 22 and npm. From the repository root, run the following commands.

```bash
npm ci
npm run dev
```

**Local preview.** With no API URL configured and mock mode enabled, open the URL printed by Vite. Append `?preview=matching` for the draw or `?demo=1` for the reveal. These previews use sample data.

**Live AWS mode.** Copy [frontend.env.example](./frontend.env.example) to `.env.local` in the repository root. Set the values below, restart Vite and open the root URL without preview parameters. Use the same variables for the Amplify frontend build.

| Variable | Value |
|---|---|
| `VITE_USE_MOCK` | `false` |
| `VITE_API_BASE_URL` | API Gateway invoke URL, including the stage when applicable |
| `VITE_COGNITO_USER_POOL_ID` | Cognito user pool ID, such as `ap-south-1_XXXXXXXXX` |
| `VITE_COGNITO_CLIENT_ID` | Public app client ID belonging to that pool |

Keep `.env.local` out of version control. Vite exposes `VITE_*` values to the browser, so never put AWS credentials or client secrets there. Configure `TABLE_NAME` and `MEDIA_BUCKET_NAME` on Lambda.

### Test and build

| Command | Result |
|---|---|
| `npm test` | Runs the frontend and backend Vitest suites |
| `npm run build` | Type-checks the project and builds the frontend into `dist/` |
| `npm run build:lambda` | Bundles the shared Lambda entry point into `lambda-dist/index.mjs` |

**Live integration check.** Use separate browser profiles for a host and participants in a test room. Leave one wishlist empty and verify that the draw is blocked. Complete it, draw names and refresh each session to check assignment persistence. Seal a card, confirm that it stays locked before the deadline, then open it and verify the signature. Test dropout repair in a separate room.
