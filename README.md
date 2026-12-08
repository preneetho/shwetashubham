# Shweta Shubham — Society Website

Static, dependency-free website for **Shweta Shubham Flat Owners Cooperative Maintenance Society Ltd**.

## Files

| File | Purpose |
|---|---|
| `index.html` | The site — HTML, CSS and JS in one file |
| `config.js` | **The only file an admin edits.** Google Sheet ID + cache setting |
| `content.js` | Reads the Google Sheet and re-renders the page |
| `sw.js` | Service worker — lets an installed page work with no internet |
| `manifest.webmanifest` | Name, icons and colours used when installed to a home screen |
| `Shweta-Shubham-Content.xlsx` | Upload this to Google Drive to create the sheet |
| `ADMIN-GUIDE.md` | Step-by-step guide for whoever updates the content |
| `Shweta-Shubham-Guidelines.pdf` | Source guidelines document, linked from the site |
| `images/` | Photos, filed in a folder per section — see `images/README.md` |

Build/test helpers, not needed for hosting: `build-sheet-csv.js`,
`build-sheet-xlsx.js`, `test-roundtrip.js`, `test-failures.js`, `sheet-template/`.
`tools/create-status-form.gs` is a one-time Google Apps Script that creates the
committee's phone-friendly Society Status update form.

No build step, no npm, no CDN. Open `index.html` in a browser and it works.

## Who updates what

- **Content** (notices, committee, timings, fees, rules, photos, checklist,
  resolutions, minutes & notices) — the admin edits a Google Sheet. Nothing
  technical. See **`ADMIN-GUIDE.md`**.
- **Design and layout** — requires editing `index.html`.

Until a Sheet ID is set in `config.js`, the site runs entirely on the content
built into `index.html`. Setting the ID is optional and reversible.

## Where this site is published

**Live:** <https://shwetashubham.in/> — the society's own domain, hosted on
Netlify. The older <https://shwetashubham.netlify.app/> address still works and
redirects here.

### Publishing an update

The site is a set of plain files, so a redeploy is a drag-and-drop:

1. Sign in at <https://app.netlify.com> and open the site.
2. Go to **Deploys**.
3. Drag this whole folder onto the drop area at the bottom of the page.

The new version is live in a few seconds. Netlify keeps every previous deploy,
so a bad update can be undone with **Deploys → (older deploy) → Publish deploy**.

> Content changes made in the Google Sheet do **not** need a redeploy — the site
> picks those up on its own. Redeploy only when a file in this folder changes.

### The address

The society owns `shwetashubham.in`, registered with GoDaddy India. Its
nameservers point at Netlify (`dns1`–`dns4.p09.nsone.net`), so **every DNS
record for the domain — including any future `@shwetashubham.in` email — is
added in Netlify under Domain management → DNS panel**, not at GoDaddy.

Netlify issues and renews the HTTPS certificate on its own. `www` redirects to
the bare domain.

Two things need watching once a year: the **domain renewal** at GoDaddy (set to
auto-renew; if it lapses the address is lost) and the registrant email, which
must stay a working society address — the `.in` registry suspends domains whose
contact email fails verification.

If the address ever changes, update the three tags listed under
[Link preview](#link-preview) below, and re-render the launch poster.

## Moving to GitHub (optional, recommended)

Drag-and-drop works, but it has no history: if someone uploads a broken folder
there is no record of what changed. Putting the files on GitHub and letting
Netlify deploy from there gives the society version history, and every `git
push` republishes the site automatically.

### The account restriction

A **work / Enterprise Managed User account cannot be used for this.** EMU
accounts (logins ending in something like `_microsoft`) cannot create public
repositories, their repos live in a private enterprise tenant the public cannot
reach, and the enterprise blocks third-party apps such as Netlify from
connecting. Use a **personal github.com account** — the society's own, ideally,
so it outlives any one committee member.

### One-time setup

This folder is already a prepared git repository with an initial commit, so
only the remote is missing:

1. Sign in to a personal account at <https://github.com> and create a new
   repository named `shwetashubham`. **Do not** tick "Add a README",
   `.gitignore` or a licence — the repo must start empty.
2. In a terminal in this folder:

   ```bash
   git remote add origin https://github.com/<your-username>/shwetashubham.git
   git push -u origin main
   ```

3. In Netlify: **Site configuration → Build & deploy → Continuous deployment →
   Link repository**, pick GitHub, authorise it, and choose `shwetashubham`.
   Leave the build command empty and the publish directory as `.` —
   `netlify.toml` already declares this.

The existing address keeps working; only the source of the files changes.

### After that

```bash
git add .
git commit -m "Describe what changed"
git push
```

Netlify rebuilds within a minute. Nothing else to do.

> Still true: Google Sheet edits need **no** push and no redeploy. Only changes
> to the files in this folder do.

### Alternative: GitHub Pages instead of Netlify

If you would rather drop Netlify entirely, push the repo as above, then
**Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)` →
Save**. The site moves to `https://<username>.github.io/shwetashubham/`, which
means you must update the three [link preview](#link-preview) tags to that
address. Netlify is the better fit while the committee still wants
drag-and-drop as a fallback.

## Images

`images/` is organised by the section of the site a picture appears in, so it
stays tidy as photos are added:

| Folder | Holds |
|---|---|
| `images/brand/` | `logo.png`, `favicon.png`, `social-card.jpg` |
| `images/hero/` | `building.jpg` — the photo at the top of the page |
| `images/memories/` | Optimised community collage used by the Memories archive card |
| `images/posters/` | The 9:16 guideline posters |
| `images/gallery/` | Amenity photographs |
| `images/events/` | Event photographs, if not linked from cloud storage |

In the Google Sheet, the `file` column accepts either a local file name such as
`poster-parking.jpg`, a public Google Drive share link, or a public OneDrive
share link. For local names, the site adds the section folder itself. Cloud
files must be shared as **Anyone with the link can view**, without requiring
sign-in; paste the ordinary share link and the site converts it for display.

Gallery photos are generated placeholders. To use real ones, drop files into
`images/gallery/` with these exact names — no HTML edit needed:

```
clubhouse.jpg   pool.jpg      gym.jpg         amphitheater.jpg
playarea.jpg    gardens.jpg   reception.jpg   temple.jpg
```

Roughly 1200×800 px, under 300 KB each.

## Link preview

These three tags near the top of `index.html` control the card WhatsApp and
Teams show when the link is shared. They are already set to the live address:

```html
<link rel="canonical" href="https://shwetashubham.in/">
<meta property="og:image" content="https://shwetashubham.in/images/brand/social-card.jpg">
<meta property="og:url"   content="https://shwetashubham.in/">
```

They must stay **absolute** URLs — a relative path produces no preview image.
If the site is renamed or moved to a custom domain, change all three.

## Mobile

Verified with no horizontal scrolling at 360, 390, 414, 768, 1024, 1100, 1280
and 1440 px. The nav collapses to a tap menu below 1080 px, wide tables scroll
sideways with a shadow hint, and tap targets are at least 44 px on touch
devices.

## Still outstanding

The site is live, but these are not finished yet:

- [ ] `SHEET_ID` in `config.js` is still blank — the site runs on built-in content until it is set (`ADMIN-GUIDE.md` Part 1)
- [ ] Forms in the Downloads list point to `#contact` — replace with real PDFs
- [ ] **Resolutions are sample entries** — replace with the society's actual resolutions
- [ ] **Minutes & notices are sample entries** and link to `#contact` — upload the real PDFs and set each `link`
- [ ] NoBrokerhood links are generic — swap in the society's own NBH URL
- [ ] Committee phone numbers are published in full — confirm the committee is OK with that
- [ ] Anything in the Google Sheet is effectively public — keep private data out of it
- [ ] Guidelines PDF version date reads *26 April 2026* — likely should be 2025
- [ ] Football is banned in the play area (4.5) and ball games in tot-lots (5.1) — clarify where football *is* allowed

## Editing content

Normally you don't edit HTML — the admin edits the Google Sheet. See
**`ADMIN-GUIDE.md`**.

To change the *built-in* fallback content, edit `index.html` directly; sections
are marked with comments like `<!-- ============ FEES ============ -->`. After
changing it, regenerate the sheet template so the two stay in step:

```bash
npm install xlsx
node build-sheet-csv.js
node build-sheet-xlsx.js
```

## Tests

```bash
npm install jsdom
node test-roundtrip.js   # sheet-rendered page must match the static page exactly
node test-failures.js    # offline, malformed tabs, HTML injection, widget re-binding, filters
```
