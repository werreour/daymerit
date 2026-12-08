-- Bound token/code housekeeping without scanning active authorization history.
CREATE INDEX oauth_tokens_expiry ON oauth_tokens(expires_at);
CREATE INDEX oauth_codes_expiry ON oauth_codes(expires_at);
