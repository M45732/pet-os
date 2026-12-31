-- Sign-in codes from the web app (ADR 0030): may this auth session create one?
-- False when the session belongs to a paired app: its code would open a new session that
-- outlives unpairing the app. Decided here, because the client chooses how it sends its token.
create function public.app_can_create_sign_in_code(p_user_id uuid, p_auth_session_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and p_auth_session_id is not null and not exists (
    select 1 from public.devices
    where user_id = p_user_id and auth_session_id = p_auth_session_id and platform <> 'web'
  );
$$;
revoke all on function public.app_can_create_sign_in_code(uuid, uuid) from public, anon, authenticated;
grant execute on function public.app_can_create_sign_in_code(uuid, uuid) to service_role;
