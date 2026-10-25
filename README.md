# OueChat Microservice

OueChat is a standalone TypeScript chatroom microservice for ride-based
applications. It owns chat messages and Socket.IO connections. It does not
own ride, booking, user, or membership data and never connects to the ride
application's MongoDB database.

The ride backend remains the source of truth for access. OueChat asks the
ride backend to validate membership before a user can join a ride room, load
messages, or send a message.

## Chat integration flow

The chat UI may be part of a consuming app's frontend, while OueChat runs as
a separate chat microservice. The integration works in this order:

```text
1. Frontend → Ride backend
   POST /api/chat/session
   Authorization: Bearer <ride-app-token>

2. Ride backend
   - Verifies the logged-in user
   - Creates a short-lived user-scoped chatToken

3. Frontend → OueChat
   - Opens a Socket.IO connection using chatToken

4. OueChat
   - Verifies the chatToken signature using CHAT_TOKEN_SECRET
   - Checks token expiry, audience, scope, and user ID

5. Ride backend
   - Validates the current membership, ride status, and blacklist status for
     the requested ride
   - Returns allowed: true or allowed: false

6. OueChat
   - Revalidates membership before joining, loading, and sending
   - Allows one socket to join every ride room for which membership is allowed
```

The frontend must never call the internal membership endpoint directly. It
only requests a chat session from the ride backend and uses the returned
chatToken to connect to OueChat.

## Architecture

```text
Consuming app frontend
        |
        | 1. Request a chat session from its trusted backend
        v
Ride backend / membership authority
        |
        | 2. Return a short-lived chat token
        v
OueChat backend  <---->  OueChat MongoDB
        |
        | 3. Validate membership before chat actions
        v
Ride backend internal membership endpoint
```

The current OueChat backend is a single independently deployable service:

```text
OueChat/
├── src/app.ts                         Express application
├── src/server.ts                      HTTP and Socket.IO startup
├── src/config/
│   ├── db.ts                          MongoDB connection
│   └── env.ts                         Validated environment configuration
├── src/middleware/socketAuth.ts       Socket authentication and identity parsing
├── src/models/message.model.ts        Message schema
├── src/services/
│   ├── chat.service.ts                Message and access operations
│   └── rideBackend.service.ts         Ride membership API client
├── src/sockets/
│   ├── chat.socket.ts                 Socket.IO registration and composition
│   └── chat.handlers.ts               Chat event handlers
└── src/types/chat.types.ts            Shared chat payload types
```

## Requirements

- Node.js `20.19.0` or newer
- npm
- MongoDB for OueChat messages
- A trusted ride backend that implements the membership contract below

The service uses Express, TypeScript, Mongoose, Socket.IO, and Node's built-in
`fetch`. It does not require Redis.

## Configuration

Create a local `.env` file from the configuration example below. Do not
commit this file because it contains secrets:

```powershell
npm install
New-Item .env -ItemType File
```

Set these values in `.env`:

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | HTTP and Socket.IO port. Defaults to `4000`. |
| `FRONTEND_URL` | Yes | Exact browser origin allowed to call OueChat. Example: `http://localhost:5173`. |
| `CHAT_MONGODB_URI` | Yes | MongoDB connection string for chat messages. |
| `RIDE_BACKEND_URL` | Yes | Base URL of the ride backend, without the `/api/chat` path. Example: `http://localhost:5000`. |
| `CHAT_TOKEN_SECRET` | Yes | Must match the secret used by the trusted backend to sign chat tokens. |
| `CHAT_SERVICE_SECRET` | Yes | Must match the secret accepted by the ride backend's internal membership endpoint. |
| `CHAT_MEMBERSHIP_RECHECK_INTERVAL_MS` | No | How often an active socket revalidates membership. Defaults to `15000`. |

Example:

```env
PORT=4000
FRONTEND_URL=http://localhost:5173
CHAT_MONGODB_URI=mongodb://127.0.0.1:27017/ouechat
RIDE_BACKEND_URL=http://localhost:5000
CHAT_TOKEN_SECRET=replace-with-a-long-random-secret
CHAT_SERVICE_SECRET=replace-with-a-different-long-random-secret
```

Security requirements:

- Never commit `.env` or expose either secret to a browser.
- `CHAT_TOKEN_SECRET` must be identical in OueChat and the trusted backend
  that issues chat tokens.
- `CHAT_SERVICE_SECRET` must be identical in OueChat and the ride backend.
- Keep the MongoDB instance private; only OueChat should access its chat DB.
- `FRONTEND_URL` is a CORS setting, not an authorization mechanism. Every
  chat action is authorized server-side.

## Run the service

Development mode:

```powershell
npm run dev
```

Production build and start:

```powershell
npm run build
npm start
```

## Run with Docker

Docker is a supported deployment format for the service. The repository
contains a multi-stage `Dockerfile` and a `compose.yaml` definition for the
OueChat container.

Prerequisites:

- Docker Desktop or Docker Engine with Docker Compose
- A `.env` file containing the configuration described above
- A MongoDB instance reachable from the container

Build and start OueChat:

```powershell
docker compose up --build -d
```

The Compose configuration publishes the configured `PORT` and passes the
values from `.env` into the container. It starts OueChat only; it does not
create a MongoDB container, so `CHAT_MONGODB_URI` must point to an existing
database that the container can reach.

View service logs:

```powershell
docker compose logs -f ouechat
```

Check the containerized service:

```powershell
Invoke-RestMethod http://localhost:4000/health
```

Stop the service:

```powershell
docker compose down
```

Health check:

```http
GET /health
```

Example:

```powershell
Invoke-RestMethod http://localhost:4000/health
```

Response:

```json
{
  "service": "ouechat",
  "status": "ok"
}
```

## Ride backend contract

OueChat does not authenticate users against the ride database directly. A
trusted backend must provide these two endpoints.

### 1. Create a chat session

The consuming application's authenticated frontend calls its ride backend:

```http
POST /api/chat/session
Authorization: Bearer <ride-app-access-token>
```

The ride backend must authenticate the current user and issue a short-lived,
user-scoped token. It must not expose `CHAT_TOKEN_SECRET` to the browser. The
ride backend and OueChat must use the same `CHAT_TOKEN_SECRET`.

Successful response:

```json
{
  "chatToken": "<short-lived-jwt>",
  "expiresAt": "2026-01-01T12:05:00.000Z"
}
```

The current VITravels backend should use a short lifetime such as five
minutes. If the existing endpoint
`POST /api/chat/rides/:rideId/session` is still required for compatibility, it
may continue checking that ride during session creation, but its token must
still be user-scoped and must not contain a ride ID or role.

### 2. Validate membership internally

OueChat calls this endpoint before joining a room, loading messages, and
sending a message:

```http
POST /api/chat/membership/validate
Content-Type: application/json
x-chat-service-secret: <CHAT_SERVICE_SECRET>
```

Request body:

```json
{
  "rideId": "665abc123456789012345678",
  "userId": "665def123456789012345678"
}
```

Allowed response:

```json
{
  "allowed": true,
  "role": "passenger",
  "rideStatus": "active",
  "bookingStatus": "confirmed"
}
```

The response must include `allowed: true` for OueChat to continue. The
endpoint must reject incorrect or missing service credentials. OueChat treats
ride backend `403` and `404` responses as denied membership.

`RIDE_BACKEND_URL` is combined with the fixed path
`/api/chat/membership/validate`, so configure it as a base URL without a
trailing API path.

## Chat token contract

The token is sent only from a trusted backend to the browser and then to
OueChat through the Socket.IO handshake. OueChat verifies:

```json
{
  "sub": "<userId>",
  "name": "<sender display name>",
  "aud": "ouechat",
  "scope": "chat",
  "iat": "<issued timestamp>",
  "exp": "<expiry timestamp>"
}
```

The signing secret is `CHAT_TOKEN_SECRET`. The browser must not mint or edit
this token. The `name` claim is the trusted sender display name used in chat
messages. The token does not authorize any particular ride; OueChat validates
the user's membership separately for each requested ride and operation.

OueChat rejects an invalid or expired token during the handshake. It also
disconnects a connected socket when the token expires, so an expired socket
cannot continue sending chat operations or receiving room broadcasts. The
frontend must request a new token and reconnect when this happens.

## Socket.IO client integration

Install the matching Socket.IO client major version in the consuming
frontend:

```powershell
npm install socket.io-client
```

Connect with the session token returned by the ride backend:

```ts
import { io } from "socket.io-client";

const socket = io("http://localhost:4000", {
  auth: {
    chatToken
  }
});
```

Join the ride room:

```ts
socket.emit("join_ride", { rideId });
socket.on("joined_ride", ({ rideId, roomId }) => {
  console.log(`Joined ${roomId}`);
});
```

The same socket may join multiple rides. To stop receiving live messages for
one ride, leave only that room:

```ts
socket.emit("leave_ride", { rideId });
socket.on("left_ride", ({ rideId }) => {
  console.log(`Left ${rideId}`);
});
```

Load recent messages:

```ts
socket.emit("get_messages", { rideId });
socket.on("messages", ({ rideId, messages }) => {
  console.log(rideId, messages);
});
```

Send a message:

```ts
socket.emit("send_message", {
  rideId,
  text: "Hello"
});
```

Listen for new messages and errors:

```ts
socket.on("new_message", (message) => {
  console.log(message);
});

socket.on("chat_error", ({ message }) => {
  console.error(message);
});

socket.on("chat_access_revoked", ({ rideId, message }) => {
  console.warn(`Chat access revoked for ${rideId}: ${message}`);
});
```

### Frontend developer summary

- The frontend connects with the `chatToken` returned by the ride backend.
- The chat token must contain a trusted `name` claim. The frontend must not
  create or modify this token.
- Join a ride before loading or sending messages:
  `socket.emit("join_ride", { rideId })`.
- Load history with `socket.emit("get_messages", { rideId })` and listen for
  `messages`, which returns `{ rideId, messages }`.
- Send with `socket.emit("send_message", { rideId, text })`. There is no direct
  acknowledgement; listen for `new_message`.
- Each `new_message` item contains `id`, `rideId`, `senderId`, `senderName`,
  `text`, and `createdAt`. Use `senderName` to display the author.
- Listen for `chat_error` for validation or server errors and
  `chat_access_revoked` when the user loses access to a ride.

### Events

| Direction | Event | Payload or result |
| --- | --- | --- |
| Client to server | `join_ride` | `{ rideId }` |
| Server to client | `joined_ride` | `{ rideId, roomId }` |
| Client to server | `leave_ride` | `{ rideId }` |
| Server to client | `left_ride` | `{ rideId }` |
| Client to server | `get_messages` | `{ rideId }` |
| Server to client | `messages` | `{ rideId, messages }` |
| Client to server | `send_message` | `{ rideId, text }` |
| Server to room | `new_message` | `{ id, rideId, senderId, senderName, text, createdAt }` |
| Server to client | `chat_error` | `{ message }` |
| Server to client | `chat_access_revoked` | `{ rideId, message }` |

Current limits:

- Messages are trimmed and limited to 1,000 characters.
- `get_messages` returns at most the latest 100 messages, ordered oldest to
  newest.
- A user must join the requested room before loading or sending messages.
- Membership is revalidated for the requested ride before every join, read,
  and send operation.
- After joining, membership is revalidated periodically for every joined ride.
  If access to one ride is revoked, OueChat emits `chat_access_revoked` and
  removes the socket from that ride only.
- Separate devices use separate Socket.IO connections. All sockets that are
  members of the same room receive that room's new messages.

The room name is derived by the server as `ride:<rideId>`. Clients should use
the `roomId` returned by `joined_ride` for display only and must not attempt to
choose arbitrary room names.

## Deployment

Deploy `server` as its own service with its own process, environment, and
MongoDB database:

```text
Ride backend:  https://api.example.com
OueChat:       https://chat-api.example.com
Chat frontend: https://chat.example.com
```

Production configuration should use:

```env
PORT=4000
FRONTEND_URL=https://chat.example.com
CHAT_MONGODB_URI=<private-production-chat-mongodb-uri>
RIDE_BACKEND_URL=https://api.example.com
CHAT_TOKEN_SECRET=<production-secret>
CHAT_SERVICE_SECRET=<production-service-secret>
```

The reverse proxy must forward both normal HTTP requests and WebSocket
upgrade requests to the same OueChat service. The chat frontend origin must
match `FRONTEND_URL` exactly.

The current implementation stores messages in MongoDB but keeps Socket.IO
room state in the running process. Run it as a single instance unless a future
Socket.IO adapter and a deliberate multi-instance strategy are added.

## Integration checklist

Before connecting a new application, confirm:

1. The application has a trusted backend that can verify its own user and ride
   membership.
2. That backend issues short-lived user-scoped tokens containing `sub`,
   `aud: ouechat`, `scope: chat`, `iat`, and `exp`, signed with the OueChat
   `CHAT_TOKEN_SECRET`.
3. OueChat can reach the backend's membership endpoint using
   `CHAT_SERVICE_SECRET`.
4. The chat frontend origin is configured in `FRONTEND_URL`.
5. The frontend requests one chat session per socket instead of placing a
   token in a URL or storing it permanently.
6. The frontend handles multiple joined rides, `left_ride`, `chat_error`,
   disconnects, and token expiry by requesting a new token and reconnecting.

If another application uses a different user or ride system, it must expose a
membership endpoint with the same behavior or add a trusted adapter. OueChat
must never be given direct access to that application's database.

## Troubleshooting

- Startup fails with `CHAT_MONGODB_URI is required`: add the variable to
  `.env`.
- Socket authentication fails: confirm `CHAT_TOKEN_SECRET`, token audience
  `ouechat`, token expiry, and required claims.
- Joining or sending fails with a membership error: verify
  `RIDE_BACKEND_URL`, `CHAT_SERVICE_SECRET`, the endpoint path, ride status,
  and the user's active membership.
- Browser CORS errors: set `FRONTEND_URL` to the exact scheme, host, and port
  used by the chat frontend.
- Messages do not reach clients after horizontal scaling: the current service
  is single-instance and has no cross-instance Socket.IO adapter.
