---
title: MCP and OAuth
description: OAuth authorization code + PKCE discovery, consent, rotating refresh tokens, and principal-bound MCP tool execution.
---

Daymerit exposes a remote Model Context Protocol (MCP) endpoint at `POST /mcp` so external AI assistants (such as ChatGPT, Claude, or Grok) can read and edit a user's calendar, scoring guide, and preferences/point target directly. Every MCP request is authenticated with an OAuth bearer access token scoped to that user and never invokes xAI on the server.

A one-off entry uses `create_event` with the agreed total. A neutral entry uses `points: 0` and still counts as an activity. An assistant should consider how often the activity occurs separately from whether to score it, suggest a suitable option and wait for agreement when the score is unclear. Saving an event never creates a scoring rule. Use `update_scoring_guide` only when the owner wants to change future scoring.

## Discovery Metadata

OAuth and MCP clients discover endpoints via well-known GET routes in [src/server/routes.ts](https://github.com/werreour/daymerit/blob/main/src/server/routes.ts) and [src/server/http/oauth.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/oauth.ts):

- `GET /.well-known/oauth-protected-resource` (and `/*`):
  - `resource`: `<origin>/mcp`
  - `authorization_servers`: `[<origin>]`
  - `scopes_supported`: `["calendar:read", "calendar:write"]`
  - `bearer_methods_supported`: `["header"]`
  - `resource_documentation`: `<origin>/connections/mcp`
- `GET /.well-known/oauth-authorization-server` (and `/*`) and `GET /.well-known/openid-configuration` (and `/*`):
  - `issuer`: `<origin>`
  - `authorization_endpoint`: `<origin>/oauth/authorize`
  - `token_endpoint`: `<origin>/oauth/token`
  - `registration_endpoint`: `<origin>/oauth/register`
  - `revocation_endpoint`: `<origin>/oauth/revoke`
  - `response_types_supported`: `["code"]`
  - `grant_types_supported`: `["authorization_code", "refresh_token"]`
  - `code_challenge_methods_supported`: `["S256"]`
  - `token_endpoint_auth_methods_supported`: `["none"]`
  - `scopes_supported`: `["calendar:read", "calendar:write"]`

Unauthenticated requests to `/mcp` return `401` with:

```http
WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"
```

## Public Client Registration (`POST /oauth/register`)

Daymerit supports dynamic registration for **public OAuth clients** (`token_endpoint_auth_method: "none"` only):

- `redirect_uris`: 1 to 10 URIs, each at most 2000 characters, no fragment or userinfo, using `https:` (or `http:` only for `localhost`, `127.0.0.1`, or `[::1]`).
- `client_name`: Optional, trimmed and truncated to 100 characters (defaults to `"AI assistant"`).
- Returns `201` with a generated `client_id` (43-char base64url).

## Authorization Code + PKCE Consent Flow

```text
Assistant                      Daymerit Worker                        Browser UI
   │                                  │                                   │
   ├─ GET /oauth/authorize?client_id&redirect_uri&response_type=code     │
   │    &code_challenge&code_challenge_method=S256&scope&resource&state  │
   │                                  ├─ validateAuthorization()          │
   │                                  └─ 302 Location: /?oauth=<json> ───►│
   │                                                                      ├─ Sign in (if needed)
   │                                                                      ├─ GET /api/oauth/consent
   │                                                                      ├─ User clicks Approve/Deny
   │                                  ◄─ POST /api/oauth/consent ─────────┤
   │                                  ├─ Mint single-use code (300s TTL)  │
   │                                  └─ { redirect: "<redirect_uri>?code=...&state=..." }
   │◄──────────────────────────────────────────────────── Browser redirect┤
   │
   ├─ POST /oauth/token (form-urlencoded: grant_type=authorization_code, code, code_verifier, ...)
   │                                  ├─ Verify PKCE S256 + resource + verified email
   │                                  ├─ Atomically consume code, insert oauth_grants + access/refresh hashes
   │◄─ 200 { access_token: "rat_...", token_type: "Bearer", expires_in: 3600, refresh_token: "rrt_...", scope }
```

Key validation rules in [src/server/use-cases/oauth/validation.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/oauth/validation.ts) and [src/server/http/oauth.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/oauth.ts):

- `response_type` must be `code`, `code_challenge_method` must be `S256`, and `code_challenge` must be a 43-character base64url digest.
- `state` is required (1 to 2000 characters).
- `resource`, if provided, must equal `<origin>/mcp`.
- `scope` defaults to `calendar:read calendar:write` when omitted; only `calendar:read` and `calendar:write` are allowed.
- Consent highlights the validated redirect host and port. Loopback callbacks are labelled as local applications. The app supplies its own display name, which gives no assurance of publisher identity.
- Approving a connection requires browser authentication within 900 seconds. An older valid session opens the [in-place renewal prompt](./auth-and-accounts.md#renewing-a-session) before code issuance. Denial requires no renewal. Access and refresh token lifetimes are independent.
- Users with an unverified email cannot approve consent or exchange tokens (`accountVerifiedForConnections()`).
- Authorization codes expire after **5 minutes** (`AUTH_CODE_SECONDS = 300`) and are consumed atomically inside one D1 batch (`exchangeCodeForTokens` in [src/server/models/oauth.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/oauth.ts)).

## Token Format, Rotation, and Replay Detection

- **Access tokens**: `rat_<43-char-secret>`, valid for **1 hour** (`3600` seconds). Only SHA-256 hashes are stored in `oauth_tokens`.
- **Refresh tokens**: `rrt_<43-char-secret>`, valid for **30 days** (`2,592,000` seconds).
- **Single-use refresh rotation**: Exchanging a refresh token atomically marks the presented refresh token `used = 1` and mints a fresh `(access_token, refresh_token)` pair under the same `grant_id`.
- **Replay protection**: If an already-used refresh token is presented again—or loses a concurrent rotation race—Daymerit immediately **revokes the entire `oauth_grants` row** (`revoked = 1`) and returns `400 invalid_grant` ("Refresh token replay detected.").
- **Immutable grant scope**: Refresh requests cannot widen or narrow the granted scope; changing scopes requires a new consent flow (`invalid_scope`).
- **Revocation**: Clients can call `POST /oauth/revoke` with `application/x-www-form-urlencoded` (`token` and optional `client_id`), and users can inspect or revoke active connections in **Connections → AI connections** (the **Connected apps** section of the signed-in guide `/connections/mcp[/<agent>]`) via `GET /api/oauth/connections` (keyset-paginated) and `DELETE /api/oauth/connections/:id`. Password recovery also revokes all active OAuth grants and unused codes for the account.

## MCP Request Execution (`POST /mcp`)

1. `rateLimitPolicy('mcpPreAuth')` applies IP burst limiting (`RL_BURST_120M`).
2. `mcpOAuth` ([src/server/http/middlewares/oauth.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/middlewares/oauth.ts)) rejects cross-origin `Origin` headers, validates `Authorization: Bearer rat_<43-chars>`, and looks up an unexpired, unrevoked `access` grant bound to `<origin>/mcp` for an existing account without an unverified email.
3. `rateLimitPolicy('mcpUser')` enforces per-account limits (`120/60s` native + D1).
4. [src/server/http/mcp/endpoint.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/mcp/endpoint.ts) parses JSON (up to 150 KB). For `tools/call`, it checks `requiredToolScope(params.name)` before invoking the MCP server; missing scope returns HTTP `403` with JSON-RPC error `-32003` and `WWW-Authenticate: Bearer error="insufficient_scope", scope="...", resource_metadata="..."`.
5. [src/server/http/mcp/server.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/mcp/server.ts) instantiates a fresh `McpServer` (`name: 'Daymerit'`, `version: '2.0.0'`) bound to `new Calendar(env, principal.user_id)`, advertises server `instructions` (including the symmetric existing-or-preferred-language policy for scoring guides and new events, with explicit language or multilingual overrides), and registers only tools permitted by `principal.scope`. Responses use JSON mode (`createMcpHandler` with `responseMode: 'json'`, or `WebStandardStreamableHTTPServerTransport` for legacy clients) and are wrapped with `privateResponse()` (`Cache-Control: no-store`).

Tool discovery and invocation share the permission map in `src/server/http/mcp/tools.ts`. Tool validation and conflict failures retain the application message in an MCP `isError` result. An unexpected service failure returns a generic error. The Worker records only the tool identifier and exception class in Workers Logs. Request bodies, SQL, credentials and account content do not belong in these diagnostics.

For exact tool schemas and return shapes, see the [MCP Tools Reference](../reference/mcp-tools.md).
