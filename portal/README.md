# Portal

The site is built on GitHub and served by Render.

The editor where Raé changes the Branches Bible Club website herself: every text in English and Dutch, sections, layout, colours, fonts, lessons, photos and the Google title/description.

Open it from the **Log in** link in the footer, or go to `/portal/`.

| File | What it does |
|------|--------------|
| `index.html` | Login page. Checks the password against `auth.json`. |
| `editor/index.html` + `editor.js` | The editor, at `/portal/editor/`. |
| `lib.js` | Login, session, password hashing and the GitHub API. |
| `portal.css` | Shared portal styles. |
| `auth.json` | Login email, salted password hash and (after connecting) the GitHub token, locked with the password. |

## How it works

1. The editor loads the real source files, `src/site.html` and `src/lessons.json`, from GitHub. On `localhost` (VS Code Live Server) it uses your local copy instead.
2. You click something in the preview and change it in the inspector on the right, or double-click text to type straight on the page. Every change is autosaved as a **draft on this device**. Undo/redo: the arrows, or Ctrl/⌘ Z and Shift Ctrl/⌘ Z.
3. **Publish** commits the changed files (plus new photos in `assets/uploads/`) to GitHub in one commit.
4. The GitHub Action in `.github/workflows/build.yml` runs `python3 build.py`, commits `index.html` and `nl/index.html`, then calls the Render deploy hook. Render serves the new pages a few minutes later.

Where edits are stored in `src/site.html`:
- texts: directly in the `<span lang="nl">` / `<span lang="en">` pairs;
- styles from the inspector: inline `style="…"` on the element;
- hide / show per device: classes `px-hidden`, `px-hide-d|t|m`;
- colours, fonts and size, plus the styles for added sections: `<style id="portal-theme" data-portal='{…}'>` in the head.

## First-time setup (once)

1. **Merge this branch into `main`.** Render then serves the portal and the Action starts building on each push.
2. In the repo on GitHub: **Settings → Actions → General → Workflow permissions → Read and write**. This lets the Action commit the built pages.
3. **Render:** add the deploy hook as a repository secret: **Settings → Secrets and variables → Actions → New repository secret**, name `RENDER_DEPLOY_HOOK`, value = the hook URL. Then in Render, turn **Auto-Deploy off** for the site, so it deploys once, after the build. Never put the hook in the code: the repo is public.
4. Create a **fine-grained personal access token** on GitHub (your profile → Settings → Developer settings → Personal access tokens → Fine-grained):
   - Repository access: only `branchesbibleclub`
   - Permissions: **Contents: Read and write**
   - An expiry of a year is fine. When it expires, publishing says so: just connect a new one.
5. Log in at `/portal/?setup` (the block is hidden without `?setup`) → **Settings → Publishing → Connect GitHub**. Paste the token and type the portal password. The token is locked with the password and saved in `auth.json`. After that, publishing works on every device Raé logs in on.

## Registrations

Everyone who fills in the "Join us" form on the website shows up in the **Registrations** tab: name, email, date and page language, newest first. You can copy all email addresses, download the list or remove someone.

**Never store registrations in this repo: it is public.** They live in MongoDB, behind the small API in `server/`. Setup: `server/README.md`.

- Visitors can only add themselves. Reading and removing needs the portal password, which the server checks against `auth.json`.
- The server address is `api` in `auth.json`, and `FORM_ENDPOINT` in `src/site.html` for the form. Another server? Change both. The portal itself shows no setup.
- The same email address is added once. Nobody gets an automatic email: you send the details yourself.
- Logged in to the portal = the list opens by itself, for 30 days. The login page hands the password to the editor once. After that the server asks GitHub if the unlocked token may publish to this repo. So everyone with write access to the repo can open the list. Only if both fail does the tab ask for the password.

## Login security (read this)

The site is static (built on GitHub, served by Render) and has no server code, so the login is checked in the browser:
- `auth.json` holds a salted PBKDF2-SHA256 hash (310,000 rounds) of the password. It's public, which is fine **only because the password is long and random**. Keep it that way.
- The GitHub token is encrypted (AES-GCM) with a key made from the password. Without the password nobody can publish.
- Someone could open `/portal/editor/` without logging in and play with it, but they can't publish. The token is the real key.

**Forgot the password?** In the repo folder run:

```sh
python3 tools/set_password.py rae@biblestudy.com
```

Then commit and push `portal/auth.json`, log in with the new password and connect GitHub again (resetting removes the locked token).

## Working on it in VS Code

- Start **Live Server** in the repo folder and open `http://127.0.0.1:5500/portal/`. Locally the editor reads `src/` from your disk, but **Publish still sends to GitHub**. To test publishing safely, use Settings → Repository & branch to point at a test branch.
- `window.__bbcEditor` in the browser console gives you the editor state (`S`), `serialize()` and `parseTpl()`.
- Changing `build.py` labels? Mirror them in `LABELS` at the top of `editor.js`. The preview renders lessons with the same HTML as `render_lessons()` in `build.py`.
- If you edit `src/site.html` by hand, keep the `<span lang="nl">…</span><span lang="en">…</span>` pattern. The editor relies on it to show both languages.
