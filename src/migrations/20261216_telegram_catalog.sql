-- Telegram file catalogue: products are copied into one private Telegram channel.
ALTER TABLE products ADD COLUMN IF NOT EXISTS product_code text;
CREATE UNIQUE INDEX IF NOT EXISTS products_product_code_upper_uidx
  ON products (UPPER(product_code)) WHERE product_code IS NOT NULL;

ALTER TABLE product_files ADD COLUMN IF NOT EXISTS telegram_chat_id bigint;
ALTER TABLE product_files ADD COLUMN IF NOT EXISTS telegram_message_id bigint;
ALTER TABLE product_files ADD COLUMN IF NOT EXISTS telegram_file_id text;
ALTER TABLE product_files ADD COLUMN IF NOT EXISTS file_unique_id text;

CREATE TABLE IF NOT EXISTS bot_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_product_drafts (
  telegram_user_id bigint PRIMARY KEY,
  chat_id bigint NOT NULL,
  source_chat_id bigint NOT NULL,
  source_message_id bigint NOT NULL,
  file_kind text NOT NULL,
  file_name text NOT NULL,
  mime_type text,
  file_size_bytes bigint,
  telegram_file_id text NOT NULL,
  file_unique_id text,
  product_code text,
  access_level text,
  price_amount numeric,
  price_currency varchar(8) NOT NULL DEFAULT 'USD',
  title text,
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  state text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
