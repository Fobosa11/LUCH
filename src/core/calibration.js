import { createDoc, createPathObject, createTextObject } from './project.js';
import { renderText } from './text.js';
import { rectangle } from './shapes.js';

export function createPowerSpeedCalibrationDoc(options = {}) {
  const powerValues = options.powerValues || [20, 40, 60, 80, 100];
  const speedValues = options.speedValues || [300, 600, 900, 1200, 1800];
  const doc = createDoc();
  doc.name = 'Калибровка мощность × скорость';
  doc.w = Math.max(300, 45 + powerValues.length * 28);
  doc.h = Math.max(200, 45 + speedValues.length * 24);
  doc.layers = [];
  const palette = ['#FF4D4D', '#FF8A3D', '#FFD24D', '#54D98C', '#5AD1FF', '#4DA3FF', '#C77DFF', '#FF6FAE'];

  for (let row = 0; row < speedValues.length; row++) {
    for (let col = 0; col < powerValues.length; col++) {
      const power = powerValues[col];
      const speed = speedValues[row];
      const layer = {
        id: `cal_p${power}_s${speed}`,
        name: `P${power}% S${speed}`,
        color: palette[(row * powerValues.length + col) % palette.length],
        mode: 'line',
        speed,
        power,
        passes: 1,
        interval: 0.1,
        angle: 0,
        outline: false,
        kerf: 0,
        kerfMode: 'none',
        overscan: 0,
        cornerPower: 100,
        cornerLength: 0.6,
        visible: true,
        output: true,
        note: 'Калибровочная ячейка',
      };
      doc.layers.push(layer);
      const x = 20 + col * 28;
      const y = 20 + row * 24;
      doc.objects.push(createPathObject({
        subs: rectangle(20, 16).subs,
        layerId: layer.id,
        name: `P${power} S${speed}`,
        matrix: [1, 0, 0, 1, x, y],
      }));
    }
  }

  const labelLayer = {
    id: 'cal_labels',
    name: 'Подписи',
    color: '#FFFFFF',
    mode: 'line',
    speed: 3000,
    power: 12,
    passes: 1,
    interval: 0.1,
    angle: 0,
    outline: false,
    kerf: 0,
    kerfMode: 'none',
    overscan: 0,
    cornerPower: 100,
    cornerLength: 0.6,
    visible: true,
    output: true,
    note: '',
  };
  doc.layers.push(labelLayer);
  const title = renderText('LUCH POWER x SPEED', { size: 8 });
  doc.objects.push(createTextObject({
    text: 'LUCH POWER x SPEED',
    layerId: labelLayer.id,
    size: 8,
    subs: title.subs,
    width: title.width,
    height: title.height,
    matrix: [1, 0, 0, 1, 20, doc.h - 18],
  }));
  doc.calibration = { powerValues, speedValues, cells: powerValues.length * speedValues.length };
  return doc;
}

export function createKerfTestDoc(options = {}) {
  const thicknesses = options.thicknesses || [0.10, 0.15, 0.20, 0.25, 0.30];
  const doc = createDoc();
  doc.name = 'Калибровка kerf';
  doc.w = 180;
  doc.h = 160;
  doc.layers = [{
    id: 'kerf_test',
    name: 'Kerf тест',
    color: '#FF4D4D',
    mode: 'line',
    speed: options.speed || 300,
    power: options.power || 100,
    passes: 1,
    interval: 0.1,
    angle: 0,
    outline: false,
    kerf: 0,
    kerfMode: 'none',
    overscan: 0,
    cornerPower: 30,
    visible: true,
    output: true,
  }];
  for (let i = 0; i < thicknesses.length; i++) {
    const y = 20 + i * 24;
    const gap = thicknesses[i];
    const left = createPathObject({
      subs: rectangle(30, 12).subs,
      layerId: doc.layers[0].id,
      name: `Gap ${gap.toFixed(2)} mm`,
      matrix: [1, 0, 0, 1, 20, y],
    });
    const right = createPathObject({
      subs: rectangle(30, 12).subs,
      layerId: doc.layers[0].id,
      name: `Gap ${gap.toFixed(2)} mm`,
      matrix: [1, 0, 0, 1, 20 + 30 + gap, y],
    });
    doc.objects.push(left, right);
  }
  doc.calibration = { thicknesses };
  return doc;
}
