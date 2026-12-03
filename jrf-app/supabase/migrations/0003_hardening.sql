-- Hardening after the Supabase security advisor (2026-12-03).

-- Fixed search_path on the remaining functions.
alter function jrf_guard() set search_path = public;
alter function no_change() set search_path = public;
alter function holder_kind(jrf_status) set search_path = public;
alter function co_guard() set search_path = public;

-- Nobody signed out can call any of this app's functions.
revoke execute on function has_role(uuid, app_role), is_head_of(uuid, uuid), can_see_jrf(uuid, jrfs),
  is_holder(uuid, jrfs), holder_users(jrfs), holder_kind(jrf_status), jrf_assign_number(), jrf_guard(),
  no_change(), co_guard(), profile_guard(), handle_new_user() from public, anon;

-- Trigger functions and internal helpers are not API endpoints.
revoke execute on function holder_users(jrfs), jrf_assign_number(), jrf_guard(), no_change(),
  co_guard(), profile_guard(), handle_new_user() from authenticated;

-- Row level security policies call these as the signed-in user, so they stay granted.
grant execute on function has_role(uuid, app_role), is_head_of(uuid, uuid), can_see_jrf(uuid, jrfs),
  is_holder(uuid, jrfs), holder_kind(jrf_status) to authenticated;
