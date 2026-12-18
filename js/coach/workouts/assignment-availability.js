// Read-only schedule hints. Existing assignment and program conflict checks remain authoritative.
function getAssignmentAvailabilityRows(type, ids, workouts = recentWorkoutRows, memberships = availableGroupMemberships) {
  const selected = new Set(ids.filter(Boolean));
  const members = type === 'member' ? selected : new Set(memberships.filter(row => selected.has(row.group_id)).map(row => row.member_profile_id));
  const groups = new Set([...selected, ...memberships.filter(row => members.has(row.member_profile_id)).map(row => row.group_id)]);
  const rows = workouts.flatMap(workout => (workout.workout_assignments || []).filter(a => !a.calendar_removed_at && (
    type === 'facility' || a.target_type === 'facility' ||
    a.target_type === 'member' && members.has(a.target_member_profile_id) ||
    a.target_type === 'group' && groups.has(a.target_group_id)
  )).filter(a => type !== 'member' || [...members].some(id => {
    if ((a.workout_assignment_exclusions || []).some(e => e.member_profile_id === id)) return false;
    return a.target_type === 'facility'
      || a.target_type === 'member' && a.target_member_profile_id === id
      || a.target_type === 'group' && memberships.some(m => m.member_profile_id === id && m.group_id === a.target_group_id);
  })).map(assignment => ({assignment, title:workout.title, workoutId:workout.id})));
  const unique = new Map();
  for (const row of rows) {
    const key = `${row.workoutId}:${row.assignment.assigned_date}`;
    if (unique.has(key)) unique.get(key).sources.push(row.assignment);
    else unique.set(key, {...row, sources:[row.assignment]});
  }
  return [...unique.values()];
}

function getAvailabilityGroupIndicators(ids, workouts = recentWorkoutRows, memberships = availableGroupMemberships, groups = availableGroups) {
  const ordered = [...groups].sort((a,b) => a.id.localeCompare(b.id));
  const palette = ['#72b8ff','#f3ae55','#b99af5','#58c5a5','#ee8eaa','#d0ca62','#68d0dc','#e5a479'];
  return [...new Set(ids.filter(Boolean))].map(id => {
    const index = ordered.findIndex(group => group.id === id);
    // Palette placement depends on the full facility roster, not selection order.
    const color = index >= 0 && index < palette.length ? palette[index]
      : `hsl(${((index < 0 ? [...id].reduce((hash,char) => hash + char.charCodeAt(0), 0) : index) * 137.508) % 360} 65% 58%)`;
    return {id, name:ordered[index]?.name || 'Selected group', color,
      rows:getAssignmentAvailabilityRows('group',[id],workouts,memberships)};
  });
}
function getAvailabilityTargetLabel(assignment) {
  if (assignment.target_type === 'group') return availableGroups.find(group => group.id === assignment.target_group_id)?.name || 'Group';
  return assignment.target_type === 'facility' ? 'Entire facility' : 'Individual member';
}
function renderAssignmentAvailability(host, {type, ids, dateInput, plannedDates = []}) {
  if (!host || !dateInput) return;
  const text = window.RipCityUI.text, attr = window.RipCityUI.attr;
  const value = host.dataset.month || dateInput.value || window.RipCityAccess?.getFacilityDateKey?.() || formatLocalDate(new Date());
  const [year,month] = value.split('-').map(Number), first = new Date(year,month-1,1);
  if (!Number.isFinite(first.getTime())) return;
  const rows = getAssignmentAvailabilityRows(type,ids);
  const indicators = type === 'group' ? getAvailabilityGroupIndicators(ids) : [];
  const dot = group => `<span class="availability-group-dot" style="--availability-group-color:${attr(group.color)}" aria-hidden="true"></span>`;
  const legend = indicators.length ? `<div class="availability-group-legend" aria-label="Group calendar colors">${indicators.map(group => `<span>${dot(group)}${text(group.name)}</span>`).join('')}</div><p>Colored dots show existing workouts affecting each group, including shared-member schedules.</p>` : '';
  const groupsForDate = key => indicators.filter(group => group.rows.some(row => row.assignment.assigned_date === key));
  const days = new Date(year,month,0).getDate(), offset = (first.getDay()+6)%7;
  host.className = 'assignment-availability';
  host.innerHTML = `<div class="availability-heading"><button type="button" data-month-offset="-1" aria-label="Previous availability month">‹</button><strong>${text(first.toLocaleDateString(undefined,{month:'long',year:'numeric'}))}</strong><button type="button" data-month-offset="1" aria-label="Next availability month">›</button></div><p>${ids.filter(Boolean).length || type === 'facility' ? `${indicators.length ? 'Colored dots' : '●'} = existing workout · + = planned workout` : 'Choose a recipient to view their schedule.'}</p>${legend}<div class="availability-grid">${['M','T','W','T','F','S','S'].map(day=>`<span aria-hidden="true">${day}</span>`).join('')}${'<span></span>'.repeat(offset)}${Array.from({length:days},(_,index)=>{
    const day=index+1, key=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    const occupied=rows.filter(row=>row.assignment.assigned_date===key), planned=plannedDates.includes(key);
    const affectedGroups = groupsForDate(key);
    const groupLabel = affectedGroups.length ? ` · Groups: ${affectedGroups.map(group => group.name).join(', ')}` : '';
    return `<button type="button" data-availability-date="${attr(key)}" class="${occupied.length?'is-occupied':''} ${dateInput.value===key?'is-selected':''}" aria-label="${attr(key)}${occupied.length?' · '+occupied.length+' existing workouts':''}${attr(groupLabel)}${planned?' · planned workout':''}" aria-pressed="${dateInput.value===key}">${day}<small class="availability-day-dots" aria-hidden="true">${affectedGroups.length ? affectedGroups.map(dot).join('') : occupied.length?'●':''}${planned?'<span>+</span>':''}</small></button>`;
  }).join('')}</div><div class="availability-day-results">${rows.filter(row=>row.assignment.assigned_date===dateInput.value).map(row=>{
    const affected = indicators.filter(group => group.rows.some(item => item.workoutId === row.workoutId && item.assignment.assigned_date === dateInput.value));
    return `<div class="availability-workout-result"><p>${text(row.title)}</p><small>Assigned to: ${text([...new Set(row.sources.map(getAvailabilityTargetLabel))].join(', '))}</small>${affected.length ? `<div class="availability-group-legend">${affected.map(group => `<span>${dot(group)}${text(group.name)}</span>`).join('')}</div>` : ''}</div>`;
  }).join('') || '<p>No existing workouts on the selected date.</p>'}</div>`;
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
