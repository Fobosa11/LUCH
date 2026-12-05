#!/usr/bin/env node
// LUCH CLI: пакетный экспорт без графического интерфейса.
// node tools/luch-cli.mjs info samples/demo.luch
// node tools/luch-cli.mjs gcode samples/demo.luch -o out.nc
// node tools/luch-cli.mjs svg samples/demo.luch -o out.svg
import fs from 'node:fs';
import path from 'node:path';
import { parseProject, serializeProject, exportSvg } from '../src/core/project.js';
import { buildPlan, serializePlan, planBBox, formatTime } from '../src/core/gcode.js';
import { postprocessGcode } from '../src/core/postprocess.js';

function usage() {
  console.log(`LUCH CLI 2.3

  node tools/luch-cli.mjs info <project.luch>
  node tools/luch-cli.mjs gcode <project.luch> [-o out.nc] [--protocol grbl|fluidnc|lasergrbl|marlin]
  node tools/luch-cli.mjs svg <project.luch> [-o out.svg]
  node tools/luch-cli.mjs json <project.luch> [-o normalized.luch]

Растровые изображения в CLI не растеризуются: для них нужен браузерный canvas.
`);
}

function argValue(args, name, fallback = null) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const [command, input, ...rest] = process.argv.slice(2);
if (!command || command === 'help' || command === '--help' || command === '-h') {
  usage();
  process.exit(0);
}
if (!input || !fs.existsSync(input)) {
  console.error(`Файл не найден: ${input || '(не указан)'}`);
  process.exit(2);
}
const doc = parseProject(fs.readFileSync(input, 'utf8'));
const out = argValue(rest, '-o', argValue(rest, '--out', null));

if (command === 'info') {
  const plan = buildPlan(doc);
  const bbox = planBBox(plan);
  console.log(JSON.stringify({
    name: doc.name,
    size: `${doc.w}×${doc.h} мм`,
    layers: doc.layers.length,
    objects: doc.objects.length,
    images: doc.objects.filter((object) => object.type === 'image').length,
    moves: plan.moves.length,
    gcodeLines: serializePlan(plan, doc).split('\n').length,
    estimatedTime: formatTime(plan.stats.seconds),
    cutLength: Math.round(plan.stats.cutLength),
    bbox,
    warnings: plan.warnings,
  }, null, 2));
} else if (command === 'gcode') {
  const protocol = argValue(rest, '--protocol', doc.settings.protocol || 'grbl');
  const plan = buildPlan(doc);
  if (!plan.moves.some((move) => move.on)) {
    console.error('Нет траекторий для G-code');
    process.exit(3);
  }
  const text = postprocessGcode(serializePlan(plan, doc), protocol, {
    header: doc.settings.postHeader,
    footer: doc.settings.postFooter,
  });
  if (out) {
    fs.writeFileSync(out, text, 'utf8');
    console.error(`Записано: ${out} (${text.split('\n').length} строк)`);
  } else {
    process.stdout.write(text);
  }
} else if (command === 'svg') {
  const text = exportSvg(doc);
  if (out) {
    fs.writeFileSync(out, text, 'utf8');
    console.error(`Записано: ${out}`);
  } else {
    process.stdout.write(text);
  }
} else if (command === 'json') {
  const text = serializeProject(doc);
  if (out) {
    fs.writeFileSync(out, text, 'utf8');
    console.error(`Записано: ${out}`);
  } else {
    process.stdout.write(text);
  }
} else {
  console.error(`Неизвестная команда: ${command}`);
  usage();
  process.exit(2);
}
