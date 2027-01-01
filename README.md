# Screenwriter

A fast, distraction-free screenwriting app in the browser. See `docs/ROADMAP.md` for the structure and phase plan.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```

The build is a static site (`dist/`). `wrangler.jsonc` deploys it to Cloudflare Workers: connect this repo in the Cloudflare dashboard (Workers & Pages > Create > Import a repository) with build command `npm run build` and deploy command `npx wrangler deploy`.

### Hosting on your own subdomain (Cloudflare Pages)

To serve the app at a subdomain whose DNS stays with another host (for example `script.workingprint.com` on DreamHost), deploy it as a Cloudflare Pages project instead. Pages accepts a single CNAME record from any DNS provider.

- Build command: `npm run build:pages` (builds `dist/` and bundles `worker/` into `dist/_worker.js`)
- Build output directory: `dist`
- Bindings (Settings > Bindings): KV namespace `USERS`, D1 database `CLOUD`
- Secrets (Settings > Variables and Secrets): `AUTH_USER`, `AUTH_PASSWORD`
- Custom domain: add the subdomain in the Pages project, then add the CNAME record it shows at your DNS host

## Accounts

- The Account button next to the file menu opens one window with the file list, account settings and, for the admin, everyone's accounts. It shows the same `/account` and `/admin` pages described here, so change those pages to change the window. In the free version it has the file list and how to sign in.
- The admin account is set by the Cloudflare secrets `AUTH_USER` and `AUTH_PASSWORD`.
- The admin can create, reset and delete other accounts at `/admin` (Account > Manage accounts). They are stored in the `USERS` KV namespace with PBKDF2 password hashes. Wrangler creates that namespace on the first deploy.
- Anyone signed in to one of those accounts can change their own username and password at `/account` (Account > Account settings). Both need their current password. A new username takes their cloud scripts, dictionary and browser scripts along, and their old username stays reserved so nobody else can take it. The admin's own sign-in stays in the Cloudflare secrets.
- Other accounts can write but can't open `/admin`. Each person's scripts are kept in their own browser storage space.
- The free version at `/write` needs no account.
- Password guesses are limited: 10 wrong ones per 15 minutes from one address, and 50 an hour for one account.
- Login cookies are signed with a random key the site makes on first use and keeps in the `CLOUD` database. Deleting the `signing_key` row in `auth_settings` and redeploying signs everybody out.
- Account > Sign out > Sign out and remove my files (for shared computers) saves to the site, signs out, then erases that person's files and draft snapshots from the browser.

### Authenticator codes

Signing in takes the password and a 6-digit code from an authenticator app (standard TOTP). There is nothing to configure: codes are on wherever the `CLOUD` database is bound, and people without an authenticator set one up at their next sign-in by scanning a QR code.

- Setup shows ten backup codes, once. Each works one time in place of the app.
- At `/account`, people can switch to a new phone or get new backup codes (password and a code needed).
- "Trust this device" on the code page skips the code (never the password) in that browser for 90 days. It ends early when the password or authenticator changes, with "Stop trusting all devices" at `/account`, or for that browser with Sign out and remove my files.
- Someone who lost both: the admin resets their authenticator at `/admin`.
- Admin who lost both: change `AUTH_PASSWORD` in Cloudflare and redeploy. The admin authenticator only counts with the password it was set up with, so the next sign-in sets up a new one. This also happens after any routine change of that password.

`npm run test:auth` checks all of this against a local copy of the worker.

## Cloud save

Signed-in people's scripts are also saved to the site (the `CLOUD` D1 database), so they can open them on any computer. The browser stays the main copy; changes are sent about once a minute and when the tab is hidden. Limits per person: 25 scripts and 25 MB (admin: 100 scripts, 100 MB), at most one save per script every 10 seconds, and 1,500 saves a day. Scripts are gzipped before they are stored. If a script was changed on two computers, the other version is kept as a separate script. The free version at `/write` doesn't use cloud save.

## Home, projects and folders

Signed-in people land on the Home page: a grid (or list) of their projects, folders and files. The Files tab of the Account window shows the same list (`src/components/ScriptsHome.tsx`). The address says what is showing (`#in=<id>` for a project or folder, `#file=<id>` for an open file), so Back and refresh work. The free version has projects and folders in its file list, but no Home page.

- "Currently working on", at the top, features the scripts and documents marked with "Mark as working on" in a file's menu. Each shows its title page (or first page) and details. The marks are stored with the projects and folders, not in the files, so they follow the person to other computers. An archived file leaves the section and returns to it when restored.
- Projects, folders and "Currently working on" can be put in any order: drag a card's grip, use the arrow keys on the grip, or use Move to front, Move earlier and Move later in the card's menu. The order is stored with the projects and folders (`orders` in `src/lib/libraryModel.ts`), one per group, and the newest wins. New projects and folders go last, newly marked files first. "Sort by name" or "Newest first" beside the heading goes back to the usual order.
- Projects hold files and folders. A folder can be in a project or stand on its own, but not inside another folder.
- A project's icon and color can be changed: click the icon on the project's page, or choose Icon and color in the project's menu. The icon is one of a built-in set or any emoji (`src/components/ProjectIcon.tsx`). Both are stored with the project, and until a color is picked each project gets one automatically.
- Which file is where is stored apart from the files (`src/lib/library.ts`, the `library` table), so moving a file never changes it. When two computers both made changes, they are combined and the newest change to each project, folder or file's place wins.
- Deleting a project or folder never deletes files. Files in a folder go to its project, and files in a project go back to no project.
- Google Drive backups use Drive folders that match the projects and folders (see below), and a restored copy goes back to its project or folder.

## Privacy and terms

The text is in `src/lib/legal.ts`. The Home page's footer and the public homepage's footer both show it in a window (`/home#privacy` and `/home#terms` open it directly). The privacy text describes what the code does, so when a feature stores or sends something new, update it and `LEGAL_UPDATED` in the same change.

## Naming new documents

A new document (not a screenplay) is named after its first line of text while that line is being written, cut to about 60 characters. Once there is text after that line, the name stays. `autoTitle` on the file marks a document that is still following its first line. Renaming, importing, duplicating or restoring clears it, and documents made before this existed never had it (`autoTitled` in `src/lib/document.ts`).

## Recycle bin

Deleting a script or document moves it to the recycle bin (the button beside Archived in the file list). From there it can be restored or deleted for good, one at a time, several together, or all with Empty bin. A file is deleted for good 14 days after it was deleted, and when more than 100 files are in the bin, the oldest deletions go first (`BIN_DAYS` and `BIN_MAX` in `src/lib/libraryModel.ts`).

- Which files are deleted is stored with the projects and folders, not in the files, so it follows the person to other computers and the newest of a deletion and a restore wins. A restored file is back in its project or folder, or in no project if that is gone.
- A file that was changed after it was deleted, on another computer or in another tab, comes out of the bin by itself, so newer writing is never thrown away.
- The app empties the bin, not the site: overdue files go the first time the app runs after their 14 days. A signed-in app asks the site what other computers did before it empties anything.
- Files in the bin don't count toward the number of files the site keeps for a person, but they do count toward the storage size.
- `npm run test:bin` checks the rules and the site's side of them.

## Google Drive backup

Open it from a file's menu or from Account > Google Drive backup. "Back up now" in the Saved popup opens it and starts a backup. The Client ID is saved to the account with the projects and folders (`google` in `src/lib/libraryModel.ts`), so it is entered once. Before 2027 it was kept per browser (`sw:gclient`); a browser that has one shares it the next time its owner opens the app there. what was backed up, when and where is kept in each file (`drive`), so the window can show it on any computer.

- "Back up this script" saves one file. "Back up now" saves every file that isn't in the recycle bin, skips ones that haven't changed, and makes a Drive folder for every project and folder, even empty ones (`src/lib/backup.ts`).
- Drive folders carry the project's or folder's id (`appProperties`), so renaming or moving one in the app renames or moves the same Drive folder at the next backup. Files and folders someone moved out of the app's folders on Drive stay where they put them.
- After a backup, changed files are backed up every 5 minutes while the tab is open (`autoBackup`). Google's permission lasts about an hour and can only be renewed after a click, so it then waits for the next "Back up now".
- Nothing is ever deleted on Drive. The folder of a deleted project stays there.
- Each backup names the project and folder it was in. A restored copy brings them back if this account has never had them, but not if they were deleted.
- `npm run test:drive` checks the folder rules against a stand-in for Drive.

## Archiving

In the file list, tick several scripts or documents to archive, export (as one .zip), duplicate or delete them together. Archiving only sets `archivedAt` on the file: nothing is removed, it is saved to the site and included in Google Drive backups like the rest of the file, and it can be restored from the Archived view. Archived files still count toward the cloud limits.
