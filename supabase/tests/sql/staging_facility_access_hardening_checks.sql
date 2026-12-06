-- Run in the STAGING SQL Editor after 20261128120000. All fixture changes roll back.
-- Requires the fake rcathlete/rccoach/rcplatform accounts. Never run in production.
begin;
select set_config('request.jwt.claims','{}',true);
select set_config('request.jwt.claim.sub','',true);
create temporary table access_hardening_fixture as
select fm.facility_id, fm.id membership_id, mp.id member_profile_id,
  fm.profile_id member_id,
  (select id from public.profiles where email='rccoach@example.com') coach_id,
  (select id from public.profiles where email='rcplatform@example.com') owner_id,
  gen_random_uuid() goal_id, gen_random_uuid() template_id
from public.facility_members fm
join public.profiles p on p.id=fm.profile_id
join public.member_profiles mp on mp.facility_member_id=fm.id
join public.facilities f on f.id=fm.facility_id
where p.email='rcathlete@example.com' and f.slug='rip-city';
grant select on access_hardening_fixture to authenticated;
do $$ begin
  if (select count(*) from access_hardening_fixture) <> 1
    or exists(select 1 from access_hardening_fixture where coach_id is null or owner_id is null) then
    raise exception 'Required fake staging fixtures are missing; no checks were run';
  end if;
  if exists(select 1 from app_private.platform_support_memberships where profile_id=(select owner_id from access_hardening_fixture)) then
    raise exception 'Exit rcplatform Admin Mode before running these checks';
  end if;
end $$;
select set_config('request.jwt.claim.sub','',true);
update public.facility_members set status='approved'
where id=(select membership_id from access_hardening_fixture);
insert into public.goals(id,member_profile_id,created_by,source,name)
select goal_id,member_profile_id,member_id,'member','QA access hardening rollback goal' from access_hardening_fixture;
insert into public.exercise_templates(id,facility_id,created_by,name)
select template_id,facility_id,coach_id,'QA access hardening rollback template' from access_hardening_fixture;

set local role authenticated;
select set_config('request.jwt.claim.sub',(select member_id::text from access_hardening_fixture),true);
do $$ begin
  if not app_private.owns_member_profile((select member_profile_id from access_hardening_fixture))
    or (select count(*) from public.goals where id=(select goal_id from access_hardening_fixture)) <> 1 then
    raise exception 'Approved member lost normal access';
  end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub','',true);
update public.facility_members set status='pending'
where id=(select membership_id from access_hardening_fixture);
set local role authenticated;
select set_config('request.jwt.claim.sub',(select member_id::text from access_hardening_fixture),true);
do $$ declare changed integer; begin
  if app_private.owns_member_profile((select member_profile_id from access_hardening_fixture)) then
    raise exception 'pending member still owns protected activity';
  end if;
  if exists(select 1 from public.goals where id=(select goal_id from access_hardening_fixture)) then
    raise exception 'pending member can read protected goals';
  end if;
  if not exists(select 1 from public.member_profiles where id=(select member_profile_id from access_hardening_fixture)) then
    raise exception 'pending member cannot read own signup identity';
  end if;
  update public.goals set name='Denied update' where id=(select goal_id from access_hardening_fixture);
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'pending member changed a protected goal'; end if;
  delete from public.goals where id=(select goal_id from access_hardening_fixture);
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'pending member deleted a protected goal'; end if;
  begin
    insert into public.goals(member_profile_id,created_by,source,name)
    select member_profile_id,member_id,'member','Denied insert' from access_hardening_fixture;
    raise exception 'pending member inserted a protected goal';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub','',true);
update public.facility_members set status='rejected'
where id=(select membership_id from access_hardening_fixture);
set local role authenticated;
select set_config('request.jwt.claim.sub',(select member_id::text from access_hardening_fixture),true);
do $$ declare changed integer; begin
  if app_private.owns_member_profile((select member_profile_id from access_hardening_fixture)) then
    raise exception 'rejected member still owns protected activity';
  end if;
  if exists(select 1 from public.goals where id=(select goal_id from access_hardening_fixture)) then
    raise exception 'rejected member can read protected goals';
  end if;
  if not exists(select 1 from public.member_profiles where id=(select member_profile_id from access_hardening_fixture)) then
    raise exception 'rejected member cannot read own signup identity';
  end if;
  update public.goals set name='Denied update' where id=(select goal_id from access_hardening_fixture);
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'rejected member changed a protected goal'; end if;
  delete from public.goals where id=(select goal_id from access_hardening_fixture);
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'rejected member deleted a protected goal'; end if;
  begin
    insert into public.goals(member_profile_id,created_by,source,name)
    select member_profile_id,member_id,'member','Denied insert' from access_hardening_fixture;
    raise exception 'rejected member inserted a protected goal';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub','',true);
update public.facility_members set status='inactive'
where id=(select membership_id from access_hardening_fixture);
set local role authenticated;
select set_config('request.jwt.claim.sub',(select member_id::text from access_hardening_fixture),true);
do $$ declare changed integer; begin
  if app_private.owns_member_profile((select member_profile_id from access_hardening_fixture)) then
    raise exception 'inactive member still owns protected activity';
  end if;
  if exists(select 1 from public.goals where id=(select goal_id from access_hardening_fixture)) then
    raise exception 'inactive member can read protected goals';
  end if;
  if not exists(select 1 from public.member_profiles where id=(select member_profile_id from access_hardening_fixture)) then
    raise exception 'inactive member cannot read own signup identity';
  end if;
  update public.goals set name='Denied update' where id=(select goal_id from access_hardening_fixture);
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'inactive member changed a protected goal'; end if;
  delete from public.goals where id=(select goal_id from access_hardening_fixture);
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'inactive member deleted a protected goal'; end if;
  begin
    insert into public.goals(member_profile_id,created_by,source,name)
    select member_profile_id,member_id,'member','Denied insert' from access_hardening_fixture;
    raise exception 'inactive member inserted a protected goal';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub','',true);
update public.facility_members set status='approved'
where id=(select membership_id from access_hardening_fixture);
update public.facilities set status='archived',archived_at=now()
where id=(select facility_id from access_hardening_fixture);
set local role authenticated;
select set_config('request.jwt.claim.sub',(select member_id::text from access_hardening_fixture),true);
do $$ begin
  if app_private.owns_member_profile((select member_profile_id from access_hardening_fixture))
    or exists(select 1 from public.goals where id=(select goal_id from access_hardening_fixture)) then
    raise exception 'Archived facility still exposes member activity';
  end if;
  begin
    perform public.get_member_habit_leaderboard('fourWeekAverage',null,current_date);
    raise exception 'Archived facility still exposes the member leaderboard';
  exception when raise_exception then
    if sqlerrm <> 'An approved member program membership is required.' then raise; end if;
  end;
end $$;
select set_config('request.jwt.claim.sub',(select coach_id::text from access_hardening_fixture),true);
do $$ begin
  if app_private.is_facility_coach((select facility_id from access_hardening_fixture))
    or exists(select 1 from public.exercise_templates where id=(select template_id from access_hardening_fixture)) then
    raise exception 'Archived facility still grants coaching access';
  end if;
  begin
    perform public.save_testing_day(null,'Denied',null,current_date,'draft',array[]::uuid[],array[]::uuid[],'[]'::jsonb);
    raise exception 'Archived facility still permits the Testing Day RPC';
  exception when raise_exception then
    if sqlerrm <> 'Approved coach or admin access is required.' then raise; end if;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','',true);
update public.facilities set status='active',archived_at=null
where id=(select facility_id from access_hardening_fixture);

-- Preserve the pre-entry role/program/status, even if the owner was a member.
create temporary table prior_support_membership as
select fm.role,fm.program_key,fm.status,fm.approved_by,fm.approved_at
from public.facility_members fm join access_hardening_fixture fixture
on fm.facility_id=fixture.facility_id and fm.profile_id=fixture.owner_id;
grant select on prior_support_membership to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub',(select owner_id::text from access_hardening_fixture),true);
select public.enter_platform_facility_admin((select facility_id from access_hardening_fixture));
do $$ begin
  if not app_private.is_facility_admin((select facility_id from access_hardening_fixture)) then
    raise exception 'Fresh support entry did not grant admin access';
  end if;
end $$;
reset role;
update app_private.platform_support_memberships set expires_at=statement_timestamp()-interval '1 second'
where profile_id=(select owner_id from access_hardening_fixture);
set local role authenticated;
do $$ begin
  if app_private.is_facility_admin((select facility_id from access_hardening_fixture))
    or app_private.is_approved_facility_member((select facility_id from access_hardening_fixture))
    or exists(select 1 from public.goals where id=(select goal_id from access_hardening_fixture))
    or exists(select 1 from public.exercise_templates where id=(select template_id from access_hardening_fixture)) then
    raise exception 'Expired support still grants private access';
  end if;
  begin
    insert into public.exercise_templates(facility_id,created_by,name)
    select facility_id,owner_id,'Denied expired support insert' from access_hardening_fixture;
    raise exception 'Expired support can insert templates';
  exception when insufficient_privilege then null; end;
end $$;
-- Explicit re-entry grants a new bounded session and restores the same snapshot.
select public.enter_platform_facility_admin((select facility_id from access_hardening_fixture));
do $$ begin
  if not app_private.is_facility_admin((select facility_id from access_hardening_fixture)) then
    raise exception 'Support re-entry did not renew access';
  end if;
end $$;
reset role;
update app_private.platform_owners set active=false
where profile_id=(select owner_id from access_hardening_fixture);
set local role authenticated;
do $$ begin
  if app_private.is_facility_admin((select facility_id from access_hardening_fixture)) then
    raise exception 'Revoked platform owner retains support access';
  end if;
end $$;
-- Exit must remain available even to an expired or revoked owner.
select public.exit_platform_facility_admin();
reset role;
do $$ begin
  if exists(select 1 from app_private.platform_support_memberships
    where profile_id=(select owner_id from access_hardening_fixture)) then
    raise exception 'Support exit did not remove the temporary grant';
  end if;
  if exists(
    (select fm.role,fm.program_key,fm.status,fm.approved_by,fm.approved_at
     from public.facility_members fm join access_hardening_fixture fixture
     on fm.facility_id=fixture.facility_id and fm.profile_id=fixture.owner_id
     except select * from prior_support_membership)
    union all
    (select * from prior_support_membership except
     select fm.role,fm.program_key,fm.status,fm.approved_by,fm.approved_at
     from public.facility_members fm join access_hardening_fixture fixture
     on fm.facility_id=fixture.facility_id and fm.profile_id=fixture.owner_id)
  ) then raise exception 'Support exit did not restore the prior membership'; end if;
end $$;
rollback;
select 'PASS: membership status, archive, RPC, support expiry/re-entry/revocation and restoration checks (fixtures rolled back)' as result;
