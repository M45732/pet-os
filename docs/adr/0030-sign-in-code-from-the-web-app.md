# 0030 Sign-in code for other apps, shown in the web app

- Status: Accepted
- Date: 2026-12-31

## Context

Desktop and mobile sign in with a 6-digit code. On the Supabase Free plan without own SMTP, sign-in e-mails contain only a link, which works in the web app but not in the other apps.

## Decision

- A user who is signed in to the web app can create a code on the Devices page: `POST /api/v1/me/sign-in-code`. The server gets it from Supabase Auth (`auth.admin.generateLink`), the same kind of code an e-mail would carry. The apps redeem it with their existing `verifyOtp`.
- The code is treated as a sign-in secret: valid 10 minutes, one use, a new code replaces the old one, never logged, `no-store`, removed from the page on expiry.
- Web sessions only, so a paired app cannot create sessions that outlive its unpairing. Bearer tokens are refused, and `app_can_create_sign_in_code` refuses every auth session that a registered non-web device uses or that no longer exists (an unpaired app), because an app could also send its session as a cookie.
- The apps offer "I already have a code", so entering it does not depend on sending an e-mail.
- At most 5 codes in 10 minutes per user and server instance. Every code is written to the audit log (without the code).

## Alternatives

- Own SMTP: needed anyway before other people can register, but needs an account with a mail provider. It can be added later without changing this.
- Supabase Pro: paid.
- Deep link into the desktop app: needs a registered URL scheme and protection against other apps claiming it.

## Consequences

Someone who gets a user to read out the code can sign in as that user, as with e-mail codes; the page warns about this. The new session appears on the Devices page once the app registers and can be unpaired there.
