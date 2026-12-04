// Source contracts complement (and do not replace) the rollback-only SQL checks.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const sql=await readFile('supabase/migrations/20261128120000_harden_facility_access_and_support_expiry.sql','utf8');
const checks=await readFile('supabase/tests/sql/staging_facility_access_hardening_checks.sql','utf8');
const functionBody=name=>{
  const start=sql.indexOf(`function ${name}(`);
  assert.ok(start>=0,`${name} exists`);
  return sql.slice(start,sql.indexOf('$$;',start));
};
const role=functionBody('app_private.has_current_facility_role');
for(const clause of ["fm.profile_id = auth.uid()","fm.status = 'approved'","f.status = 'active'","support.expires_at > statement_timestamp()","app_private.is_platform_owner()"]){
  assert.ok(role.includes(clause),`role authorization requires ${clause}`);
}
for(const name of ['is_approved_facility_member','is_facility_coach','is_facility_admin']){
  assert.match(functionBody(`app_private.${name}`),/has_current_facility_role/);
}
assert.match(functionBody('app_private.owns_member_profile'),/fm.profile_id = auth.uid\(\)[\s\S]*is_approved_facility_member/);
assert.match(functionBody('app_private.is_group_member'),/is_approved_facility_member/);
assert.match(functionBody('public.save_testing_day'),/#variable_conflict use_column/,'retains the applied ambiguity fix');
assert.match(functionBody('public.save_testing_day'),/app_private.is_facility_coach\(fm.facility_id\)/);
assert.match(functionBody('public.get_member_habit_leaderboard'),/app_private.is_approved_facility_member\(fm.facility_id\)/);
const entry=functionBody('public.enter_platform_facility_admin');
assert.match(entry,/for share/,'entry locks the active facility against concurrent archival');
assert.match(entry,/public.exit_platform_facility_admin\(\)/,'entry retains serialized exit and restoration');
assert.match(entry,/previous_membership, expires_at/);
assert.match(entry,/interval '1 hour'/);
assert.match(entry,/'expires_at', statement_timestamp\(\)/,'deadline is audited');
assert.match(sql,/add column expires_at timestamptz not null default statement_timestamp\(\)/,'legacy support grants expire immediately');
assert.match(sql,/as restrictive for all to authenticated/g,'legacy direct membership policies cannot bypass expiry');
for(const status of ['pending','rejected','inactive'])assert.ok(checks.includes(`set status='${status}'`));
assert.match(checks,/set status='archived'/);
assert.match(checks,/set expires_at=statement_timestamp\(\)-interval '1 second'/);
assert.match(checks,/set active=false/);
assert.match(checks,/rollback;/,'staging fixtures are never committed');
console.log('Facility access hardening source contracts passed (SQL execution still required)');
