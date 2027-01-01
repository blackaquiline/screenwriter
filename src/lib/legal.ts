/**
 * The privacy policy and terms, shown in a window from the Home page's footer (components/LegalFooter.tsx)
 * and from the public homepage's footer (worker/index.ts).
 *
 * The privacy text describes what the code really does. When something new is stored or sent
 * anywhere, change it here too, along with LEGAL_UPDATED.
 */

export const SITE_NAME = 'WP Screenwriter'
export const CONTACT_EMAIL = 'script@workingprint.com'
export const LEGAL_UPDATED = 'January 1, 2027'

/** A paragraph, or a list of points. The contact email in either becomes a link. */
export type LegalBlock = string | string[]
export interface LegalText {
  title: string
  intro: string
  sections: { heading: string; body: LegalBlock[] }[]
}
export type LegalPage = 'privacy' | 'terms'

export const LEGAL: Record<LegalPage, LegalText> = {
  privacy: {
    title: 'Privacy',
    intro: `This explains what ${SITE_NAME} keeps, where it is kept, and who else is involved. "We" means the people who run ${SITE_NAME}. We don't show ads, use analytics or tracking cookies, or sell your information, and we don't use your writing to train AI.`,
    sections: [
      {
        heading: 'If you write without an account',
        body: [
          'The free version keeps your scripts, documents and settings in your browser, on your device. They are not saved to our site. If you clear your browser data or lose the device, they are gone unless you downloaded a copy.',
        ],
      },
      {
        heading: 'If you have an account',
        body: [
          'The main copy of your work is still in your browser. While you are signed in, these are also saved to our site automatically, so you can open them on another computer:',
          [
            'Your scripts and documents, including their notes, comments and cover pages.',
            'Your projects and folders, which files are in them, and which files are in your recycle bin.',
            'Words you add to the spelling dictionary.',
          ],
          'Draft snapshots are not saved to our site. They stay in the browser where you made them.',
          'To run your account we also keep:',
          [
            'Your username, and up to five earlier ones if you change it.',
            'A salted hash of your password, which lets us check it without storing the password itself.',
            'The key that matches your authenticator app, and hashes of your backup codes and trusted devices.',
            'When your account was created, when you last signed in, and how many saves you make each day.',
          ],
          "We don't ask for your real name, email address or payment details to use the app.",
        ],
      },
      {
        heading: 'Where it is stored and who can see it',
        body: [
          'Our site and its database run on Cloudflare. Your work travels over an encrypted connection and is encrypted where it is stored. Cloudflare holds the keys to that storage. This is not end-to-end encryption, so it is technically possible for us to reach files saved to our site.',
          "Other account holders can't see your files. The admin page shows your current and earlier usernames, account dates, whether an authenticator is set up, and how many files you have saved and their total size. It doesn't show what you wrote. We would only look at saved files if you ask for help with them, to fix or protect the service, or if the law requires it.",
          'The admin can reset your password or authenticator, and can delete your account.',
        ],
      },
      {
        heading: 'When information goes to someone else',
        body: [
          [
            'Cloudflare delivers every page, so it handles technical details such as your IP address, browser type and connection errors.',
            'Thesaurus: when you right-click a word, or click or search for one with the Thesaurus tab open, our server sends that word or short phrase to Datamuse or WordHippo to find synonyms. We don\'t send them your name, your file or your IP address.',
            'Google Fonts: our public homepage loads its fonts from Google, which receives your IP address and browser details. The writing app uses fonts from our own site.',
            'Google Drive backup is optional. If you use it, your browser loads Google\'s sign-in and sends your backup straight to your Google Drive. The app can only see Drive files it created, and the access Google gives it is not stored on our site. Where each backup is on your Drive is saved with the file, so the app can link to it from any computer. Your Google Client ID, which is not a password, is saved with your account. After you start a backup, changed files are also backed up automatically in that tab for about an hour.',
            "Reading aloud uses your browser's own voices. Some browsers send the text to an online service to create the speech.",
          ],
          'Spelling and grammar checks run in your browser. Your text is not sent anywhere for them.',
          'We may also share information if the law requires it.',
        ],
      },
      {
        heading: 'Cookies and browser storage',
        body: [
          'We only use cookies for signing in:',
          [
            'Two keep you signed in and tell the app whose files to show, for up to 30 days.',
            'One holds your place between your password and your code, for up to 20 minutes.',
            'One remembers a device you chose to trust, for 90 days.',
          ],
          'Your browser\'s storage holds your files, draft snapshots, projects and settings. To limit password guessing, we also count sign-in tries using a scrambled form of your IP address and username. Those counts run out within an hour and are cleared as later sign-ins happen.',
        ],
      },
      {
        heading: 'Keeping and deleting',
        body: [
          'We keep your files and account until they are deleted. Archiving a file keeps it.',
          'Deleting a file moves it to your recycle bin, where you can restore it for 14 days. It is still kept in your browser and, with an account, on our site during that time. The first time the app runs after the 14 days, it deletes the file for good from both. That happens sooner if you delete it from the recycle bin yourself, or if the bin holds more than 100 files, when the oldest deletions go first.',
          `To delete your account, email ${CONTACT_EMAIL}. That removes your account, your files saved to our site, including the recycle bin, your dictionary and your authenticator.',
          'Cloudflare can keep recoverable database backups for up to 30 days after a file or an account is deleted for good.`,
          'Copies in your browser and in your Google Drive are yours to remove. On a shared computer, choose "Sign out and remove my files" when you finish, because simply signing out leaves your files, and your recycle bin, in that browser.',
        ],
      },
      {
        heading: 'Your choices',
        body: [
          `You can download your work at any time from the app. You can also email ${CONTACT_EMAIL} to ask what we hold about you, or to have it corrected, copied or deleted. If you email us, we will have your address and what you wrote, and we use them to reply.`,
          `${SITE_NAME} is not meant for children under 13. If you believe a child has an account, tell us and we will delete it.`,
        ],
      },
      {
        heading: 'Changes and contact',
        body: [`If this changes, we will post the new version here with a new date. Questions are welcome at ${CONTACT_EMAIL}.`],
      },
    ],
  },
  terms: {
    title: 'Terms',
    intro: `These are the terms for using ${SITE_NAME}, both the free version and with an account. By using it, you agree to them. "We" means the people who run ${SITE_NAME}.`,
    sections: [
      {
        heading: 'Your writing belongs to you',
        body: [
          'You keep all ownership and rights in everything you write, import or upload. We claim no ownership, credit or share of anything you make with it.',
          'You only give us permission to store, copy and send your files as needed to run the features you use, such as saving to our site and opening your work on another computer. That permission ends when the files are deleted, apart from backups that expire on their own.',
          "We won't publish your work, sell it, or use it to train AI.",
        ],
      },
      {
        heading: 'Accounts',
        body: [
          'You can write in the free version without an account. Accounts are free and are set up by the admin.',
          `Keep your password, authenticator and backup codes private, and don't share your account. You are responsible for what happens under it. If you think someone else got in, change your password and email ${CONTACT_EMAIL}.`,
          'Accounts have limits on how many files and how much data can be saved to our site. We may change those limits.',
        ],
      },
      {
        heading: 'Keep your own copies',
        body: [
          'Your browser holds the main copy of your work, and browsers can lose data. Saving to our site helps, but it is not a guaranteed backup. Download or back up anything you would not want to lose, especially in the free version.',
        ],
      },
      {
        heading: 'Fair use of the service',
        body: [
          'Please don\'t:',
          [
            'Break the law or violate other people\'s rights, including their copyright and privacy.',
            'Store or spread malware, or material that sexually exploits children.',
            "Try to get into other people's accounts or files, or get around security or limits.",
            'Overload the service, or use automated tools to pull data from it.',
          ],
          'Fiction can go to dark places, and these rules are not about the subjects you write about.',
        ],
      },
      {
        heading: 'Other services',
        body: [
          'Some features rely on other companies, such as Google Drive for backups and Datamuse and WordHippo for synonyms. Their own terms apply to what they provide, and we are not responsible for them. The Privacy page explains what is sent to them.',
        ],
      },
      {
        heading: 'Our part',
        body: [
          `The ${SITE_NAME} name, design and software belong to us or to the people who license them to us. You may use the app to write, including for paid work, but these terms don't give you rights to the app itself.`,
        ],
      },
      {
        heading: 'Changes and ending',
        body: [
          'We may change, pause or stop any part of the service. You can stop using it at any time and ask us to delete your account.',
          'We may suspend or delete an account that breaks these terms or puts the service or other people at risk. When we reasonably can, we will give you a chance to download your work first.',
        ],
      },
      {
        heading: 'No guarantees',
        body: [
          `${SITE_NAME} is provided free, "as is" and "as available". To the fullest extent the law allows, we make no warranties of any kind, including that it will always work, be free of errors, keep your files safe from loss, or suit a particular purpose. Check formatting, spelling and page counts yourself before you submit your work anywhere.`,
          'To the fullest extent the law allows, we are not liable for lost work, lost profits, or any indirect or consequential loss that comes from using the service or not being able to use it.',
          "Some places don't allow limits like these, so parts of this may not apply to you. Nothing here takes away rights the law says you can't give up.",
        ],
      },
      {
        heading: 'Updates and contact',
        body: [
          `If these terms change, we will post the new version here with a new date. If you keep using ${SITE_NAME} after that, the new terms apply. If one part of these terms can't be enforced, the rest still applies. Questions are welcome at ${CONTACT_EMAIL}.`,
        ],
      },
    ],
  },
}
