"use strict";

function resolvePlacement(placement, screens, primary) {
  if (placement === "primary") return primary;
  if (placement === "secondary-left") {
    return primary > 0 ? primary - 1 : screens.length > 1 ? 1 : null;
  }
  if (placement === "secondary") {
    return primary + 1 < screens.length ? primary + 1 : primary > 0 ? primary - 1 : null;
  }
  if (typeof placement === "string" && /^monitor:\d+$/.test(placement)) {
    const index = Number(placement.slice("monitor:".length));
    if (index < screens.length) return index;
  }
  return null;
}

function planDockExtension(items, screens, placements = {}) {
  const assignment = new Map();
  if (!screens.length) return assignment;
  const primary = Math.max(0, screens.findIndex(screen => screen.primary));
  const space = screens.map(screen => Math.max(1, screen.width));
  const automatic = [];
  for (const item of items) {
    const target = resolvePlacement(placements[item.id], screens, primary);
    if (target === null) automatic.push(item);
    else {
      assignment.set(item.id, target);
      space[target] = Math.max(1, space[target] - item.width);
    }
  }
  let targets = space.map((_, index) => index);
  if (automatic.length < targets.length) {
    const occupied = new Set(assignment.values());
    targets = targets
      .sort((a, b) => Number(occupied.has(a)) - Number(occupied.has(b)) || Math.abs(a - primary) - Math.abs(b - primary))
      .slice(0, automatic.length).sort((a, b) => a - b);
  }
  let next = 0;
  let widthLeft = automatic.reduce((sum, item) => sum + item.width, 0);
  let spaceLeft = targets.reduce((sum, index) => sum + space[index], 0);
  for (const [position, screen] of targets.entries()) {
    const screensAfter = targets.length - position - 1;
    const available = automatic.length - next;
    const limit = Math.max(1, available - screensAfter);
    const target = widthLeft * space[screen] / spaceLeft;
    let used = 0;
    for (let count = 0; count < limit; count++) {
      const item = automatic[next];
      if (screensAfter && count && Math.abs(target - used - item.width) > Math.abs(target - used)) break;
      assignment.set(item.id, screen);
      used += item.width;
      next++;
    }
    widthLeft -= used;
    spaceLeft -= space[screen];
  }
  return assignment;
}

function planDockRail(items, screens, placements, screenIndex=0) {
  const shared=items.filter(item=>placements?.[item.id]==="both");
  if(shared.length){
    const assigned={...placements};
    const expanded=items.flatMap(item=>assigned[item.id]!=="both"?[item]:screens.map((_,index)=>{
      const id=item.id+"@"+index;
      assigned[id]="monitor:"+index;
      return {...item,id};
    }));
    const rail=planDockRail(expanded,screens,assigned);
    for(const item of shared){
      const local=rail.positions.get(item.id+"@"+screenIndex);
      screens.forEach((_,index)=>rail.positions.delete(item.id+"@"+index));
      if(local)rail.positions.set(item.id,local);
    }
    return rail;
  }
  const destinations = planDockExtension(items, screens, placements);
  const origins = [];
  let viewportWidth = 0;
  for (const screen of screens) {
    origins.push(viewportWidth);
    viewportWidth += screen.width;
  }
  const positions = new Map();
  let end = 0;
  for (const [index, origin] of origins.entries()) {
    end = Math.max(end, origin);
    for (const item of items) {
      if (destinations.get(item.id) !== index) continue;
      positions.set(item.id, {x: end, width: item.width});
      end += item.width;
    }
  }
  const first = positions.values().next().value?.x ?? 0;
  const last = [...positions.values()].at(-1)?.x ?? 0;
  // Allow an item on a neighboring display to be brought into this display.
  const min = items.length && screens.length > 1 ? Math.min(0, first - origins.at(-1)) : 0;
  const max = items.length && screens.length > 1
    ? Math.max(last - screens[0].width / 2, end - viewportWidth, 0)
    : Math.max(0, end - viewportWidth);
  return {positions, origins, min, max};
}

function scrollAt(move, now, reduceMotion = false) {
  const time = Math.max(0, now - move.startedAt);
  return reduceMotion || time >= 240 ? move.to
    : move.to + (move.from - move.to) * Math.exp(-time / 45);
}

const DDDockDisplay = { planDockExtension, planDockRail, scrollAt };
if (typeof module !== "undefined") module.exports = DDDockDisplay;
else window.DDDockDisplay = DDDockDisplay;
