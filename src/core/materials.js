// Библиотека материалов (ориентировочные режимы для диодного лазера 10 Вт).
export const MATERIALS = [
  {
    group: 'Фанера',
    icon: 'ply',
    items: [
      { id: 'ply-3', name: 'Фанера 3 мм', cut: { speed: 180, power: 100, passes: 4 }, engrave: { speed: 3000, power: 32, passes: 1, interval: 0.1 } },
      { id: 'ply-4', name: 'Фанера 4 мм', cut: { speed: 150, power: 100, passes: 6 }, engrave: { speed: 2800, power: 35, passes: 1, interval: 0.1 } },
      { id: 'ply-6', name: 'Фанера 6 мм', cut: { speed: 90, power: 100, passes: 10 }, engrave: { speed: 2500, power: 40, passes: 1, interval: 0.1 } },
    ],
  },
  {
    group: 'МДФ',
    icon: 'mdf',
    items: [
      { id: 'mdf-3', name: 'МДФ 3 мм', cut: { speed: 200, power: 100, passes: 4 }, engrave: { speed: 3000, power: 30, passes: 1, interval: 0.1 } },
      { id: 'mdf-6', name: 'МДФ 6 мм', cut: { speed: 100, power: 100, passes: 9 }, engrave: { speed: 2600, power: 35, passes: 1, interval: 0.1 } },
    ],
  },
  {
    group: 'Акрил',
    icon: 'acryl',
    items: [
      { id: 'acryl-2', name: 'Акрил тёмный 2 мм', cut: { speed: 300, power: 100, passes: 2 }, engrave: { speed: 3200, power: 25, passes: 1, interval: 0.1 } },
      { id: 'acryl-3', name: 'Акрил тёмный 3 мм', cut: { speed: 240, power: 100, passes: 3 }, engrave: { speed: 3000, power: 28, passes: 1, interval: 0.1 } },
      { id: 'acryl-5', name: 'Акрил тёмный 5 мм', cut: { speed: 140, power: 100, passes: 7 }, engrave: { speed: 2800, power: 30, passes: 1, interval: 0.1 } },
    ],
  },
  {
    group: 'Картон',
    icon: 'card',
    items: [
      { id: 'card-1', name: 'Картон 1,5 мм', cut: { speed: 600, power: 60, passes: 2 }, engrave: { speed: 4000, power: 20, passes: 1, interval: 0.08 } },
      { id: 'card-3', name: 'Картон 3 мм', cut: { speed: 400, power: 80, passes: 3 }, engrave: { speed: 3500, power: 25, passes: 1, interval: 0.1 } },
    ],
  },
  {
    group: 'Кожа',
    icon: 'leather',
    items: [
      { id: 'leather-2', name: 'Кожа 2 мм', cut: { speed: 500, power: 70, passes: 3 }, engrave: { speed: 2500, power: 22, passes: 1, interval: 0.08 } },
    ],
  },
  {
    group: 'Металл',
    icon: 'metal',
    items: [
      { id: 'steel-mark', name: 'Нержавейка (маркировка)', engrave: { speed: 1000, power: 80, passes: 1, interval: 0.05, note: 'Только с маркировочным покрытием/пастой' } },
      { id: 'alu-mark', name: 'Алюминий (маркировка)', engrave: { speed: 1200, power: 85, passes: 1, interval: 0.05, note: 'Только с покрытием' } },
    ],
  },
];

export function materialById(id) {
  for (const group of MATERIALS) {
    const item = group.items.find((entry) => entry.id === id);
    if (item) return { ...item, group: group.group };
  }
  return null;
}

export function applyMaterialToLayer(layer, item, kind = 'cut') {
  const preset = item[kind] || item.cut || item.engrave;
  if (!preset) return null;
  return {
    ...layer,
    mode: kind === 'engrave' ? 'fill' : 'line',
    speed: preset.speed,
    power: preset.power,
    passes: preset.passes || 1,
    interval: preset.interval ?? layer.interval ?? 0.1,
    angle: preset.angle ?? layer.angle ?? 0,
  };
}
