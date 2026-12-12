-- SYSTEM-008 Sprint 2: Update ethospower tenant to ebatt.ethospower.ai subdomain
-- Brand stays eBatt.ai (user decision), only domain/cors/cookie/source differ
UPDATE tenants SET
  domain = 'ebatt.ethospower.ai',
  display_name = 'eBatt.ai',
  from_email = 'eBatt.ai <reports@ebatt.ai>',
  reply_to_email = 'support@ebatt.ai',
  cors_origin = 'https://ebatt.ethospower.ai',
  cookie_domain = 'ebatt.ethospower.ai',
  stripe_product_prefix = 'eBatt.ai',
  source_site = 'ebatt.ethospower.ai',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 'ethospower';
