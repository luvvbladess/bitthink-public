import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('./chartSeries.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module:ts.ModuleKind.ES2022, target:ts.ScriptTarget.ES2022}}).outputText;
const { chartSeries } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const series = (a,b,header='Цена') => chartSeries([['A',a],['Б',b]],['Модель', header]);
assert.deepEqual(series('1 250,5 ₽', '900 ₽')[0].values, [1250.5, 900]);
assert.deepEqual(series('7.5%', '0%')[0].values, [7.5,0]);
for (const pair of [['5 кг','6 г'],['5','—'],['4–5','6'],['0','0'],['10','-1'],['1','2','Код'],['2','3','ID']]) {
  assert.deepEqual(series(...pair), []);
}
console.log('PASS chart values and units');
