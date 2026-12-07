USE solar_store;

-- Apply after the Phase 1 schema. MySQL 8+ recommended.
CREATE TABLE IF NOT EXISTS quote_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_name VARCHAR(120) NOT NULL,
  phone CHAR(10) NOT NULL,
  email VARCHAR(160),
  property_type ENUM('residential','commercial','industrial') NOT NULL,
  system_type ENUM('on_grid','off_grid','hybrid','not_sure') NOT NULL DEFAULT 'not_sure',
  capacity_kw DECIMAL(10,2),
  address VARCHAR(500) NOT NULL,
  city VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  pincode CHAR(6) NOT NULL,
  monthly_bill_paise BIGINT UNSIGNED,
  notes TEXT,
  status ENUM('new','contacted','survey_scheduled','quote_sent','approved','rejected','closed') NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_quote_status (status),
  INDEX idx_quote_created (created_at)
);

CREATE TABLE IF NOT EXISTS order_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  event_type VARCHAR(80) NOT NULL,
  note VARCHAR(500),
  actor VARCHAR(160),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

ALTER TABLE orders
  MODIFY user_id BIGINT UNSIGNED NULL;

-- Add these columns only if your Phase 1 schema did not already create them:
-- ALTER TABLE orders ADD COLUMN customer_name VARCHAR(120) NOT NULL;
-- ALTER TABLE orders ADD COLUMN customer_email VARCHAR(160) NULL;
-- ALTER TABLE orders ADD COLUMN customer_phone VARCHAR(10) NOT NULL;
-- ALTER TABLE orders ADD COLUMN shipping_address JSON NOT NULL;
-- ALTER TABLE orders ADD COLUMN subtotal_paise BIGINT UNSIGNED NOT NULL;
-- ALTER TABLE orders ADD COLUMN shipping_paise BIGINT UNSIGNED NOT NULL DEFAULT 0;
-- ALTER TABLE orders ADD COLUMN tax_paise BIGINT UNSIGNED NOT NULL DEFAULT 0;
-- ALTER TABLE orders ADD COLUMN total_paise BIGINT UNSIGNED NOT NULL;
