# Learn this project from zero

For someone who has never read TypeScript. You learn by changing Stick, the stickman on your desktop, not by memorising.

**How to use this page:** go top to bottom. Type the examples yourself, do not copy them. When something makes no sense, skip it: it usually does two sections later. Links are optional.

1. [What code is](#1-what-code-is)
2. [What TypeScript is](#2-what-typescript-is)
3. [Your first program](#3-your-first-program-10-minutes)
4. [The 12 things you need to read code](#4-the-12-things-you-need-to-read-code)
5. [What Node, Electron, Vite and the rest are](#5-what-every-tool-here-is)
6. [How Stick works, one sentence from start to end](#6-one-sentence-from-start-to-end)
7. [Map of the files](#7-map-of-the-files)
8. [Read your first real file](#8-read-your-first-real-file)
9. [Change something: 4 exercises](#9-change-something)
10. [When it breaks](#10-when-it-breaks)
11. [A 4 week plan with links](#11-a-4-week-plan)
12. [Dictionary](#12-dictionary)

---

## 1. What code is

A program is a list of instructions in a text file. The computer does them from top to bottom, very fast, and exactly as written. It never guesses what you meant.

A **programming language** is the set of words and signs you may use. This project uses TypeScript.

## 2. What TypeScript is

Start with **JavaScript**. It was made in 1995 so that web pages could do things. Every browser runs it. It has one big problem: it does not warn you.

```js
function double(n) { return n * 2 }
double("hello")   // JavaScript says nothing. You get NaN, "not a number", and a bug to find later.
```

**TypeScript** is JavaScript plus labels that say what kind of thing each value is. Microsoft published it in 2012. The labels are called **types**.

```ts
function double(n: number) { return n * 2 }
double("hello")   // Error, before the program even runs: "hello" is not a number.
```

That is the whole idea. If you know JavaScript, you know most of TypeScript.

### How TypeScript becomes a running program

Your PC does not run the labels. A tool named `tsc` (TypeScript compiler) checks them and then removes them. What is left is plain JavaScript.

```
you write            tsc checks and removes types       the computer runs
electron/voice.ts    ------------------------------>    dist/electron/voice.js
```

So the folder `dist` is **generated**. Never edit it: the next build writes over it. You edit the `.ts` files.

See it happen: open the [TypeScript Playground](https://www.typescriptlang.org/play). Left is your TypeScript, right is the JavaScript that comes out. Type something wrong and look for the red line.

> Video, 2 minutes: [TypeScript in 100 Seconds](https://www.youtube.com/watch?v=zQnBQ4tB3ZA) (Fireship)

## 3. Your first program (10 minutes)

You need [Node.js](https://nodejs.org) (you have it, Stick needs it) and an editor. [VS Code](https://code.visualstudio.com) is free and shows type errors while you type.

1. Make a folder outside this project, for example `C:\learn`.
2. In it, make a file `hello.ts`:

```ts
const name: string = 'Stick';
const jokes: string[] = ['I work standing up.', 'My arms are lines.'];

function greet(who: string): string {
  return `Hi, I am ${who}. ${jokes[0]}`;
}

console.log(greet(name));
```

3. Open a terminal in that folder and run:

```powershell
node hello.ts
```

You see `Hi, I am Stick. I work standing up.` That is the first joke, although the code says `jokes[0]`. Lists start counting at **0**, not at 1. This surprises everybody once. Change it to `jokes[1]` and run it again.

Now break it on purpose: change `'Stick'` to `42`. VS Code underlines it. Node still runs it, because Node throws the labels away without checking them. Checking is the job of `tsc`.

## 4. The 12 things you need to read code

With these you can read most of this project. The right column is where to see it for real.

### 1. Names for values

```ts
const age = 12;      // const: this name never points to something else
let score = 0;       // let: this one may change
score = score + 1;
```

TypeScript works out by itself that `age` is a number. You write the type only when it helps.

### 2. The basic kinds

```ts
const text: string = 'hello';
const amount: number = 3.5;
const muted: boolean = true;            // true or false
const names: string[] = ['Mom', 'Dad']; // a list
const nothing = null;                   // on purpose empty
let later: string | undefined;          // a string, or not there yet
```

`|` means **or**. You will see it everywhere.

### 3. Objects: several values under one name

```ts
type Person = { name: string; mail?: string };   // ? = may be missing
const mom: Person = { name: 'Mom' };
console.log(mom.name);       // the dot reaches inside
```

Real one: `type Person` in [electron/people.ts](electron/people.ts).

### 4. Only these words allowed

```ts
type State = 'idle' | 'listening' | 'thinking';
```

Write `'lisening'` and TypeScript shows an error. Real one: `GuyState` in [electron/preload.ts](electron/preload.ts), everything the stickman can be doing.

### 5. Functions: a machine with an input and an output

```ts
function add(a: number, b: number): number {
  return a + b;
}
const addShort = (a: number, b: number) => a + b;   // the same, short
```

`=>` is an **arrow function**. This project uses it a lot.

### 6. Decisions

```ts
if (score > 10) console.log('wow');
else console.log('keep going');

const word = score > 10 ? 'wow' : 'keep going';   // the same in one line: question ? yes : no
```

### 7. Signs you will meet

| Sign | Means |
| --- | --- |
| `===` | is exactly the same as (one `=` *puts* a value, three *compare*) |
| `!` | not |
| `&&` | and. `a && b()` also means: only if a, do b |
| `\|\|` | or |
| `a ?? b` | a, but if a is missing then b |
| `a?.b` | b inside a, but do not crash if a is missing |
| `...list` | all the things in the list, one by one |
| `` `Hi ${name}` `` | text with a value put into it |

### 8. Lists

```ts
const nums = [3, 8, 12];
nums.map((n) => n * 2);        // [6, 16, 24]   change each one
nums.filter((n) => n > 5);     // [8, 12]       keep some
nums.find((n) => n > 5);       // 8             the first that fits
for (const n of nums) console.log(n);
```

### 9. Waiting: `async` and `await`

Asking a server takes time. `await` means: wait for the answer here, and let the rest of the app go on meanwhile.

```ts
async function weather() {
  const answer = await fetch('https://example.com');
  return answer.status;       // 200 = fine
}
```

`await` works only inside an `async` function. A value that comes later is called a **Promise**.

### 10. When something fails

```ts
try {
  JSON.parse('this is not JSON');
} catch {
  console.log('Broken, but the app lives on.');
}
```

### 11. Sharing between files

```ts
// people.ts
export function people() { /* ... */ }

// voice.ts
import { people } from './people';
```

`export` = others may use this. `import` = I use that.

### 12. Search patterns (regex)

```ts
/^open (.+)$/i.test('Open Spotify');   // true
```

`/.../` is a pattern for text. `^` start, `$` end, `.+` anything, `|` or, `i` ignore capitals. They look scary and this project has many. Paste one into [regex101.com](https://regex101.com) and it explains each part in words. Nobody reads long ones by eye.

## 5. What every tool here is

Think of a restaurant.

| Tool | What it is | In the restaurant |
| --- | --- | --- |
| **JavaScript / TypeScript** | the language | the language the staff speaks |
| **Node.js** | runs JavaScript on your PC, outside a browser. Can read files and start programs | the kitchen |
| **npm** | downloads code other people wrote, into `node_modules` | the supplier |
| **package.json** | the list of those packages, and the commands such as `npm start` | the shopping list |
| **Electron** | Chrome and Node in one box, so a web page can be a desktop app | the building |
| **HTML / CSS** | what is on a page, and how it looks | the plate, and the decoration |
| **Vite** | packs the page files so they load fast | the packaging |
| **Vitest** | runs the tests | the health inspector |
| **Zod** | checks at runtime that data has the right shape | the person who checks deliveries |
| **Mastra** | runs a request as fixed steps that can pause for your Yes | the head waiter with a checklist |
| **Gemini / Gemma** | the AI that understands what you said | the cook who gets the order |
| **`electron/lanes.ts`** | picks which AI gets the next request, and counts so no free limit is hit | the head waiter who sends each order to the cook with the least work |
| **`electron/wake.ts`** | waits for "hey couch" | the doorman who only reacts to one name |
| **ElevenLabs** | speech to text, and text to speech | the ears and the mouth |
| **Git** | remembers every version of the code | the security camera |

### Electron in one picture

An Electron app is several programs that talk to each other.

```
 MAIN process (electron/main.ts)              RENDERER (src/couch.ts), one per window
 - Node: files, keys, programs                - a web page: draws the stickman, plays sound
 - makes the windows                          - may NOT touch your files
 - the boss, exactly one                      - records the microphone

          ^                                                |
          |              electron/preload.ts               |
          +------- the only door between the two <---------+
```

Why the door? A web page is easy to attack. So the page can only send a few known messages, for example `{ c: 'mic' }`, "I was clicked". The main process checks each one with Zod before it does anything. Look at the two lists `CouchEvent` and `CouchCommand` in [electron/preload.ts](electron/preload.ts): that is every message there is.

> Video, 2 minutes: [Electron JS in 100 Seconds](https://www.youtube.com/watch?v=m3OjWNFREJo). Then the official page: [Process Model](https://www.electronjs.org/docs/latest/tutorial/process-model).

## 6. One sentence from start to end

You click him and say: **"Text Subramaniam on WhatsApp that I'm late."** Follow it through the code. Search the bold name in the file (Ctrl+F).

1. **You click.** [src/couch.ts](src/couch.ts), `letGo`: sends `{ c: 'mic' }` to the main process.
2. **He records.** [src/couch.ts](src/couch.ts), `startListening`. When you go quiet, [src/hush.ts](src/hush.ts) says stop.
3. **Sound becomes text.** [electron/main.ts](electron/main.ts), `handleAudio`, calls `transcribe` in [electron/voice.ts](electron/voice.ts). Names from your list are sent along, so "Subramaniam" is spelled right.
4. **Is it easy?** `handleText` in main.ts, then `request` in [electron/workflow.ts](electron/workflow.ts). "Volume up" or "open my downloads" is answered by plain code, at once. "Text ... on WhatsApp" goes straight to step 7.
5. **Otherwise the brain plans.** `plan` in [electron/gemma.ts](electron/gemma.ts) sends your words and a list of tools to the AI. Back comes text like this:
   ```json
   { "steps": [{ "tool": "web.search", "args": { "query": "weather Tokyo" } }], "reply": "" }
   ```
6. **Code decides if that is allowed.** `judgeStep` in [electron/policy.ts](electron/policy.ts): do it, ask you first, or refuse. **The AI proposes, normal code decides.** This is the most important idea in the project.
7. **He works the app.** `runAgent` in [electron/agent.ts](electron/agent.ts) is a loop, up to 40 rounds:
   - *look*: Windows gives a numbered list of buttons and fields (`observe` in [electron/tools/hands.ts](electron/tools/hands.ts))
   - *ask*: the AI picks one, `{"do":"click","id":12}`
   - *check*: `judgeAct` in policy.ts
   - *do*: `BgPress` in [electron/tools/ui.ts](electron/tools/ui.ts) presses it without taking your mouse
8. **He remembers.** `recordRun` in [electron/learn.ts](electron/learn.ts) saves what worked. Next time it is a hint.
9. **He answers.** `respond` in workflow.ts, then `say` in main.ts, then `speak` in voice.ts. The page moves his mouth.

If you can explain these nine steps to a friend, you understand Stick.

## 7. Map of the files

Start with the ones marked ★. They are short.

| File | Job |
| --- | --- |
| **Main process** | |
| `electron/main.ts` | Starts everything: windows, tray menu, messages, microphone button. Long. Read it last. |
| `electron/preload.ts` ★ | The door: the list of all messages. |
| `electron/workflow.ts` | A request as steps: plan, check, confirm, run, answer. |
| `electron/gemma.ts` | Talks to the AI. The instructions for it are in `buildPrompt`, in plain English. |
| `electron/policy.ts` | The safety rules, and the list of tools (`catalog`). |
| `electron/agent.ts` | The look, ask, check, do loop. |
| `electron/persona.ts` ★ | Everything he says that is not from the AI. The easiest file to change. |
| `electron/voice.ts` ★ | Speech to text and back. |
| `electron/people.ts` ★ | Your list of names. |
| `electron/learn.ts` | What he learned. |
| `electron/drive.ts` | Walking, dragging, falling, crawling home. |
| `electron/settings.ts` ★ | The settings file. |
| **`electron/tools/`** | One file per skill: |
| `folders.ts` ★, `mail.ts` ★, `local.ts` | Folders. Mail drafts. Apps and volume. |
| `files.ts`, `web.ts`, `media.ts`, `code.ts` | Your files. Web. Music and video. Building games and sites. |
| `hands.ts`, `ui.ts`, `browser.ts` | Pressing buttons in other apps. `ui.ts` contains a big block of C#, another language, because Windows is easiest to reach from it. |
| **`src/`: what you see** | |
| `src/stick.ts` | Draws the stickman with lines and circles. |
| `src/couch.ts` | His window: mouth, mouse, microphone. |
| `src/hush.ts` ★ | When did you stop talking? 25 lines. |
| `src/results.ts` | The chat and the cards. |
| **`test/`** | Checks that everything still works. Good to read: each test is a small example. |

Names say "couch" in many places because Stick used to be a man on a couch. Same thing.

## 8. Read your first real file

Open [src/hush.ts](src/hush.ts) next to this page. It decides when you have stopped talking.

- `export const END_MS = 1000;` One second of quiet means you are done. (MS = milliseconds, 1000 = one second.)
- `export function hush(startMs: number) {` The input is the time at which recording started.
- `const recent: number[] = [];` An empty list. It will hold how loud the last three seconds were.
- `let level = 0; let voice = 0;` How loud it is now, and how loud you speak. `let`, because they change.
- `return (rms: number, now: number): boolean => {` The surprise: this function **gives back another function**. The page calls that inner one ten times a second with the loudness (`rms`). It answers true, "stop recording", or false.
- `const room = Math.min(...recent);` The quietest moment lately. That is the noise of your room: a fan, a TV.
- `if (level > 0.006 && level > room * 1.8 && ...)` Talking = clearly louder than the room.
- `return now - last > (spoke ? END_MS : FIRST_MS) || ...` Quiet for long enough? Then stop.

Then open [test/hush.test.ts](test/hush.test.ts). It plays a pretend room with a loud fan and checks that he stops. That is what a test is: a small program that checks a bigger one.

## 9. Change something

Do these in order. Change one thing at a time, so you know what to undo (Ctrl+Z). Later, learn Git, which can bring back any saved version: [Git as a game](https://learngitbranching.js.org/).

**The loop for every change:**

```powershell
npm test
```
```powershell
npm start
```

The first runs all checks. The second starts Stick (quit the old one first, from the tray).

### Exercise 1: his words (5 minutes)

Open [electron/persona.ts](electron/persona.ts), find `done: [` and add your own line, with quotes and a comma. Run `npm start` and ask for something. He picks one at random.

### Exercise 2: a new answer (10 minutes)

In the same file find `const TALK`. Each entry has `re`, a pattern for what you say, and `say`, what he answers. Add:

```ts
  { re: /^(tell me a joke|joke)$/, say: () => pickOne(['I would sit down, but I have no chair.', 'My diet? Line food.']) },
```

Now "tell me a joke" is answered at once, without the AI.

### Exercise 3: a test for it (10 minutes)

Open [test/plan.test.ts](test/plan.test.ts), look at how `smallTalk` is tested, and add a test that `smallTalk('tell me a joke')` is not `null`. Run `npm test`. Then break your pattern on purpose and see the test fail. That feeling is why tests exist.

### Exercise 4: his behaviour (15 minutes)

In [src/hush.ts](src/hush.ts) change `END_MS` to `2000`. He now waits two seconds before he stops listening. Which is nicer? You just tuned a product.

## 10. When it breaks

It will. Every day, for everyone.

1. **Read the first line of the error, slowly.** It names the file and the line: `electron/persona.ts:42:5`.
2. The usual ones:

| Error | Meaning |
| --- | --- |
| `';' expected` | A bracket, quote or comma is missing, often one line **above** |
| `Cannot find name 'x'` | Typing mistake, or the `import` is missing |
| `Type 'string' is not assignable to type 'number'` | You gave text where a number belongs |
| `Object is possibly 'undefined'` | It may be missing. Check with `if`, or use `?.` |
| `Cannot read properties of undefined` | At runtime: something before the dot was missing |

3. Put `console.log('here', value)` before the line that breaks, and look at the terminal.
4. Undo the last change and see if it works again. Then you know where it is.
5. Ask an AI: paste the error **and** the code, and ask "explain why, do not fix it". You learn more.

## 11. A 4 week plan

About 45 minutes a day. All free.

| Week | Learn | Then do |
| --- | --- | --- |
| **1. JavaScript basics** | [javascript.info](https://javascript.info/), part 1, chapters 1 to 5. Prefer video? [Learn JavaScript, full course](https://www.youtube.com/watch?v=PkZNo7MFNFg) (freeCodeCamp) | Exercises 1 and 2 |
| **2. TypeScript** | [TypeScript for the new programmer](https://www.typescriptlang.org/docs/handbook/typescript-from-scratch.html), then [Everyday Types](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html). Video: [TypeScript for beginners](https://www.youtube.com/watch?v=d56mG7DezGs) (Mosh). Practice: [Exercism](https://exercism.org/tracks/typescript) | Exercises 3 and 4. Read all ★ files |
| **3. Electron** | [Official Electron tutorial](https://www.electronjs.org/docs/latest/tutorial/tutorial-prerequisites), all parts: you build a small app. Then [how the processes talk](https://www.electronjs.org/docs/latest/tutorial/ipc) | Follow section 6 through the code, with your finger |
| **4. Your own skill** | [Zod basics](https://zod.dev/) and [Vitest guide](https://vitest.dev/guide/) | Add a tool. Copy how `folder.create` is done: a line in `catalog` (policy.ts), the code (tools/folders.ts), a line in tools/index.ts, a test |

Do not try to learn everything first. Learn the thing you need today.

## 12. Dictionary

| Word | Means |
| --- | --- |
| **API** | A way for programs to ask each other for things |
| **API key** | Your password for an API. Lives in `.env`. Never show it to anyone, never put it on GitHub |
| **Agent** | An AI that acts in steps, looks at the result, and goes on |
| **Bug** | The program does what you wrote, not what you wanted |
| **Build** | Turn the source code into the program that runs (`npm run build`) |
| **Commit** | One saved version in Git |
| **Compile** | Translate code into another form, here TypeScript to JavaScript |
| **Dependency** | Code by others that this project needs |
| **IPC** | Messages between the processes of an Electron app |
| **JSON** | A text format for data: `{ "name": "Mom" }` |
| **LLM / model** | The AI that reads and writes text, such as Gemini |
| **Main / renderer** | The two kinds of Electron process: boss and page |
| **Open source** | Everyone may read, use and change the code |
| **Process** | A running program |
| **Prompt** | The instructions you give to an AI |
| **Repository** | The project folder with its history |
| **Runtime** | While the program is running |
| **Terminal** | The window where you type commands |
| **Tool** | One skill the AI may ask for, such as `folder.open` |

---

Where the project goes next: [docs/PRODUCTION_PLAN.md](docs/PRODUCTION_PLAN.md). How it was designed: [docs/STICKMAN_PLAN.md](docs/STICKMAN_PLAN.md).
