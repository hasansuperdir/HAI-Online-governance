-- Trigger functions of the Project Delivery module are not callable through the API.
-- (Calling a trigger function directly always fails, but the security advisor flags it, so close it.)
revoke execute on function delivery_member_log(), delivery_open(), delivery_member_check(), delivery_project_guard()
  from public, anon, authenticated;
