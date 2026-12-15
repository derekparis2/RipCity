// Read-only schedule hints. Existing assignment and program conflict checks remain authoritative.
function getAssignmentAvailabilityRows(type, ids, workouts = recentWorkoutRows, memberships = availableGroupMemberships) {
  const selected = new Set(ids.filter(Boolean));
  const members = type === 'member' ? selected : new Set(memberships.filter(row => selected.has(row.group_id)).map(row => row.member_profile_id));
  const groups = new Set([...selected, ...memberships.filter(row => members.has(row.member_profile_id)).map(row => row.group_id)]);
  return workouts.flatMap(workout => (workout.workout_assignments || []).filter(a => !a.calendar_removed_at && (
    type === 'facility' || a.target_type === 'facility' ||
    a.target_type === 'member' && members.has(a.target_member_profile_id) ||
    a.target_type === 'group' && groups.has(a.target_group_id)
  )).map(assignment => ({assignment, title:workout.title, workoutId:workout.id}))).filter((row,index,all) => all.findIndex(other => other.assignment.assigned_date === row.assignment.assigned_date && other.workoutId === row.workoutId) === index);
}
function renderAssignmentAvailability(host, {type, ids, dateInput, plannedDates = []}) {
  if (!host || !dateInput) return;
  const text = window.RipCityUI.text, attr = window.RipCityUI.attr;
  const value = host.dataset.month || dateInput.value || window.RipCityAccess?.getFacilityDateKey?.() || formatLocalDate(new Date());
  const [year,month] = value.split('-').map(Number), first = new Date(year,month-1,1);
  if (!Number.isFinite(first.getTime())) return;
  const rows = getAssignmentAvailabilityRows(type,ids);
  const days = new Date(year,month,0).getDate(), offset = (first.getDay()+6)%7;
  host.className = 'assignment-availability';
  host.innerHTML = `<div class="availability-heading"><button type="button" data-month-offset="-1" aria-label="Previous availability month">‹</button><strong>${text(first.toLocaleDateString(undefined,{month:'long',year:'numeric'}))}</strong><button type="button" data-month-offset="1" aria-label="Next availability month">›</button></div><p>${ids.filter(Boolean).length ? '● Existing workout · + Planned workout' : 'Choose a recipient to view their schedule.'}</p><div class="availability-grid">${['M','T','W','T','F','S','S'].map(day=>`<span aria-hidden="true">${day}</span>`).join('')}${'<span></span>'.repeat(offset)}${Array.from({length:days},(_,index)=>{
    const day=index+1, key=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    const occupied=rows.filter(row=>row.assignment.assigned_date===key), planned=plannedDates.includes(key);
    return `<button type="button" data-availability-date="${attr(key)}" class="${occupied.length?'is-occupied':''} ${dateInput.value===key?'is-selected':''}" aria-label="${attr(key)}${occupied.length?' · '+occupied.length+' existing workouts':''}${planned?' · planned workout':''}" aria-pressed="${dateInput.value===key}">${day}<small>${occupied.length?'●':''}${planned?'+':''}</small></button>`;
  }).join('')}</div><div class="availability-day-results">${rows.filter(row=>row.assignment.assigned_date===dateInput.value).map(row=>`<p>${text(row.title)}</p>`).join('') || '<p>No existing workouts on the selected date.</p>'}</div>`;
  host.querySelectorAll('[data-month-offset]').forEach(button=>button.addEventListener('click',()=>{
    first.setMonth(first.getMonth()+Number(button.dataset.monthOffset));host.dataset.month=formatLocalDate(first);renderAssignmentAvailability(host,{type,ids,dateInput,plannedDates});
  }));
  host.querySelectorAll('[data-availability-date]').forEach(button=>button.addEventListener('click',()=>{
    dateInput.value=button.dataset.availabilityDate;dateInput.dispatchEvent(new Event('change',{bubbles:true}));
    renderAssignmentAvailability(host,{type,ids,dateInput,plannedDates});
  }));
}
function refreshAssignmentAvailability() {
  const main=document.getElementById('workout-date');
  if(main) {
    let host=document.getElementById('workout-availability');
    if(!host){host=document.createElement('div');host.id='workout-availability';(main.closest('label') || main.closest('.form-field') || main.parentElement).after(host);}
    renderAssignmentAvailability(host,{type:getInputValue('workout-target-type'),ids:getInputValue('workout-target-type')==='member'?[getInputValue('workout-member')]:getSelectedValues('workout-group'),dateInput:main});
  }
  document.querySelectorAll('[data-reuse-date]').forEach(input=>{
    const id=input.dataset.reuseDate, card=input.closest('.recent-workout-card');
    if(!card)return;
    let host=card.querySelector('[data-reuse-availability]');
    if(!host){host=document.createElement('div');host.dataset.reuseAvailability='';input.closest('label').after(host);}
    const type=card.querySelector('[data-reuse-target-type]')?.value || 'group';
    const ids=type==='member'?[card.querySelector('[data-reuse-member]')?.value]:[...(card.querySelector('[data-reuse-groups]')?.selectedOptions || [])].map(x=>x.value);
    renderAssignmentAvailability(host,{type,ids,dateInput:input});
  });
}
document.addEventListener('change', event=>{
  if(event.target.closest?.('#workout-target-type, #workout-member, #workout-group, #workout-date, [data-reuse-target-type], [data-reuse-member], [data-reuse-groups], [data-reuse-date]')) refreshAssignmentAvailability();
});
