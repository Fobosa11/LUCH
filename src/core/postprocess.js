export const POSTPROCESSORS = {
  grbl: { name: 'GRBL', laserOn: 'M4', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  fluidnc: { name: 'FluidNC', laserOn: 'M4', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  lasergrbl: { name: 'LaserGRBL', laserOn: 'M4', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  marlin: { name: 'Marlin', laserOn: 'M3', laserOff: 'M5', units: 'G21', absolute: 'G90' },
};

export function postprocessGcode(text, protocol = 'grbl', options = {}) {
  const source = String(text || '');
  const processor = POSTPROCESSORS[protocol] || POSTPROCESSORS.grbl;
  const header = String(options.header || '').trim();
  const footer = String(options.footer || '').trim();
  let output = source
    .replace(/^G21\s*;.*$/gm, `${processor.units} ; единицы`)
    .replace(/^G90\s*;.*$/gm, `${processor.absolute} ; абсолютные координаты`);
  if (processor.name === 'Marlin') output = output.replace(/M4/g, 'M3');
  return [header, output.trim(), footer].filter(Boolean).join('\n') + '\n';
}
