export function analyzeJobSafety(plan, doc, options = {}) {
  const warnings = [];
  if (!plan?.moves?.length) return { safe: false, warnings: ['План не содержит траекторий'], errors: 1 };
  const bbox = options.bbox;
  if (bbox && (bbox.minX < 0 || bbox.minY < 0 || bbox.maxX > doc.w || bbox.maxY > doc.h)) {
    warnings.push('Траектория выходит за границы рабочего стола');
  }
  let laserMoving = false;
  let lastMoveTime = 0;
  let laserMotionSeconds = 0;
  for (const move of plan.moves) {
    if (move.on) {
      laserMoving = true;
      const dx = move.x1 - move.x0;
      const dy = move.y1 - move.y0;
      laserMotionSeconds += Math.hypot(dx, dy) / Math.max(1, move.speed) * 60;
    } else {
      laserMoving = false;
    }
  }
  if (laserMotionSeconds > Math.max(0, Number(options.maxLaserSeconds) || 0) && options.maxLaserSeconds != null) {
    warnings.push('Включение лазера может превысить установленный таймаут');
  }
  const power = Math.max(0, ...(plan.moves.filter((move) => move.on).map((move) => move.power || 0)));
  if (power <= 0) warnings.push('Не задана или нулевая мощность лазера');
  if (doc.settings?.laserMode === 'M3') warnings.push('M3 постоянная мощность требует дополнительной проверки переездов');
  return { safe: warnings.length === 0, warnings, laserMotionSeconds };
}

export function calculateJobCost(plan, options = {}) {
  const materialCost = Math.max(0, Number(options.materialCost) || 0);
  const powerCostPerHour = Math.max(0, Number(options.powerCostPerHour) || 0);
  const machineCostPerHour = Math.max(0, Number(options.machineCostPerHour) || 0);
  const hours = Math.max(0, Number(plan?.stats?.seconds) || 0) / 3600;
  return {
    material: materialCost,
    power: powerCostPerHour * hours,
    machine: machineCostPerHour * hours,
    total: materialCost + powerCostPerHour * hours + machineCostPerHour * hours,
  };
}
