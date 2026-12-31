# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.1] - 2027-01-01

### Fixed
- Voice: people whose volume you set above 100% are heard from their first word. When everyone else in the call was above 100%, they stayed silent in the first voice channel after opening the desktop app, and in browsers in every channel.
- Voice: if noise suppression takes long to load, your microphone is heard without it until it is ready.
- Voice: the picture and the name of a person stay in place when they mute or deafen.

## [1.5.0] - 2026-12-31

### Changed
- "Edit channel" opens the settings of the channel, with its category and everything else, instead of a small window of its own.
- The member list writes its headings like the friends list: "Owner" with the number beside it, and role names the way they were written.
- The list of keyboard shortcuts (Ctrl+/) has two columns, so all of them are in sight without scrolling.

### Fixed
- Voice: after a network outage of 20 seconds or more your microphone is heard again. It stayed silent although it was shown as on, until you muted and unmuted.
- Voice: a screen share you were watching comes back by itself after a network outage.
- Voice: "Reconnecting…" is no longer cut off in the call box of narrow phones.
- In the desktop app the links to the Terms, the Privacy Notice and the KVKK notice open the website again.
- Pinning a message that is being deleted, or giving a role that is being deleted, gets a clear answer instead of an error.
- Saving the roles of a member after one of them was deleted names that role and keeps your other choices.
- The New Year lights of the top bar are on both sides of the search box or on neither.
- "From a person" and "With a file" in the message search have the same font as the rest of the app.
- Voice errors, and the message after changing your email address, are translated in the Turkish interface.

### Security
- Security updates.

## [1.4.0] - 2026-12-31

### Added
- Two-step sign-in, if you want it: turn it on in Settings > Security, and signing in, with Google too, also asks for a code from an authenticator app on your phone. You get ten recovery codes in case you lose it.
- Settings > Security shows where you are signed in: the browser or app, the system and when it was last used. You can sign out one device or all others, and they close at once. No address or location is stored. The password setting moved there from Profile.
- From December 1 to January 15 the top bar has New Year decorations: lights, snow on the search box and a hat for the fox. "Decorations" in Settings > Appearance turns them off.

### Changed
- "Manage roles" of a member has a new look: the person at the top, and for each role its color, what it can do and a switch. The name shows the color it will get before you save, and a server without roles leads to creating one.
- When the Terms, the Privacy Notice or the KVKK notice change, one button is enough instead of three boxes, and only the ones that changed are named. This time those are the Privacy Notice and the KVKK notice.

### Fixed
- Several people behind one address can sign in one after another: right passwords no longer use up the limit that stops password guessing.
- "Message" no longer stops after five people in a minute. Only new conversations count against that limit.
- Text with an unusable hidden character gets a clear message instead of "Internal server error".
- Only emoji can be added as reactions. Older ones with other text can still be removed.
- `everyone`, `here`, `admin` and `system` can no longer be chosen as usernames. Accounts that already have one keep it.
- Creating a channel with the same name at the same moment, or editing a message that is being deleted, gives a clear answer instead of an error.
- An AutoMod filter only accepts exemptions from its own server.
- A picture with the ending of another picture type, such as a PNG named `.jpg`, can be sent. For other files whose content does not match the name, the message says what to do.
- The desktop download links no longer ask GitHub again and again while it cannot be reached.
- A connection lost within the first seconds after opening the app is noticed too.
- Voice: a call goes on after the network was away for 20 to 40 seconds, when the voice server can be reached again. If not, the notice with "Join again" comes as before.
- Voice: someone a moderator removed from a call while their network was away does not come back into it by themselves.
- Voice: while a call is reconnecting, the call box and the call screen say so until it is back, and nobody is shown speaking.
- On phones, the back button first closes an open menu, emoji window, profile card or dialog. The page behind it stays.
- Without a live connection, the list of direct messages, the quick switcher and the member list of a group say "Status unknown" instead of "Offline" too.
- The buttons on the screens for a new version of the legal texts, for verifying an email address and for a failed start look like the other buttons again.

### Security
- Security updates.

## [1.3.0] - 2026-12-31

### Added
- Group conversations show who was added, who left and who was removed, as small lines between the messages. Removing someone no longer goes by without a word: that person gets a notice while the app is open.
- Leaving a group you own says who will own it.

### Changed
- On phones, the "..." button of a message is wider and no longer covers its text, and the status choices in Settings stay in one row.

### Fixed
- "Message" on a profile card opens the new conversation every time, not sometimes an empty page.
- The "Connection lost" bar appears also when the network goes away without a sign, and the left panel of the Friends page no longer covers it.
- Voice: after a long loss of the network the call no longer ends silently. The notice with "Join again" always comes.
- Voice: phones no longer offer Push to Talk, which needs a keyboard.
- On phones, tapping the channel name in the call bar shows the call also while the channel list is open.
- Without a live connection, profile cards, person menus and the friends list say "Status unknown" instead of "Offline", like the member list.
- The reply bar follows your own edits and deletions also while the live connection is gone.
- An enlarged picture fits again after the window gets smaller.
- "Browser notifications" turns off when the permission is taken back in the browser.
- Notifications that stayed in English in the Turkish interface are translated.
- A file the browser reports with an unusual type is refused with the tip to send it as a ZIP file, not with a technical message.
- AutoMod says why a filter cannot be added when a value is not valid.
- The role name shows how many characters are left.
- The audit log names the channel of pinned, unpinned and edited messages, and its channel filter finds them.

### Security
- Security updates.

## [1.2.0] - 2026-12-29

### Added
- Pictures can be enlarged in the picture viewer: click, turn the wheel, use the button or press + and -, and drag to look around. 0 fits the picture again.
- The profile card and the side panel of a direct message name the servers and friends you both have. Shared friends stay hidden from strangers and while one of you blocks the other.
- A button in the header of a direct message hides the side panel. The choice is remembered on that device.
- Messages can be read with the keyboard: the list is one Tab stop, the arrow keys go from message to message, Enter opens the menu of the chosen one, and Alt+M goes to the message box from anywhere.
- Invite people has a shortcut to links with a time or person limit, for those who manage the server.
- The Friends page shows how many people you blocked and leads to their list.
- The audit log records when a moderator deletes someone else's message: whose it was and in which channel, never its text.
- Roles can be moved up and down with buttons on phones.

### Changed
- The description of the data download in Settings > Privacy & Data uses plain words.
- Typing @ no longer offers `@all`. `@everyone` and `@here` are offered to people who may use them, and only they notify everybody.
- The "Manage roles" permission is no longer shown for roles, because only the owner manages roles. Roles that already have it keep working.
- Long names show how many characters are left in channel, category and server forms, instead of stopping without a word.
- After closing the browser's notification question without an answer, the setting says why notifications stay off.

### Fixed
- Voice: when the connection is gone for so long that a call ends, a notice says so and offers "Join again".
- Search results are no longer covered by the call bar on computers or by the message box on phones.
- "Add friend" says what happened: sent, already waiting, or the other person asked first and you can accept. The menu of a person shows a waiting request.
- A request that already waited no longer plays the notification sound each time the app opens.
- Profile cards opened from a direct message show the person's real status instead of "Offline".
- Without a live connection, the member list says "Status unknown" instead of showing everybody, you included, as offline. The "Connection lost" bar no longer covers the channel title.
- A message with `@here` counts as a mention at once, and `@all` inside other words or from people without the permission notifies nobody.
- The reply bar follows the message you answer when it is edited or deleted.
- When you lose the permission to write while a message is half written, the reason is shown.
- Old replies to a GIF say "GIF" instead of its address, and a message of only a GIF no longer offers "Copy text".
- Server settings: the server picture is no longer cropped to its corner, and people's pictures appear.
- Text limits count characters, not bytes, so Turkish and other non-English names and descriptions fit up to the stated limit.
- AutoMod: errors appear beside the button that was pressed, the mention limit can be cleared and typed again, and "Everyone" is no longer offered as an exemption that did nothing.
- Reports: the card of a deleted message says so, the owner is never offered for a timeout, and the question before deleting reads as one sentence.
- Group settings close with Escape after saving.
- Names made only of invisible characters are explained in the form that creates a server.
- An unknown kind of file is refused with a tip to send it as a ZIP file.
- "Skip to content" goes to the messages or the friends list.
- Texts cut off at narrow widths or in Turkish: "Download desktop app", the "Invite people" panel, "About Voxpery" in Settings and the Security tabs on phones.
- The preview of the message text size uses the time format of the chosen language.
- A harmless browser message about resizing is no longer reported as a crash.

### Security
- Security updates.

## [1.1.0] - 2026-12-26

### Added
- Files of up to 50 MB can be sent in chats (it was 10 MB).
- Office documents (Word, Excel, PowerPoint, OpenDocument) and text files such as JSON, CSS and source code can be sent, to download.
- Desktop app: a small local log file records crashes and freezes, to find their cause. It holds no messages or personal data and is never sent anywhere.
- Settings > Voice & Microphone: Echo cancellation can be turned off, for headphone users whose voice is cut while others talk.
- Desktop app: the tray icon shows whether you are in voice, speaking, muted or deafened, and its menu can mute, deafen and leave the call.
- Right-click a message for its menu, with quick reactions on top; selected text, links and pictures keep the browser's menu.
- Right-click a name or picture anywhere, such as in messages, mentions, the voice stage, Friend Activity or friend requests, for the menu of that person.
- Mute one person in voice only for yourself, and control your own microphone, sound and camera from your name in the channel list.
- Mark a channel as read and copy its link from its menu; voice channels now have a menu for every member.
- The volume of message sounds and of voice join and leave sounds can be set under Settings > Communication.
- Server settings: the overview shows the invite page as you edit it, the welcome guide shows what a new member sees, and AutoMod has a box to try which filter stops a message.
- Server ownership can be handed to another member: the owner picks them in Danger Zone and confirms with their password, and the server changes hands once that member accepts.
- Invite links can expire (30 minutes, 1 day, 7 days) and admit a limited number of people. The list shows the time left and how many joined, and each link can be removed on its own; the server's existing link keeps working.
- Send a server invite to a friend: Invite people lists friends who are not in the server, and a friend's menu has Invite to server. The invite arrives as a direct message.
- A shortcut for turning your sound off and on (Settings > Voice & Microphone), beside the mute shortcut. In the desktop app it also works in other programs and games.
- Type a colon and a name (:smile, :heart, also in Turkish) to pick an emoji without opening the picker, in channels, direct messages and while editing a message.
- Videos and sounds in messages play in the chat, with seeking. Nothing is downloaded until you press play, and the download button stays.
- Each server can have its own notification choice (all messages, mentions only or nothing), and servers, channels and conversations can be muted for 1, 8 or 24 hours. Both are the same on all your devices.
- Direct messages and groups can be muted and marked as read from their menu; a muted conversation keeps its count but makes no sound.
- Mark all channels of a server as read at once from its right-click menu.
- Watch a stream in its own window that stays above other windows, for example over a game: use "Open in its own window" on the stream. Available in Chrome, Edge and new Firefox on a computer, and in the Windows and macOS apps, where staying on top can be turned off.
- Every voice channel has its own chat, to the right of the pictures (full screen on phones). It can be read and written without joining voice; unread messages show on the channel and on the chat button. "Send messages", "Manage messages" and "Manage pins" can be set for voice channels too.
- Search a whole server, not only the open channel, and only messages of the last day, week, month or year. Results name their channel and open there; channels you cannot see are never searched.
- Voice channels: "Tell me when someone joins" in the menu of a voice channel shows a card with a "Join" button, plays the notification sound and, with Voxpery in the background or closed, sends a notification. Off by default, and quiet while you are in voice, in Do Not Disturb or have muted the server or the channel.
- Alone in a voice channel, you can now invite online friends to it with one click, or copy the server's invite link.
- An open group shows its members on the right: who is online, who owns it, and buttons to add people and open its settings.
- A new server can get its picture and description while it is created, with a preview of what invited friends see.
- Ready status messages and a preview in the status message window.
- The start page explains why to choose Voxpery and how to begin in three steps.
- Files in messages are cards with their kind, size and a Download button, in place of a small name.
- The picture viewer shows who sent a picture and when, copies and downloads it, and goes on to the other pictures of the conversation.
- Files can be dragged onto a channel, direct message or group to add them to the message you are writing.
- Block someone from their menu or profile. You can no longer send each other direct messages or friend requests, a friendship ends, and in voice they are muted for you. In servers and groups their messages are folded into one line that opens with a click, and they no longer notify you. The other person is not told. Blocked people are listed in Settings > Privacy & Data, where you can unblock them.
- Cameras show who is watching: people who enlarged a camera or opened it in fullscreen appear in its corner, like the viewers of a screen share.
- The landing page and the README show a short, silent demo of chatting, joining voice and watching a stream. It can be paused, and a still picture stands in where the system asks for less motion.

### Changed
- Self-hosting: `ATTACHMENTS_MAX_FILE_BYTES` defaults to 50 MB. An `.env` that sets it to `10485760` keeps the 10 MB limit.
- Self-hosting: the optional ClamAV scanner no longer doubles its memory to about 2 GB while it updates its signatures once a day. Files uploaded meanwhile wait. The server now gives the scanner up to 90 seconds per file (`ATTACHMENTS_CLAMAV_TIMEOUT_MS`), which large archives need.
- Screen sharing: viewers on a slower connection now get 720p instead of 360p; a share never gets smaller than that.
- Profile card: the photo, name, status and buttons share the top, roles, dates and your note follow without extra headings, and the whole card fits a small laptop without scrolling.
- All menus share one new look and work the same way with the mouse, the keyboard and on phones.
- Settings are one large window with the sections on the left and the settings in boxes; on phones they fill the screen, start with the list of sections, and the back button of the phone goes one step back.
- Settings > Profile shows the profile card as others see it while you edit it, and Settings > Voice & Microphone tests the microphone and the speaker in one place.
- Server settings use the same large window: roles show their color and member count, the audit log is grouped by day in full sentences, and reports put the person and the message first.
- Channel and category permissions say Deny, Role default and Allow instead of ×, / and ✓, explain each permission, show how many a role has changed, and save at once.
- The Pending tab on the Friends page is called Requests.
- The Friends page groups friends into In voice, Online and Offline and shows the voice channel each one is in. Requests show the sender's photo, a server you share and the day, with Accept and Decline written on the buttons.
- Someone without friends yet sees a welcome with three ways to start and their own username to copy.
- The sign-in and sign-up pages show what Voxpery looks like beside the form on wide windows; phones load no picture.
- The invite page fits the screen: the server is on the left in its own colors, and the rules scroll while the agreement and buttons stay in view.
- Search results show photos and name colors and mark the searched word, and the whole result can be clicked. People and files are chosen with buttons; typing `from:` and `has:attachment` still works.
- A window snapped to half of the screen keeps the desktop layout: from 900 pixels with the member list, from 620 pixels with the member list opening over the chat. The phone layout now starts below 620 pixels.
- Touch tablets show the button with the actions of a message at every size.
- Links to a channel or message of the same Voxpery now show the channel's name and open inside the app, without the external link warning.
- A shared screen now stands large above the people in the voice channel, says who is sharing, and opens large when you start watching.
- The share window explains each quality: Auto, Games and video, Text and work, Slow connection. The menu on your stream uses the same names.
- The list of direct messages shows the newest message of each conversation and when it was written. Unread ones stand out.
- The window for a new channel offers the existing categories as buttons, so a mistyped name no longer opens a second category.
- Time out, kick, ban and report show who the action is about, offer ready reasons and say what will happen.
- The email verification page says what is wrong with a link and what to do next, and can send a new email.
- On phones an open conversation has the whole screen: servers, top bar and account are one step back, and the back button counts what is unread there.
- On phones the open voice channel has large buttons with names, and people stand in two columns.
- The window that asks before a message is deleted now shows the message itself: who wrote it, when, its text and its pictures or files, the same in channels and direct messages.
- Verification and password emails have a new look with the fox and one clear button, come in the language you use Voxpery in (English or Turkish), and also contain a plain text version.
- The browser pages for signing up and signing in from the desktop app now look like Voxpery, fit wide screens and phones, follow the dark or light setting of the system and come in English or Turkish.
- The app now opens in its own layout. Grey places in the size of the real rows stand where channels, messages, members, friends and direct messages will appear, instead of a loading card and moving bars.
- Voice uses less than half the internet: a speaker's microphone goes out at 48 kbit/s instead of 96 (about 90 instead of 200 kbit/s with its protection against lost packets). Everything the microphone sends fits in it; the sound of screen shares keeps its higher quality.
- While you are deafened, the voices of others are no longer downloaded, so their speaking lights stay off until you undeafen.
- Noise suppression needs about a third of the processor time it did, with the same sound, so a voice call uses noticeably less. Its files are downloaded only by people who join voice with noise suppression on, and not again with every update.
- Self-hosted servers: health checks run once a minute instead of every few seconds once the services are up, which was most of the load of an idle server. Needs Docker Engine 25 or newer.
- Self-hosted servers send the app's files and API answers compressed, so the first visit downloads about a quarter as much.
- The Compare page no longer compares memory use with Discord, because Discord is moving to a new desktop app; installer sizes are current, and every number has its date. The website says setup takes a few commands instead of one.
- While nobody watches a stream yet, the people under it shrink a little so that all of them stay in view, instead of moving some to a line that has to be scrolled to.
- The product picture shows the new interface, and the game in it no longer has panels that looked like part of Voxpery.

### Fixed
- Changing the password also signs out a device that is in a voice channel, instead of leaving it on "Connection lost. Reconnecting…".
- After a jump to an old message, scrolling down loads the messages after it until the latest one; before, the conversation stopped at the end of that part.
- Search results and pins in direct messages open however old the message is; before, a jump gave up after about 1,000 messages.
- A message that could not be sent stays in the conversation, to be sent again, after a jump to an old message.
- The Owner label on a profile and the Failed label under a message can be read in light themes.
- Enter confirms the change password and change username dialogs.
- Editing a message puts the caret at the end of its text.
- A message deleted before you read it takes its unread and mention badge along.
- Names and messages made only of characters that draw nothing are refused.
- Several files picked together no longer fail because of their total size, and a file that is refused says why on its own card without holding back the others.
- Self-hosting: `db_restore.sh` restores a backup from before an upgrade; it used to stop halfway and leave a damaged database. A backup that does not load no longer touches the live database.
- Windows app: the share bar's window is kept and reused instead of being destroyed after each share, which could freeze or close the app.
- Voice: with noise suppression on, words are no longer cut or muffled, most of all on headsets while someone else talks, and quiet voices are as loud as others.
- Screen shares and cameras return to full quality within seconds after a short connection problem, on either side, instead of staying blurry for up to a minute; the tile says whose connection is weak meanwhile.
- Screen sharing on a slow upload switches to a smooth 720p instead of a blocky, stuttering 1080p.
- Windows app: the taskbar button shows a dot while there are unread messages.
- Desktop app: a person's volume above 100% is now really louder. On phones, which cannot amplify a voice, the slider ends at 100%.
- Text boxes such as the private note, kick reasons and channel descriptions can no longer be dragged over the page; they grow with the text up to a limit.
- Copied message links in the desktop app now open on the web.
- Downloading a file, or seeing a picture for the first time, more than 15 minutes after its message was loaded failed until the page was reloaded.
- Group members who share nothing but the group see each other come online and change their profile right away.
- An enlarged phone camera held upright is shown whole, with bars at the sides, instead of losing two thirds of the picture.
- The browser's back button leaves a direct message for the friends page instead of opening the same conversation again.

## [1.0.0] - 2026-12-24

### Added
- The welcome screen has buttons to create a server or join one with an invite.
- Servers: a single "+" below the server list creates a server or joins one with an invite.
- Voice: while you are not in a call, the bottom of the window shows the voice channels where people are talking, friends first, and joins one with a click, with your microphone on or off. When nobody is in voice it offers the channel you used last.
- Friends: "Join" beside a friend in Friend Activity joins their voice channel without leaving the page.
- Servers with more than 25 members have a search box above the member list. It also finds offline members and ignores accents and Turkish letters.
- Clicking the quoted message above a reply goes to that message, in channels and direct messages. The quote now follows the message: it shows edits and new names, and says "Deleted message" when the message is gone.
- Phones: the screen share button shows in calls where the browser can share the screen (Safari on iOS 27 and later).
- Links in messages show a card with the title, text and picture of the page. The server reads the page, so the site does not see who is in the chat. You can remove the card from your own message, turn cards off under Settings > Appearance, and operators can turn them off with `LINK_PREVIEWS_ENABLED=false`.

### Changed
- Servers: servers without a picture show two letters on their own color, so similar names are easy to tell apart.
- Servers: the number of people in voice is larger and easier to read on the server icon.
- Channels: the open channel stands out, icons line up with the names, and people in voice are shown larger.
- Voice: the call controls are one compact box with the channel, the server and the connection quality. The ping number appears when you point at the name or hold it on a phone, and by itself when the connection is slow.
- Voice: the microphone and headphone buttons appear only during a call. The crossed microphone beside "Join" joins muted for that call.
- Voice channel: photos and names grow with their tiles, and people left over in the last row stand in the middle.
- Voice channel: only the ring around the photo lights up while someone speaks, not the whole tile. Camera tiles keep their lit edge.
- Voice channel: camera tiles always show whose camera it is.
- The photo on a profile card grows and sits half over the banner, with the name and status below it. A card without a banner looks as before.
- A profile card now shows the actions first and your private note last. The note box uses the color of the other text fields, and a letter in place of a photo stands on the same blue as elsewhere.
- The profile preview in Settings looks like the profile card: the banner runs from edge to edge with its buttons on it, and the photo buttons sit beside the photo.
- Beside a direct message you now see the other person: banner, photo, status, about text, sign-up date and your private note. Friend Activity stays on the Friends page and beside group conversations.
- The member list uses flat rows under quiet headings, like the channel list.
- A reply can use all 4000 characters; the quote no longer counts.
- Pinned messages look like the messages in the chat: photo, name, date, text and pictures, without boxes inside boxes.
- The message box grows with your text, up to about 14 lines (a third of the screen on phones), and so does the box for editing a message.
- The @ list shows each person's photo and status, on taller rows that are easier to tap.
- Quick Search shows the photos and status of people and the pictures of servers, and also finds friends you have no open chat with; picking one opens the chat.
- Windows and macOS app: updates download by themselves in the background, never starting during a voice call. Click "Restart to update" to install one at once; otherwise it is installed when you quit.
- The desktop app download (or its update) and Support Voxpery now sit together in the bottom right corner. The Community, GitHub and About links are gone from the friends page; About stays in Settings, and Community on the empty friends page.
- Desktop (Windows): sharing your screen shows a Voxpery bar with Stop sharing and Hide instead of "tauri.localhost is sharing your screen". Viewers do not see it.
- Profile photos, banners and server icons, moving GIFs included, may be up to 5 MB each.
- The Privacy Notice and the KVKK notice explain what link cards do: the server contacts the linked site. Everyone on voxpery.com is asked to acknowledge the new version.

### Fixed
- Self-hosting: the prebuilt web image starts when `WEB_API_URL` is set, as in the "Public server with HTTPS" setup. The container could not rewrite its own nginx settings and kept restarting.
- Self-hosting: the bundled HTTPS proxy starts on a new server. Another service could take its fixed address first ("Address already in use"). When you update an existing setup, `docker compose ... up -d` replaces the proxy network; if it reports an address conflict, run `docker compose ... down` once and start again.
- Self-hosting: without your own Turnstile key the sign-up page no longer asks for a CAPTCHA that belongs to voxpery.com, so the first account can be created. The same goes for the GIPHY key.
- Self-hosting: the server starts on a machine without IPv6.
- Self-hosting: the health check and the nightly backup no longer fail now and then with "Could not resolve compose service" while everything runs.
- Kicking a member without writing a reason works; it failed with "Invalid request".
- A mistyped current password, when changing your password or email or deleting your account, shows an error in the dialog instead of signing you out.
- Message search no longer says "No messages found" when it was only slowed down: typing sends one search instead of one per letter, and a search that fails says so and offers "Try again", in channels and direct messages.
- Message search lists the newest match first, says "100+ results" when there are more, and finds Turkish words whichever way I/ı and İ/i are written ("ışık" finds "Işık").
- New accounts and accounts without a server see the welcome screen instead of an endless loading screen.
- Creating or joining a server from the Social page opens that server.
- Joining a server from the "Join a Server" window shows its rules and asks to accept them, as an invite link does.
- Replies use the same text size and color as other messages, and follow the "Message text size" setting.
- One font everywhere: names, buttons and fields no longer fall back to the browser's own font, and Inter now comes with the app.
- Counts of members, rules and roles are translated in the Turkish interface.
- The box for editing a message uses the app font and the chosen message text size.
- Server Settings: menu labels are centered on their icons, role names sit beside their color, and report buttons have space between them. Timing out yourself is no longer offered.
- The check mark of the chosen status uses the accent color instead of red.
- Starter tasks in the welcome guide no longer look like buttons.
- The note about your servers in the account deletion window lines up with the rest.
- Readability and screen readers: larger sensitivity scale numbers, unread dots are read out, and the ring around status dots matches the theme.
- Pinned messages update right away for everyone who has the channel or direct message open.
- Changing your password signs your other devices out within seconds and says so; they used to freeze without a word.
- Deleting a voice channel with people in it corrects the "in voice" count for everyone.
- Names on messages take a new role color right away, as in the member list.
- When a moderator disconnects you from voice, a notice says so.
- An empty channel opened after a long one starts at the top instead of scrolled down with its welcome text cut off.
- "Go to message" from search and pinned messages shows the message in the middle of the chat on the first click, with older messages above it.
- While you look at old messages, new ones no longer appear right below them: they are counted on the arrow button, and sending a message brings you back to the latest ones.
- A message that could not be sent can be deleted and keeps its place in the chat. A message blocked by an AutoMod rule names the rule and no longer offers "Retry".
- Files added to an unsent message stay with their channel or direct message when you open another one, and their upload continues.
- Links in messages no longer include the comma, period or bracket after them, and copying or middle-clicking a link gives its real address.
- "@" suggestions list names that begin with the typed letters first.
- Opening a channel or server from quick search scrolls the lists to it.
- Voice: your own speaking light goes out about a quarter of a second after you stop talking, instead of up to 1.6 seconds, and no longer blinks for others while you speak quietly.
- Voice: the microphone and speaker you chose are no longer forgotten when you unplug them. The call uses the default ones with a short notice, and returns to yours when you plug them in again.
- Voice: on a computer, a microphone that drops out while Voxpery is in the background comes back within seconds; if it cannot, you get a notice.
- Servers: the voice count no longer covers the mention count on a server icon, and the unread dot sits at the top right instead of on the picture.
- Voice: the leave button leaves the call even while you look at another voice channel; it moved you to that channel instead.
- Starting a reply in one direct message and opening another no longer carries the reply over.
- Members who came online while you were opening a server no longer stay listed as offline.

## [0.9.1] - 2026-12-23

### Security
- Security updates.

### Added
- Profile photos can be moving GIFs of up to 730 KB. They play in the open profile card, while the mouse is over the person in chat, the member list or the direct message list, and while the person speaks in a call. Everywhere else, with reduced motion turned on and while Voxpery is in the background, they stay still.
- Status messages: write a short text such as "In a match, back at 21:00" from the status menu (on phones: Settings > Profile), with an emoji if you like, for 30 minutes, 4 hours, today or until you change it. It shows under your name in member, friend and direct message lists and on your profile card, but never while you are invisible.
- Profiles can have a banner: a wide picture or a moving GIF on top of the profile card, chosen and cropped under Settings > Profile.
- Settings > Profile offers twelve ready-made drawings for people who do not want to upload a photo.

### Changed
- Self-hosting: the production deploy workflow deploys from `/opt/voxpery` and, once the health checks pass, deletes old Voxpery release images except the deployed release and the one before it. Hosts updated by hand can run `scripts/ops/prune_release_images.sh`.
- Self-hosting: all voice and video traffic now uses the single port `7882/udp` instead of 201 ports, for which Docker kept about 400 extra processes running. Make sure `7882/udp` is open before you update; `50000-50200/udp` can be closed afterwards. `LIVEKIT_UDP_PORT` in `.env` changes the port or sets a small range for a busy server. A busy server also needs a larger UDP buffer, see [DEPLOYMENT.md](DEPLOYMENT.md).
- Updated components: LiveKit 1.14.1, PostgreSQL 16.16, Redis 8.12.2, ClamAV 1.5.5, and Tauri 3.0.0-alpha.7 for the desktop app, with Chromium (CEF) 156 on Linux.
- Screen sharing: your own preview, off until you turn it on, now runs at the full frame rate of the stream instead of 30 or 15 fps.

### Fixed
- Settings > Profile: the button that removes the photo says so and no longer sits with the banner button, and a changed or removed photo or banner can be brought back with Undo.
- Profile: a setting saved while a new photo or banner is still uploading is no longer undone when the upload finishes.
- Friends: accepting, rejecting or cancelling a friend request that fails now says why, and the request stays in the list.
- The message menu (three dots) can be used with the keyboard alone: arrow keys move through it, and Escape or Tab closes it and returns to the message.
- Phones: the report buttons in Server Settings and the message text size choices no longer run off a narrow screen.
- Settings: Escape while choosing the push-to-talk key or resetting the invite link cancels only that, instead of closing the settings.
- Light theme: the box shown while your own stream preview is off, and the "No picture" notice, are readable; they were dark text on black.
- Keyboard: closing a dialog, or removing the row you are on in Server Settings, keeps the focus where you were instead of losing it. The direct message delete question can be closed with Escape, and Tab stays in it.
- Keyboard and screen readers: "Back to Login", the microphone and speaker lists and the Safety tabs in Server Settings work with the keyboard alone, and the selected settings section, role, custom color errors, username hints and the result of email verification are announced.
- Phones: the status buttons in Settings > Profile no longer spill over their edges.
- Welcome guide settings: once six recommended channels are chosen, the others are shown as unavailable instead of ignoring clicks.
- Setting a first password on a Google account no longer ends with "Password changed! Redirecting to login"; you stay signed in and the dialog says the password was set.
- Hints in empty text boxes, such as "Search emoji", are easier to read in every theme.
- The browser tab of the password reset and email verification pages says which page it is.
- Firefox: opening a link or an address while a page is still loading no longer reloads the old page instead.
- Turkish: dialog names read by screen readers, emoji categories, the presence on profile cards, and permission names and voice moves in the Audit Log are no longer in English, and an open report now reads "Açık".
- Turkish: server messages such as rate limits, validation errors and the password reset result are now in Turkish too.
- When the server cannot be reached, every screen says so in plain words instead of showing a technical error.
- Windows desktop: push-to-talk and the microphone shortcut work while Voxpery itself is the window in front, not only while another window is.
- Desktop: F5 and Ctrl+F5 no longer reload the app, which ended the call and the stream. Ctrl+R still reloads it.
- Screen sharing: a computer whose graphics card can encode the share no longer falls back to the processor by mistake, which could happen when a full-screen game was shared and then lasted 30 days. Computers that were affected use the graphics card again after the update.
- Screen sharing from a browser: a shared game no longer freezes for a second or two when the scene changes suddenly.
- Screen sharing: when a shared game window is minimized on Windows, the sharer and the viewers are told why the picture stands still.
- Screen sharing: a stream you chose to watch no longer stays on "Connecting to stream" when its first packets are lost. If the picture still does not arrive, Voxpery asks for it again by itself, then says so and offers Try again and Stop watching, so you do not have to leave the voice channel. You also keep watching when the sharer's stream restarts for a moment, and streams you do not watch no longer download their sound.

## [0.9.0] - 2026-12-16

### Security
- Security updates.

### Added
- Using Voxpery in a computer's browser: a small button above your name offers the desktop app and downloads the right installer.
- Linux desktop (experimental): the share picker can offer "Share system audio" for windows and the entire screen. It has not been tested on a real Linux computer yet, and viewers may hear the call itself as an echo; leave it off if they do. Where a screen share cannot carry sound at all (the macOS app, Safari, Firefox), Voxpery now says so when sharing starts and on your stream tile.

### Changed
- Starting a screen share asks only for the stream quality (Auto, 1080p 60, 1080p 30 or 720p 60; your last choice is selected), then opens the system's screen and window picker. Auto sends 1080p at 60 fps and up to 8 Mbit/s where the graphics card encodes the share, 1080p at 30 fps otherwise. You can also change the quality from the menu on your own stream tile while sharing; the change applies without restarting the share and is remembered. The old Presentation, Video and Gaming choices are gone.
- Every screen share now starts with your own preview off (Show preview turns it on, at 30 fps, or 15 while another program is in front; viewers still get the full frame rate), which saves CPU next to a game and keeps the preview from appearing again and again inside a shared screen. A preview you turned off also stays off when you turn on your camera.
- Screen shares that are not 16:9 (a 16:10 screen, a narrow window) sit in a 16:9 tile the same size as everyone else's, with dark bars, instead of a tile of their own shape, so the voice stage stays even. The picture is never cropped.
- Every Settings tab now has the Appearance layout: no box around each setting, the same title style, spacing and divider between settings. Voice & Microphone lists Activation mode first in Input tuning, then Input sensitivity, Noise suppression and the mute shortcut; Settings > Desktop starts with Launch on startup and Keep running in tray, whose switches now read On and Off like the others.
- Settings > Appearance starts with Language, and its sections (Language, Theme, Accent color, Message text size) share one layout: the same spacing and divider between them, with each choice in a single switch.
- Settings > Voice & Audio is now called Voice & Microphone (Ses ve Mikrofon in Turkish), and Settings no longer shows the background log of the last call (Voice & Microphone) or how long the last start took (Desktop); what they had stored on the device is deleted.
- The message box's picker has two tabs, Emoji and GIF; the Sticker tab, a small set of enlarged emoji, is gone. Stickers sent earlier still show in their messages.
- Self-hosting: add `REDIS_PASSWORD` to `.env` before updating (`echo "REDIS_PASSWORD=$(openssl rand -hex 32)" >> .env`); see [DEPLOYMENT.md](DEPLOYMENT.md#6-updating). Without it the update still runs and the server log asks for it.

### Fixed
- Screen sharing uses the graphics card's video encoder (H.264) on Windows and macOS, so sharing a game takes far less CPU and leaves the game more frames; computers without one keep using VP9. Every share now also sends a 360p layer, which viewers get only when their connection cannot carry the full picture; the size of the tile they watch in no longer lowers the quality.
- Windows desktop: sharing a game no longer freezes the stream for a few seconds when the picture changes suddenly, and a share on a slow connection stays much smoother.
- Windows: a screen share set to 60 fps (Auto with a graphics card, 1080p 60, 720p 60) now captures about 60 pictures a second; it used to get only about 32.
- A screen share gets its full quality back within a few seconds after the sharer's connection was busy for a moment; viewers used to see a blurry, stuttering picture for up to 20 seconds.
- The camera also uses the graphics card's H.264 encoder on Windows and macOS instead of software VP8.
- Windows desktop: while Voxpery is minimized or in the tray it no longer keeps drawing the app or downloading a watched screen share; voice continues, and the picture returns when you open the window.
- Voice activity: background noise is no longer let through while the Voxpery tab is hidden or the window is minimized, and speech detection and noise cleanup now run in the audio thread instead of on every screen refresh, which lowers CPU use during calls (most on high-refresh-rate displays).
- Voice: someone starting or stopping speaking no longer redraws the channel list, call bar and voice stage; only that person's ring changes, and the ring fades without repainting, so a lively call costs much less CPU. Other participants' speaking is detected in the audio thread, and the ping no longer redraws the call bar every second. The rings look the same.
- Voice: Voxpery now runs call audio, sound cues and notifications in one audio engine instead of up to four, and stops it shortly after a call, sound or notification ends, so an idle page and a quiet call no longer keep audio output threads busy. A muted microphone also stops noise suppression from processing silence.
- Desktop push-to-talk and microphone shortcut: the assigned key now keeps working in other apps (with push-to-talk on U you can still type "u" everywhere), and a mouse side button can be used for push-to-talk. Both work in other apps only while you are in a voice channel. On Linux with Wayland they work while Voxpery is focused; on macOS, after you allow Voxpery under Input Monitoring.
- Desktop: quitting from the tray, closing the window, switching servers and installing an update now leave the voice channel first, so the others see you leave at once instead of after a delay. Closing a tab on a mobile browser leaves the channel at once too.
- A watched screen share without sound no longer shows a volume button and slider; they appear when the stream carries sound (and go away when it stops).
- "Mark unread" on a channel opened a moment earlier no longer turns read again by itself, and the channel stays unread while it stays open, also after you switch windows or a new message arrives.
- On a phone, tapping a server now always opens its channel list; it sometimes closed again at once, so the server had to be tapped a second time.
- Pressing Back right after opening a channel now opens the previous channel too; on a slow computer the address could change while the old channel stayed on screen.
- A tab left open during an update no longer falls to the error screen when it opens an invite link, a legal page or the emoji picker: it reloads once to get the new version, or, in a voice call, says a new version is ready and leaves the reload to you. The browser now keeps only the current version's files instead of every version's.
- When someone changed or removed their profile photo while a channel or DM was still loading, their messages could keep showing the old photo; they now show the new one.

## [0.8.0] - 2026-11-29

### Security
- Security updates.

### Added
- Turkish interface (#508): Settings > Appearance > Language switches between English and Türkçe, and the page reloads in the chosen language. Until you choose, Voxpery follows the browser or system language (Turkish for a Turkish one, English otherwise); a choice is kept on this device. Dates and times follow the language, and error messages from the server are shown translated. Emails, legal pages and the public pages stay as they are. Translators: see "Translations" in `docs/CONTRIBUTING.md`.
- Channels and messages have their own addresses: `/servers/<server>/<channel>` and `/servers/<server>/<channel>/<message>`. They can be shared, bookmarked and opened in a new tab; Back and Forward move between channels; a message address opens the message highlighted. An address of a server you are not in or a channel you cannot see says so and opens your last channel. "Copy message link" uses these addresses.
- Keyboard shortcuts: Alt+Up/Down for the previous or next text channel, Alt+Shift+Up/Down for the previous or next unread channel (in any server), Shift+Esc to mark the open channel read, and Ctrl+/ (Cmd+/ on a Mac) for the list of shortcuts, including the microphone shortcut set in Voice & Audio. They do nothing while a dialog is open.
- Message menu ("More message actions"): Copy text, Copy message link, Pin message, Mark unread, Report and Delete message (red, last). "Mark unread" makes the channel unread again from that message, with the divider above it.
- Up arrow in an empty message box opens your last message in the conversation for editing.
- A new text channel opens right after you create it.
- Settings > Appearance > Message text size: Small (14 px), Default (16 px) or Large (18 px), with a live preview and kept on this device. Messages are larger by default (16 px text, 12 px times); channel and member lists keep their size, and message lines run to the end of the column.
- Server Settings > Safety > Reports: a report card can open the reported message (the channel opens with the message highlighted), delete it, or time out the reported member.
- Kick and ban dialogs take an optional reason, shown in the audit log like a timeout reason.
- The delete-account dialog names each server you own and who takes it over (its highest-ranked member), or says that it has no other members.

### Changed
- The member list groups online members: the owner first, then each role in role order with its own heading and count, then members without a role under "ONLINE"; everyone offline stays in one "OFFLINE" section. Names keep their role color.
- The bar that appears over a message has four buttons: reaction, reply, edit (your own messages) and more; pin, report and delete moved into the message menu.
- The characters-left counter appears only for the last 200 characters and turns red at 0, in the message box and while editing.
- Voice channel tiles: instead of "In voice" under every name, a red status line says "Muted", "Deafened", "Server muted" or "Server deafened" (empty when nothing applies). Avatars and names grow with the tile (avatars 56 to 128 px), and the tile of whoever speaks gets a green edge like camera tiles.
- The emoji picker has the full Unicode emoji list in its nine categories (animals included), loaded when a picker first opens. Search looks through every emoji, puts whole-word matches first ("cat" finds the cat, not the palm tree) and understands common Turkish words ("kalp", "gülmek") with or without Turkish letters.
- Audit log: a channel edit says what changed (renamed, description changed, moved to a category) instead of always "Renamed channel", and the action filter lists every recorded action, including bans, kicks, timeouts, channel and message changes, reports, AutoMod and server settings.
- Channel permissions show the permissions of the channel type, now including Manage Pins for text channels; voice permissions appear only on voice channels, and a category shows all of them.
- A role you create stays open in the role editor, so its permissions can be set right away.
- Deleting a server rule asks for confirmation; the rules header says "1 rule".
- Server Settings > Overview confirms a successful save.
- The same wording everywhere: "Do Not Disturb" as status name, "Edit Channel" in the channel menu, and the compare, sign-in and sign-up pages describe Voxpery as your group's own voice and chat server.
- Invite pages are titled "Join <server> | Voxpery"; an invite that does not exist no longer shows the server's raw error text.
- The disabled microphone button of a listener says why it is disabled.

### Fixed
- Quick switcher (Ctrl+K) ignores Turkish letters and case: "sofrasi" or "SOFRASI" finds "kurtlar-sofrası".
- Escape cancels a reply.
- After saving or cancelling a message edit, and after closing the delete-message dialog, the caret returns to the message box.
- The profile card opened from a message shows the member's live status, about me, dates and "Send DM", like the card opened from the member list.
- Clearing a server description is saved, and "Save changes" no longer stays enabled afterwards.
- In a text channel, a member who is timed out shows the timeout badge and "Remove timeout" in the member menu right away, without a reload.
- The reaction picker shows every emoji category tab, without a scrollbar under them.
- Phones: the pinned messages panel opens inside the chat column instead of under the server column, and on 320 px screens a short channel name shows in full next to the header buttons.
- Leaving a voice channel you joined as a listener gives back your own microphone choice; the microphone no longer stays muted until a reload or on the next join.
- Conversation search results, pinned messages, the report dialog and report cards show messages without markdown markers or code fences.
- The quick switcher shows text channels with a single "#".
- Phones: the direct message and Friends screens have a back button to the direct message list.
- Screen share of a minimized or hidden window (for example a game) on Windows: the tile keeps its last shape (16:9 before the first picture) instead of turning into a small black square, and the sharer and viewers are told that the window is minimized or not visible. The share dialog suggests Entire Screen for games.
- A server mute or deafen given in voice stays visible in the member menu ("Remove server mute") after the member leaves voice, without a reload.
- A category permission saved for a role that does not exist no longer leaves a new empty category behind.
- "Turn on microphone" no longer hides the listener notice of a member who is muted by the server; the notice says why the microphone stays off.
- The typing indicator shows a member's new name right after a rename.
- Phones: the home page note under the downloads matches the new description, and the "Sign in" button on an invite is as readable as "Create account".
- Switching back to a server whose welcome guide is shown no longer pushes the conversation down a moment after it appears.
- A conversation that ends with a GIF no longer jumps by the GIF's height each time you switch back to it: a GIF seen before is drawn at its size from the first frame, like uploaded photos.
- Focus view: the "Watch stream" button of a stream you do not watch yet stays inside its tile in the participant strip.

## [0.7.0] - 2026-11-28

Server migration `068` runs on the first start. Self-hosted servers can now run on arm64 as well as x86-64.

### Security
- Security updates.

### Added
- Typing indicator: channels and direct messages show who is typing ("kai is typing…", "kai and luna are typing…", "Several people are typing…"). Your own typing is not shown to you.
- Voice without a microphone: when the microphone is blocked, missing or used by another app, you join the channel as a listener instead of not joining at all. You hear everyone, show as muted, and can turn the microphone on later with "Turn on microphone" or Unmute without leaving the channel.
- Invite links opened without an account show the server's name, icon, description and member count, with "Create account" and "Sign in" buttons that bring you back to the invite. When the instance does not accept new accounts, only "Sign in" is shown.
- Moderators can see and remove a server mute or deafen of a member who is not in voice, from the member menu and from Server Settings > Safety > Voice Restrictions. The member menu also offers "Remove timeout" for a member who is timed out.
- Self-hosting: Docker images for arm64 servers next to x86-64; `docker compose pull` picks the right one. The optional ClamAV scanner is x86-64 only. Requirements and measured memory use are in `docs/DEPLOYMENT.md`.
- Self-hosting: an operator can disable an account, for example one that sends spam or harassing messages. The account is signed out everywhere within 30 seconds and cannot sign in again until it is enabled; see "Disabling an Account" in `docs/DEPLOYMENT.md`.
- Desktop: Settings > Desktop shows how long the last start took ("Last start"), and the server logs how long each step of a file upload takes, to find out where slow starts and uploads lose time.

### Changed
- A timeout now also covers voice: a timed-out member is removed from voice right away and cannot join a voice channel until the timeout ends or is removed. The timeout dialog says so.
- The home page describes Voxpery as your group's own voice and chat server. On phones it now shows "Self-host with Docker" and a "Self-host" menu entry; the desktop downloads stay hidden there.

### Fixed
- Phones: a voice call in the browser goes on while Voxpery is in the background. The server no longer ends the call when the app's connection drops but the call itself is still running, and the microphone keeps sending while the page is hidden. Settings > Voice & Audio shows a background log of the last call to help find out why a call still drops.
- Desktop notifications on Windows: turning them on in Settings > Communication no longer ends in "Blocked", and direct messages and mentions show as Windows notifications; a click opens the conversation. The desktop app on macOS and Linux uses the system notifications too.
- Read messages stay read on your other devices: a channel opened from a notification or from the tray is marked read as soon as the window gets focus, and a tab or phone that was in the background for a while picks up what you read elsewhere when you come back.
- Messages sent quickly one after another keep the order they were written in, for everyone and after a reload, in channels and direct messages.
- Switching channels or servers no longer makes the newest messages jump while photos load: a photo you have seen before keeps its place from the first frame, also after a reload.
- Phones: the "Stream available" and hidden camera tiles keep their avatar and "Watch stream" button inside while someone is watching, and the "Connection lost" banner no longer covers buttons; it now sits under the top bar and pushes the page down.
- A member moved to another voice channel by a moderator now sees the new channel instead of the old one's empty view, with a short notice; someone reading a text channel stays where they are.
- Settings > Desktop: the self-hosted server address field and its buttons match the rest of the settings, and the sign-in code and custom server fields on the sign-in screen match the sign-in form, in light and dark themes.
- Escape closes the pinned messages panel, a role editor error clears once you change the name or save, reply previews show plain text instead of Markdown marks, and a timeout badge disappears when the timeout ends without a reload.
- A file that fails the security scan shows "This file did not pass the security scan" instead of the scanner's output, and the error for a non-HTTPS image address no longer reads "Image image URLs".
- The web app manifest is served as `application/manifest+json`, so browsers read it when installing Voxpery as an app.

## [0.6.1] - 2026-11-21

### Security
- Security updates.

### Fixed
- Voice channels: a short connection drop no longer shows you leaving and rejoining. The server keeps your place for 10 seconds while the app reconnects, and the app retries at once while you are in voice; only a longer outage shows you as gone.
- Phones: the "Stream available" and hidden camera tiles in a voice channel keep their button and viewers inside the tile instead of spilling over the next participant.
- Voice settings name the system default microphone and speaker "Default" on every system; Linux and macOS no longer show "Windows Default".

## [0.6.0] - 2026-11-16

### Added
- Notifications while Voxpery is closed: turn them on per browser in Settings > Communication to get direct messages and mentions with no Voxpery tab open (Android Chrome, desktop Chrome, Edge and Firefox; Safari on iPhone and iPad after adding Voxpery to the Home Screen). A notification names the sender, never the message. Self-hosted servers enable it with VAPID keys (see `docs/DEPLOYMENT.md`).
- Server Settings can reset the invite link. The old link and code stop working right away, so a leaked invite can be shut off; people who already joined stay.
- Self-hosting: `REGISTRATION_MODE` lets a server owner limit who can create an account: `open` (default), `invite` (only with a server's invite link; the new account joins that server) or `closed`. It applies to email, desktop and Google sign-up alike; existing accounts keep signing in.
- Self-hosting: `scripts/ops/init_env.sh` writes `.env` with fresh random secrets, and `docker-compose.proxy.yml` adds an HTTPS reverse proxy (Caddy) with automatic certificates. A public server now needs three DNS records and two commands; see "Public server with HTTPS" in the deployment guide.

### Changed
- The app header shows only the running version, such as `v0.6.0`; the `Beta` label is gone.
- Unread and mention badges of server channels are kept by the server: messages that arrive while the app is closed or offline show up as badges, and reading or muting a channel on one device applies on your other devices too. Mutes saved in a browser move to your account the first time it signs in.
- Privacy: the short quote of a message that the server audit log keeps for an edit or an AutoMod block is now removed when the message or the account is deleted, and audit log entries are deleted after 180 days. The Privacy Notice and KVKK text state this.
- Self-hosting: Redis now keeps an append-only file, so sign-outs and rate limits survive a Redis crash. Existing data is converted on the first start after the update; no manual step is needed.
- Self-hosting: `docker compose ps` reports the health of `server` and `web`, and `web` waits for a healthy `server`.
- The compare page also lists Stoat (formerly Revolt), with each value taken from Stoat's own site and release page; rows Stoat does not state are left blank.

### Fixed
- Group direct messages: when the owner leaves, the member who joined first always takes over, also among people added at the same time.
- Friends list: letter avatars of people without a profile photo are readable with a custom accent color, in the All, Online and Pending tabs, and match the direct message list.
- A short database or Redis outage no longer signs everyone out: web and desktop keep the session and reconnect on their own, and requests during the outage fail within seconds instead of hanging.
- The app no longer stops reconnecting after a couple of minutes without the server: it keeps trying for as long as you are signed in, and shows a "Connection lost" banner with a "Try now" button while the connection is down.
- Updating or restarting the server no longer cuts off uploads and requests that are still running, and voice calls continue through the restart. Apps reconnect on their own, and with several server instances the users of a stopped instance show as offline right away.
- Android Chrome: browser notifications for new messages show up again, and showing one no longer keeps the message or its badge from reaching the chat. Tapping a notification opens the DM or channel it is about, also when no Voxpery tab is open.

## [0.5.4] - 2026-11-10

Includes the changes prepared for 0.5.3, which was not published. There are no `v0.5.3` Docker images; self-hosted servers update from 0.5.2 straight to 0.5.4.

### Fixed
- Security updates.
- Linux desktop: signing in with Google or with a sign-in code, or reopening the window from the tray, no longer leaves an empty window, and Minimize no longer brings the window straight back.
- Linux desktop: the maximize button restores the window on small or scaled screens, a window saved larger than the screen opens inside it, and a window snapped to the right half of the screen keeps its window buttons.
- Sending a direct message while an earlier one is still sending no longer replaces the earlier one; a message that fails stays in the conversation with Retry.
- Voice: leaving a channel and joining it again right away no longer leaves you stuck on "Connecting".
- Two sign-ups with the same email or username at the same moment tell the second person that the account exists instead of showing a server error.
- Self-hosting: the prebuilt web image starts when `WEB_API_URL` is set without the Turnstile or GIPHY keys, and avatars load when the API runs on plain HTTP.
- The home and compare pages open without a loading flash, and signed-in visitors opening voxpery.com go straight to the app without seeing the landing text.
- Addresses with a trailing slash, such as voxpery.com/about/, no longer send browsers to an internal address.
- Accessibility: sign-in and sign-up links are underlined, error messages are easier to read, and screen readers announce the unread count on Social.
- Sign-up spells "KVKK Aydınlatma Metni" correctly, empty password fields no longer show dots, and the page-not-found button matches the others and stays out of search results.
- Web pages no longer log a Content Security Policy error for a script the hosting CDN inserted; HTML is now compressed by the web container.
- A direct message or DM reaction sent from one window or device now shows up right away in your other open Voxpery windows.
- Deleting a category whose channels clash with a same-named channel in the target category now explains the problem instead of failing with a server error, and category names in addresses match regardless of letter case.
- Changing your status while Voxpery is not open no longer shows you as online to friends.
- A profile update that fails, for example when two people take the same username at once, no longer leaves an unused avatar file in storage and reports the taken name instead of a server error.
- The data export labels group DM messages with the group name and its members instead of a single member.
- Someone else's reaction or message edit no longer changes whether your own reaction on that message shows as added.
- When an account is deleted, your one-to-one conversation with it stays in your list as "Deleted User" with your own messages, and your servers, friends and DM list update right away, even if a friend request or server join was accepted at that moment.
- Changing channels or receiving a DM no longer re-subscribes the app to every channel, which could drop live updates for a moment.
- Voice: another tab or device of the same account can no longer change or end a call it is not part of, and screen-share viewer counts stay correct on multi-instance setups.
- Server name, icon and description changes show up for every member right away.

### Changed
- Voice: joining a channel is faster, and a join that times out or stops responding is retried once on its own instead of staying on "Connecting". While it connects, the channel shows what it is waiting for and can be cancelled; the call bar shows how long the join took.
- The desktop window can be made narrower; narrow windows use the compact layout.
- Android browsers no longer play an inaudible audio loop during voice calls; the experiment from v0.5.2 did not show a notification.

## [0.5.2] - 2026-11-07

### Added
- Arch Linux: the desktop app is available from the AUR as `voxpery-bin` and updates with the system package manager.

### Changed
- The landing and compare pages can be read by search engines and link previews without running JavaScript, and shared links show a large product preview.
- The desktop app runs on Tauri 3.0.0-alpha.5 with the matching plugins. Linux stays on Chromium (CEF) 152.

## [0.5.0] - 2026-11-01

### Security
- Security updates.

### Added
- Personal notes: add a note to anyone's profile, from the profile card or by right-clicking a member. Only you can see it, it follows your account across devices, and it is part of your data export.
- Screen sharing: pause your own preview to save resources. Viewers keep watching without interruption, your tile says the stream is still running, and the preview can be resumed at any time.
- Self-hosting: the prebuilt web image runs on any domain without a rebuild. Set `WEB_API_URL` and the related `WEB_*` values and restart the container.
- Self-hosting: attachments can be stored in any S3 compatible bucket, such as Hetzner Object Storage or Cloudflare R2. New files go to the bucket and existing local files keep working.
- Self-hosting: several backend instances can run without sticky WebSocket routing. Presence, voice sessions, moderation and voice moves work across instances.
- Self-hosting: optional Prometheus metrics for requests, connections, voice sessions, the database and Redis, including Redis memory, on a separate internal listener (`METRICS_BIND`). They contain no personal data.

### Changed
- The Privacy Notice now follows the GDPR for everyone: it lists the legal basis for each kind of processing, gives every user the same rights wherever they live, and names where to complain. The Privacy Notice and KVKK notice also cover personal notes and group DM ownership. Everyone on voxpery.com is asked to acknowledge the new version.
- Voice and screen sharing run on LiveKit server v1.13.11, which brings stability fixes for connections and reconnects.
- Busy communities stay responsive: a status, member or voice change now costs the same few database queries however many people are online. With 100 connections a voice change took about 800 database transactions in a local test and now takes about 14.
- Checking a session now reads the account once instead of up to five times, and requests reuse one Redis connection instead of opening a new one each time, and the server reconnects on its own after a Redis restart.
- Profile pictures move out of the database into file storage, so database rows and backups get smaller. Existing pictures move on their own and keep working.
- Message search stays fast in large channels: searching one million messages for a rare word took about 4 ms instead of 240 ms in a local test.
- Self-hosting: `stack_healthcheck.sh` warns when Redis memory passes 80% of its limit and fails from 90%, and the runbook covers Redis outages and full memory.
- Self-hosting: Redis moves to version 8, which is open source under the AGPL. Existing Redis 7.4 data loads as is, but data written by Redis 8 cannot be read by Redis 7.4 afterwards, so take a backup before upgrading.

### Fixed
- Desktop: updates show their download progress, a failed download no longer changes what closing the window does, and the sign-in page offers new versions too.
- Screen sharing: a stream started after turning the camera off shows as a screen share with its sound and volume controls, instead of a camera tile with `Connecting to stream` stuck below it. The same applies to switching back to the camera.
- Desktop: a sign-in link that opens the app while it is closed is no longer ignored.
- Under heavy load a client that fell behind could miss messages, deletions and role changes until the page was reloaded. It now reconnects and reloads them on its own.
- Markdown (`.md`) files can be uploaded as attachments.
- Group DMs: when the owner deletes their account, the longest-standing member becomes the owner and the remaining members see the change right away. Groups already left without an owner are repaired, so members can manage them again.
- Sending a message with a file uploaded more than a day ago can no longer lose the file to the cleanup of unused uploads: the file stays with the message, or the send fails with a clear error.
- Data export: WebP and GIF profile pictures are now in the ZIP archive next to PNG and JPEG ones, and the archive says when a profile picture is an external link that could not be included.
- AutoMod link filter: links without `https://` are caught for common domain endings such as `example.io`, `site.dev` and `foo.gg`, and text like `object.compare` or `v1.2` is no longer blocked. An email address alone no longer counts as a link.
- Self-hosted servers: registration and the acknowledgement prompt no longer show the documents of voxpery.com. Operators name their own with `LEGAL_TERMS_URL`, `LEGAL_PRIVACY_URL`, `LEGAL_KVKK_URL` and `LEGAL_DOCUMENTS_VERSION`, the legal pages say who is responsible for the server, and updates to the hosted documents no longer ask people on other servers to acknowledge them.

## [0.4.11] - 2026-10-31

### Security
- Security updates.

## [0.4.10] - 2026-10-29

### Security
- Security updates.

## [0.4.9] - 2026-10-23

### Security
- Security updates.

### Added
- Focus view improvements: cameras can be focused like screen shares, the participant strip stays hidden once you hide it, Esc leaves the focus view, double-clicking the focused stream toggles fullscreen, and camera tiles of whoever is speaking get the speaking ring.
- Quick Search (Ctrl+K) also finds voice channels, shown with a speaker icon; picking one opens the channel without joining it.

### Changed
- The Terms of Service, Privacy Notice and KVKK notice are rewritten to match how the hosted service actually works: they now cover cookies and local storage, the minimum age (13), GIPHY and jsDelivr loading GIFs and stickers directly, desktop update checks through GitHub, what account deletion removes, and 14-day limits for server logs and backups. Everyone is asked to acknowledge the new version.
- The Compare page shows where Voxpery stands out, with measured numbers: an 8.2 MB Windows installer and about 420 MB of memory while idle, against 146 MB and about 1.2 GB for Discord on the same PC. New rows cover price, installer size, desktop engine, platforms, mobile and end-to-end encryption, including where other apps are ahead.
- Self-hosting: `db_backup.sh` deletes backups older than 14 days after each successful backup (`BACKUP_RETENTION_DAYS`, `0` keeps all), and the new `prune_container_logs.sh` keeps container logs under 14 days.

### Fixed
- The voice channel timer keeps its width when a call passes the first hour, so the channel name next to it no longer shifts.
- Desktop app on Windows: fullscreen from a maximized window now really covers the whole screen. The runtime already made the window fullscreen while it was still maximized, so the 0.4.8 fix never ran and a taskbar-high black band stayed at the bottom.
- Desktop app on Windows: after installing an update from Settings, the new version opens in front, even when Voxpery had been started at login and was waiting in the tray.
- Focus view fits on one screen: the participant strip no longer adds a scroll bar, it stays on one line with a "+N" tile for everyone who does not fit (selecting it shows everyone), and the show/hide arrow sits below the stream instead of covering its fullscreen button.
- While a voice channel is connecting, the voice stage says "Connecting to …" and shows a disabled "Joining…" button instead of offering Join voice again; a second click no longer fails silently.
- Profile pictures and server icons are checked when they are uploaded: an image whose file type was labeled wrongly is saved under its real type instead of showing as a broken image, and files that are not PNG, JPEG, GIF or WebP images are refused.
- Dates in profile cards, message search, timeouts, the audit log and moderation lists use the same English format as chat instead of the browser's language.
- A message opened from search ("Go to message") is highlighted in the theme's accent color instead of a fixed red that looked like an error.
- The Pending tab in Friends is only as wide as its label, and labels such as "Pending" no longer lose the bottom of letters like "g" in Firefox.
- Voice & Audio and other settings use the same select style everywhere instead of a mix of custom and browser menus.
- Members who can only view a server's settings see its name and description as plain text instead of disabled fields that looked editable.
- The 404, sign-in and sign-up pages have their own tab titles.
- On phones, all call controls are larger and easier to tap: 44px from 431px wide, with camera, screen share and leave slightly smaller on the narrowest screens.

## [0.4.8] - 2026-10-21

### Security
- Security updates.

### Changed
- Focus view works like Discord's: the focused stream fills the stage above a strip of the other participants and streams; pick one in the strip to focus it, or hide the strip.
- The voice channel timer shows three small green bars next to the time instead of a framed clock.

### Fixed
- The server menu and the invite panel stay inside the channel list instead of spilling over the chat.
- When someone leaves a voice channel or closes their browser, their screen share, camera and leave sound go away together with their name in the channel list, instead of a frozen stream lingering for several seconds.
- Screen shares that are not 16:9 (a single window, or a screen without its taskbar) are shown at their real shape instead of with black bars above and below.
- With Voxpery open on two tabs or devices, joining voice on one no longer hides the Join button on the other: it says you are in voice on another device and offers "Join here", which moves the call. Closing the tab that is in voice now ends the call even when another tab stays open.
- Desktop app on Windows: fullscreen from a maximized window covers the whole screen, including the taskbar area, and the window is maximized again afterwards.
- Profile pictures in Friend Activity are cropped like everywhere else.
- The Friends tabs fit on narrow desktop windows.
- Members who can only view a server's settings no longer see editing wording or a name counter.

## [0.4.7] - 2026-10-20

### Security
- Security updates.

### Added
- Friends: pending friend requests have their own Pending tab with a count badge; Add Friend now only holds the username form.
- Voice channels you are not in show who is there (or that no one is) with a Join voice button instead of an empty page.
- Unknown addresses show a "Page not found" screen with a link back, instead of silently opening another page.
- Messages support basic formatting: `**bold**`, `*italic*`, `~~strikethrough~~`, `` `inline code` `` and code blocks.
- Timed-out members are marked in the member list, and a timed-out member sees until when they cannot send messages instead of a failed message.
- You are told when you are removed or banned from a server, or lose access to the channel you have open.
- The browser tab title shows your unread count and the channel or conversation you have open, and new friend requests show a short notice.
- When your session ends (for example after signing out in another tab), the sign-in page says so and takes you back to where you were.
- Invite links to a server you already joined offer "Open server", and invalid invites offer a way back.
- Deleting an AutoMod rule now asks for confirmation.

### Changed
- The desktop layout now starts at 960px wide (the desktop app's minimum window size); between 960px and 1024px the channel and member sidebars get a little narrower so the chat keeps its room. Below 960px the mobile layout is used.
- The appearance setting now only changes the app itself; sign-in, About, Compare, legal and invite pages always use the default Voxpery Blue look.
- Long messages wrap at a comfortable line length on wide screens, member cards have more space between them, and the invite link is easier to read.
- Direct messages show an @ icon (or a people icon for group messages) instead of #.
- On tablets the message box shows the channel or conversation name again; only phone-width screens use the short "Message" placeholder.
- Voice channels show cameras and screen shares in 16:9 tiles that fit the screen, instead of tall, heavily cropped boxes.
- A message that fails to send keeps its text on the failed message and clears the message box, so retrying cannot send it twice; the error is written in plain words.
- Server names are limited to 100 characters with a counter, and non-Latin letters count as one character each.
- Member lists, direct messages, friends and chat history load faster: uploaded profile pictures are fetched once and cached instead of being repeated in every list.
- On phones and tablets every Server Settings tab label is fully visible, and dialogs use one consistent width.

### Fixed
- Light and custom light themes: sign-in fields, buttons, member list headers, labels and other text are readable again, and keyboard focus is clearly visible on sign-in and registration forms.
- Dark themes: small labels, timestamps, links and error text have higher contrast, and role colors stay readable on every theme.
- Screen readers announce the message box with the channel or conversation name, and sign-in pages expose a main landmark.
- The error screen no longer shows technical details and offers a Reload button; sign-in availability errors use plain wording.
- Fullscreen, focus view and the floating player show screen shares edge to edge without black side bars, and the desktop app's fullscreen no longer leaves a gap or colored border at the screen edge.
- Light and custom light themes: status buttons in profile settings and pinned messages are readable; mobile panels such as the member list follow the selected theme instead of always using blue.
- Screen readers: dialogs, permission switches, reactions, mention suggestions, the microphone level meter, form errors and app navigation are announced correctly, and context menus work with arrow keys.
- Roles show "1 role" instead of "1 roles", and "Delete role" appears only for saved roles.
- Deleting the only category explains that channels need another category first, instead of offering to move them into itself.
- Search results show reply messages without the raw quote prefix, older messages load reliably from the top of the history, and upload errors are shown once.

## [0.4.6] - 2026-10-16

### Security
- Security updates.

### Fixed
- Desktop: "Advanced: custom server" now accepts the server's website address (for example `https://voxpery.com`) as well as its API address, and explains why an address does not work.
- Images no longer disappear for a while after a Google-only account sets a password on the web.

### Changed
- The web app loads less JavaScript when it first opens.
- Desktop: updates reach Windows, macOS and Linux together as soon as a release is out.

## [0.4.5] - 2026-10-15

### Security
- Security updates.

### Added
- Desktop: connect to a self-hosted Voxpery server from "Advanced: custom server" on the sign-in screen or in Settings > Desktop. The app checks the server, asks you to confirm you trust it, keeps a separate sign-in per server, and can switch back to voxpery.com.

### Changed
- Self-hosting: the server no longer starts with the example `JWT_SECRET` or `LIVEKIT_API_SECRET` from `.env.example`, or with secrets shorter than 32 characters; the log names the value to change. The example admin account is now optional and is not created with the example password.
- Self-hosting: the server now connects to PostgreSQL as a separate role without superuser rights. Add `POSTGRES_APP_PASSWORD` to `.env` before updating; existing tables move to the new role on the first start (see `docs/DEPLOYMENT.md`).
- Deleting your account now also removes the files you uploaded, and a server you own passes to its highest-ranked remaining member instead of being left without an owner.

### Fixed
- The member list now offers kick, ban and timeout only for members you outrank, matching what the server allows.
- Joining voice no longer contacts Google's STUN servers; connection details come from the Voxpery voice server.
- Direct message history and message search no longer fail when asked for an out-of-range page size.
- Deleted and edited direct messages now disappear or update right away for everyone in the conversation, and on your other devices.
- Deleting messages with files now frees your 1 GB upload storage, so it no longer fills up for good; files that were uploaded but never sent are removed after a day.
- Role changes now reach members connected to every server instance in multi-instance setups.
- AutoMod spam detection now counts every message in a burst.
- Large servers load their channel list, member list and message attachments faster.

## [0.4.4] - 2026-10-13

### Security
- Security updates.

### Added
- Group direct messages: start a conversation with up to 7 friends at once. Any member can rename the group or add their own friends; the group owner can remove members, and anyone can leave.
- A "+" button next to "Direct Messages" opens your friends list so you can start a direct message or a group from the sidebar.

### Fixed
- Direct messages: when someone who only accepts DMs from friends writes to you first, you can now reply to them.
- Linux: the `.flatpak` package now opens its window; in v0.4.3 it could quit right after launch.
- Linux: after clicking elsewhere in the app, clicking the message box or another text field lets you type again.

## [0.4.3] - 2026-10-12

### Security
- Security updates.

### Added
- Linux: each release now also includes a `.flatpak` package next to the `.deb` and `.rpm`. Install or update it with `flatpak install --user --reinstall ./Voxpery_<version>_x86_64.flatpak`.

### Changed
- One title bar: the app header is now the window's title bar on Windows, macOS and Linux, with Quick Search in the center and the minimize, maximize and close buttons on the right. Web uses the same header without window buttons.

### Fixed
- With the member list hidden, the voice channel screen now uses the freed space on the right, as text channels already did.
- Changing or removing your profile photo now updates the avatar next to your messages right away, in server channels and direct messages and for everyone who has the conversation open, including older messages loaded earlier.

## [0.4.2] - 2026-10-11

### Security
- Security updates.

### Added
- Server owners can open a channel's permissions from its right-click menu (Channel Permissions).

### Changed
- Desktop: signing up happens inside the app with the same form as the web; the CAPTCHA no longer sends you to the browser.

### Fixed
- Desktop: after Google sign-in in the browser, Voxpery comes to the front on Linux. If the browser cannot open the app, the page shows a one-time sign-in code you can paste under "Use a sign-in code".
- When you are kicked from, banned from or leave a server (also on another device), it disappears from your server list right away instead of leaving its channels and message box on screen.
- When a server is deleted, it disappears from every member's server list right away.
- Your place in a server channel is kept when you switch to direct messages and back.
- If you scroll back down to the latest message before leaving a conversation, it now opens at the latest message instead of your earlier reading position.

## [0.4.1] - 2026-10-11

### Security
- Security updates.

### Changed
- Docker images: the server image moves to Debian 13 (trixie) and the web image to nginx 1.30 (stable); both apply operating system security updates at build time.
- Server icons now open in the same crop and zoom editor as profile photos. Choosing an image no longer changes the icon; it is saved only with Save photo, and Cancel keeps the current icon.

### Fixed
- Windows: the Voxpery icon is no longer cropped at small sizes, such as in Settings > Installed apps.
- Returning to a server channel you left while reading older history now opens where you left off, as direct messages already did. This also works when older messages were still loading as you left.
- In direct messages, @ suggestions list the people in the conversation instead of @all.
- Leaving a voice channel while it is still connecting now cancels the join instead of waiting for the connection.
- Linux desktop: typing in the message box and other text fields works again. After the window was shown or reactivated, keyboard input could stay outside the page while clicks still worked.

## [0.4.0] - 2026-10-10

### Added
- Voice and camera in the Linux desktop app: Linux now runs on Chromium, which includes WebRTC (the system WebKitGTK builds have it disabled). Linux packages are larger (about 150 MB) and need GTK 4.14 or newer (Ubuntu 24.04 or newer).
- Desktop: a member list button in the channel header hides or shows the member panel; the choice is remembered.
- Mobile: a channels button in the chat header opens the channel list without leaving the conversation.
- Clicking the server name opens a menu with Invite People and Server Settings; Invite People shows the invite link with a Copy button, without opening settings.
- Message search results open in their own panel (beside the chat on desktop, a separate sheet on mobile) with the result count and scope; Go to message opens the message in the conversation with the messages around it. The conversation and your draft stay in place while searching.
- Messages that arrive while you are reading older history get a "New messages" divider, and the jump-to-latest button shows how many arrived.
- Returning to a channel or direct message you left while reading older history opens it where you left off; conversations left at the latest message still open at the latest message.
- The Linux desktop app is ready for Flatpak: when installed as a Flatpak it leaves updates to Flathub instead of using its own updater.

### Changed
- The desktop app moves to Tauri 3. Windows and macOS keep their system webview; existing desktop sessions are kept.
- Desktop downloads are simpler: one installer per platform. Windows uses only the setup.exe installer (the MSI package is no longer published), and macOS ships one universal app that runs natively on Intel and Apple Silicon Macs.
- New Voxpery logo: a two-tone geometric fox mask, used everywhere (desktop app and installer, taskbar, tray, web favicon, installable web app, sign-in and loading screens). Every size is drawn from one vector source, so small icons stay sharp on light and dark taskbars.
- Unread badges in the channel list are neutral; direct mentions use a red @ badge, and the server icon shows a separate mention count (also for muted servers).
- Launch on startup is now on by default for new desktop installs on Windows, macOS and Linux (previously Windows only). Turning it off is remembered across restarts and updates.

### Fixed
- Editing a profile photo: Save photo is now the clear primary action, and closing Settings or switching sections with an unsaved photo asks whether to save it, discard it or keep editing, instead of dropping it silently.
- Clicking a Voxpery invite link in a channel or direct message opens the invite inside the app (and the desktop app) instead of showing the external-link warning and opening a browser.
- The animated logo fills more of its canvas, so the README and sign-in screens no longer show large empty space around it.
- Signing out or leaving the app while in (or joining) a voice channel now leaves voice and turns off the microphone; a join still in progress is cancelled instead of connecting afterwards.
- Requests to a server that stops responding now time out (30 s for API calls, 60 s for uploads/downloads, 10 s for logout) on web and desktop; previously the desktop app could wait indefinitely and block the next sign-in or sign-out.
- A late "unauthorized" response from a request made before signing in again no longer signs you out of the new session.
- Signing in right after signing out on the web keeps the new session; the sign-in now waits for the sign-out request so its cookie cannot be cleared by it.
- If desktop email registration creates the account but cannot hand off to the app, the browser page now says the account is ready and asks you to sign in, instead of showing an error whose retry fails.
- Long chat sessions no longer accumulate an unbounded list of decoded image addresses in memory.
- Messages that arrive in the open server channel while the app is in the background or another window is focused stay unread until you return, then show the "New messages" divider. Direct messages also show the divider after returning.
- When the app cannot make voice calls on the current system (for example the Linux desktop app), joining voice now says so and suggests a browser instead of reporting a network failure.

## [0.3.1] - 2026-10-10

### Fixed
- Google sign-in cancellation and callback failures return to web or desktop login with visible errors and preserve the retry destination. Both clients now default to the server list after Google sign-in.
- Refresh the current user's server list when another session joins a server, and reconcile membership and profile data after reconnect. Apply own-profile WebSocket updates immediately and show the account creation date in the own-profile preview.
- Registration shows CAPTCHA script/widget failures and provides bounded retry instead of a blank verification area; retries do not bypass provider success or server Siteverify.
- New Google users starting from Sign In can complete legal acknowledgements before account creation instead of being redirected to an unusable registration error.
- Unified session and legal-document restoration into one startup snapshot, removing redundant document checks and their loading screen while preserving server enforcement, outage retry, and account-change guards.
- Sign Up uses a compact two-column desktop form and a single-column mobile form. Email and Google signup consistently require current server-provided legal acknowledgements.
- Failed legal acknowledgement saves preserve the form and selections; account changes and stale responses cannot unlock the wrong session.
- Microphone-denied joins retain an explicit retry path, and failed voice joins release capture and media resources.
- Explicit voice join retries report repeated connection failures instead of silently suppressing an error whose previous notification was dismissed.
- Voice preparation HTTP failures no longer masquerade as a disconnected application WebSocket.
- Voice joins recheck current application connectivity after permission waits and can restart an exhausted active-session socket retry without bypassing offline, logout or authentication-expiry guards.
- Voice participant cues ignore initial and reconnect snapshots; short remote network interruptions no longer sound like a leave and rejoin, while explicit departures still sound immediately.
- Screen shares preserve the entire source frame in normal, focused, and fullscreen views without applying screen-share fitting to camera tiles.
- Restored the original Voxpery fox logo in small desktop window, Windows taskbar and tray icons, replacing the separate wider redraw while retaining DPI-specific icon sizes.
- Local web builds now show the package version when no explicit deployment tag is supplied, keeping the version badge and build metadata aligned.
- Native Windows/WSL QA database and Redis clients use IPv4 loopback to avoid connection fallback delays in voice integration tests without increasing WebSocket deadlines.
- The welcome guide offers direct text navigation and voice joining without duplicate default task or project-link actions, while preserving custom starter tasks.
- Long usernames truncate cleanly in the account dock without squeezing status or settings; the full name remains available on hover.
- Profile photo selection opens a local square crop preview with drag, slider, keyboard, and mouse-wheel zoom. Centered actions keep editing accessible; invalid-file errors appear inside Profile without dismissing Settings. Only Save uploads the edited image; Cancel keeps the current photo, and failed saves can be retried. Transparent PNG/WebP/GIF/AVIF photos keep their transparency (saved as WebP, or PNG where WebP encoding is unavailable); animated GIFs are saved as a still image and the editor says so.
- Legal pages set their own title, description and canonical URL, offer Terms/Privacy/KVKK switching, mark the KVKK text as Turkish for assistive technology, link the Terms to the Privacy Notice, and print as complete documents. A regression test keeps the displayed version aligned with the server-enforced version.
- Web logout ends the browser session even when server-side token revocation fails, and desktop sign-in/sign-out no longer wait for a failed revocation; such tokens are retried from the OS keyring on later starts.
- Desktop Google sign-in and registration no longer leave a signed-in Voxpery session in the system browser; the desktop app receives its session only through the PKCE exchange.
- Google and desktop registration pages share one implementation, so their Terms/Privacy/KVKK links point to the same web origin. Desktop registration start is rate-limited even without a trusted client IP, and expired pending registrations are cleaned up every minute.
- Image attachments appear once their resolved URL is ready instead of briefly rendering the raw signed URL and then re-rendering.
- Newly created servers start with a disabled welcome guide for administrators to configure explicitly. Existing guide preferences are preserved. Profile photo selection errors appear under the photo actions without shifting the profile, and Settings > Profile fits a 1366x768 window again without scrolling.

### Changed
- Desktop email registration can complete in a server-hosted browser form with Siteverify, explicit legal proof, CSRF and single-use PKCE return. Its exchange (`/api/auth/desktop-exchange`) no longer depends on the Google feature flag; desktop v0.3.1 therefore requires a v0.3.1 server for Google and email sign-in handoff. Fixable form errors re-render the form with entered values instead of a raw JSON error. Live CAPTCHA and installed browser-to-app return remain acceptance gates.
- Linux Tauri configures media settings/permissions before the first app document, aligns GTK app ID and URL-aware package launchers, selects Ayatana for Linux builds, and preserves taskbar recovery when backgrounding. Installed-package voice, CAPTCHA and tray acceptance remain pending; this does not claim missing WebRTC support restored.
- CI adds a `Checks / Desktop` job that compiles and tests the Tauri app on Linux when desktop sources change (and on every release tag), and runs repository regression scripts in the frontend job. Docker publish jobs use static names, so skipped PR checks no longer show raw matrix expressions. A change-detection step skips Backend, Frontend and Desktop when a change cannot affect them, so documentation-only PRs finish in seconds while required checks still report.
- Web dependencies are pinned to the exact versions already in the lockfile (security override floors stay ranges), and Dependabot keeps them exact. The build/test-only `source-map-js` dependency is raised to 1.2.2 for a high-severity denial-of-service advisory.
- Screen audio requests unprocessed music/game capture and adds bounded, opt-in, source-matched interval energy/playback diagnostics. Real two-user volume-dip acceptance remains pending.

## [0.3.0] - 2026-10-03

### Added
- Added an idle voice dock shared by server, Friends and DM views, with microphone/deafen preparation before joining. Preferences apply on explicit join, deafen retains both muted indicators and restores the previous microphone choice, and leaving voice preserves the in-session preferences. Idle controls do not capture media or send voice-state commands; camera/sharing remain connection-only.
- Added a lightweight Friend Activity dock showing only active friends in accessible voice channels, with avatars and server/channel context. Sharing friends appear once with a small indicator. Clicking only navigates, without joining voice or watching media. The list scrolls independently above Community/GitHub/About and the separate Support footer.
- Added watched-stream previews that move by dragging the video body and resize from all four corners with one bottom-left icon, fitting the native stream ratio up to 960 px within central content. Retained owner avatars on media cards and removed redundant empty voice cards for participants represented by camera or screen-share tiles.
- Added image/file draft cards with previews, file sizes, reduced-motion-aware upload activity, and retry/remove controls.

### Changed
- Enlarged mobile microphone/deafen touch targets to 44px without resizing icons or the footer; very narrow connected docks retain ping through an accessible icon. Added full-name hover titles to DM/member/voice labels and preserved channel names beside descriptions. Increased DM presence text contrast and size.
- Applied the user-configured microphone shortcut to both idle preparation and connected voice controls, without requesting media access before joining; typing, repeat, push-to-talk conflicts, joining and deafen guards remain intact.
- Refreshed the Social dock with an outlined Friends navigation button, inset conversation rows, balanced section spacing, and theme-aware hover/keyboard-focus hide controls. Touch layouts keep hide actions visible without shifting usernames or unread badges.
- Unified idle and connected voice docks with a shared framed surface, aligned audio controls and responsive sizing; only connected voice uses the green session border.
- Kept voice-control state colors readable while hovered, including the deafen-locked microphone, active camera/sharing and server restrictions.
- Refined Social navigation with an icon-led Friends entry, a conversation count, presence subtitles and separated hide controls; preserved unread, pinning and keyboard behavior.
- Reduced mandatory frontend E2E to tagged basic feature checks and a short mobile smoke set. Detailed visual regressions remain available through an explicit manual command; no new scheduled or parallel CI jobs were added.
- Redesigned voice confirmations into distinct short sound families: rising/falling room melodies, low microphone taps, spaced deafen pulses, bright camera bells, and screen-share chords. Kept the existing sound-effects preference and local/remote event routing, with no downloaded audio assets.
- Refreshed the shared DM, mention and message notification sound into one soft double tap, distinct from camera and voice controls, without changing notification eligibility, sound settings or do-not-disturb behavior.
- Show GIF/sticker favorite stars on hover or keyboard focus instead of keeping saved stars visible while idle; touch devices retain direct favorite access.
- Improved compact composer touch targets without enlarging icons; the mobile character counter appears near the limit. Empty Create, Join and Send actions now display a disabled state.
- Made category and raid audit entries readable, removed the duplicate Audit Log heading, and moved raw raid metadata into expandable event details.
- Simplified the app header to one compact, theme-aware `Beta v0.3.0` badge, without a glowing status dot or animation; the version remains resolved from the running build.
- Made Social direct-message rows and all Friends filter buttons visibly outlined, with theme-aware hover, selected and keyboard-focus states.
- Added simplified Windows small-icon artwork and DPI-specific ICO frames, retaining the original large icons and avoiding a second runtime tray scaling pass.
- Rebuilt Friends with Online, All and Add Friend filters, compact unframed rows, visible message actions and local search. Add Friend combines submission and incoming/outgoing requests, with an incoming-only badge and no duplicate header action; submission supports Enter, pending feedback and duplicate-submit protection.
- Modernized voice-row LIVE, camera and mute/deafen indicators with flat theme-aware Lucide icons. Isolated the fixed-width channel-active-time counter so each second no longer rerenders the channel list; background-tab updates pause and catch up on return.
- Matched participant indicators to call-control colors: red self-mute/deafen, green active camera/sharing, and warning-colored server restrictions. Kept both microphone and headphone indicators while deafened and strengthened microphone/deafen confirmations without changing room or media sounds.
- Restyled Social DMs as compact conversation rows with readable Pinned/Recent headings and a selected-row marker.
- Rebuilt the emoji/GIF/sticker panel with fixed navigation/search, keyboard tabs, clear/close actions, semantic theme colors, and lazy media previews.
- Simplified the landing to fit common desktop viewports and use browser-only entry points below 1024px; highlighted Voxpery's open-source, self-hosting, and chat/call capabilities on Compare.
- Replaced compact Settings tab grids with one section selector and removed decorative gradients, backdrop blur, and shadows from personal and Server Settings surfaces.
- Grouped Quick Search results into Direct messages, Servers, and Channels, with keyboard navigation following the displayed order.
- Allowed `#` in text/voice channel and category names for both creation and renaming.
- Made the footer avatar open the profile and the combined username/status area open status controls.
- Unified narrow desktop and mobile chat layouts below 1024px, keeping channels and members reachable through drawers without squeezing the composer.
- Grouped emoji, GIF, and sticker selection beside attachments, remembering the last selected tab and leaving the character counter and Send on the right.
- Made Custom Light visibly tint the full application palette while preserving readable text and independent accent colors.
- Restored default responsive sidebar widths and removed draggable panel resizing; previously saved custom widths no longer affect layout.
- Made member profile dialogs easier to read with larger avatars, clearer text, and grouped actions without enlarging compact profile rows.
- Moved project support links and repository funding to GitHub Sponsors across the app, public website, and documentation.
- Updated the web and backend dependency sets and refreshed the Voxpery logo image.

### Fixed
- Split the multi-viewport compact-chat regression into isolated tests with independent timeout budgets and updated the theme fixture to use the shared voice-frame class.
- Kept short synthesized-cue envelopes in chronological order and disconnected completed cue audio nodes after playback.
- Added wrapping Up/Down and Home/End keyboard navigation to Friends, DM, channel/category and member/voice action menus, skipping unavailable actions without intercepting sliders or selectors.
- Restored focus to the remounted conversation-search button after Escape or Close, including shortcut-opened search, without stealing focus when Pins replaces search.
- Contained keyboard focus inside attachment image previews and restored the opener on dismissal. Closed compact Social/channel drawers no longer remain in the keyboard or accessibility navigation sequence.
- Prevented repeated or rapid keyboard events from starting overlapping microphone-shortcut saves; verified registration rollback, clearing and supported-key boundaries.
- Restricted signed-attachment cache normalization to the application/API origins; external image URLs retain their complete identity even when their paths resemble the attachment API.
- Narrowed the voice active-time indicator and aligned Send Request with its input; blank/whitespace drafts now have a visibly disabled button instead of an active-looking primary surface.
- Made server-only mute/deafen states visible in voice participant rows with explicit server-enforced labels.
- Aligned the floating-stream hide action with the upper-right corner while preserving clickable button coverage and outer-corner resizing.
- Hid idle server-rail scrollbars and revealed a thin thumb on hover, keyboard focus or drag without moving icons; matched member/DM menu widths and aligned voice menus with participant avatars.
- Fixed Chromium/Brave server-rail scrollbar colors overriding the custom 4 px width, removed native arrow buttons, and preserved Firefox's thin scrollbar without crowding server icons.
- Compacted server welcome guides into an inline, wrapping layout and combined the introduction task with its recommended text-channel button while preserving custom copy, other tasks, channel actions, and dismissal.
- Kept floating streams within visible central content on Friends despite retained hidden chats, and removed the dark owner-label strip so the original video remains visible.
- Kept single favorite/recent/search stickers at regular grid-cell size and moved the latest-message arrow slightly right while retaining scrollbar clearance.
- Separated the Social Friends selection from the header divider, removed the misleading DM heading count, and restored direct compact Settings access beside Quick Search.
- Kept compact Create/Join Server actions above the fixed account dock, including on short landscape screens.
- Kept all Settings account subdialogs anchored to their parent: Cancel, Escape, and backdrop dismissal return to the originating tab and clear private drafts.
- Stopped treating Android and touch-enabled iPads as Linux/macOS desktop download targets.
- Contained keyboard focus in Server Settings and channel/category dialogs, including nested confirmations and opener restoration.
- Expanded compact conversation search and restored public-site mobile navigation with a named menu toggle.
- Named settings, AutoMod, and role-color controls for assistive technology, and clarified that web microphone shortcuts are tab-scoped.
- Removed the full-screen Quick Search blur that slowed list scrolling, and kept pointer hover from triggering automatic list scrolling while retaining keyboard navigation.
- Kept the first active-voice server outline visible and made server reorder targets explicit, including first-position drops and edge scrolling.
- Kept long Safety/Raid Events and Roles cards at their natural height within the Server Settings scroll area.
- Reused authenticated attachment previews across renewed signed URLs, reactions, and channel switches; removed empty horizontal image frames.
- Kept member and voice moderation menus inside the viewport with internal scrolling, accessible volume controls, and preserved keyboard focus; profile dialogs stay visible when their originating sidebar is hidden on a narrow screen.
- Removed the automatic notification opt-in banner and its timer/snooze logic; notification permission remains a manual Settings > Communication action without shifting or covering chat.
- Resumed interrupted voice audio and ended microphone capture on foreground return, with room-scoped recovery and preserved mute/deafen controls; retried exhausted application WebSocket connections without reviving expired or logged-out sessions. Mobile browser background capture remains subject to OS restrictions.
- Kept the Settings frame stable when switching between Profile and other tabs.
- Preserved latest-message positioning through channel/DM changes, delayed media, composer resizing, and same-count content refreshes without overriding deliberate history reading or message targets.
- Replaced the full-width Newest strip with an inset bottom-right arrow that appears after meaningful upward scrolling, without changing the message viewport height or scroll position.
- Kept member, voice participant, and DM action menus clear of their source rows and inside their panel widths, flipping above or scrolling internally when space is limited.
- Added Settings/account dialog focus containment and restoration, accessible auth labels, and keyboard-accessible attachment and auth navigation actions.

### Security
- Updated the development-only `fflate` dependency used by Vitest UI to 0.8.3, fixing GHSA-px8p-9vwx-vf98 without changing runtime dependencies or adding an override.

## [0.2.16] - 2026-09-27

### Added
- Added profile, messaging, appearance, and layout refinements: a direct profile entry point, a clearer message editor, independent light-theme color controls, and resizable side panels.
- Added opt-in voice-join timing diagnostics to help identify capture, connection, and publication delays without changing the voice path.

### Changed
- Kept server-applied voice mute and deafen active across voice rejoin, channel changes, and reconnects until an authorized moderator clears them.
- Made desktop single-key microphone mute shortcuts work while Voxpery is unfocused; web shortcuts remain focus-bound, and mouse buttons cannot be assigned.
- Improved keyboard and focus behavior in chat, server, and dialog navigation, including the external-link warning.

### Fixed
- Restored older DM history pagination, consistent latest-message positioning, and unread clearing while a DM is open.
- Added visible ZIP download start feedback and prevented duplicate downloads from repeated clicks.
- Kept message actions from covering text and showed complete inline photos without cropping them.
- Restored permission-gated self-release from a server voice mute or deafen through the voice participant menu.
- Made public login and registration usable in shorter windows and aligned the landing header across public pages.
- Corrected empty and loading chat states, narrow Social and DM layouts, and several accessible control labels and dialog focus behaviors.

## [0.2.15] - 2026-09-24

### Changed
- Limited pull-request CodeQL scans to changed language areas while retaining complete weekly and manual scans.
- Clarified the Appearance settings hierarchy with separate base-theme and accent controls, compact impact labels, a live accent preview, and explicit global and accent reset actions.
- Kept registered members in the official Voxpery community by removing its Leave Server action and rejecting direct leave requests; other servers can still be left.
- Backfilled existing unbanned accounts into the official community and made Google sign-in require membership before access continues.

### Fixed
- Fixed the Linux desktop build by disambiguating WebKit settings access; platform-specific permission-settings helpers no longer warn on Linux.
- Made ZIP attachments download from chat instead of opening an empty tab, including authenticated desktop blob URLs.
- Kept channel categories and visible channels scoped to the selected server during rapid server switches so old server rows cannot flash into view.
- Re-applied local deafen on LiveKit remote microphone mute-state events so a sender unmuting cannot re-enable playback for a deafened listener.
- Made moderator voice moves reuse an active microphone capture in background tabs, verify through the container-internal LiveKit API instead of a client-facing localhost URL, tolerate delayed destination visibility and SID renewal, report explicit results, and preserve audit success only for identity-verified moves.
- Simplified Appearance into compact theme and accent controls, kept color fields anchored to `#`, capped hex input at six digits, normalized pasted values, and preserved preferences without internal scrolling in the widest layout.
- Made the fullscreen focus action exit browser fullscreen directly into the selected stream's in-app focus view, while keeping fullscreen controls explicit about their enter/exit state.
- Kept the 190-character About me editor at a stable height so resizing cannot disrupt the Profile settings layout.
- Combined the Profile preview and About me editor into one cohesive card, moved its save action beside the character count, and standardized all Profile action sizes.
- Tightened the desktop Profile settings rhythm so the complete section fits without internal scrolling.
- Made voice moderation depend on explicit permissions instead of target role position, matching Discord-style voice controls while retaining hierarchy protection for account moderation.

## [0.2.14] - 2026-08-31

### Added
- Added permission-gated voice member moves and structured moderation audit entries for server mute, deafen, disconnect, and move actions, including target, channel, optional reason, filters, and cursor pagination.
- Added a persistent in-app mini player for watched screen shares when navigating to text chat or Social, with a direct return-to-stream action and independent stop-watching control.
- Added profile-first context menus for Friends and direct-message entries, including viewport-safe positioning and relevant message, pin, close, and friend-management actions.

### Changed
- Made crowded voice stages keep screen and camera tiles prioritized while their grid contracts safely for larger participant counts; tightened desktop voice participant spacing without reducing mobile touch targets.
- Moved the desktop watched screen-share mini player to the upper-right content area while keeping its mobile placement above the bottom dock.
- Replaced inline Friends message and removal controls with one compact more-actions menu, matching the right-click actions and supporting touch devices.
- Refocused release web E2E coverage on isolated core UI regressions, removed legacy stateful browser suites that duplicated backend integration coverage, and enabled Redis-backed rate-limit tests in CI.
- Removed the Vite native-config warning and made asynchronous auth and landing-page tests settle before cleanup, keeping release CI output deterministic.

### Fixed
- Kept remote microphone tracks locally suppressed when a sender unmutes, republishes, or reconnects after the listener has deafened, without muting independently watched screen-share audio.
- Hardened attachment read/open sinks with explicit traversal guards and canonical symlink-boundary checks, removed user-controlled values from integration assertion logs, and kept all configured CodeQL languages present in pull-request scans.
- Kept Friends and direct-message context menus inside the Social sidebar and removed the redundant direct-message open action from existing conversations.
- Kept Friends context menus in the main Social panel, aligned their profile labels with server member menus, and removed friend removal from direct-message menus.

## [0.2.13] - 2026-08-29

### Added
- Added a server-enforced, versioned legal-document gate for stale accounts, with atomic Terms, Privacy Notice, and KVKK acknowledgement plus privacy-safe audit evidence.
- Added an in-app theater view for local and watched screen shares so a stream can stay central and prominent without forcing browser fullscreen.

### Changed
- Pinned the production and CI PostgreSQL/Redis images, plus production LiveKit and ClamAV images, to explicit patch releases for repeatable deployments.
- Made the active voice-channel return control easier to recognize and added state-aware hover labels to call controls.

### Fixed
- Made desktop push-to-talk follow global key press and release events while Voxpery is unfocused or minimized, with fail-closed release handling on focus loss and mode changes.
- Stabilized initial watched screen-share audio by coalescing output-device assignment and starting each unchanged remote track only once while subscription events settle.
- Prevented supported browsers from recapturing Voxpery's own call playback into a shared-audio track.
- Unified Firefox, Chromium, and desktop microphone publication behind one RNNoise/Web Audio engine, kept the processing graph alive without local monitor playback, and reconciled built-in voice profiles with stale activation-mode settings so a client cannot silently remain in push-to-talk.
- Restored atomic LiveKit subscription hydration for participants already in a voice room, preventing join order from producing one-way audio while preserving selective camera and screen-share bandwidth controls.
- Kept normal remote microphone and screen audio on native media-element playback across browsers, using an isolated Web Audio gain graph only when a user explicitly amplifies voice above 100%, so Firefox senders remain audible to Chromium receivers without coupling voice and stream volume.

## [0.2.12] - 2026-08-23

### Added
- Published versioned Terms of Service, Privacy Notice, and KVKK notice for the hosted service, together with self-host guidance and a documented data-subject request process.
- Recorded privacy-safe proof of the legal document versions acknowledged during password and Google registration.

### Changed
- Replaced the basic JSON data export with a re-authenticated, size-limited ZIP containing the user's account data, authored messages, avatar, and eligible uploaded files.
- Clarified that the self-service archive is a bounded convenience export rather than a complete formal privacy access response.

### Fixed
- Restored independent desktop playback for every remote microphone and watched screen-share audio source through Tauri-safe direct `MediaStream` outputs, preventing the WebView audio bridge from silencing incoming voice.
- Made deafen synchronously gate every remote microphone bus, including tracks that arrive during reconnect, without muting independently watched screen-share audio.
- Bound the complete Google OAuth state to its HttpOnly cookie so registration intent, legal versions, redirect metadata, and PKCE values cannot be changed before callback validation.

## [0.2.11] - 2026-08-22

### Fixed
- Kept remote microphone and watched screen-share playback stable across local speaking-state changes, preserving independent voice and shared-audio mixing for multi-participant calls.
- Prevented consecutive reaction updates from overlapping virtualized message rows or displacing the reader's scroll anchor.
- Suppressed remote speaking rings while the local listener is deafened, restoring the current indicators immediately after undeafen.

## [0.2.10] - 2026-08-21

### Fixed
- Prevented speaking-state updates from restarting remote microphone or watched screen-share audio, preserving concurrent voice and shared audio in multi-participant calls.
- Restored reliable touch scrolling for long Friends and Requests lists in the mobile Social view.

## [0.2.9] - 2026-08-20

### Changed
- Added deterministic `/version.json` metadata to production web builds so deploy validation checks the exact immutable image tag without depending on lazy bundle contents.
- Strengthened production deploy readiness with three consecutive full-stack health checks covering required services, API health, PostgreSQL, Redis, attachment storage, and web health.

### Fixed
- Restored the original byte content of migration 009 so existing databases retain their recorded SQLx checksum, and added CI enforcement that keeps applied migration history immutable.
- Updated `h2` to `0.4.16` to address `RUSTSEC-2026-0258`, preventing unbounded empty DATA frames from exhausting server resources.
- Restored the CSP-safe automatic desktop Google OAuth handoff and branded fallback page, preserved local passwords when connecting Google, and enabled email recovery for Google-connected accounts.
- Added bounded integration-feature retries and an explicit retry state so transient feature discovery failures no longer silently hide Google Sign-In and password recovery.
- Made automatic production smoke checks tolerate Cloudflare blocks against CI and production-host datacenter IPs by using origin-local API health while retaining independent public web, version, security-header, and cache validation.
- Fixed production deploy smoke checks to require long-lived caching only for fingerprinted Vite assets while allowing stable bootstrap scripts to revalidate.

## [0.2.8] - 2026-08-16

### Added
- Added a wider expression picker with GIPHY search and trending results, persistent GIF favorites, and recent emoji, GIF, and sticker history.
- Added automatic production deployment for published stable GitHub Releases after both immutable Docker images pass validation, while retaining manual redeploy and rollback controls.

### Changed
- Separated per-user microphone volume from per-stream shared-audio volume, with independent mute state and Discord-style ranges of 0-200% for voice and 0-100% for streams.
- Kept explicitly watched screen-share audio playing while Voxpery is hidden or the listener is deafened, without resuming microphone playback.

### Fixed
- Reconciled LiveKit participants with sidebar voice presence and stabilized onboarding-guide visibility during server navigation.
- Improved shared-audio continuity with Opus RED packet-loss resilience and preserved subscriptions across visibility changes and reconnects.
- Prevented user-volume changes from muting, unmuting, or altering screen-share audio preferences.
- Replaced transient or stale `1 ms` voice ping values with stable selected ICE-path RTT, using current WebSocket RTT while WebRTC measurements settle.

## [0.2.7] - 2026-08-14

### Fixed
- Made normal browser reloads revalidate the web app shell, service worker, and stable RNNoise worklet URL so newly deployed releases no longer require a hard refresh, while retaining long-lived caching for fingerprinted assets.
- Made background DM notifications preserve unread state until the refreshed target message is visibly anchored, with a latest-message fallback when the original target is unavailable.
- Made remote screen sharing opt-in per viewer so unwatched video and shared audio consume no media bandwidth, while preserving microphone audio and reconnect behavior.
- Isolated the local screen-share preview from the published capture stream so fullscreen transitions do not rebind or restart the capture track.

## [0.2.6] - 2026-08-09

### Added
- Added persistent, user-scoped text drafts for server channels and direct messages, including safe restoration after reload or desktop restart.
- Added release smoke coverage for draft isolation, failed-send preservation, and low-idle-traffic behavior.

### Changed
- Reduced idle REST traffic by removing six-second friend-request polling, deduplicating DM subscriptions, and extending the event-driven fallback refresh interval.
- Improved screen-share capture and publish adaptation for high-motion 1080p presets while retaining network-aware degradation behavior.
- Updated voice media controls so hiding remote camera or screen share is local, reversible, and does not disconnect microphone audio.
- Refined camera, screen-share, join, and leave audio cues so call events are easier to distinguish without adding stop-event noise.
- Synchronized web, server, and desktop package metadata to `0.2.6` after the `v0.2.5` tag relied on tag-derived build versions.

### Fixed
- Completed desktop Google OAuth handoff recovery and made callback processing idempotent across startup and runtime deep-link delivery.
- Improved microphone device recovery and remote-media attachment reliability across desktop, web, and reconnect paths.
- Prevented first-message content from shifting after server confirmation.
- Completed Light and custom theme contrast coverage across member lists, overlays, modals, and feedback surfaces.
- Corrected attachment signature tampering coverage so the backend regression test always mutates the tested signature.

## [0.2.5] - 2026-08-08

### Added
- Added Default, Dark, Light, and single-color Custom appearance themes with persistent preferences and reset-to-default behavior.
- Added a compact, theme-aware feedback dock linking users to the matching GitHub bug and feature request templates.
- Added privacy-safe, feature-gated operational observability with a fixed event schema.

### Changed
- Sorted open direct messages by recent activity, added persistent DM pinning, and moved pin actions into a compact context menu.
- Reworked channel and category creation into Discord-style compact menus, category actions, and sidebar context menus.
- Tuned the default voice suppression profiles for more natural speech while retaining the noisy-room option.
- Migrated declarative routing imports to React Router 8 and updated the frontend lint dependency chain to ESLint 10.
- Preserved original error causes when wrapping network and microphone-access failures for clearer diagnostics.
- Reduced scheduled dependency audits from daily to weekly while retaining audits on every pull request and manual dispatch.

### Fixed
- Reconciled LiveKit disconnects with sidebar voice presence so departed users no longer remain visible in voice channels.
- Fixed landing login/register navigation and completed the desktop OAuth return flow.
- Stabilized first-message avatar and content alignment and aligned application surfaces with the selected appearance theme.

### Security
- Updated React Router to `8.3.0` to address `GHSA-qwww-vcr4-c8h2`.
- Updated `brace-expansion` to `5.0.8` through the supported ESLint dependency chain to address `GHSA-3jxr-9vmj-r5cp` and `GHSA-mh99-v99m-4gvg`.
- Updated server and desktop `event-listener` lockfile entries to patched `5.4.2` releases that address `RUSTSEC-2026-0221`.

## [0.2.4] - 2026-07-19

### Added
- Added a default onboarding guide to the official Voxpery Community so new users can discover messaging, voice, and project contribution paths immediately.

### Changed
- Bumped web, server, and desktop package metadata to `0.2.4`.
- Sent default login and registration completions to the server/community surface so new users land closer to the official Voxpery Community experience.
- Deferred browser and desktop notification permission requests until the authenticated app is ready and the user accepts a non-blocking in-app prompt.
- Serialized critical DM creation, server bootstrap, member-role replacement, and channel deletion writes so concurrent requests cannot leave duplicate or partial state.
- Ran backend integration and concurrency tests in CI against isolated PostgreSQL and Redis services instead of silently skipping database coverage.
- Registered macOS microphone, camera, screen-recording, and shared-audio permission metadata in desktop bundles and kept remote call playback active across the screen-share picker and app focus changes.
- Clarified the README and hosted landing page around Voxpery's open-source, self-hostable, privacy-focused positioning.
- Deferred authenticated, voice, RNNoise, and desktop-only JavaScript from public routes, reducing initial JavaScript by roughly 75%, with a CI bundle budget to prevent regressions.

### Fixed
- Made attachment uploads, reaction/report/pin limits, and critical multi-table writes rollback safely under failures and concurrent requests.
- Made retryable DM, message, reaction, report, and pin writes idempotent so transport retries cannot create duplicate side effects.
- Preserved message and reaction integrity when concurrent edits, deletes, pins, reports, and channel operations race.

### Security
- Updated Rust `anyhow` lockfile entries to patched `1.0.103` releases that address `RUSTSEC-2026-0190`.
- Updated the server `spin` lockfile entry from yanked `0.9.8` to `0.9.9`.
- Re-checked permissions inside locked database transactions and committed matching audit entries atomically with role and channel mutations.
- Added strict attachment content-signature validation and hardened cookie authentication against cross-site request forgery.
- Required explicit trusted-proxy configuration before accepting forwarded client IP headers.
- Added rate limits for abuse-sensitive authentication, reporting, reaction, pin, and invitation paths.
- Enforced web, API, and desktop security-header policies in CI, including restrictive CSP regression checks.
- Updated vulnerable or yanked Rust and web dependency paths, including `quick-xml`, `anyhow`, and `spin`.

## [0.2.3] - 2026-06-23

### Added
- Added a configurable microphone mute shortcut that works while the web tab is focused and system-wide in the desktop app.

### Changed
- Bumped web, server, and desktop package metadata to `0.2.3`.
- Reduced default screen-share bandwidth, unsubscribe viewer-hidden remote media, and pause incoming remote video while the app is hidden or minimized, keeping microphone audio connected.
- Removed benchmark-only diagnostics controls from user settings and tailored settings copy to web and desktop runtimes.
- Made voice-channel camera and screen-share activity visible before joining, using a compact camera icon and Discord-style `LIVE` badge.

### Fixed
- Anchored the chat `New messages` divider to the actual unread message boundary so local sends, live arrivals, and history pagination cannot move it onto already-read content.
- Updated desktop `quinn-proto` to `0.11.15` to address `RUSTSEC-2026-0185` remote memory exhaustion.
- Made direct-message history open without a false empty state by reusing recent conversations, prefetching on sidebar intent, and deduplicating concurrent history requests.
- Made saved microphone and speaker preferences fall back silently to the system default when a selected device is removed, while preserving available custom devices.

### Security
- Updated the frontend Babel toolchain to patched `@babel/core` releases that prevent arbitrary file reads through crafted `sourceMappingURL` comments.

## [0.2.2] - 2026-06-13

### Changed
- Bumped web, server, and desktop package metadata to `0.2.2`.
- Added tag-publish metadata guardrails plus release-smoke checks for public health, immutable deploy tags, and deployed web version tags.
- Documented the release-bump checklist so future public releases keep package metadata, changelog entries, desktop updater metadata, and visible app version tags in sync.

## [0.2.1] - 2026-06-07

### Added
- Added and expanded voice quality benchmark diagnostics for controlled release validation.
- Added core UI regression coverage for auth, permissions, social/friend flows, server settings, release/settings, invite, and desktop smoke paths.

### Changed
- Required Node.js 24 across the web and CI toolchain.
- Improved manual deploy workflows so main candidates build immutable commit-tagged Docker images before deployment.
- Tuned balanced voice processing for a more natural default speech profile.
- Split composer media actions and aligned direct-message sidebar styling with the server-channel selection model.

### Fixed
- Fixed email verification delivery, duplicate confirmation handling, and consumed-token verified-state rendering.
- Fixed SMTP delivery reliability by preferring IPv4 and resolving SMTP hosts before sending.
- Fixed chat scroll anchoring, media placeholder stability, and compact version badge rendering.
- Persisted hidden direct-message sidebar state and made the social loading path cache-aware/event-driven.
- Hid voice diagnostics unless explicitly enabled for benchmark/debug work.

### Security
- Updated dependency security paths for web and desktop, including esbuild and Tauri desktop transitive dependencies.
- Removed hardcoded crypto-like test fixtures that CodeQL reported.

## [0.2.0] - 2026-06-01

### Added
- Added a friend DM action button in the friends list for quicker direct-message access.
- Added mocked core UI smoke and component regression coverage for the main social, chat, voice, and media surfaces.

### Changed
- Improved friends-list scrolling, tab layouts, and bottom-dock spacing behavior.
- Switched Docker publishing toward immutable release tags, with manual candidate images still available before a release tag is cut.
- Prepared the web, server, and desktop package metadata for the `v0.2.0` release.
- Updated non-breaking web, server, and desktop dependencies.

### Fixed
- Fixed chat scroll anchoring regressions around message loading and channel navigation.
- Fixed direct-message opening, sorting, notification read-state, and mark-as-read behavior.
- Resolved security alerts from an unused server npm manifest and credential-like integration-test fixtures.

### Tests
- Added CI coverage for core UI smoke flows on pull requests.

## [0.1.13] - 2026-05-21

### Changed
- Improved screen share capture profiles and high-motion playback preference for smoother production sharing.
- Separated screen share audio handling from microphone audio controls in voice calls.
- Refreshed the README app preview asset so desktop and mobile screenshots render as one consistent composition.

### Fixed
- Fixed channel switching scroll anchoring so chat navigation stays on the latest messages more reliably.
- Improved mobile screen share preview controls and remote media interaction polish.

### Tests
- Added regression coverage for core chat switching, inline message actions, voice call controls, remote media visibility, and screen share tuning behavior.

## [0.1.12] - 2026-05-19

### Changed
- Improved screen share quality defaults and release smoke coverage for production voice calls.
- Refined release quality, desktop updater artifact verification, and smoke-test sign-off documentation.
- Simplified chat attachment image previews so web and desktop use the same in-app modal behavior.
- Updated desktop icon assets for better taskbar and installer scaling.

### Fixed
- Fixed desktop Google OAuth login return handling.
- Fixed chat scroll position when loading older messages.
- Fixed chat media rendering stability and message row alignment.
- Fixed a test security fixture to avoid static credential-like sample data.

### Chores
- Updated non-breaking Rust and web dependencies.

## [0.1.11] - 2026-05-18

### Added
- Distinct in-call audio cues when remote users start camera or screen share.
- Unread message count synchronization for direct messages.

### Changed
- Improved deployment workflow behavior so manual deploys target updated `main`.

### Fixed
- Fixed remote media start cue behavior for camera and screen share starts.
- Fixed LiveKit voice access revocation for channel and role permission changes.

### Security
- Hardened image proxy SSRF protections.
- Hardened AutoMod normalization and report abuse/rate-limit handling.
- Hardened desktop capabilities, JWT/token checks, OAuth warning logs, and web container least-privilege behavior.

## [0.1.10] - 2026-05-16

### Added
- Voice channel active duration indicators so users can see how long a voice channel has been active.
- Remote media watching controls for voice calls, including hide/show camera and stop-watching screen share behavior.

### Changed
- New accounts now default to allowing DMs from everyone, with the existing setting still available for users who prefer friends-only DMs.
- Settings/Profile now owns the logout action across desktop and mobile for a more predictable account flow.
- Chat media previews now use a more consistent in-app preview model across web and desktop.
- GIF and sticker picker results were cleaned up and deduplicated.

### Removed
- Removed the unfinished Saved/bookmark media surface from Social and message actions to keep the core chat experience simpler.

### Fixed
- Fixed refresh-time placeholder flashes when reopening a server.
- Fixed settings modal layering issues from voice/chat surfaces.
- Fixed mention suggestion positioning, message grouping polish, and chat layout shift cases.
- Fixed GIF/sticker preview and navigation polish so media stays inside the app experience.
- Fixed desktop image preview behavior so chat images can be viewed consistently with web.

## [0.1.9] - 2026-05-15

### Added
- Server onboarding and moderation foundations, including rules, Welcome Guide, AutoMod, timeouts, raid activity, and Safety views.
- Direct messaging, message search filters, notification preferences, channel mute behavior, and unread polish.
- RNNoise-backed voice suppression, voice quality indicators, and release smoke coverage for production voice behavior.
- Desktop startup, tray, window state, updater UX, and media permission recovery improvements.

### Changed
- Server Settings was reorganized into clearer Community and Safety-focused sections.
- Mobile chat, Social/Friends, voice, profile, member list, and settings layouts were polished for smaller screens.
- README, landing visuals, release docs, and PR/release workflows were refreshed for the v0.1.9 cycle.
- Data export now uses a more readable, data-minimized format.

### Fixed
- Fixed camera preview recovery, mobile duplicate-looking sends, mobile friend list scrolling, mobile voice layout regressions, and production RNNoise CSP behavior.
- Fixed dependency audit and CodeQL findings found during the release cycle.
- Improved desktop update preparation so install/relaunch behavior is less fragile.

### Security
- Hardened attachment path handling, avatar image loading, Redis rate limiting, desktop release preflight checks, and data export privacy.

## [0.1.8] - 2026-05-09

### Added
- Redis Pub/Sub WebSocket bus for horizontal scaling readiness.
- PWA manifest, safe service worker caching, and real-time load smoke tests.
- Broader typed frontend API client coverage.

### Changed
- Improved voice noise suppression and sensitivity threshold tuning.
- Expanded architecture, deployment, voice, WebSocket, and release smoke documentation.
- Squashed previous Git history into a cleaner public baseline.

### Fixed
- Fixed stale chat state when switching chats and improved desktop production API fetch behavior.

## [0.1.7] - 2026-04-26

### Added
- Email visibility, verification, and email change support.
- Self-hosted feature gating for optional integrations.
- Production diagnostics and smoke-test documentation.

### Changed
- Improved WebSocket reconnect, voice resync reliability, desktop updater validation, and release hardening.

### Fixed
- Fixed desktop attachment behavior, production API connectivity, and dependency security alerts.

## [0.1.6] - 2026-04-18

### Added
- About / Download landing page and backend-powered latest release lookup.

### Changed
- Improved voice processing, suppression tuning, mobile navigation, release metadata, and release build hardening.

### Fixed
- Hardened password reset and attachment upload/download behavior.

## [0.1.5] - 2026-04-12

### Added
- Newest shortcut for returning to the latest messages.

### Changed
- Improved composer, scroll, saved media, mobile voice bar, compact viewport, and unread badge behavior.

### Fixed
- Fixed owner leave-server guidance, mobile overlay/layout issues, reply/composer edge cases, and desktop autostart detection.

## [0.1.4] - 2026-04-11

### Added
- Global quick switcher, report flows, reports tab, channel descriptions, new messages divider, and desktop unread indicators.

### Changed
- Improved invite/onboarding, friends/DM empty states, chat navigation, mentions, mobile touch targets, and server settings navigation.

### Fixed
- Fixed reconnect stale data, failed/sending message resilience, attachment retry/access behavior, desktop tray unread behavior, settings modal stacking, and bootstrap flashes.

## [0.1.3] - 2026-04-05

### Changed
- Synchronized desktop version metadata across configuration files.

## [0.1.2] - 2026-04-04

### Added
- Signed desktop updater support, startup/tray settings, chat date separators, and broader emoji/reaction support.

### Changed
- Improved installer/update behavior, Settings and Server Settings polish, role editor consistency, chat interactions, and attachment handling.

## [0.1.1] - 2026-03-29

### Added
- First public release of Voxpery with real-time servers, channels, DMs, LiveKit voice, web/desktop clients, authentication, roles, attachments, account export/delete, Docker Compose deployment, and CI/release workflows.

## [0.1.0] - 2026-03-14

### Added
- Initial pre-public release structure.
