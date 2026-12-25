# JWT Authentication

Header, payload and signature, base64url encoded. The server verifies the signature, so it needs no session store, but it also can't easily revoke a token.

Short-lived access token plus a refresh token in an HttpOnly cookie. Never accept `alg: none`.
