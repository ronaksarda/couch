// PRD section 9 "What leaves this machine", plus the device row. Rendered on the privacy page and the permissions screen.
export const PRIVACY: [data: string, goesTo: string, when: string][] = [
  ['Voice audio', 'ElevenLabs speech-to-text', 'Every spoken request, only while "Use voice" is on. Never written to disk.'],
  ['What the microphone hears while he waits for "hey couch"', 'Nowhere: Windows checks it on this PC', 'Only if you turned that on. When it thinks it heard the two words, that one sentence goes to ElevenLabs. Not kept.'],
  ['Your request text, date, taste profile, last turns', 'Gemma on local Ollama', 'Every request in the default local mode. Stays on this machine.'],
  ['File names, folders, dates, snippets, extracted file text', 'Gemma on local Ollama', 'When a plan or an answer needs them, in local mode. Stays on this machine.'],
  ['Your request text, date, taste profile, last turns', 'Gemma via the Gemini API', 'Every request, only if you chose the cloud brain.'],
  ['File names, folders, dates, snippets of search candidates', 'Gemma via the Gemini API', 'Cloud brain only, only with "send file names to the AI" on.'],
  ['Relevant parts of one file\'s text', 'Gemma via the Gemini API', 'Cloud brain only, with "send file contents" on, after a one-time notice per session.'],
  ['The guy\'s reply text', 'ElevenLabs text-to-speech', 'Every reply while voice is on. Never file contents; file names only if "speak file names" is on (off by default).'],
  ['Search keywords and the named site\'s domain', 'SerpApi', 'Web search, web find and media search. Never file names, paths or contents.'],
  ['Page URLs to open', 'Browserbase cloud browser', 'Web find checks, page reading, YouTube fallback. No local files.'],
  ['Download URL', 'The website itself (direct HTTPS)', 'Web download, after you tap Yes.'],
  ['Taste profile, things you asked him to remember, habit counts (tool names only), chosen media titles', 'MongoDB Atlas', 'After setup and on use, only if MONGODB_URI is set.'],
  ['Error traces: tool names, step names, durations, error types', 'Sentry', 'Only if SENTRY_DSN is set. No text, paths, URLs or device names.'],
  ['Names and values of the controls in the app he is operating, open window titles', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'Only while he does a task inside an app that you asked for. Password boxes are never read. A password manager is read only with Full control on, and after you tap Yes.'],
  ['Pages he opens for a task, and what he types there', 'The website itself, from his own hidden browser. The page text goes to Gemma', 'Only while he does a task you asked for. It has its own cookies, not those of your browser.'],
  ['Code of a project he made', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'When you ask him to build or change it. In cloud mode a change needs "send file contents".'],
  ['The same things as for Gemini above', 'Groq, OpenRouter, or the service you set as BRAIN_URL', 'Cloud brain only, only if you added that key: the work is shared between your keys. Free plans may use what you send to improve their models.'],
  ['Names you listed in people.txt', 'ElevenLabs speech-to-text, and Gemma', 'With every spoken request, so names are spelled right. Email addresses in it stay here, except the one you write to.'],
  ['A mail you ask him to write', 'Gmail or Outlook, in your own browser', 'As a draft. You press Send.'],
  ['Commands he runs and what they print', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'When a task needs a command. That can include the text of files the task is about, whatever the "send file contents" setting says. Your API keys are not passed to commands.'],
  ['One screenshot, when an app shows him no readable controls', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'During a task inside an app that you asked for. Never saved.'],
  ['What he learned: recipes, failures, your corrections', 'This PC only (learned.json). The parts that fit a request go to Gemma with it', 'On use. Tray, What I learned shows it. Forget me deletes it.'],
  ['One screenshot of the display he is on', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'Only when you ask him to look and tap Yes on the sheet that shows it. Never saved, never spoken.'],
  ['Video ids of search results', 'YouTube image host (i.ytimg.com)', 'Thumbnails on video and song cards.'],
  ['Device commands', 'Devices on your home network (LAN) only', 'When you ask. Hosts must be private addresses. Cloud-only devices are not supported.'],
];

export function renderPrivacy(el: HTMLElement) {
  const table = document.createElement('table');
  table.className = 'privacy';
  const head = table.createTHead().insertRow();
  for (const h of ['Data', 'Goes to', 'When']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = h;
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of PRIVACY) {
    const tr = body.insertRow();
    for (const c of row) tr.insertCell().textContent = c;
  }
  el.replaceChildren(table);
}
