// Профили станков. Значения — стартовые, их нужно проверить на конкретном станке.
export const MACHINE_PROFILES = {
  'cnc3040-pro': {
    id: 'cnc3040-pro',
    name: 'CNC3040 Pro · 400×300 · T8 · Z · 10W диод',
    shortName: 'CNC3040 Pro',
    w: 400,
    h: 300,
    hardware: {
      frame: 'портальная',
      screws: 'T8, ход 8 мм/об',
      stepsPerMm: 400,
      microstep: '1/16 (200 шагов/об)',
      zAxis: true,
      spindle: 'посадочное место под небольшой шпиндель',
      laser: 'диодный 10 Вт',
    },
    settings: {
      machineName: 'CNC3040 Pro (T8, Z, 10W)',
      machineProfile: 'cnc3040-pro',
      protocol: 'grbl',
      laserMode: 'M4',
      maxS: 1000,
      rapid: 3000,
      acceleration: 300,
      maxFeedX: 3000,
      maxFeedY: 3000,
      accelerationX: 300,
      accelerationY: 300,
      maxFeedZ: 500,
      stepsPerMmX: 400,
      stepsPerMmY: 400,
      stepsPerMmZ: 400,
      workOrigin: 'front-left',
      rotary: { enabled: false, diameter: 50, units: 'deg' },
      focusMap: { enabled: false, z00: 0, z10: 0, z11: 0, z01: 0 },
    },
    note: 'T8 8 мм/об, 200 шагов/об, 1/16 → 400 шагов/мм. Проверьте $100/$101/$102 и направление осей. Z — под небольшой шпиндель/лазерную головку.',
  },
  'cnc3040-pro-300x400': {
    id: 'cnc3040-pro-300x400',
    name: 'CNC3040 Pro · 300×400 · T8 · Z · 10W диод',
    shortName: 'CNC3040 Pro 300×400',
    w: 300,
    h: 400,
    hardware: {
      frame: 'портальная',
      screws: 'T8, ход 8 мм/об',
      stepsPerMm: 400,
      microstep: '1/16 (200 шагов/об)',
      zAxis: true,
      spindle: 'посадочное место под небольшой шпиндель',
      laser: 'диодный 10 Вт',
    },
    settings: {
      machineName: 'CNC3040 Pro 300×400 (T8, Z, 10W)',
      machineProfile: 'cnc3040-pro-300x400',
      protocol: 'grbl',
      laserMode: 'M4',
      maxS: 1000,
      rapid: 3000,
      acceleration: 300,
      maxFeedX: 3000,
      maxFeedY: 3000,
      accelerationX: 300,
      accelerationY: 300,
      maxFeedZ: 500,
      stepsPerMmX: 400,
      stepsPerMmY: 400,
      stepsPerMmZ: 400,
      workOrigin: 'front-left',
      rotary: { enabled: false, diameter: 50, units: 'deg' },
      focusMap: { enabled: false, z00: 0, z10: 0, z11: 0, z01: 0 },
    },
    note: 'Портальная схема, T8 8 мм/об, 400 шагов/мм при 1/16. Проверьте реальные пределы и $100/$101/$102.',
  },
  'generic-grbl': {
    id: 'generic-grbl',
    name: 'GRBL / универсальный диодный',
    shortName: 'GRBL',
    w: 300,
    h: 200,
    hardware: { frame: '—', screws: '—', zAxis: false, laser: 'диодный' },
    settings: {
      machineName: 'GRBL станок',
      machineProfile: 'generic-grbl',
      protocol: 'grbl',
      laserMode: 'M4',
      maxS: 1000,
      rapid: 6000,
      acceleration: 500,
      maxFeedX: 3000,
      maxFeedY: 3000,
      accelerationX: 500,
      accelerationY: 500,
    },
    note: 'Универсальный профиль. Настройте размер стола и лимиты под свой станок.',
  },
};

export function machineProfileById(id) {
  return MACHINE_PROFILES[id] || null;
}

export function applyMachineProfile(doc, id, options = {}) {
  const profile = machineProfileById(id);
  if (!profile || !doc) return false;
  if (options.resize !== false) {
    doc.w = profile.w;
    doc.h = profile.h;
  }
  doc.settings = {
    ...doc.settings,
    ...profile.settings,
    rotary: { ...(doc.settings?.rotary || {}), ...(profile.settings.rotary || {}) },
    focusMap: { ...(doc.settings?.focusMap || {}), ...(profile.settings.focusMap || {}) },
  };
  doc.machine = {
    profile: profile.id,
    name: profile.name,
    hardware: { ...profile.hardware },
    note: profile.note,
  };
  return true;
}
