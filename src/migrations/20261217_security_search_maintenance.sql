-- Masterbot security, search and delivery monitoring
CREATE TABLE IF NOT EXISTS bot_rate_limits (
  telegram_user_id bigint PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT NOW(),
  attempts integer NOT NULL DEFAULT 0,
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_rate_limits_blocked_until_idx ON bot_rate_limits(blocked_until);

CREATE TABLE IF NOT EXISTS product_delivery_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  product_code text NOT NULL,
  telegram_user_id bigint,
  failure_type text NOT NULL DEFAULT 'telegram_delivery',
  error_message text NOT NULL DEFAULT '',
  occurrences integer NOT NULL DEFAULT 1,
  first_seen timestamptz NOT NULL DEFAULT NOW(),
  last_seen timestamptz NOT NULL DEFAULT NOW(),
  resolved_at timestamptz,
  UNIQUE(product_code, failure_type)
);
CREATE INDEX IF NOT EXISTS product_delivery_issues_open_idx
  ON product_delivery_issues(last_seen DESC) WHERE resolved_at IS NULL;
