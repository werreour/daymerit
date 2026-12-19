-- 0048 has already transferred valid signed-in cookies. Discard only the
-- short-lived request if one of its required accounts no longer exists.
DELETE FROM auth_requests WHERE
  (target_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id=auth_requests.target_user_id))
  OR (merge_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id=auth_requests.merge_owner));
