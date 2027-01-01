# Love in a Pop 💌

[Create a letter](https://joshuaroug2083.github.io/love-in-a-pop/#create) · [My chats](https://love-in-a-pop.joshuaredeem.workers.dev/#chats)

Tap **Make your own** to pick a letter type. **Help** opens an eight-part guide. Tap **Listen** to hear the current topic. Four topics have recorded narration. The remaining topics and extra tips use browser read-aloud where available. The instructions never include your password, messages or invite links.

## Choose how to send

- **Letter** makes a reusable link. Add your name or leave it blank. Anyone with the link can read the note. Ordinary notes are encoded in the URL fragment and have no revocation or expiry. Old links still work.
- **Open once** creates an encrypted letter. The first person to tap the open button gets one reading. Closing or reloading the page loses that view. A sender preview does not consume the link. Unopened letters expire in 30 days.
- **Chat** creates an invitation for one other account. Set a shared code of at least eight characters. Make your own account with a separate password of at least ten characters. You can also make the opening letter viewable just once.

Choose **Copy link**, paste into a private conversation and send. Communicate the code separately. Never share your account password. A link opens the account screen. The first other account with both the right code and the invitation can claim it. The app does not verify a legal identity. After the invitation is claimed, only those two accounts can participate.

## Windows

[Download Love in a Pop for Windows](https://joshuaroug2083.github.io/love-in-a-pop/downloads/Love-in-a-Pop.msi?v=1.0.5) · [Open in a browser](https://love-in-a-pop.joshuaredeem.workers.dev/#app)

Open the MSI on Windows 10 or 11 x64 with .NET Framework 4.8 and WebView2 Runtime. It installs for the current user and adds desktop and Start menu shortcuts. The MSI is unsigned. Open the pink heart, choose **My chats** and sign in with your Android username and password. Use the same shared code. For a new chat, choose **Paste an invitation** and press Ctrl+V. In a chat, Enter sends and Shift+Enter adds a line.

The Windows app loads the shared chat UI from the same origin as Android. An InPrivate WebView opens on the code screen. Remembering sign-in saves only the username, account ID, login proof, bookmark key and last room ID with Windows current-user data protection. A separate flag remembers whether you’ve seen the guide. Sign out removes the saved account. Minimizing, closing, locking Windows or sleeping discards the web view.

With a remembered account, the tray uses the inbox endpoint and one-use account socket to check for new mail and confirm delivery. It never opens a room or marks a post read. Alerts need an awake, connected PC with Windows notifications enabled. Right-click the tray heart and choose **Quit** to exit. The app does not start at boot. Web changes load on reopening. For Windows shell upgrades, quit and run the newer MSI.

### Build and test on Windows

Run `dotnet tool install --tool-path windows/build/tools wix --version 5.0.2` once. From the repository root run `.\windows\Build.ps1 -Wix "$PWD\windows\build\tools\wix.exe"`. The script compiles the release with the .NET Framework compiler and packages the pinned WebView2 SDK files and notices. Only the release build writes `downloads/Love-in-a-Pop.msi`.

With the local Worker on 127.0.0.1 port 8799, run `.\windows\Build.ps1 -Mode LocalTest` to exercise two isolated WebView2 sessions, account storage, messaging, tray delivery and sign-out. `-Mode LiveTest` checks only the live launch screen with a fresh temporary profile. The installer has no local origin or test mode.

## Android

[Get the Android app](https://joshuaroug2083.github.io/love-in-a-pop/android/) or [find your chat again](https://joshuaroug2083.github.io/love-in-a-pop/help/).

Open an invitation, paste one on the first screen, or select **My chats**. Use the same account you used in the browser. On your own phone, choose **Remember my sign-in** to pick a chat and unlock it with its shared code. Android stores the account login proof, bookmark key and limited inbox information under an Android Keystore key. The app never saves the account password or shared code. **Lock all** locks every chat. **Sign out** removes the remembered account and cancels background checks.

Allow notifications for private alerts without message previews. With a remembered sign-in, Firebase Cloud Messaging delivers high-priority alerts when the receiving chat is away. Each alert carries a random installation binding and timestamp. The device checks for unread messages and confirms delivery separately. Android keeps a 15-minute fallback for missed pushes and devices without Google Play services. Data saver, battery limits and force-stopping the app can postpone it. Opening the app requires internet. The APK uses Android System WebView to load the private site. Keep WebView up to date.

Starting with version 1.2, the Android app checks for a newer signed release when it starts. Tap **Update** to download it in the app, then confirm the installation in Android. **Later** snoozes that version for one day. **App updates** on the shared code screen and in **My chats** checks at any time. Users of 1.0 and 1.1 install the updater once from the landing page. Keep the current installation to retain the remembered sign-in.

Builds through 1.2.0 share the same unversioned Android bridge. The hosted app offers **Update now** on launch and remembers a dismissal for 24 hours. The link opens the official download page on 1.0 and 1.1 and the native check on 1.2.0. Starting in 1.2.1 the bridge reports the build number. From 1.2.2 the WebView also identifies the build in the user agent, so a delayed account reply can’t trigger the older reminder. Only the built-in updater prompts on these builds. Ordinary web visitors do not see the Android reminder.

When a remembered account has several chats, the app opens **My chats** on a fresh launch. Search names, filter by **Unread** or **Waiting**, or choose **Join with a link**. A notification or a single chat can take you directly to its code screen.

Enter each chat’s code once. Use the back arrow to return to the inbox and tap an unlocked chat to switch directly. The padlock in a chat and **Lock all** in the inbox or code screen lock all conversations in that window. Closing the app, reloading the page or signing out also clears the unlocks. Windows locks on minimize and Android locks when the activity stops, except during system prompts and file selection.

Only the current document holds the short-lived unlocks in memory. Each is tied to the account, chat and participant link. Every switch calls the service to verify membership, expiry and code validity before showing any messages. A changed code requires a fresh unlock for that chat. A browser refresh can retain a limited sign-in for one chat, which still requires its code.

Choose **＋ New chat** from the code screen, **My chats** or the three-dot menu to invite another person using the same account. Each invitation has its own link, code and separate message history. Use **Open my chat** immediately. **Waiting to join** means the second account has yet to unlock the invite. **Joined** confirms it has connected. If you open the link you sent, a matching bookmark takes you to your side. Without a remembered sign-in, a refreshed browser tab can reopen only that chat until you sign in again.

## Chat settings

[Open the web app](https://love-in-a-pop.joshuaredeem.workers.dev/#app) for the same code screen as Android and Windows. The public Pages address remains the download and letter landing page.

Open the three dots at the top and choose **Chat settings**. Choose the display name the other person sees in that conversation or choose Anonymous. A private nickname takes priority for your own chat list and conversation. Clearing it restores their chosen name. Display names use a key derived from the invitation salt in the encrypted bookmark. Private nicknames use a separate room-specific key derived from your account. A browser tab can restore that one nickname key wrapped under the chat key. Neither setting changes the original letter, username or shared code. View-once posts remain anonymous.

Typing taps run locally from the presence indicator. Switch them off in Chat settings or mute both sounds with Sound. Browser alerts need permission and an open, running tab. On Android 1.2.3 or later, **Check Android notifications** refreshes registration and opens the notification controls. A background alert confirms delivery independently of the periodic inbox job. A stale open connection cannot suppress a push indefinitely.

## Use a chat

Copy text, a link, a screenshot or a file and paste into **Message**. On Android 1.2.7 tap the clipboard beside the message or insert an image from a compatible keyboard. On Windows use Ctrl+V and on Mac use Command+V. The app reads pasted content only on request. A copied link stays a link. Choose **Copy image** to paste the picture itself.

Each file has a preview and needs its own tap on **Send**. Text already in the box becomes a caption if it fits. Discarding restores the original text. Longer drafts stay in the message box. Pasted text over 2,000 characters becomes a text file. Files can be up to 30 MB each. Files outside the photo and video preview formats are downloadable attachments with encrypted names. These require **Keep in chat**. Use the browser, Windows 1.0.5 or Android 1.2.7 to save them. Unrecognized extensions get a .download suffix. Only open files you trust.

Run `python tests/paste.py` on a local worker to exercise paste, preview, cancel, encrypted delivery, downloading, storage removal and the Android bridge.

Sign in through **My chats** to return. The creator can copy the invite again until the second account joins. Each participant needs the shared code to unlock the thread. A lost shared code can only be supplied by the other participant. Choose **Change code** in the three-dot menu to change the phrase for both participants. Agree on it outside the chat first. The app checks the old code and asks for the replacement twice. Both people need the new code to reopen the conversation. Either participant can choose **End chat** and confirm to remove it from both accounts. An account with no chats can be deleted from **My chats**.

On private devices, keep **Remember my sign-in** checked. The browser stores the login proof and bookmark key encrypted in IndexedDB with a non-exportable browser key. Anyone using the same browser profile can open your chat list or create a recovery key. Uncheck the option on a shared device. Without it, refreshing a tab may still retain a limited, revocable sign-in for that one chat for up to 24 hours. All chats still require their code after a reload. **Sign out** removes remembered access.

Where email is enabled, choose **My chats → Password recovery → Email**. Verify your address with a six-digit code while signed in. **Forgot password?** accepts your username and previously verified email. Enter the fresh code and choose a new password. Each code expires after ten minutes or five wrong attempts. A reset signs out existing devices. You still need each chat’s shared code.

You can also create a one-use **Recovery key** in My chats. Save it in a password manager. Use it in **Forgot password?** and create a replacement after signing in. A device that is still signed in can set up a recovery method. If you forget your password and have no verified email, saved key or signed-in device, the account cannot be recovered.

Recovery uses a random 128-bit secret. The client derives a separate proof and wrapping key. The server stores the proof verifier and an encrypted copy of the original bookmark key. A successful reset consumes the recovery proof, replaces the login verifier and stores the bookmark key encrypted under the new password. No shared code changes. Previous login credentials and earlier browser grants no longer authorize requests.

Tap underlined web addresses to open them. Tap the three dots on a regular message or caption to copy its text. Opening the newest messages marks earlier ordinary posts as read. View-once items require opening.

In **My chats** and inside the conversation, the creator sees the recipient name they entered. The recipient sees the sender’s chosen name or **Anonymous**. The app never substitutes a username. After a successful unlock, it saves the recipient’s copy of this label encrypted with their account key. Older **Private invitation** entries refresh on the next unlock if the name is still available. A one-time opening letter stays gone, and view-once messages still hide the sender label.

**My chats** updates while open. The pink number beside each name counts messages you haven’t read. Looking at the list leaves them unread. A view-once message counts until you open it. The most recent remaining message from either person puts that chat first. Invitations without messages follow in date order.

**Online** means the other person has this chat visible. **Away** means no visible chat on their side is currently connected. Changes arrive over a private WebSocket and the app checks for updates periodically if it disconnects. Tap **New messages** to return to the latest while reading older posts.

**Typing…** and **Recording voice note…** are temporary activity signals. Drafts and recordings stay local until sent. One tick means sent, two muted ticks mean the other device received the message or a private notification update, and two pink ticks mean the recipient opened the message or caught up to it in the chat. This does not confirm playback. View-once posts disappear when opened.

Swipe right or tap the curved arrow on a regular message or attachment. Tap the quote in a reply to find the original. View-once messages cannot be quoted. A reply references the original by ID, so removing an attachment removes its preview too.

In **Chat settings**, choose **Message notification sound** and tap **Preview**. Double pop is the default. Bubbles, Crystal, Bounce, Spark and Pulse use CC0 effects by Kenney. **Silent** mutes message alerts independently of typing sounds. **Sound** in the menu mutes both. The choice applies to all chats on this device. Android 1.2.4 and Windows 1.0.2 also use that choice for background alerts, subject to system settings. Browser alerts require an open tab and audio permission.

Tap the picture icon for a photo or a video up to **30 MB** (30,000,000 bytes). Preview it and add a caption of up to 500 characters. Tap the arrow to send or the trash can to choose again. View-once captions are released with their attachment and removed with it. Videos keep their original size and sound. Tap **Play video** to download a clip. Playback depends on both browsers supporting the format. MP4 with H.264 is a good choice. The browser reduces photos to JPEG. Tap the timer to choose a view-once duration.

Tap the microphone to start a voice note of up to 60 seconds. Pause and resume, stop to preview, discard with the trash can, or send directly. Holding the microphone lets you release to send, slide left to cancel or slide up for hands-free recording. The waveform is measured on the recording device, encrypted and loaded with the message. Playback supports seeking and 1×, 1.5× and 2× speed.

Tap the smiley face, pick emojis and tap the pink send arrow. English spelling suggestions use a local dictionary and corrections offer Undo. Change them in **Chat settings**. Artwork, typing effects and dictionary attribution are in [credits](vendor/credits.txt).

Choose **My stickers → Make sticker** to turn a photo, GIF or video into a sticker. Drag, zoom, choose a shape, add a few words and save. Pick up to three seconds of a video for a silent loop. **GIFs** also has six animated reactions. The photo button preserves GIF files up to 1.28 MB and opens the maker for larger ones. Save a custom sticker from a regular message using its three dots. View-once content cannot be saved through this menu.

My stickers are encrypted on this device for the signed-in account. Clearing site data or uninstalling can remove them. In **Manage**, web and Windows users can download a selected sticker as WebP. Android 1.2.6 or newer can publish a pack of 3–30 still stickers or 3–30 animated stickers to WhatsApp. The Android provider exposes only exported packs to WhatsApp. Exported copies can persist after sign-out, locking or removal from My stickers.

### Email delivery configuration

Email is off until the Worker has all three secrets. Use a dedicated verified Brevo sender for `RECOVERY_FROM` and a restricted transactional key for `BREVO_KEY`. Both From and Reply-To use the dedicated address. Confirm phone verification, sending authorization and the public return address in Brevo before enabling delivery. Use `wrangler secret put` to configure each secret. Keep `RECOVERY_SECRET` private and stable. Generate this independent value from at least 32 random bytes encoded as base64url. Losing or changing it prevents email recovery until members relink. Never put these values in Git or browser code.

The Worker stores a keyed address digest and an encrypted backup of the account bookmark key. Email recovery trusts the server to release the wrapping key only after verification. The server never receives the shared chat codes. Brevo processes the recipient address and verification code. Run `node --test tests/mail_clock.mjs` on Node 22+ for expiry and attempt limits. For a simulated inbox, run `py tests/mail_recovery.py --prepare`, then `wrangler dev --local --config .wrangler/mail-test.json --port 8798` and `py tests/mail_recovery.py`. Use the regular local Worker on port 8799 for `py tests/studio.py`.

The typing sound starts on **Soft taps**. Open **Chat settings**, choose a sound and tap **Preview** to listen. Six additional CC0 effects from Kenney are bundled with the app. The selection saves on this device. Windows 1.0.1 and newer keep this setting, the mute switches and spelling preferences when the private window closes.

Use a message’s three dots to edit your own regular text or delete your own post for everyone. Delete for me hides a message on your account without freeing shared space. A device that already viewed it may have a copy.

Both participants share **512 MiB per chat**. New attachments can use the first 496 MiB, leaving 16 MiB for text. An empty chat fits 17 videos of 30 MB each. Other messages and unfinished uploads take up space too. Opening a view-once attachment frees its space. A chat has a separate limit of 1,500 active posts and expires after 30 days without a new message.

To free space, either person can open the three dots at the top of a chat and select **Storage**. Files appear largest first. Pick photos, videos, voice notes or files, or tap **Select all**. Tap **Remove selected**, check the total, then tap **Remove**. Cancel to keep everything. Checking the list does not open view-once files.

Removal is permanent for both people in the app. It frees storage and post slots. Text, the opening letter and files outside the selection stay in the chat. The other person sees the change on the next sync. Copies saved outside the app are unaffected.

The limit applies to each chat. It does not set aside storage in advance. [Cloudflare’s free Durable Objects allowance](https://developers.cloudflare.com/durable-objects/platform/pricing/) includes 5 GB of storage across the whole account. If the account reaches a shared limit, requests can fail even when the chat has room.

Choose **View once** before sending to hide the sender label and start a 5, 10, 30 or 60 second timer when the recipient opens it. In a two-person chat the other person can still infer who sent it. The server removes a single-use payload on its first successful claim. For videos, the recipient downloads the encrypted parts before claiming the key. The timer starts when the viewer opens. Losing the connection at the moment of the claim can lose the message. The timer controls the display in this app. It cannot prevent copying, recording, screenshots or a modified client.

## How it works

GitHub Pages hosts the landing page and regular card. Legacy #note and #create links still open the card. Account, chat and single-use flows use a dedicated Cloudflare Worker origin. The browser uses Web Crypto for AES-GCM encryption and PBKDF2 key derivation. It sends authentication proofs, encrypted bookmarks and encrypted message content to the Worker. The service can observe metadata such as session activity, room membership, message types, time, and size. There is no public contact directory. This project has not undergone an independent security review.

Changing a shared code wraps the original room key material with a new locally derived key. The Worker retains the encrypted wrapper, salt and verifier. Existing links and history remain usable with the new code. This cannot revoke content or keys someone already copied. The background endpoint uses account authentication and returns only the ID of each chat with unread posts, the count, the latest ID and time. It can record delivery. Reading a message requires the shared code.

Each room and account uses a SQLite-backed Durable Object. The client encrypts videos in 2 MB parts with a fresh key per video. The key is encrypted inside the post. The Worker checks the exact size of each part and only publishes complete videos. It cleans up abandoned uploads after 30 minutes. Starting another upload from the same side replaces any unfinished one. Expiry and deletion remove app access. Hosting providers may retain infrastructure logs or backups. The app uses rate limits and the platform's quotas still apply.

## Inbox cache and capacity

The Worker always checks account access in Cloudflare. Upstash Redis can skip the individual room lookups for a recently checked empty background inbox page. A cache entry is an opaque per-revision key and a zero, valid for up to 120 seconds. New activity retires the old key before notifying subscribers. Foreground chats, push confirmations, delivery receipts and live subscriptions bypass Redis. Redis errors fall back to the ordinary Cloudflare lookup. A Cloudflare database quota pause still affects chat.

Configure the optional Worker secret `LOVE_REDIS` with `wrangler secret put LOVE_REDIS`. Its value is a JSON object containing `url` (the HTTPS REST endpoint) and `token` (the database REST token). Keep this secret outside Git and the public assets. For local tests use a dedicated test database and a private Wrangler environment file. Omitting the secret disables caching.

Run `node --test tests/inbox-cache.mjs tests/realtime.mjs` for cache fallback, coalescing and socket recovery. With local Wrangler on port 8799, `python tests/service.py` checks a simulated pause and two-way messaging. Add `--cache` when a Redis test database is configured. The explicit `--live` flag creates and removes a temporary conversation on the production service.

Run `python tests/load.py` only with an isolated local Wrangler state and a separate local config with both per-minute limits raised above 500. To measure SQLite rows on seeded histories, use a separate local config with `tests/usage.mjs` as the entry point and the same Durable Object bindings, without assets. Request the local root on 127.0.0.1. Keep both test configurations out of deployment.

## Local development

Use Node.js 22.19 or newer and a compatible Wrangler 4 installation. From the project root, run `node build.mjs`, then `wrangler dev --local --port 8799`. Open [the local editor](http://127.0.0.1:8799/#create). Rebuild after changing browser files.

Run `python tests/account.py`, `python tests/multiple.py`, `python tests/mobile.py`, `python tests/letter.py`, `python tests/guide.py`, `python tests/chat.py` and `python tests/video.py` with Playwright and Chromium installed. Add `sender` to the chat test to exercise ending a thread as its creator. Tests use local storage, simulated microphone audio and a generated silent video. The chat test transfers a full 30 MB file between two browser sessions. Run `python tests/video.py --capacity` locally to write about 520 MB of test data, check the media limit and verify text can still be sent. The test removes its temporary chat.

For this deployment, `node build.mjs` and `wrangler deploy` publish the Worker. GitHub Pages publishes the root of `main`. For a fork, configure your own Worker name, rate-limit namespaces, and URLs in the frontend before deploying.

The Fredoka and Pacifico fonts are distributed under the SIL Open Font License. See the [Fredoka](fonts/fredoka-LICENSE.txt) and [Pacifico](fonts/pacifico-LICENSE.txt) licenses.

## Building the Android release

Use JDK 21, Gradle 8.13 and Android SDK 36. Set ANDROID_HOME and set LOVE_FIREBASE_CONFIG to the path of the Android google-services.json for the Firebase project love-in-a-pop-2083. Run `gradle -p native assembleRelease`. The unsigned APK appears under `native/build/outputs/apk/release`. Align it with zipalign and sign with apksigner using the original release key kept outside the repository. Increment versionCode and versionName in native/build.gradle before each new release. After signing, run the following from the repository root in PowerShell.

```powershell
./native/Prepare-Release.ps1 -Apk 'path/to/signed.apk'
./native/Prepare-Release.ps1 -Check
python tests/pages.py
```

The script verifies the signing certificate against `.well-known/assetlinks.json`, checks the package and version, and writes the download, manifest and landing page versions. Commit `downloads/Love-in-a-Pop.apk`, `downloads/latest.json`, `index.html`, `android/index.html` and the corresponding sources together. GitHub Pages serves this release from main. For a web-only change, deploy the Worker as usual. No new APK is needed.

The Android updater reads only the fixed GitHub Pages release path. It checks byte count, SHA-256, package name, increasing version code and equality with the installed signing certificate before sharing a private cached file with the system installer. A mismatched CDN response is rejected and can be retried later.

Protect the key and its recovery credentials separately. The public certificate alone cannot sign updates.

## Push notifications

Use the Android app ID com.loveinapop.app. Store the dedicated sender account JSON with `wrangler secret put FCM_SENDER` on the existing Worker. Its only required IAM permission is `cloudmessaging.messages.create`. Keep the private key and all credential files outside Git. No Firebase database, Cloud Functions, Analytics or billing plan is needed. The Worker keeps up to six installations per account. Signed-out phones reject queued alerts, and invalid FCM tokens are removed. Run `node --test tests/push.mjs` to exercise the provider integration with a mock server.
