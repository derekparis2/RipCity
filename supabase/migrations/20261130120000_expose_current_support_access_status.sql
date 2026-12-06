-- Self-only authorization status for clear expired Admin Mode feedback.
begin;
create function public.get_current_facility_staff_access(p_facility_id uuid)
returns jsonb language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select jsonb_build_object(
    'allowed', app_private.is_facility_coach(p_facility_id),
    'support_expired', coalesce(s.expires_at <= statement_timestamp(), false),
    'support_expires_at', s.expires_at,
    'expires_in_ms', case when s.expires_at is null then null
      else greatest(0, extract(epoch from (s.expires_at - statement_timestamp())) * 1000) end
  )
  from (select auth.uid() as profile_id) caller
  left join app_private.platform_support_memberships s
    on s.profile_id = caller.profile_id and s.facility_id = p_facility_id
  where caller.profile_id is not null;
$$;
revoke all on function public.get_current_facility_staff_access(uuid) from public,anon;
grant execute on function public.get_current_facility_staff_access(uuid) to authenticated;
comment on function public.get_current_facility_staff_access(uuid)
  is 'Reports only the caller''s effective staff access and own support deadline; grants no access and never renews support.';
commit;
