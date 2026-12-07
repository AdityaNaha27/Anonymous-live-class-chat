# Ask Anything: Anonymous Live Class Q&A

A real-time question board for classrooms and labs. Students ask questions **anonymously**, appearing only as a random 4-digit ID such as `Anonymous 3541`. Teachers and TAs see questions live, with duplicates automatically grouped so they can answer a confusion once instead of ten times.

## Why this exists

Many students stay silent when they are confused because they fear being judged by their peers. This is especially true in large intro courses, where Teaching Assistants (TAs) have no easy way to tell who is stuck. This project was built for CS 180 TAs at Purdue to address that: an easy, anonymous way for students to ask for help during labs and lectures, and a way for TAs to see where the class is confused.

## Features

**For students**
- Sign in with just a username and a class code. No password or email (this is a demo).
- Questions and comments are anonymous: others only see “Student” (or “Teacher”), and you see “Asked by you” / “Comment by you” on your own. Signing in again with the same username brings back your questions and votes.
- Tap **</> Code** to attach Java code to a question, with live syntax highlighting and line numbers.
- Post questions of up to 500 characters.
- Tap **👋 Me too** on a question you also have, so the teacher sees how widespread it is.
- Comment on any question, and tap **▲** to upvote other people's comments. The most upvoted comments show first.

**For teachers / TAs**
- Sign in with a username, class code, and teacher PIN.
- Tap **</> Code** in any comment box to include Java code.
- Live feed of questions, sorted by how many students are affected.
- **Duplicate grouping:** similar questions are merged into one card with a summary, a student count, and a dropdown of the original questions.
- Comment on a single question, or answer a whole group at once. Teacher comments are highlighted.
- Mark questions (or groups) as answered, with Open and Answered tabs.
- At-a-glance stats: open questions, answered questions, and duplicates merged.

## How it works

- **Server:** a small Node.js HTTP server. Live updates are pushed to browsers with Server-Sent Events, and actions are sent as JSON over `POST`.
- **Anonymity:** the server never sends anyone else's username or session token to the browser, only the author's role and whether a post is yours. Your own username appears only in your header.
- **Duplicate grouping:** each open question is converted to an embedding by the free local model [`all-MiniLM-L6-v2`](https://huggingface.co/Xenova/all-MiniLM-L6-v2), running on the server through [`@xenova/transformers`](https://github.com/xenova/transformers.js). Questions whose meaning is close enough (cosine similarity above a threshold) are grouped. No API key is needed, and question text never leaves your machine. If the model cannot load, the server falls back to simple keyword matching.
- **Storage:** a single `data.json` file next to `server.js` (classes, questions, comments, votes, upvotes, usernames, sessions). It survives restarts; delete it to start fresh. It is a demo store, not a real database.

## Getting started

### Requirements

- [Node.js](https://nodejs.org) **18 or newer** (check with `node --version`)
- About 25 MB of free space and an internet connection for the first run, which downloads the model

### Install

```bash
git clone <your-repo-url> anon-chat
cd anon-chat
npm install
```

### Run

**Mac / Linux**
```bash
TEACHER_PIN=mysecret node server.js
```

**Windows (PowerShell)**
```powershell
$env:TEACHER_PIN="mysecret"
node server.js
```

**Windows (Command Prompt)**
```cmd
set TEACHER_PIN=mysecret
node server.js
```

The first start downloads the model. Wait for `Similarity model ready.` in the terminal, then open **http://localhost:3000**.

If you don't set `TEACHER_PIN`, it defaults to `teach123`. Always set your own before using this with a real class.

### Try it out

1. Open the app in one browser window and join as a **teacher** with any username, the class code `CS180-LAB3`, and your PIN.
2. Open a second tab and join as a **student** (for example `alice`) with the same class code.
3. Open a third tab and join as another student (for example `bob`), then ask two similar questions from the two student windows. After a few seconds they merge into one card in the teacher view.

To let other devices on the same network join, give them `http://<your-computer's-IP>:3000`.

## Configuration

Set these as environment variables when starting the server.

| Variable | Default | Description |
|---|---|---|
| `TEACHER_PIN` | `teach123` | PIN teachers must enter to join a class |
| `PORT` | `3000` | Port the server listens on |
| `SIMILARITY` | `0.65` | Grouping cutoff from 0 to 1. Raise it to group less, lower it to group more |

Example: `SIMILARITY=0.75 TEACHER_PIN=mysecret node server.js`

## Project structure

```
anon-chat/
├── server.js          # HTTP server, live updates, anonymity, question grouping, data.json storage
├── data.json          # created on first run (git-ignored)
├── package.json
└── public/
    └── index.html     # The whole front end (HTML, CSS, JavaScript)
```

## Troubleshooting

- **`npm install` fails or hangs on Windows:** don't keep the project inside OneDrive, which locks files in `node_modules`. Use a plain folder such as `C:\anon-chat`.
- **Never run `npm audit fix --force` on this project.** It downgrades the model library and tries to compile native packages that need Visual Studio. The audit warnings come from sub-dependencies of the model library and can be ignored for local use. If you already ran it, delete `node_modules` and `package-lock.json`, then run `npm install` again.
- **Teacher view says "grouped by keyword matching":** the model could not load. Check your internet connection on first run and restart the server. The app still works in the meantime.
- **Typing does nothing or the page looks old:** do a hard refresh (Ctrl+Shift+R, or Cmd+Shift+R on Mac).
- **"Session expired" after restarting the server:** sessions live in memory, so everyone needs to join again.

## Privacy and limitations

- Anonymous IDs stay the same within a session, so a TA can notice the same ID asking repeatedly without learning who it is. Logging out and joining again gives a new ID.
- The server does not log who sent what, but whoever runs the server could change that. Be upfront with students about what is and isn't recorded.
- The teacher PIN is a shared secret, not real authentication. For production use, add proper login (for example school single sign-on) and serve over HTTPS.
- Data is in memory only, with no history after a restart.
- The grouping threshold was chosen as a reasonable default, not tuned on real class data. Adjust `SIMILARITY` after trying it with real questions.

## Ideas for future work

- Persistent storage (for example SQLite) and session history
- Real teacher authentication and per-class accounts
- Showing students similar existing questions before they post
- A private student-to-teacher channel and a quick "I'm lost" signal
- Better summaries for grouped questions

## Acknowledgements

- Duplicate detection uses [`all-MiniLM-L6-v2`](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) from Sentence Transformers, run via [Transformers.js](https://github.com/xenova/transformers.js).
- Problem research and the help-seeking evidence behind this project come from the team's CS 180 interviews and published work on student help-seeking behavior (see the team's Problem-Solution Fit deck).
