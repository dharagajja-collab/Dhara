# TaskFlow (Firebase edition)

Task manager with Firebase Authentication, Cloud Firestore, Cloud Storage and Cloud Functions.
Personal and team workspaces, four roles, invitations, comments, activity history, trash with restore.

Stack: React 18 + Vite + TypeScript (web), Firebase Functions v2 on Node 22 (backend).

## What was and was not verified

Checked in the build environment:
- Web app and Cloud Functions type-check and build with no errors.
- The sign-in and register screens render and validate on desktop and phone widths with no runtime errors.

Not checked, because the build environment cannot reach Firebase or download the emulators:
- Any flow against real Firebase (Google, phone OTP, 2FA, email verification, invites, deployment).
- `tests/rules.test.ts` (30 rules tests) is written but has not been run. Run `npm run test:rules` first.

Go through the checklist at the bottom on the emulators before you put real users on it.

## 1. Create the Firebase project

1. Create a project at https://console.firebase.google.com and upgrade to the **Blaze** plan (Cloud Functions, phone sign-in and SMS 2FA need it).
2. **Authentication > Sign-in method**: enable **Email/Password**, **Google** and **Phone**.
3. **Authentication > Settings > User account linking**: keep **Link accounts that use the same email** (the default "one account per email") selected. This is what prevents duplicate accounts.
4. **Two-factor (optional)**: Authentication > Sign-in method > **SMS Multi-factor Authentication** (this upgrades the project to Identity Platform). Add test phone numbers while developing.
5. **Authentication > Settings > Authorized domains**: add your hosting domain.
6. **Authentication > Templates**: for verify-email and password-reset, set the action URL to `https://YOUR_DOMAIN/auth/action` so the app's own handler page is used. The default Firebase page also works.
7. Create **Firestore** (production mode) and **Storage**.
8. Recommended: turn on **App Check** (reCAPTCHA Enterprise) and enforce it for Firestore, Storage and Functions. Add `enforceAppCheck: true` to the callables once the web app sends App Check tokens.

## 2. Configure

```bash
cp .env.example .env                       # paste the web app config from Project settings
cp functions/.env.example functions/.env   # set APP_URL (used in invitation links)
cp .firebaserc.example .firebaserc         # put your project id in it
npm install && npm --prefix functions install
```

Invitation emails: install the **Trigger Email from Firestore** extension (collection `mail`) and set
`SEND_INVITE_EMAILS=true` in `functions/.env`. Without it, the Team page still shows a one-time invitation link to copy and send yourself.

## 3. Run locally on the emulators

```bash
echo "VITE_USE_EMULATORS=true" >> .env
npm --prefix functions run build
npm run emulators      # Auth, Firestore, Functions, Storage, UI on :4000
npm run dev            # in another terminal
npm run test:rules     # security rules tests
```

## 4. Deploy

```bash
npm run build
firebase deploy        # hosting, functions, firestore rules and indexes, storage rules
```

## How it works

### Data model
| Path | Purpose | Who can write |
|---|---|---|
| `users/{uid}` | profile (Firebase UID is the identity) | Functions only |
| `users/{uid}/notifications/{id}` | per-user notifications | Functions create; owner marks read or deletes |
| `usernames/{name}` | unique username index | Functions only |
| `workspaces/{wid}` | name, type (`personal` or `team`), owner | Functions create/delete; managers rename |
| `workspaces/{wid}/members/{uid}` | role and cached profile | Functions only; managers set `nickname` |
| `workspaces/{wid}/projects/{id}` | projects | owner, admin |
| `workspaces/{wid}/tasks/{id}` | tasks (`deletedAt` set = in trash) | per role, see below |
| `workspaces/{wid}/tasks/{id}/comments/{id}` | comments | owner, admin, member |
| `workspaces/{wid}/activity/{id}` | activity history | Functions only |
| `workspaces/{wid}/invites/{id}` | pending invitations (no token stored) | Functions only; managers read |
| `inviteTokens/{sha256}` | hashed invite tokens | Functions only |

Every user gets a **personal workspace** on first sign-in. Each workspace's data lives under its own path and is readable only by people with a `members/{uid}` document, so workspaces are isolated from each other.

### Roles
| | Owner | Admin | Member | Viewer |
|---|---|---|---|---|
| Read tasks, projects, activity | yes | yes | yes | yes |
| Create tasks and comment | yes | yes | yes | no |
| Edit / trash tasks | all | all | own, assigned to them, or unassigned | no |
| Delete forever (from trash) | yes | yes | tasks they created | no |
| Manage projects | yes | yes | no | no |
| Invite and remove members | yes | members and viewers | no | no |
| Change roles | any | member and viewer | no | no |
| Edit member display names | yes | yes | no | no |
| Transfer ownership, delete workspace | yes | no | no | no |

Enforcement is in `firestore.rules` (task, project, comment and nickname writes) and in the Cloud Functions (invites, roles, removal, ownership). The role checks in `src/lib/perms.ts` only hide buttons.

### Authentication
- Email and password with verification email. Unverified email accounts see a verification screen and are denied by the rules.
- Google, and phone with SMS code. Phone accounts count as verified.
- Remember me switches between local and session persistence.
- Same-email Google and password accounts are linked (the app finishes the link after you sign in with the original method). Settings lets you add Google or a phone number to an existing account.
- Optional SMS two-factor under Settings > Security. Sign-in handles the second step.
- Forgot password sends the Firebase reset email, and `/auth/action` completes it.
- Log out from all devices calls `revokeAllSessions`. Other devices are signed out when their ID token next refreshes (within about an hour).
- Change password, email (confirmed from the new inbox) and phone ask you to re-enter your credentials first.
- Delete account needs a recent sign-in and typing DELETE, removes your data, and is blocked while you own a team with other members.
- New users must finish profile setup (name, unique username) before the dashboard.

### Invitations
`createInvite` stores only a SHA-256 hash of a 256-bit random token. The link works once, expires in 7 days, and can only be accepted by an account whose **verified email matches the invited address**. Admins can revoke pending invitations.

### Offline and sync
Firestore persistent local cache with multi-tab support. Changes made offline sync when the connection returns. All devices update live.

## Known limitations
- Viewers can read every project in a workspace. Per-project viewer access is not implemented.
- Billing: the Owner role is where plan management would live, but there is no payment integration.
- `assigneeIds` are not checked against membership inside the rules (the UI only offers members, and removing a member clears their assignments).
- The app loads all tasks of the current workspace in one listener. Add pagination if a workspace grows past a few thousand tasks.
- Bundle is a single chunk (~230 kB gzipped). Split by route if that matters.

## Test checklist (emulators, desktop and phone)
1. Register, verify email (Auth emulator UI shows the link), set username, reach the dashboard.
2. Sign out, sign in with Google and with a phone number. Check the same email does not create a second account.
3. Create a team workspace, invite a second account as Member, open the link in a private window, confirm only the invited email can accept.
4. Check each role: Viewer is read-only, Member cannot edit others' tasks, Admin cannot change owner or admins.
5. Assign, reassign, Assign to me, Unassign. Check the activity feed and notification bell.
6. Delete tasks (single and bulk), restore from trash, delete forever.
7. Turn on 2FA, sign out and back in. Log out from all devices. Delete an account.
