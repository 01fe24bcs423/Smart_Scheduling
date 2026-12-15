import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('HTML and frontend source stay UTF-8 clean', async () => {
  const files = ['index.html', 'src/app.js', 'src/resource-details.js'];
  const mojibake = [
    String.fromCodePoint(0x00e2, 0x20ac),
    String.fromCodePoint(0x00c2, 0x00b7),
  ];
  for (const file of files) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes('UTF-8') || file !== 'index.html');
    for (const marker of mojibake) assert.equal(source.includes(marker), false, `${file} contains ${marker}`);
  }
});
