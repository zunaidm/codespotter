/*
 * Held-out corpus: realistic text written separately from the detector rules.
 * Same ⟦ ⟧ marker format as detector.test.js. Reports metrics; it doesn't
 * require perfection, because some of these cases are genuinely ambiguous.
 */
'use strict';
const { detect } = require('../src/content/detector.js');

const CASES = [
  // documentation-style prose
  'After installing, verify it works by running ⟦node -v⟧ in your terminal. You should see a version number like v20.11.0.',
  'The ⟦useState⟧ hook returns a pair: the current state and a function that updates it.',
  'If the build fails, delete the ⟦node_modules⟧ folder and run ⟦npm ci⟧ again.',
  'Configure the proxy in ⟦vite.config.ts⟧ so requests to /api are forwarded.',
  'You can override the default port by setting ⟦PORT=4000⟧ in your environment.',
  'Python dictionaries support ⟦dict.get(key, default)⟧ which avoids a ⟦KeyError⟧.',
  'To exit Vim, press Esc and type ⟦:wq⟧ followed by Enter.',
  'The response object exposes ⟦res.status⟧ and ⟦res.json()⟧ for convenience.',
  'Migrations live in the ⟦database/migrations⟧ directory and run with ⟦php artisan migrate⟧.',
  'Use ⟦git stash⟧ to save uncommitted changes temporarily.',
  'Install dependencies with ⟦composer install⟧ before running the tests.',
  'The ⟦async⟧ keyword marks a function as asynchronous.',
  'Run ⟦terraform plan⟧ to preview changes, then ⟦terraform apply⟧ to make them.',
  'Upgrade pip itself with ⟦python -m pip install --upgrade pip⟧ if you see warnings.',
  'Your ⟦.env⟧ file should never be committed to version control.',
  'In Bash, ⟦export PATH="$HOME/.local/bin:$PATH"⟧ adds the directory to your path.',
  'Call ⟦JSON.stringify(data, null, 2)⟧ for pretty output.',
  'The query ⟦SELECT COUNT(*) FROM orders WHERE status = \'paid\';⟧ returns the number of paid orders.',
  'Use ⟦kubectl get pods -n production⟧ to list running pods.',
  'Generate a key pair with ⟦ssh-keygen -t ed25519 -C "you@example.com"⟧ and add it to GitHub.',

  // AI-assistant style answers with mixed content
  'Sure! First, create a virtual environment with ⟦python -m venv venv⟧, then activate it using ⟦source venv/bin/activate⟧ on macOS or ⟦venv\\Scripts\\activate⟧ on Windows.',
  'The error happens because ⟦this.state⟧ is undefined inside the callback. Bind the handler or use an arrow function.',
  'You can fix it by changing ⟦items.map(item => item.id)⟧ to include a key prop.',
  'Great question! The difference between ⟦let⟧ and ⟦var⟧ is block scoping.',
  'Here\'s a quick example:\n⟦import pandas as pd⟧\n⟦df = pd.read_csv("data.csv")⟧\n⟦print(df.head())⟧',
  '⟦async function load() {⟧\n  ⟦const res = await fetch(url);⟧\n  ⟦return res.json();⟧\n⟦}⟧',
  'Try this:\n⟦docker compose up -d⟧\nThen open http://localhost:3000 in your browser.',

  // forum posts
  'I keep getting ⟦TypeError: Cannot read properties of undefined⟧ when I click the button, any idea?',
  'Tried ⟦sudo systemctl restart nginx⟧ but still 502. Logs say nothing useful.',
  'lol same thing happened to me last week, turned out my cat walked on the keyboard',
  'Has anyone here used the new MacBook for development? Thinking of switching from Windows.',
  'Thanks, that worked! I just needed to run it as admin.',

  // news / general prose (all negative)
  'The government announced new measures to support small businesses on Tuesday.',
  'Scientists found that the new drug reduced symptoms in 60% of patients.',
  'The match ended 2-1 after a dramatic goal in the final minute.',
  'Prices rose by 3.5% in October, the highest rate since 2023.',
  'She studied at Dhaka University before moving to London for her master\'s degree.',
  'The company, which was founded in 1998, employs over 5,000 people worldwide.',
  'Apple released iOS 18 with new features for the Photos app.',
  'Microsoft Teams and Slack are both widely used for workplace chat.',
  'The startup raised $20 million in a Series A round led by Sequoia.',
  'Traffic in the city center was heavy because of the festival.',
  'Read the terms and conditions carefully before you sign.',
  'To make the cake, mix the flour and sugar, then add two eggs.',
  'Set the oven to 180°C and bake for 25 minutes.',
  'Select a date from the calendar and click Continue to proceed.',
  'For more information, call us at +1 (555) 123-4567 or email support@example.com.',
  'Chapter 3: The Return of the King',
  'Step 1: Open the box. Step 2: Remove the device. Step 3: Charge it fully.',
  'He was born on 12/05/1990 in Chittagong.',
  'The ratio of boys to girls was 3:2 in the class.',
  'Our office hours are 9:00-17:00, Monday to Friday.',
  'Use code SAVE20 at checkout for 20% off.',
  'The file was too large to send by email, so I shared a Google Drive link.',
  'Download the PDF and print it on A4 paper.',
  'I need to update my CV before the interview.',
  'They sat in silence (neither wanting to speak first) until the rain stopped.',
  'Note to self: buy milk, eggs, and bread.',
  'Who wants to grab lunch? I\'m thinking pizza.',
  'The CEO said the company will "double down" on AI next year.',
  'Install the shelves using the screws provided in the kit.',
  'Run the dishwasher only when it is full.',
  'The final score was Team A = 3, Team B = 2.',
  'Is it true that x-rays can pass through soft tissue?',
  'Make a list of everything you need before you go shopping.',
  'Our new app makes it easy to track expenses and save money.',
  'He tried to start the car but the battery was dead.',
  'Open source software has transformed the tech industry.',
  'I\'m learning Python and JavaScript at the same time, is that a bad idea?',
  'The README explains how to contribute to the project.',
  'Check out our blog for tips on productivity.',

  // fiction-ish
  'The old man looked at the sea, and the sea looked back, grey and endless.',
  '"Where are you going?" she asked. "Home," he said, and closed the door.',

  // bangla / mixed language
  'Start the server, then open ⟦src/App.jsx⟧ and call ⟦console.log(user.name)⟧ to debug.',
  'আমি আজকে অফিসে যাব না, শরীর ভালো না।',
  'প্রথমে ⟦npm install⟧ চালান, তারপর ⟦npm start⟧ দিন।'
];

function parse(c) {
  const spans = []; let text = ''; let open = -1;
  for (const ch of c) {
    if (ch === '⟦') open = text.length;
    else if (ch === '⟧') { spans.push([open, text.length]); open = -1; }
    else text += ch;
  }
  return { text, spans };
}

let tp = 0, fp = 0, fn = 0, exact = 0, fpCases = 0, negCases = 0;
for (const c of CASES) {
  const { text, spans } = parse(c);
  const got = detect(text, { sensitivity: 'balanced' });
  const gotSpans = got.map((g) => [g.start, g.end]);
  const expChars = new Set(); const gotChars = new Set();
  for (const [a, b] of spans) for (let i = a; i < b; i++) if (text[i].trim()) expChars.add(i);
  for (const [a, b] of gotSpans) for (let i = a; i < b; i++) if (text[i].trim()) gotChars.add(i);
  let caseFp = 0;
  for (const i of gotChars) if (expChars.has(i)) tp++; else { fp++; caseFp++; }
  for (const i of expChars) if (!gotChars.has(i)) fn++;
  if (!spans.length) { negCases++; if (gotSpans.length) fpCases++; }
  const key = (s) => s.join(':');
  const ok = spans.length === gotSpans.length && spans.every((s) => gotSpans.some((g) => key(g) === key(s)));
  if (ok) exact++;
  else {
    const show = (arr) => arr.map(([a, b]) => '«' + text.slice(a, b) + '»').join(' ') || '(none)';
    console.log('✗ ' + JSON.stringify(text));
    console.log('    expected: ' + show(spans));
    console.log('    got:      ' + show(gotSpans) + '  ' + JSON.stringify(got.map((g) => g.rule + '@' + g.score.toFixed(2))));
  }
  void caseFp;
}
console.log(`\nheld-out: ${exact}/${CASES.length} exact; char precision ${(tp / (tp + fp || 1) * 100).toFixed(1)}%, recall ${(tp / (tp + fn || 1) * 100).toFixed(1)}%; false-positive sentences ${fpCases}/${negCases}`);
