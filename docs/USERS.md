# Sign-in, users and roles

FinOps Hub has its own sign-in with email and password. It needs no extra AWS service. Users are stored in the hub
account's state bucket (`finops-hub-state-<hub account>`). Passwords are stored only as scrypt hashes, never in plain
text, and never in this repository.

## Turn it on (once)

1. Open the Amplify console, then your app, then **Hosting → Environment variables**. Add:
   - `FINOPS_ADMIN_EMAIL`: the email of the first administrator.
   - `FINOPS_ADMIN_PASSWORD`: a password of at least 12 characters that only that person knows.
   - Optional: `FINOPS_SESSION_SECRET`, a long random string. Without it, sessions are signed with a key derived from
     the admin password.
2. **Redeploy** the app.
3. Open the app. Every page now asks you to sign in. Sign in with the email and password from step 1.

To change the built-in admin's password, edit `FINOPS_ADMIN_PASSWORD` and redeploy. Changing it signs everyone out.

## Roles

| Role | Can do |
|---|---|
| Admin | Everything: Users & roles, Accounts & onboarding, settings, actions |
| Operator | Every report, plus running actions and updating the Action Center |
| Viewer | Read-only: every report and download |

## Add a person

1. Go to **Admin → Users & roles** and fill in their email, name, role and a temporary password (10+ characters).
2. Send them the link and the temporary password, through separate channels.
3. At first sign-in they must choose their own password.

From the same page an admin can change roles, disable or enable a user, reset a password, or delete a user. Changes
apply within 30 seconds, including for people who are already signed in.

## Sessions and safety

- A session lasts 8 hours. It is kept in a signed, HttpOnly, Secure cookie.
- After 5 wrong passwords, that email is locked out for 15 minutes.
- Actions record who ran them in the Action Center activity log and in CloudWatch.
- Scripts and GitHub workflows can still read `/api/*` with HTTP Basic and `FINOPS_DASHBOARD_PASSWORD`. This is
  read-only access: it cannot reach `/api/admin`. The non-prod scheduler keeps using `FINOPS_ACTIONS_PASSWORD`.
