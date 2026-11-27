// False-positive stress test over large English prose corpora (not committed data).
// Usage: node test/prose-fp.js <file...>
'use strict';
const fs = require('fs');
const { detect } = require('../src/content/detector.js');
const sens = process.env.SENS || 'balanced';
let totalParas = 0, flagged = 0, totalChars = 0, flaggedChars = 0;
const samples = {};
const t0 = Date.now();
for (const f of process.argv.slice(2)) {
  const raw = fs.readFileSync(f, 'utf8');
  const paras = f.includes('webtext') ? raw.split(/\n/) : raw.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' '));
  for (const p of paras) {
    if (p.trim().length < 3) continue;
    totalParas++; totalChars += p.length;
    const d = detect(p, { sensitivity: sens });
    if (d.length) {
      flagged++;
      for (const x of d) {
        flaggedChars += x.end - x.start;
        const k = x.rule.split(':')[0];
        (samples[k] = samples[k] || []).push(p.slice(x.start, x.end) + '   ⟵ ' + p.slice(Math.max(0, x.start - 40), x.end + 30).replace(/\s+/g, ' '));
      }
    }
  }
}
console.log(`${sens}: ${flagged}/${totalParas} paragraphs flagged (${(flagged / totalParas * 100).toFixed(2)}%), ${(flaggedChars / totalChars * 1e4).toFixed(2)} flagged chars per 10k, ${(totalChars / 1e6).toFixed(1)}M chars in ${Date.now() - t0}ms`);
for (const [k, v] of Object.entries(samples).sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n[${k}] x${v.length}`);
  for (const s of v.slice(0, Number(process.env.N || 8))) console.log('   ' + s.slice(0, 160));
}
