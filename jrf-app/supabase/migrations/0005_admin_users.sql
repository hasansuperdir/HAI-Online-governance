-- Admin-managed accounts. There is no public sign-up: the HAI admin creates each
-- account with a one-time password, and the person must replace it at first sign-in.

alter table profiles add column must_change_password boolean not null default false;

create function temp_password() returns text language sql volatile set search_path = public, extensions as $$
  -- 14 characters, no look-alike letters, always with a digit
  select (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', 1 + (get_byte(r.b, i) % 56), 1), '')
          from generate_series(0, 12) i)
         || (2 + get_byte(r.b, 13) % 8)::text
  from (select extensions.gen_random_bytes(14) b) r;
$$;

create function admin_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  -- auth.uid() is null only for the database owner (migrations, seed loads).
  if auth.uid() is not null and not has_role(auth.uid(), 'admin') then
    raise exception 'Only the HAI admin can manage accounts';
  end if;
end $$;

-- Creates the sign-in account and the profile. Returns the one-time password.
create function admin_create_user(p_email text, p_full_name text, p_designation text,
                                  p_department uuid, p_roles app_role[] default '{}')
returns text language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := gen_random_uuid(); pw text := temp_password(); e text := lower(trim(p_email));
begin
  perform admin_guard();
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Not a valid email: %', p_email; end if;
  if exists (select 1 from auth.users where lower(email) = e) then raise exception '% already has an account', e; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
          crypt(pw, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', coalesce(p_full_name, '')),
          now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true), 'email', null, now(), now());
  -- the on_auth_user_created trigger made the profile row; fill it in
  update profiles set full_name = coalesce(p_full_name, ''), designation = coalesce(p_designation, ''),
                      department_id = p_department, must_change_password = true
   where id = uid;
  insert into user_roles (user_id, role) select uid, r from unnest(coalesce(p_roles, '{}')) r on conflict do nothing;
  return pw;
end $$;

-- New one-time password for someone who forgot theirs.
create function admin_reset_password(p_user uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare pw text := temp_password();
begin
  perform admin_guard();
  update auth.users set encrypted_password = crypt(pw, gen_salt('bf')), updated_at = now() where id = p_user;
  if not found then raise exception 'No such account'; end if;
  update profiles set must_change_password = true where id = p_user;
  return pw;
end $$;

-- Called by the app right after the person sets their own password.
create function password_changed() returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.pw_changed', 'on', true);
  update profiles set must_change_password = false where id = auth.uid();
  perform set_config('app.pw_changed', 'off', true);
end $$;

revoke execute on function temp_password(), admin_guard(), admin_create_user(text, text, text, uuid, app_role[]),
  admin_reset_password(uuid), password_changed() from public, anon;
revoke execute on function temp_password(), admin_guard() from authenticated;
grant execute on function admin_create_user(text, text, text, uuid, app_role[]), admin_reset_password(uuid),
  password_changed() to authenticated;

-- Only the admin may change the flag directly.
create or replace function profile_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not has_role(auth.uid(), 'admin') and (new.department_id is distinct from old.department_id
     or new.is_active is distinct from old.is_active or new.email is distinct from old.email
     or (new.must_change_password is distinct from old.must_change_password
         and coalesce(current_setting('app.pw_changed', true), '') <> 'on')) then
    raise exception 'Only an admin can change department, email, active status or password flags';
  end if;
  return new;
end $$;

-- A deactivated person cannot hold or act on anything.
create or replace function is_holder(uid uuid, j jrfs) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = uid and is_active) and case holder_kind(j.status)
    when 'originator' then j.originator_id = uid
    when 'head' then is_head_of(uid, j.department_id)
    when 'emo' then has_role(uid, 'emo')
    when 'finance' then has_role(uid, 'finance')
    when 'hai' then has_role(uid, 'hai')
    else false end;
$$;
