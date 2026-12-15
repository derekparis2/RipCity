-- Owners configure the habit catalog without deleting historical logs.
begin;
create function public.get_platform_facility_habits(p_facility_id uuid)
returns setof public.habits language plpgsql security definer set search_path=public,app_private,pg_temp as $$
begin
 if auth.uid() is null or not app_private.is_platform_owner() then raise exception 'Platform owner access required.' using errcode='42501'; end if;
 return query select h.* from public.habits h where h.facility_id=p_facility_id order by h.name,h.id;
end $$;
create function public.save_platform_facility_habit(p_facility_id uuid,p_habit_id uuid,p_name text,p_description text,p_active boolean)
returns uuid language plpgsql security definer set search_path=public,app_private,pg_temp as $$
declare saved_id uuid;
begin
 if auth.uid() is null or not app_private.is_platform_owner() then raise exception 'Platform owner access required.' using errcode='42501'; end if;
 if not exists(select 1 from public.facilities where id=p_facility_id and status='active') then raise exception 'Choose an active facility.'; end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 120 or coalesce(length(p_description),0)>1000 or p_active is null then raise exception 'Enter a habit name (up to 120 characters) and description (up to 1000).'; end if;
 if p_habit_id is null then
 insert into public.habits(facility_id,name,description,active,points_per_day) values(p_facility_id,btrim(p_name),nullif(btrim(p_description),''),p_active,1) returning id into saved_id;
 else
 update public.habits set name=btrim(p_name),description=nullif(btrim(p_description),''),active=p_active where id=p_habit_id and facility_id=p_facility_id returning id into saved_id;
 if not found then raise exception 'Habit does not belong to this facility.' using errcode='42501'; end if;
 end if;
 return saved_id;
end $$;
revoke all on function public.get_platform_facility_habits(uuid),public.save_platform_facility_habit(uuid,uuid,text,text,boolean) from public;
grant execute on function public.get_platform_facility_habits(uuid),public.save_platform_facility_habit(uuid,uuid,text,text,boolean) to authenticated;
commit;
