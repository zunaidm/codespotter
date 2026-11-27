/*
 * Detector corpus test. Run with:  node test/detector.test.js [--verbose]
 *
 * Each case is a text run. Expected code spans are wrapped in ⟦ ⟧. A case
 * without markers must produce no detections (false-positive guard).
 * Lines are separated by \n inside a case to simulate multiline runs.
 */
'use strict';
const { detect } = require('../src/content/detector.js');

const CASES = [
  // ---- spec examples -------------------------------------------------
  'To install the package, run ⟦pip install requests⟧ and then import the package using ⟦import requests⟧.',
  '⟦pip install requests⟧',
  '⟦npm install express⟧',
  '⟦import requests⟧',
  '⟦const user = { name: "John" };⟧',
  '⟦console.log("Hello");⟧',
  '⟦SELECT * FROM users;⟧',
  '⟦curl -X GET https://example.com⟧',
  '⟦if (response.status === 200) { return true; }⟧',
  '⟦<?php echo "Hello"; ?>⟧',
  '⟦print("Hello World")⟧',

  // ---- inline code in prose -------------------------------------------
  'You can call ⟦console.log("debug")⟧ to inspect the value.',
  'Then run ⟦npm run build⟧ to create a production bundle.',
  'Use ⟦git commit -m "Initial commit"⟧ after staging your files.',
  'Clone it with ⟦git clone https://github.com/user/repo.git⟧ and open the folder.',
  'Open ⟦package.json⟧ and add a new script.',
  'Set ⟦NODE_ENV⟧ to production before deploying.',
  'The ⟦user_id⟧ column is indexed.',
  'Call ⟦getElementById⟧ to find the node.',
  'Pass the ⟦--save-dev⟧ flag so it becomes a dev dependency.',
  'Edit ⟦~/.bashrc⟧ and reload your shell.',
  'Logs are stored in ⟦/var/log/nginx/error.log⟧ by default.',
  'On Windows the file lives in ⟦C:\\Users\\Zunaid\\AppData⟧ normally.',
  'Run ⟦docker run -d -p 8080:80 nginx⟧ to start the container.',
  'Then execute ⟦python manage.py migrate⟧ to apply migrations.',
  'Start the dev server with ⟦yarn dev⟧ in a terminal.',
  'Use ⟦sudo apt-get update⟧ first.',
  'Run ⟦Get-ChildItem -Path C:\\Temp⟧ in PowerShell.',
  'Use ⟦Set-ExecutionPolicy RemoteSigned⟧ to allow scripts.',
  'Query the table with ⟦SELECT name, email FROM users WHERE id = 1;⟧ and check the output.',
  'The function ⟦def greet(name):⟧ prints a greeting.',
  'In JavaScript, ⟦let count = 0;⟧ declares a variable.',
  'Use ⟦from flask import Flask⟧ at the top of the file.',
  'Add ⟦import React from "react";⟧ to your component.',
  'Write ⟦<div class="container">⟧ around the content.',
  'Use the ⟦<br>⟧ tag for a line break.',
  'Send ⟦{"name": "John", "age": 30}⟧ as the request body.',
  'Add ⟦display: flex;⟧ to the parent.',
  'The regex ⟦/^[a-z0-9_-]{3,16}$/⟧ validates usernames.',
  'Check ⟦$HOME⟧ for the config.',
  'The ⟦__init__⟧ method runs on construction.',
  'Compare with ⟦a === b⟧ instead of loose equality.',
  'Increment using ⟦count += 1⟧ inside the loop.',
  'Call ⟦fetch("/api/users")⟧ then parse the JSON.',
  'Use ⟦std::vector⟧ for dynamic arrays.',
  'Use ⟦System.out.println("Hi");⟧ to print in Java.',
  'Type ⟦ls -la⟧ to list hidden files.',
  'Use ⟦chmod +x deploy.sh⟧ to make it executable.',
  'Install it via ⟦brew install node⟧ on macOS.',
  'Try ⟦make install⟧ after configuring.',
  'Use ⟦go build ./...⟧ to compile everything.',
  'Run ⟦echo $PATH⟧ to see your path.',
  'Kill it with ⟦kill -9 1234⟧ if it hangs.',
  'Use `useEffect` for side effects.'.replace('`useEffect`', '⟦`useEffect`⟧'),
  'Arrow functions like ⟦(a, b) => a + b⟧ are concise.',
  'The ⟦#include <stdio.h>⟧ line is required.',
  'Run ⟦pip install -r requirements.txt⟧ inside the virtual environment.',
  'The ⟦os.path.join⟧ helper builds paths.',
  'Use ⟦document.querySelector(".btn")⟧ to select it.',
  'Use ⟦new Date()⟧ to get the current time.',
  'Use ⟦await fetchData();⟧ inside an ⟦async⟧ function.',

  'I built the image with ⟦docker build -t myapp .⟧ and started it.',
  'But ⟦docker ps⟧ shows nothing in the list.',
  'It probably says ⟦CMD ["node", "index.js"]⟧ so change it to ⟦CMD ["npm", "start"]⟧ and rebuild.',
  'Start from ⟦FROM node:20-alpine⟧ and add ⟦WORKDIR /app⟧ next.',
  'Then ⟦RUN npm ci⟧ installs dependencies.',

  // ---- multiline (no markup) ---------------------------------------------
  'Here is the code:\n⟦def add(a, b):⟧\n    ⟦return a + b⟧\n\n⟦print(add(2, 3))⟧',
  '⟦function hello() {⟧\n  ⟦console.log("hi");⟧\n⟦}⟧',
  '⟦const express = require("express");⟧\n⟦const app = express();⟧\n⟦app.listen(3000);⟧',
  'Run these commands:\n⟦npm install⟧\n⟦npm run dev⟧',
  '⟦{⟧\n  ⟦"name": "my-app",⟧\n  ⟦"version": "1.0.0"⟧\n⟦}⟧',
  '⟦server:⟧\n  ⟦port: 8080⟧\n  ⟦host: localhost⟧',
  '⟦.btn {⟧\n  ⟦color: red;⟧\n  ⟦padding: 4px;⟧\n⟦}⟧',
  '⟦for i in range(10):⟧\n    ⟦print(i)⟧',
  '⟦$ cd my-project⟧\n⟦$ npm start⟧',

  // ---- negatives: ordinary English with technical words --------------
  'Make sure you read the instructions before starting.',
  'It is important to import goods from reliable suppliers.',
  'Let me know if you need anything else.',
  'Go to the store and buy some milk.',
  'The cat sat on the mat while the dog slept.',
  'Python is a popular programming language for data science.',
  'Docker makes it easier to ship applications.',
  'I use git every day at work.',
  'The class was cancelled because the teacher was sick.',
  'Please select all from the menu that apply.',
  'We need to set up a meeting for next week.',
  'Node.js and Vue.js are both popular.',
  'Visit example.com for more details.',
  'The meeting is at 10 a.m. tomorrow, e.g. after breakfast.',
  'He said the price = $5 which seemed fair.',
  'Run a mile every morning to stay fit.',
  'The function of the heart is to pump blood.',
  'Open the door and start the engine.',
  'Find the best way to sort your files.',
  'She wrote a note(s) for each item(s) on the list.',
  'This is version 2.0 of the app, released in 2024.',
  'Email me at john.doe@example.com when ready.',
  'Our team (and the clients) agreed on the plan.',
  'The kill switch stopped the machine.',
  'Head to the main page and click Settings.',
  'Echo the sentiment of the previous speaker.',
  'Source: The New York Times, March 2024.',
  'Note: this offer expires soon.',
  'Time: 3 hours',
  'He made a home brew of coffee.',
  'I watched the iPhone launch on YouTube.',
  'The AWS outage affected many services.',
  'Learn JavaScript, TypeScript and PowerShell this year.',
  'Install the app from the Play Store.',
  'Import your contacts from Gmail.',
  'The node in the tree has two children.',
  'Ping me when you are free.',
  'Test the waters before diving in.',
  'Enter your name and press Submit.',
  'The price is $100 and shipping is free.',
  'Results were great: 95% accuracy on the test set.',
  'Use the search bar at the top of the page.',
  'Code review is an important part of the process.',
  'Join us for the annual meeting.',
  'The quick brown fox jumps over the lazy dog.',
  'UPDATE: the server is back online.',
  'The new movie (released Friday) was great.',
  'A/B testing helps you compare options.',
  'Check the and/or conditions in the contract.',
  'What is 2 + 2? It is 4.',
  'The river flows into the sea.',
  'Read more at www.wikipedia.org today.',
  'I love r/programming and its memes.',
  'FROM the start, the plan was clear.',
  'RUN for your life, she shouted.',
  'The USER manual explains everything.'
];

function parse(c) {
  const spans = [];
  let text = '';
  let open = -1;
  for (const ch of c) {
    if (ch === '⟦') open = text.length;
    else if (ch === '⟧') { spans.push([open, text.length]); open = -1; }
    else text += ch;
  }
  return { text, spans };
}

const verbose = process.argv.includes('--verbose');
let tp = 0; let fp = 0; let fn = 0; let exact = 0; let total = 0;
let failures = 0;
for (const c of CASES) {
  const { text, spans } = parse(c);
  const got = detect(text, { sensitivity: 'balanced' });
  const gotSpans = got.map((g) => [g.start, g.end]);
  const key = (s) => s[0] + ':' + s[1];
  const exp = new Set(spans.map(key));
  const gs = new Set(gotSpans.map(key));
  // character-level overlap accounting
  const expChars = new Set();
  for (const [a, b] of spans) for (let i = a; i < b; i++) if (text[i].trim()) expChars.add(i);
  const gotChars = new Set();
  for (const [a, b] of gotSpans) for (let i = a; i < b; i++) if (text[i].trim()) gotChars.add(i);
  for (const i of gotChars) if (expChars.has(i)) tp++; else fp++;
  for (const i of expChars) if (!gotChars.has(i)) fn++;
  total++;
  const ok = exp.size === gs.size && [...exp].every((k) => gs.has(k));
  if (ok) exact++;
  else {
    failures++;
    const show = (arr) => arr.map(([a, b]) => '«' + text.slice(a, b) + '»').join(' ') || '(none)';
    console.log('✗ ' + JSON.stringify(text));
    console.log('    expected: ' + show(spans));
    console.log('    got:      ' + show(gotSpans) + (verbose ? '  ' + JSON.stringify(got.map((g) => g.rule + '@' + g.score.toFixed(2))) : ''));
  }
}
const precision = tp / (tp + fp || 1);
const recall = tp / (tp + fn || 1);
console.log(`\n${exact}/${total} cases exact. char precision ${(precision * 100).toFixed(1)}%  recall ${(recall * 100).toFixed(1)}%`);
process.exitCode = precision >= 0.97 && recall >= 0.95 && failures <= Math.ceil(total * 0.04) ? 0 : 1;
