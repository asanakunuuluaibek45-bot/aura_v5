-- One-time sign-in / link requests confirmed through the bot:
-- the site creates a request, the user opens t.me/<bot>?start=<token>, presses
-- Start and then "Подтвердить", and the page that created the request finishes
-- the sign-in. Only the SHA-256 of the token is stored. The table is touched only
-- by the server (service role); no policies, so clients cannot read or write it.

CREATE TABLE IF NOT EXISTS public.telegram_login_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  -- SHA-256 of an HttpOnly cookie set on the browser that started the request:
  -- only that browser can complete it, even if the t.me link leaks.
  browser_nonce_hash text NOT NULL,
  -- Shown on the site and in the bot message, so the user can see they match.
  confirm_code text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('login', 'link')),
  -- For 'link': the signed-in user who asked to link Telegram.
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  telegram_id bigint,
  telegram_username text,
  telegram_first_name text,
  telegram_last_name text,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (purpose = 'login' OR user_id IS NOT NULL)
);

-- Databases that ran an earlier draft of this migration lack these columns.
ALTER TABLE public.telegram_login_requests
  ADD COLUMN IF NOT EXISTS browser_nonce_hash text NOT NULL,
  ADD COLUMN IF NOT EXISTS confirm_code text NOT NULL;

CREATE INDEX IF NOT EXISTS telegram_login_requests_created_at_idx
  ON public.telegram_login_requests (created_at);

ALTER TABLE public.telegram_login_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_login_requests FROM anon, authenticated;
