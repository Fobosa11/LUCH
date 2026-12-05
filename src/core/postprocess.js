export const POSTPROCESSORS = {
  grbl: { name: 'GRBL', laserOn: 'M4', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  fluidnc: { name: 'FluidNC', laserOn: 'M4', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  lasergrbl: { name: 'LaserGRBL', laserOn: 'M4', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  marlin: { name: 'Marlin', laserOn: 'M3', laserOff: 'M5', units: 'G21', absolute: 'G90' },
  ruida: { name: 'Ruida/DSP', laserOn: 'LA', laserOff: 'LASER_OFF', units: 'MM', absolute: 'ABS' },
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
  if (processor.name === 'Ruida/DSP') {
    output = output
      .replace(/G21/g, 'MM')
      .replace(/G90/g, 'ABS')
      .replace(/M5/g, 'LASER_OFF')
      .replace(/M4 S0/g, 'LASER_OFF')
      .replace(/M4 S(\d+)/g, 'LA $1');
  }
  return [header, output.trim(), footer].filter(Boolean).join('\n') + '\n';
}
