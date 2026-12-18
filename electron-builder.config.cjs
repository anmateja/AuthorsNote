// electron-builder settings for the Windows desktop app.
//
// This is a script rather than a "build" section in package.json so that code
// signing can switch on only when its settings are present. Local builds
// (`npm run desktop:dist`) work without them and are simply unsigned;
// `npm run desktop:release` requires them (see scripts/release.mjs).

const env = process.env;

/**
 * Azure Artifact Signing (formerly Trusted Signing). The account and
 * certificate-profile names come from the Azure portal; the login itself is
 * read by Microsoft's signing tool from AZURE_TENANT_ID, AZURE_CLIENT_ID and
 * AZURE_CLIENT_SECRET.
 */
const signing =
  env.AZURE_TENANT_ID && env.AZURE_CLIENT_ID && env.AZURE_CLIENT_SECRET &&
  env.AN_SIGN_ENDPOINT && env.AN_SIGN_ACCOUNT && env.AN_SIGN_PROFILE && env.AN_SIGN_PUBLISHER
    ? {
        endpoint: env.AN_SIGN_ENDPOINT, // e.g. https://eus.codesigning.azure.net/
        codeSigningAccountName: env.AN_SIGN_ACCOUNT,
        certificateProfileName: env.AN_SIGN_PROFILE,
        // Must match the certificate's subject name exactly. It's also written
        // into the app so the updater only installs updates signed by this publisher.
        publisherName: env.AN_SIGN_PUBLISHER,
      }
    : undefined;

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.authorsnote.app',
  productName: 'AuthorsNote',
  directories: { output: 'release' },
  files: ['dist/**/*', 'electron/**/*', 'package.json'],
  win: {
    target: ['nsis'],
    // Multi-size icon: the simplified quill for 16-48 px, the full A/N icon for larger sizes.
    icon: 'build/icon.ico',
    ...(signing ? { azureSignOptions: signing } : {}),
  },
  nsis: { oneClick: false, allowToChangeInstallationDirectory: true, perMachine: false },
  fileAssociations: [
    { ext: ['an', 'nwd'], name: 'AuthorsNote document', description: 'AuthorsNote document', role: 'Editor' },
  ],
  // Where releases are published, and where the installed app looks for updates
  // (written into the app as resources/app-update.yml). This is the code repo itself, which
  // has to be public before the first release is published: the updater can't sign in to read a private repo.
  publish: [
    {
      provider: 'github',
      owner: env.AN_RELEASE_OWNER || 'anmateja',
      repo: env.AN_RELEASE_REPO || 'AuthorsNote',
      // Releases start as drafts: nobody gets an update until you press Publish on GitHub.
      releaseType: 'draft',
    },
  ],
};
