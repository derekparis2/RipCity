# Rip City staging test walkthrough

| Role | Staging account |
| --- | --- |
| Admin | rcadmin@example.com |
| Coach | rccoach@example.com |
| Athlete | rcathlete@example.com |
| H2K | rch2k@example.com |
| Pending | rcpending@example.com |
| Inactive | rcinactive@example.com |
| Alpha Admin | alphaadmin@example.com |
| Alpha Coach | alphacoach@example.com |
| Alpha Athlete | alphaathlete@example.com |

## 1. Sign up, approve, and verify first access

- Signup and approval worked. Clicking the code did not copy it to the clipboard, so it had to be copied manually.

## 2. Creating and assigning workouts

- Today's workout should appear as a notification on the dashboard.
- Consider adding a **Finish Workout** button alongside the set-saving controls.
- Choosing to assign a workout to a group and leaving the group blank produces no feedback. Show a validation error.
- Assigned maxes did not calculate correctly. Handle the case where a member has yet to enter a max.

## 3. Creating programs

- Consider a weekly calendar view when assigning a program so coaches can see the whole week. The existing calendar could be reused.
- **Create Program** should show an error when nothing is selected in the calendar.

![Monthly schedule with the Create Program button](testing-notes/create-program.png)

- The assigned date and person can be changed in **Start Program**. Consider making those controls available in **Edit Program** as well.

![Program interface from the staging walkthrough](testing-notes/program-assignment.png)

- **Highest priority.** Starting a program schedules it for the current day regardless of the selected start date.

## 4. Testing Days

- Show a validation error when scheduling for a group without selecting one.
- The rest of the workflow worked well.

## 5. Leaderboards and roster

- No issues observed. Edge cases still need testing.

## 6. Goals

- Clean up the formatting.
- Consider replacing manual check-in values with automatic updates from workouts.
- When a member checks in twice on the same day, show a message that explains the daily limit in plain language.

## 7. Phone testing

- TBD.
