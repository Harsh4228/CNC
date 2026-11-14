# Sign-in screens and passwords

What every sign-in, password and PIN screen of CNC MES follows, and where each rule lives in the code. The rules
come from:

- **NIST SP 800-63B** (Digital Identity Guidelines — authentication), §5.1.1 memorized secrets;
- **OWASP ASVS 4.0** V2 (authentication) and V3 (sessions), and the OWASP *Authentication*, *Forgot Password* and
  *Session Management* cheat sheets;
- **WCAG 2.2 AA**, especially 1.3.1 (labels), 3.3.1 / 3.3.3 (errors), 3.3.7 (redundant entry) and
  **3.3.8 Accessible Authentication** (no memory puzzles; pasting and password managers must work).

## The standard, and how we meet it

| Standard says | CNC MES | Where |
|---|---|---|
| At least 8 characters, allow at least 64; accept every printable character, spaces and Unicode | 8–128 characters, anything allowed; bcrypt's 72-byte limit enforced so no part is silently ignored | `api/src/utils/passwordPolicy.ts` |
| No composition rules ("one symbol, one digit") | None — the meter rewards length; passphrases encouraged | same, `web/src/lib/passwordPolicy.ts` |
| Refuse passwords from breach lists, dictionary words, repeats / sequences, context-specific words | Common / leaked list, keyboard runs and repeats, the user's name, login, e-mail and company words refused with a reason | same |
| Allow paste; offer "show password" | `PasswordInput` on every password and PIN field: show / hide button (`aria-pressed`), paste allowed | `web/src/components/auth/PasswordInput.tsx` |
| Help users avoid mistakes | Caps Lock warning; live strength meter with the reason a password would be refused | `PasswordInput`, `PasswordStrength` |
| Let password managers work | `autocomplete="username"` / `current-password` / `new-password` on the right fields; labels tied to inputs | all sign-in screens, `FormField` |
| No periodic forced changes; force a change only on evidence | Only initial passwords (set by HR / admin) and after a reset must be replaced | `mustChangePassword` |
| Generic failure message; no account enumeration | "Invalid username or password"; dummy-hash comparison for unknown users; forgot-password answers the same for every request | `auth.controller.ts`, `passwordReset.ts` |
| Throttle guessing | Rate limits per login + address and per address; PIN limits per operator; forgot / reset limited | `app.ts`, `platform.routes.ts` |
| Store passwords with a slow salted hash | bcrypt cost 12 | `utils/password.ts` |
| Forgot password: random single-use token, short expiry, stored hashed, same answer either way, sessions ended after reset, notify the user | 256-bit token, SHA-256 stored, 30 minutes, one use (claimed in a transaction), newer link cancels older ones, all sessions revoked, "password changed" e-mail | `modules/auth/passwordReset.ts`, `platform/adminPasswordReset.ts` |
| Changing a password needs the current one; notify | Profile asks for the current password; other devices signed out; e-mail notice when the account has an address | `auth.controller.ts changePassword` |
| Sessions: HttpOnly secure cookies, rotate, idle and absolute timeouts, sign out everywhere | Existing design (rotating refresh token, 15-min access token in memory, idle 7 d / 30 min shared device, 30 d absolute) | `modules/auth/session.ts` |
| Accessible: labels, errors announced, keyboard usable, large targets | `FormField` ties label, hint and error to the control (`aria-describedby`, `aria-invalid`); tablet keys 64 px; PIN pad works with a keyboard and announces progress | `FormField.tsx`, `NumPad.tsx` |

## The screens

| Screen | Path | Has |
|---|---|---|
| Staff sign-in | `/login` | company code (or the company from the subdomain), username, password with show / hide, **Forgot password?**, shared-device option, link to tablet sign-in and to sign-up |
| Forgot password (staff) | `/forgot-password` | company code + username or e-mail → one neutral answer; no-e-mail accounts are told to ask HR / their admin |
| Set a new password (staff) | `/reset-password?token=…` | link checked first ("expired / used" page with a way to ask again), new password + strength + repeat |
| First sign-in / after an HR reset | `/change-password` | new password + strength + repeat; nothing else is allowed until done |
| Profile → change password | `/profile` | current password, new + strength + repeat |
| Session ended (dialog over the page) | — | password with show / hide, forgot link that opens in a new tab so the page and typed work stay |
| Shop-floor tablet | `/t/login` | company set once per tablet, machine PIN, operator PIN — show / hide PIN, keyboard input, "Forgot your PIN? Ask your supervisor or HR" |
| Customer portal | `/portal/login` | customer code, access token with show / hide, what to do when it is lost |
| Super admin sign-in | `/platform/login` | e-mail, password with show / hide, **Forgot password?** |
| Super admin forgot / reset | `/platform/forgot-password`, `/platform/reset-password` | same rules as staff |
| Company sign-up | `/signup` | admin password with show / hide and strength (checked against the company and contact names) |

## Not done (and why)

- **Two-factor sign-in (TOTP / passkeys)** — recommended for super admins and company Admins next (OWASP ASVS L2
  asks for it on privileged accounts). Needs an authenticator-app enrolment flow and recovery codes.
- **Breached-password check against a large online list** (e.g. Have I Been Pwned k-anonymity API) — the built-in
  list covers the most common passwords without sending anything outside; add the API check if the server may call
  out.
- **Self-service reset for accounts without e-mail** (most shop-floor staff sign in with an employee ID) — they get a
  new password from HR / their admin, as before. SMS would need a paid gateway.
