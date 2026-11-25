# Releasing the desktop app

This covers the one-time setup you have to do yourself (a GitHub token, and code
signing through Azure), then the steps for each release.

| Part | When | Time |
|---|---|---|
| [A. GitHub token for releases](#a-github-token-for-releases) | once | ~5 minutes |
| [B. Code signing (Azure Artifact Signing)](#b-code-signing-with-azure-artifact-signing) | once | ~1 hour, plus waiting days for identity checks |
| [C. Each release](#c-each-release) | every release | ~10 minutes |

You can do A and C without B: `npm run desktop:release -- --unsigned` publishes unsigned
updates. Users then see Windows' "unknown publisher" warning when installing, but
automatic updates still work.

---

## A. GitHub token for releases

Installed apps download updates from the **Releases** page of the `AuthorsNote` repo
(`github.com/anmateja/AuthorsNote`), the same repo as the code.

**The repo must be public before you publish the first release.** The updater has no way to
sign in, so a private repo's releases can't be downloaded by anyone but you. While the repo is
private you can still build and upload drafts (the token below works either way), but nobody
else can install or update. Making it public is your decision; do the "Going open source"
steps on the to-do list first.

1. **Create a token** that lets the release script upload to the repo, and nothing else.
   1. Click your profile picture → **Settings** → **Developer settings** (bottom of the left
      menu) → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   2. Name: `AuthorsNote releases`. Expiration: 1 year (set a reminder to renew it).
   3. Repository access: **Only select repositories** → `AuthorsNote`.
   4. Permissions → Repository permissions → **Contents: Read and write**.
   5. Click **Generate token** and copy it now; GitHub won't show it again.
2. **Save it for the release script.** In the `nano-writer` folder (the project folder on your
   computer, which still has its old name):
   ```bash
   copy .env.release.example .env.release
   ```
   Open `.env.release` and paste the token after `GH_TOKEN=`.
   `.env.release` is git-ignored. Never commit it or paste it anywhere public.

---

## B. Code signing with Azure Artifact Signing

**Why sign?** Unsigned installers make Windows warn "Windows protected your PC… unknown
publisher", and many people stop there. A signature proves the installer comes from you
and hasn't been changed. The app also uses it to refuse updates that aren't signed by you.

**Why Azure?** Since 2023, code-signing certificates must live in secure hardware, so you
can't just buy a certificate file anymore. Microsoft's cloud service (Azure Artifact
Signing, formerly called Trusted Signing) keeps the certificate for you, costs about
**$9.99/month**, and electron-builder supports it directly.

**Before you start, check that you qualify.** Microsoft's rules as of late 2026 (check the
[quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart), as they change):
- As an individual, you must live in the **United States or Canada**. Organizations elsewhere can qualify.
- You need a government-issued photo ID, and your Azure billing account must be type
  **Individual**, with the **same legal name and address as your ID**.
- It needs a paid (pay-as-you-go) Azure subscription; free and trial ones don't work.
  Billing starts when you create the signing account, even if identity checks fail.

The certificate will show your **verified legal name** as the publisher. In Azure, Microsoft
is renaming "Trusted Signing" to "Artifact Signing", so some screens may show either name.

1. **Azure account.** Sign up at [azure.microsoft.com](https://azure.microsoft.com) and create a
   **pay-as-you-go** subscription. Make sure the billing name and address match your ID.
2. **Turn on the signing service.** In the [Azure portal](https://portal.azure.com): **Subscriptions** →
   your subscription → **Resource providers** → search `Microsoft.CodeSigning` → **Register**.
3. **Create a signing account.** Search the portal for **Artifact Signing** (or **Trusted Signing**)
   → **Create**.
   - Resource group: **Create new** → `authorsnote-signing`
   - Account name: e.g. `authorsnotesigning` (→ `NW_SIGN_ACCOUNT`)
   - Region: one near you, e.g. East US
   - Pricing tier: **Basic**
   - Create it. When it's done, open it; on its **Overview** page copy the **Account URI**
     (for example `https://eus.codesigning.azure.net/`) (→ `NW_SIGN_ENDPOINT`).
4. **Let yourself request identity validation.** In the signing account: **Access control (IAM)** →
   **Add → Add role assignment** → role **Artifact Signing Identity Verifier** (or "Trusted Signing
   Identity Verifier") → assign it to **your own user** → **Review + assign**.
5. **Verify your identity.** In the signing account: **Identity validations** → **New identity** →
   **Individual** → **Public**. Fill in your legal name and address exactly as on your ID, submit,
   and follow the emailed link to verify with your ID and a selfie. This can take hours or days.
   Wait until the status says **Completed**.
6. **Create a certificate profile.** In the signing account: **Certificate profiles** → **Create** →
   **Public Trust**. Name it e.g. `authorsnote` (→ `NW_SIGN_PROFILE`) and pick your completed identity
   validation. Note the subject name it shows (your legal name, e.g. `CN=Jane Doe…`); put just
   the name part in `NW_SIGN_PUBLISHER`, exactly as shown.
7. **Create a login for the build.** The release script signs as an "app registration", not as you.
   1. Portal → **Microsoft Entra ID** → **App registrations** → **New registration**.
      Name `authorsnote-signing`, "Accounts in this organizational directory only", **Register**.
   2. On its Overview page, copy **Application (client) ID** (→ `AZURE_CLIENT_ID`) and
      **Directory (tenant) ID** (→ `AZURE_TENANT_ID`).
   3. **Certificates & secrets** → **New client secret** → expiry 12 or 24 months (set a reminder)
      → **Add**. Copy the secret's **Value** (not its ID) right away (→ `AZURE_CLIENT_SECRET`).
8. **Allow that login to sign.** Back in the signing account: **Access control (IAM)** → **Add role
   assignment** → role **Artifact Signing Certificate Profile Signer** (or "Trusted Signing Certificate
   Profile Signer") → **Select members** → search `authorsnote-signing` → **Review + assign**.
9. **Fill in `.env.release`** with the seven values marked → above.

The first signed release downloads Microsoft's signing tool (a PowerShell module) automatically.
If that step fails, run PowerShell as yourself and try:
`Install-Module -Name TrustedSigning -Scope CurrentUser`.

**About SmartScreen:** even signed installers can show a SmartScreen warning for a while,
until enough people have downloaded them for Windows to trust them. Signing makes the warning
name you as the publisher and helps that reputation build.

**Don't change the publisher name later.** Once a signed version is installed, it only accepts
updates signed with the same publisher name. If it changes (for example after a legal name
change), existing users would need to download and reinstall manually once.

---

## C. Each release

1. **Start from a clean, up-to-date `main`** with everything merged:
   ```bash
   git switch main
   ```
   ```bash
   git pull
   ```
2. **Raise the version number.** Installed apps only update to a *higher* version. Use the next
   number (0.1.0 → 0.2.0 for new features, → 0.1.1 for fixes):
   ```bash
   npm version 0.2.0
   ```
   This updates `package.json`, commits, and tags the commit `v0.2.0`.
3. **Build, sign and upload** (asks nothing, takes a few minutes):
   ```bash
   npm run desktop:release
   ```
   Or, before signing is set up: `npm run desktop:release -- --unsigned`.
4. **Publish it.** Open `https://github.com/anmateja/AuthorsNote/releases`. You'll see a
   **Draft** with three files: `AuthorsNote-Setup-0.2.0.exe`, its `.blockmap`, and `latest.yml`.
   Click the pencil icon, write a few lines about what's new, and click **Publish release**.
   Until you do, nobody gets the update.
5. **Push the version commit and tag:**
   ```bash
   git push --follow-tags
   ```

Installed apps check 10 seconds after starting and every 4 hours, download the update in the
background, and show "AuthorsNote 0.2.0 is ready to install". It installs when the user clicks
**Restart now**, or the next time they quit.

New users download the installer (`AuthorsNote-Setup-<version>.exe`) from the releases page.
Never delete `latest.yml` from a published release: it's how installed apps find updates.

---

## Testing updates without publishing

You can rehearse an update on your own computer:

1. Build a "newer" version into a folder, e.g.
   `npx electron-builder --config electron-builder.config.cjs --win --publish never -c.extraMetadata.version=0.9.0 -c.directories.output=C:\update-test`
2. In that folder, rename `AuthorsNote Setup 0.9.0.exe` (and its `.blockmap`) to use dashes:
   `AuthorsNote-Setup-0.9.0.exe`. That's the name `latest.yml` expects.
3. Serve the folder, e.g. `npx http-server C:\update-test -p 8090`.
4. In the project folder, create `dev-app-update.yml` (git-ignored):
   ```yaml
   provider: generic
   url: http://127.0.0.1:8090/
   ```
5. Run the app with updates switched on for development:
   ```bash
   set NANOWRITER_DEV_UPDATES=1&& npm run desktop:start
   ```
   After about 10 seconds the "ready to install" banner appears. Don't click **Restart now**
   unless you want the test version installed.
