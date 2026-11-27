/* CodeSpotter — first-run page */
'use strict';
const S = globalThis.CodeSpotterSettings;
const $ = (id) => document.getElementById(id);

const DEMO = [
  'Example from a tutorial: "To install the package, run pip install requests and then import the package using import requests."',
  'Example from a chat answer: "Start the server with npm run dev, then open src/App.jsx and call console.log(user.name) to debug."',
  'Normal sentences stay as they are — make sure you go to the store and import the goods.'
].join('\n\n');

async function refresh() {
  const all = await chrome.permissions.contains({ origins: [S.ALL_SITES] });
  $('allBtn').classList.toggle('hidden', all);
  $('allDone').classList.toggle('hidden', !all);
}

async function init() {
  const settings = await S.get();
  CodeSpotterPreview.setText($('preview'), DEMO);
  CodeSpotterPreview.render($('preview'), settings);
  $('allBtn').addEventListener('click', async () => {
    await chrome.permissions.request({ origins: [S.ALL_SITES] }).catch(() => false);
    refresh();
  });
  chrome.permissions.onAdded.addListener(refresh);
  refresh();
}

init();
