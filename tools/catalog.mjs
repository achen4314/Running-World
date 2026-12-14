import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const dir = process.argv[2] + '/catalogue/exercises/';
const shards = {};
for (const file of readdirSync(dir).sort()) {
  if (!file.endsWith('.json')) continue;
  const { textSource, id, name, bodyPart, equipment, target } = JSON.parse(readFileSync(dir + file));
  if (textSource !== 'exercisedb' || ![id, name, bodyPart, equipment, target].every(Boolean)) continue;
  const part = bodyPart.replaceAll(' ', '-');
  (shards[part] ??= []).push([id, name, equipment, target]);
}
for (const [part, rows] of Object.entries(shards))
  writeFileSync('js/data/' + part + '.json', JSON.stringify(rows) + '\n');
console.log(
  Object.entries(shards).map(([k, v]) => [k, v.length]),
  Object.values(shards).flat().length,
);
