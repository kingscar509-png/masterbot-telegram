-- Telegram discovery directory: public channels, communities and useful websites.
CREATE TABLE IF NOT EXISTS directory_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('channel','group')),
  category text NOT NULL DEFAULT 'Autres',
  chat_id bigint UNIQUE,
  username text,
  public_url text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS directory_channels_active_idx ON directory_channels (kind, category, title) WHERE is_active = TRUE;
CREATE TABLE IF NOT EXISTS directory_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  url text NOT NULL UNIQUE,
  description text,
  category text NOT NULL DEFAULT 'Autres',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS directory_sites_active_idx ON directory_sites (category, title) WHERE is_active = TRUE;
CREATE TABLE IF NOT EXISTS admin_directory_drafts (
  telegram_user_id bigint PRIMARY KEY,
  chat_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('channel','site')),
  step text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
