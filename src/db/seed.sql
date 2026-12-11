-- Example data for a demo or a fresh deployment. Safe to run more than once.
INSERT INTO monitors (name, url, interval_seconds, expected_status)
VALUES
  ('Example (healthy)', 'https://example.com', 30, 200),
  ('Example 404 (deliberately failing)', 'https://example.com/this-page-does-not-exist', 30, 200)
ON CONFLICT (url) DO NOTHING;