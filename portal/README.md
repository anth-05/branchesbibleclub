# Portal (design)

The editor where Raé can change the Branches Bible Club website herself: text, sections, colours, fonts, lessons and photos.

**This folder is design only.** The screens look and feel real, but nothing is saved and the password is not checked.

| File | What it is |
|------|------------|
| `index.html` | Login page. The footer's "Log in" link opens it. |
| `editor.html` | Wix-style editor: top bar, tool rail, tool panel, live preview, inspector. |
| `portal.css` | Shared portal styles (same colours and fonts as the site). |

## Try it in VS Code

Open the repo folder and start the **Live Server** extension, then go to `/portal/`.
The preview has to run from a local server. Opened as a plain file, the browser blocks clicking and editing inside the preview.

In the design you can already:
- switch the preview between desktop, tablet and phone, and between EN and NL;
- click any heading, text, button or picture in the preview and change its text, size, font, colour, alignment and spacing;
- change the site colours, pick a palette and change the fonts and text size;
- hide sections, and open the Publish dialog to see a list of what changed.

## To build next (functionality)

1. **Real login.** A static GitHub Pages site can't keep a password secret, because everything in the repo is public. Never put the password in these files. Options:
   - **Decap CMS** (free, works with GitHub Pages): log in with GitHub or Netlify Identity. Edits become commits.
   - **Supabase Auth** or **Firebase Auth** (free tiers): email + password login, checked on their server.
   - **Cloudflare Access** in front of `/portal/` (email one-time codes).
2. **Save edits as data.** Store each change in a JSON file (for example `src/content.json` for texts, `src/theme.json` for colours and fonts) instead of editing the HTML directly.
3. **Rebuild.** Teach `build.py` to read those JSON files: texts into `src/site.html`, theme values into the `:root` CSS variables, lessons from `src/lessons.json`.
4. **Publish.** Commit the changed JSON files to GitHub (through the CMS or the GitHub API). A GitHub Action can run `python3 build.py` and deploy.
5. **Undo / redo.** Keep a list of changes in the editor. Git history gives you older versions too.
6. **Uploads.** Save photos to `assets/` through the same commit flow. Compress them to WebP first.

Account in the design: `rae@biblestudy.com`. The password was shared privately and is not stored anywhere in this repository.
