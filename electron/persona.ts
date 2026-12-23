// Fixed line banks. Every line is under 20 words: quick, friendly, a little cheeky.
export const banks = {
  stall: [
    'Hang on, looking.',
    'Give me a sec.',
    'One moment.',
    'Working on it.',
    'Hold on, thinking.',
    'On it, this one takes a bit.',
  ],
  working: [
    'Pressing it.',
    'On it.',
    'Doing the thing.',
    'Almost.',
    'Almost. Hold on.',
    'Clicking. Gently.',
  ],
  done: [
    'Done.',
    'There you go.',
    'All done. Next?',
    "That's handled.",
    'Done. That was a good one.',
    'Sorted.',
  ],
  refuse: [
    "Not doing that one. It's on my no list.",
    "Can't. That's off limits for me.",
    "That one's a hard no. Rules.",
    "I don't do that. You'll have to.",
    "Not touching that. It's yours to do.",
    "That's outside my fence, sorry.",
  ],
  error: [
    "Didn't work. Something on the other end broke.",
    'That failed. Want to try again?',
    'Hit a wall. Try again in a bit?',
    "It didn't go through. Weird.",
    "Something's down out there.",
    'That broke. Give it a minute.',
  ],
  huh: [
    'Huh?',
    'Say that again?',
    'Missed that, sorry.',
    'Wait, what?',
    'Come again?',
    "Didn't catch that.",
  ],
  clarify: [
    'Which one, though?',
    'I need one more detail.',
    'Wait, what do you mean?',
    'Which one do you mean?',
    'Narrow it down for me?',
    'Say it a bit clearer?',
  ],
  found: ['Here is what I found.', 'Found these.', 'These match.'],
  'pick-ask': [
    'Found a few. Pick one.',
    'Got options. Your call.',
    "There's more than one. Which?",
    "Pick one and I'll do the rest.",
    'A few matches. Point at one.',
    "Choose. I'll wait.",
  ],
  'confirm-ask': [
    'This one changes stuff. Tap yes if you mean it.',
    'Need a tap on yes first.',
    "Sure about this? Tap it, don't say it.",
    'Yes or no? Your tap.',
    'I need your yes on the sheet.',
    'Check it, then tap yes.',
  ],
  cancel: [
    'Cancelled.',
    'Okay, forget it.',
    'Dropped it.',
    'Never mind then.',
    'Stopped.',
    'Okay, leaving it.',
  ],
  queued: [
    'Got it. Right after this one.',
    'Added. Doing that next.',
    'Okay, that one is next.',
  ],
  dropped: [
    'Ow. Fine, I can walk. Crawl.',
    'Rude. Crawling home now.',
    'My knees. Going back.',
    'You could have asked. On my way back.',
    'Okay, okay. Back to my corner.',
  ],
  moved: [
    'New spot. I like it.',
    'Okay, I live here now.',
    'Nice view from here.',
  ],
  learned: [
    "Got it. I'll remember that.",
    "Noted. I'll do it that way from now on.",
    'Learned. Thanks for telling me.',
    "Okay, won't make that mistake again.",
    'Good to know. Saved it.',
  ],
  'device-ok': [
    'Done. It listened.',
    'It worked.',
    'There. Done.',
    'Clicked it. It obeyed.',
    'Done. Remote still works.',
    'Handled.',
  ],
  'device-fail': [
    'The device said no.',
    "It didn't take. Weird.",
    'Tried. It ignored me.',
    'It refused. Not my fault.',
    "That didn't work. Try again?",
    'The device is being difficult.',
  ],
  'device-offline': [
    "That device isn't answering.",
    'Looks offline. Or it hates me.',
    "Can't reach it. Is it plugged in?",
    'Nobody home on that one.',
    'It went quiet. Check the plug?',
    "It's offline. Not my doing.",
  ],
  'schedule-fire': [
    "Time's up. Going.",
    'You set this. Doing it now.',
    'Scheduled thing. Here I go.',
    'Alarm went off. Moving.',
    'Right on time.',
    'Reminder time.',
  ],
  'abuse-warn': [
    "Hey. I'm on your side. Doing it.",
    'Rude. Doing it anyway.',
    "Easy. I'm working on it.",
    'Wow. Doing it. Manners next time?',
    'I heard that. Still doing it.',
  ],
  apology: [
    'Apology accepted. What do you need?',
    "Okay, we're good. Back to work.",
    'Accepted. I was never mad. I was very mad.',
    'Thanks. Where were we?',
  ],
  thanks: [
    "You're welcome.",
    'Anytime.',
    "Aw. I'll remember that one.",
    "Sure thing. What's next?",
  ],
} as const satisfies Record<string, readonly string[]>;

export type LineKind = keyof typeof banks;

const last: Partial<Record<LineKind, number>> = {};

// ---------- tone: he works for you, so be decent to him ----------

// Insults aimed at him. Plain swearing about the situation ("this fucking printer") is not abuse.
const ABUSE = /\b(fuck (you|off|u)|\bf\W+u\b|screw you|shut (up|the fuck up)|stfu|go to hell|(you|u)('?re| are| r)? (so |such an? |a |an |fucking |damn )*(stupid|dumb|useless|idiot|moron|retard\w*|trash|garbage|worthless|pathetic|bitch|asshole|piece of shit|loser|dumbass)|(stupid|dumb|useless|idiot|moron|retard\w*|dumbass|asshole|bitch) (couch|guy|bot|ai|thing|app)|piece of shit|son of a bitch)\b/i;
const SORRY = /\b(sorry|apologi[sz]e|my bad|i was rude|didn'?t mean (it|that)|forgive me)\b/i;
// Thanks on its own only: "thanks, now open spotify" is a request.
const THANKS = /^\s*(thanks|thank you|thx|ty|cheers|appreciate (it|you))( (so much|a lot|man|dude|buddy|mate|bro|couch|stick|guy))*[\s.!]*$/i;

/** When he was last insulted: only then does "sorry" mean him. */
export type Tone = { since: number };
export type ToneVerdict = { kind: 'ok' } | { kind: 'warn' | 'apology' | 'thanks'; line: string };

/** An insult gets one line back and the work still gets done. Plain thanks gets a thank-you back and nothing runs. */
export function judgeTone(text: string, t: Tone, now = Date.now()): ToneVerdict {
  // "Sorry, open Spotify" is a request: only a sorry with nothing else in it is an apology.
  const rest = text.toLowerCase().replace(SORRY, '').replace(/\b(i'?m|i am|i|was|so|very|really|about|that|for|being|rude|oh|ok|okay|hey|please|man|bro|dude|couch|stick)\b/g, '').replace(/[^a-z]/g, '');
  if (now - t.since < 30 * 60_000 && SORRY.test(text) && !rest) {
    t.since = -Infinity;
    return { kind: 'apology', line: line('apology') };
  }
  if (ABUSE.test(text)) {
    t.since = now;
    return { kind: 'warn', line: line('abuse-warn') };
  }
  if (THANKS.test(text)) return { kind: 'thanks', line: line('thanks') };
  return { kind: 'ok' };
}

export function line(kind: LineKind): string {
  const bank = banks[kind];
  let i = Math.floor(Math.random() * bank.length);
  if (i === last[kind]) i = (i + 1) % bank.length; // no immediate repeats
  last[kind] = i;
  return bank[i];
}

// ---------- small talk: answered here, instantly, no brain call ----------

const pickOne = (xs: readonly string[]) => xs[Math.floor(Math.random() * xs.length)];
const partOfDay = (h: number) => (h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 22 ? 'evening' : 'night');

const TALK: { re: RegExp; say: (now: Date) => string }[] = [
  {
    re: /^(what('?s| is) (the )?time|what time is it|time)$/,
    say: (now) => `It's ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. ${pickOne(['Plenty of day left.', 'Time flies.', 'Anything on the list?'])}`,
  },
  {
    re: /^(what('?s| is) (the |today'?s )?date|what day is (it|today)|date|what('?s| is) today)$/,
    say: (now) => `${now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}. ${pickOne(['Another good one.', 'Need a reminder for something?', 'Feels like a Sunday to me.'])}`,
  },
  {
    re: /^(good )?(night|nite|gn)$|^(bye|bye bye|goodbye|see (you|ya)( later)?|later|cya|ttyl)$/,
    say: (now) => (partOfDay(now.getHours()) === 'night' ? pickOne(['Night.', 'Sleep well.', "Night. I'll keep an eye on things."]) : pickOne(['Later.', 'Bye.', "See you. I'll be right here."])),
  },
  {
    re: /^(how are (you|u)|how r u|how('?s| is) it going|how you doing|how('?re| are) you doing|you good|u good|what('?s| is) up|whats? up|wassup|sup|how('?s| is) (life|your day))$/,
    say: (now) => pickOne([`Good ${partOfDay(now.getHours())} so far. You?`, 'On my feet. Need something?', 'Not much. Walking around your desktop. Need something?', 'Good. Ready when you are.', "Can't complain."]),
  },
  {
    re: /^(hey|hi|hello|hiya|yo|heya|howdy|hey there|hi there|oi|good (morning|afternoon|evening))$/,
    say: (now) => {
      const p = partOfDay(now.getHours());
      return pickOne([p === 'morning' ? 'Morning. What are we doing today?' : p === 'night' ? "It's late. What do you need?" : `Hey. Good ${p}.`, 'Hey. What do you need?', "Yo. I'm listening.", 'Hi. What are we doing?']);
    },
  },
  {
    re: /^(who are (you|u)|what are (you|u)|what('?s| is) your name|what can (you|u) do|help|what do (you|u) do)$/,
    say: () => pickOne(["I'm Stick. I work your apps, message people, find files, write code. Just say it.", 'Stick. Tell me what you want done on this PC and I go do it.', 'I open apps, click things, send messages, write code, and learn how you like it.']),
  },
  { re: /^(lol|lmao|haha+|hehe+|rofl|xd|ha)$/, say: () => pickOne(['Glad you liked it.', 'Ha. Yeah.', "I'm hilarious."]) },
  { re: /^(ok|okay|k|kk|cool|nice|great|alright|fine|sure|got it|perfect|awesome|sweet)$/, say: () => pickOne(['Cool.', 'Mhm.', 'Good talk.', 'Alright.']) },
  { re: /^(i'?m bored|bored|im so bored)$/, say: () => pickOne(['Want me to put something on? Say "play something I like".', 'Same. Want a video?', 'Ask me to play something.']) },
  { re: /^(i love (you|u)|love (you|u)|ily|you('?re| are) (the best|great|awesome|cool))$/, say: () => pickOne(["Okay. Don't make it weird.", 'Aw. Back at you.', "Noted. You're alright too."]) },
  { re: /^((can|could|will) you |would you )?(do|help me with) (something|a thing|me a favou?r)( for me)?$|^(can|could) you help( me)?$|^(i need|got) a favou?r$/, say: () => pickOne(['Sure. What is it?', 'Yep. What do you need?', 'Go on.', 'Of course. What is it?']) },
  { re: /^(are you there|you there|hello\?|anyone there|wake up)$/, say: () => pickOne(['Here.', "I'm here.", 'Yep. Awake.']) },
];

/** "What all can you do?": the list goes on a card. */
export const ASKS_HELP = /^(?:(?:hey|so|ok|okay|and|couch|stick)[ ,]+)*(?:what(?:'?s| is)?(?: all| else)?(?: things| stuff)? (?:can|could|do) (?:you|u|he|it)(?: all| actually| really)? do(?: for me)?|what are you (?:able|capable).{0,20}|help|show me what you can do)[ ?.!]*$/i;
/** Said out loud when someone asks. The long list goes into the chat. */
export const HELP_SAID = [
  'I open apps and folders, send messages, look things up, sort your files, and build games and sites. Just say it.',
  'Messages, web, files, apps, music, timers. I also write code: say "make me a snake game".',
];
export const HELP = `Just say it. Some examples:
- "Text Mom on WhatsApp that I'm late."
- "Find flights to Goa next Friday and show me."
- "Turn on dark mode."
- "Find my resume and open it."
- "The tests in C:/work/shop fail, fix it."
- "Make a folder called Trip on my desktop."
- "Make me a snake game." Then: "Make the snake faster."
- "What's the weather tomorrow?"
- "Play lo-fi. Volume 30."
- "Every weekday at 9, open my calendar."
- "Where do I change my wallpaper? Show me."
- "No, I meant the other Sam."

I work behind your windows, so keep using your PC.
Say "stop" or press Ctrl+Alt+X to stop me.`;

const FILL = new Set('the and for you your its it is are was now okay done sure will that this with can could would please hey right got all let going'.split(' '));
const stems = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !FILL.has(w)).map((w) => w.slice(0, 4));
/** Does this line only say the request back ("Opening WhatsApp.")? Then "Done." is better. A question or a number is news. */
export function isEcho(said: string, asked: string): boolean {
  if (/[?\d]/.test(said)) return false;
  const heard = new Set(stems(asked));
  const words = stems(said);
  return words.length > 0 && words.every((w) => heard.has(w));
}

/** A reply for plain chit-chat, or null when the text is a real request for the brain. */
export function smallTalk(text: string, now = new Date()): string | null {
  const t = text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9'? ]+/g, ' ')
    .replace(/\b(couch( guy)?|stick(man)?|buddy|bro|dude|man|mate|pal|again|please|pls)\b/g, '')
    .replace(/\?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.split(' ').length > 6) return null;
  // "hey, what's up": try the whole thing, then without the greeting in front.
  for (const v of [t, t.replace(/^(hey|hi|hello|yo|so|ok|okay) /, '')]) for (const x of TALK) if (x.re.test(v)) return x.say(now);
  return null;
}
