-- EBATT-015 Sprint 1: RBAC Foundation
-- Adds role column to users table for role-based access control.
-- 3-role model: user (default), admin, super_admin.
-- All existing users default to 'user' role.

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'
  CHECK (role IN ('user', 'admin', 'super_admin'));

-- To promote the platform owner to super_admin after migration:
-- UPDATE users SET role = 'super_admin' WHERE email = 'admin@example.com';
