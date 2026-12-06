-- Telegram accounts linked to existing users. One Telegram account per user and
-- one user per Telegram account, so a Telegram login never creates a second account.
-- Rows are written only by the server (service role) after it has checked the
-- Telegram Login Widget signature; users may read and remove their own link.
-- telegram_id is also the private chat id the bot uses for notifications.

CREATE TABLE IF NOT EXISTS public.telegram_links (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  telegram_id bigint NOT NULL UNIQUE,
  telegram_username text,
  linked_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.telegram_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS telegram_links_select_own ON public.telegram_links;
CREATE POLICY telegram_links_select_own ON public.telegram_links
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS telegram_links_delete_own ON public.telegram_links;
CREATE POLICY telegram_links_delete_own ON public.telegram_links
  FOR DELETE TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.telegram_links FROM anon;
REVOKE INSERT, UPDATE ON public.telegram_links FROM authenticated;
GRANT SELECT, DELETE ON public.telegram_links TO authenticated;
