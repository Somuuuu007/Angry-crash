const state = {
  phase: "betting",
  balance: 1000,
  bet: 0,
  multiplier: 1,
  animationFrame: null,
  lastTimestamp: 0,
  pigNodes: [],
  endedByCrash: false,
  projectiles: [],       // active projectile objects { el, x, y, vx, vy }
  nextShotTime: 0,       // multiplier value when next pig fires
  crashMultiplier: 0,    // pre-determined crash point (0 = not set yet)
  crashFired: false,     // whether the guaranteed kill shot has been fired
  roundNumber: 0,
  roundBet: 0,          // bet amount saved at round start for history
  trailDots: [],        // DOM elements for the flight path trail
  lastTrailX: -999,     // last X position where a dot was placed
  lastTrailY: -999,
  nextDecoyTime: 0,     // multiplier value when next decoy shot fires
};

const ui = {
  stage: document.getElementById("stage"),
  world: document.getElementById("world"),
  phaseLabel: document.getElementById("phaseLabel"),
  balance: document.getElementById("balance"),
  currentBet: document.getElementById("currentBet"),
  multiplier: document.getElementById("multiplier"),
  potentialWin: document.getElementById("potentialWin"),
  multiplierFloat: document.getElementById("multiplierFloat"),
  statusText: document.getElementById("statusText"),
  bird: document.getElementById("bird"),
  betInput: document.getElementById("betInput"),
  placeBetBtn: document.getElementById("placeBetBtn"),
  cashOutBtn: document.getElementById("cashOutBtn"),
  historyBody: document.getElementById("historyBody"),
  historyEmpty: document.getElementById("historyEmpty"),
};

const FIELD = {
  birdStartX: 55,
  birdStartY: 170,
  flightCeil: 120,
};

function money(v) {
  return Number(v).toFixed(2);
}

function updateHud() {
  ui.balance.textContent = money(state.balance);
  ui.currentBet.textContent = money(state.bet);
  ui.multiplier.textContent = `${state.multiplier.toFixed(2)}x`;
  ui.potentialWin.textContent = money(state.bet * state.multiplier);
}

function setPhase(phase) {
  state.phase = phase;
  ui.phaseLabel.textContent = `${phase[0].toUpperCase()}${phase.slice(1)} Phase`;
}

function setStatus(text) {
  ui.statusText.textContent = text;
}

function clearPigs() {
  state.pigNodes.forEach((p) => p.remove());
  state.pigNodes = [];
}

function spawnPigs() {
  clearPigs();

  const stageH = ui.stage.clientHeight;
  const stageW = ui.stage.clientWidth;
  const grassTop = stageH * 0.68;

  // Spread pigs across a wide world-space area (well beyond the visible screen)
  // They sit in world coordinates — the camera scroll will reveal them over time
  const positions = [
    // Near group (visible early)
    { x: stageW * 0.55, y: grassTop - 20 },
    { x: stageW * 0.75, y: grassTop - 90 },
    { x: stageW * 0.90, y: grassTop - 18 },
    // Mid group
    { x: stageW * 1.2,  y: grassTop - 95 },
    { x: stageW * 1.45, y: grassTop - 22 },
    { x: stageW * 1.65, y: grassTop - 85 },
    // Far group
    { x: stageW * 2.0,  y: grassTop - 20 },
    { x: stageW * 2.3,  y: grassTop - 100 },
    { x: stageW * 2.55, y: grassTop - 18 },
  ];

  for (let i = 0; i < positions.length; i += 1) {
    const pig = document.createElement("div");
    pig.className = "pig";
    pig.dataset.hit = "0";

    pig.style.left = `${positions[i].x}px`;
    pig.style.top = `${positions[i].y}px`;

    const eyeL = document.createElement("div");
    eyeL.className = "eye left";
    const eyeR = document.createElement("div");
    eyeR.className = "eye right";
    const snout = document.createElement("div");
    snout.className = "snout";

    pig.append(eyeL, eyeR, snout);
    ui.world.appendChild(pig);
    state.pigNodes.push(pig);
  }
}

function birdPosition(multiplier) {
  const stageW = ui.stage.clientWidth;
  const centerX = stageW * 0.45; // bird locks to this screen position

  // Bird's world-space X increases continuously (speed grows with multiplier)
  const worldX = FIELD.birdStartX + (multiplier - 1) * 350;

  // Camera offset: once worldX exceeds centerX, camera follows so bird stays centered
  const cameraOffset = Math.max(0, worldX - centerX);

  // Screen X is worldX minus camera offset (clamped to centerX once scrolling)
  const screenX = worldX - cameraOffset;

  // Gentle wave + rise for Y — bird rises to a comfortable mid-height cruise
  const flyInProgress = Math.min(1, (multiplier - 1) / 2.5);
  const wave = Math.sin(multiplier * 0.8) * 12;
  const rise = Math.min(FIELD.flightCeil, flyInProgress * FIELD.flightCeil);
  const y = FIELD.birdStartY + rise + wave;

  return { screenX, y, cameraOffset };
}

function placeBird(screenX, y) {
  ui.bird.style.left = `${screenX}px`;
  ui.bird.style.bottom = `${y}px`;
  ui.multiplierFloat.style.left = `${screenX - 6}px`;
  ui.multiplierFloat.style.bottom = `${y + 66}px`;
}

/* ── Trail system ── */

function clearTrail() {
  state.trailDots.forEach((d) => d.remove());
  state.trailDots = [];
  state.lastTrailX = -999;
  state.lastTrailY = -999;
}

function addTrailDot(screenX, bottomY) {
  const stageH = ui.stage.clientHeight;
  const birdH = ui.bird.offsetHeight;
  // Convert bottom-based Y to top-based, offset to bird's center
  const topY = stageH - (bottomY + birdH / 2);

  const birdW = ui.bird.offsetWidth;
  const dot = document.createElement("div");
  dot.className = "trail-dot";
  dot.style.left = `${screenX + birdW / 2}px`;
  dot.style.top = `${topY}px`;
  ui.stage.appendChild(dot);
  state.trailDots.push(dot);
}

/* ── Projectile system ── */

function clearProjectiles() {
  state.projectiles.forEach((p) => p.el.remove());
  state.projectiles = [];
}

// Internal helper: create and launch a projectile from a pig toward a target point
// offsetX/offsetY shift the aim so decoy shots intentionally miss
function _firePigProjectile(pig, targetX, targetY, stageRect, decoy, offsetX, offsetY) {
  const pigRect = pig.getBoundingClientRect();
  const startX = pigRect.left + pigRect.width / 2 - stageRect.left;
  const startY = pigRect.top + pigRect.height / 2 - stageRect.top;

  const dx = (targetX + offsetX) - startX;
  const dy = (targetY + offsetY) - startY;
  const dist = Math.hypot(dx, dy);
  const speed = 1100; // pixels per second
  const vx = (dx / dist) * speed;
  const vy = (dy / dist) * speed;

  // Flash the pig
  pig.classList.remove("pig-fire");
  void pig.offsetWidth;
  pig.classList.add("pig-fire");

  const el = document.createElement("div");
  el.className = "projectile";
  el.style.left = `${startX - 6}px`;
  el.style.top = `${startY - 6}px`;
  ui.stage.appendChild(el);

  state.projectiles.push({ el, x: startX, y: startY, vx, vy, decoy });
}

// Pick a random visible pig and fire a real (kill) projectile aimed at the bird
function pigShoot() {
  const birdRect = ui.bird.getBoundingClientRect();
  const birdCx = birdRect.left + birdRect.width / 2;
  const birdCy = birdRect.top + birdRect.height / 2;
  const stageRect = ui.stage.getBoundingClientRect();

  const visible = state.pigNodes.filter((pig) => {
    const r = pig.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    return cx > stageRect.left - 30 && cx < stageRect.right + 30;
  });

  if (visible.length === 0) return;

  const pig = visible[Math.floor(Math.random() * visible.length)];
  const targetX = birdCx - stageRect.left;
  const targetY = birdCy - stageRect.top;

  _firePigProjectile(pig, targetX, targetY, stageRect, false, 0, 0);
}

// Fire 1-2 decoy projectiles that fly close to the bird but are deliberately off-target
function pigShootDecoy() {
  const birdRect = ui.bird.getBoundingClientRect();
  const birdCx = birdRect.left + birdRect.width / 2;
  const birdCy = birdRect.top + birdRect.height / 2;
  const stageRect = ui.stage.getBoundingClientRect();

  const visible = state.pigNodes.filter((pig) => {
    const r = pig.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    return cx > stageRect.left - 30 && cx < stageRect.right + 30;
  });

  if (visible.length === 0) return;

  const count = Math.random() < 0.5 ? 1 : 2;
  for (let i = 0; i < count; i++) {
    const pig = visible[Math.floor(Math.random() * visible.length)];
    const targetX = birdCx - stageRect.left;
    const targetY = birdCy - stageRect.top;
    // Offset aim: miss above/below/around the bird by 45–90px
    const missDir = Math.random() < 0.5 ? 1 : -1;
    const offsetX = missDir * (45 + Math.random() * 45);
    const offsetY = (Math.random() < 0.5 ? 1 : -1) * (40 + Math.random() * 40);
    _firePigProjectile(pig, targetX, targetY, stageRect, true, offsetX, offsetY);
  }
}

// Move all projectiles, check collision with bird, remove off-screen ones
function updateProjectiles(dt) {
  const birdRect = ui.bird.getBoundingClientRect();
  const birdCx = birdRect.left + birdRect.width / 2;
  const birdCy = birdRect.top + birdRect.height / 2;
  const stageRect = ui.stage.getBoundingClientRect();
  const hitRadius = 28; // collision distance

  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.el.style.left = `${p.x - 6}px`;
    p.el.style.top = `${p.y - 6}px`;

    // Collision check (stage-local coords vs bird screen coords converted)
    const projScreenX = stageRect.left + p.x;
    const projScreenY = stageRect.top + p.y;
    const distance = Math.hypot(projScreenX - birdCx, projScreenY - birdCy);

    if (!p.decoy && distance < hitRadius) {
      // HIT — crash the round (decoys never trigger this)
      return true;
    }

    // Remove if off screen
    if (p.x < -50 || p.x > stageRect.width + 50 || p.y < -50 || p.y > stageRect.height + 50) {
      p.el.remove();
      state.projectiles.splice(i, 1);
    }
  }

  return false;
}

function addHistoryRow(round, bet, crashAt, crashed, payout) {
  ui.historyEmpty.style.display = "none";
  const tr = document.createElement("tr");
  const resultText = crashed ? `-${money(bet)}` : `+${money(payout)}`;
  const resultClass = crashed ? "result-loss" : "result-win";
  tr.innerHTML =
    `<td>${round}</td>` +
    `<td>${money(bet)}</td>` +
    `<td>${crashAt.toFixed(2)}x</td>` +
    `<td class="${resultClass}">${resultText}</td>`;
  // Append at bottom so latest round is last
  ui.historyBody.appendChild(tr);
  // Auto-scroll to show the newest row
  ui.historyBody.closest(".history-table-wrap").scrollTop = 9999;
}

function finishRound(crashed) {
  cancelAnimationFrame(state.animationFrame);
  state.animationFrame = null;
  clearProjectiles();
  setPhase("payout");
  state.endedByCrash = crashed;

  ui.cashOutBtn.disabled = true;
  ui.placeBetBtn.disabled = true;

  let payout = 0;
  if (crashed) {
    setStatus(`Crashed at ${state.multiplier.toFixed(2)}x. Better luck next round.`);
  } else {
    payout = state.roundBet * state.multiplier;
    state.balance += payout;
    setStatus(`Cashed out at ${state.multiplier.toFixed(2)}x. You won ${money(payout)}.`);
  }

  addHistoryRow(state.roundNumber, state.roundBet, state.multiplier, crashed, payout);
  state.bet = 0;

  updateHud();

  // Auto-reset to betting phase after a short delay
  setTimeout(startBet, 1500);
}

function animateRun(ts) {
  if (!state.lastTimestamp) state.lastTimestamp = ts;
  const dt = (ts - state.lastTimestamp) / 1000;
  state.lastTimestamp = ts;

  state.multiplier += dt * (0.3 + state.multiplier * 0.06);

  const pos = birdPosition(state.multiplier);
  placeBird(pos.screenX, pos.y);
  ui.multiplierFloat.style.opacity = "1";
  ui.multiplierFloat.textContent = `${state.multiplier.toFixed(2)}x`;

  // Scroll the entire world (slingshot + pigs) to create camera movement
  ui.world.style.transform = `translateX(${-pos.cameraOffset}px)`;

  // Drop a trail dot every 12px of screen movement, but only after bird has left the slingshot
  const distFromLast = Math.hypot(pos.screenX - state.lastTrailX, pos.y - state.lastTrailY);
  if (state.multiplier > 1.05 && distFromLast >= 12) {
    addTrailDot(pos.screenX, pos.y);
    state.lastTrailX = pos.screenX;
    state.lastTrailY = pos.y;
  }

  // Pig shooting — fire at scheduled intervals, increasing frequency over time
  if (state.multiplier >= state.nextShotTime) {
    pigShoot();
    // Schedule next shot: random delay that gets shorter as multiplier rises
    const baseDelay = Math.max(0.2, 1.2 - state.multiplier * 0.08);
    state.nextShotTime = state.multiplier + baseDelay * (0.5 + Math.random());
  }

  // Decoy shots — fired more frequently, fly near the bird but always miss
  if (state.multiplier >= state.nextDecoyTime) {
    pigShootDecoy();
    const decoyDelay = Math.max(0.15, 0.8 - state.multiplier * 0.05);
    state.nextDecoyTime = state.multiplier + decoyDelay * (0.4 + Math.random());
  }

  // The crash shot: when multiplier passes the pre-determined crash point,
  // fire one guaranteed kill shot that will connect
  if (state.crashMultiplier > 0 && state.multiplier >= state.crashMultiplier && !state.crashFired) {
    state.crashFired = true;
    pigShoot(); // this one is aimed right at the bird
  }

  // Move projectiles and check for collision
  if (updateProjectiles(dt)) {
    finishRound(true);
    return;
  }

  updateHud();
  state.animationFrame = requestAnimationFrame(animateRun);
}

function startRun() {
  setPhase("running");
  state.multiplier = 1;
  state.lastTimestamp = 0;
  ui.placeBetBtn.disabled = true;
  ui.cashOutBtn.disabled = false;
  ui.multiplierFloat.style.opacity = "0.95";

  // Generate a random crash point using a house-edge formula
  // Most crashes happen between 1.2x and 10x, occasionally higher
  const r = Math.random();
  state.crashMultiplier = Math.max(1.2, 1 / (1 - r) * 0.97);
  state.crashFired = false;

  // First pig shot after a short warmup
  state.nextShotTime = 1.5 + Math.random() * 0.8;
  // Decoy shots start a little earlier to build tension
  state.nextDecoyTime = 1.2 + Math.random() * 0.5;

  clearProjectiles();
  setStatus("Bird launched! Cash out before it crashes.");
  spawnPigs();

  state.animationFrame = requestAnimationFrame(animateRun);
}

function startBet() {
  setPhase("betting");
  state.multiplier = 1;
  ui.placeBetBtn.disabled = false;
  ui.cashOutBtn.disabled = true;
  ui.multiplierFloat.style.opacity = "0";
  ui.world.style.transform = "translateX(0)";
  placeBird(FIELD.birdStartX, FIELD.birdStartY);
  clearPigs();
  clearProjectiles();
  clearTrail();
  setStatus("Place your bet to start the round.");
  updateHud();
}

ui.placeBetBtn.addEventListener("click", () => {
  if (state.phase !== "betting") return;

  const amount = Number(ui.betInput.value);
  if (!Number.isFinite(amount) || amount < 1) {
    setStatus("Enter a valid bet amount.");
    return;
  }
  if (amount > state.balance) {
    setStatus("Insufficient balance.");
    return;
  }

  state.bet = amount;
  state.roundBet = amount;
  state.roundNumber += 1;
  state.balance -= amount;
  updateHud();

  setStatus(`Bet ${money(amount)} accepted. Launching round...`);
  setTimeout(startRun, 600);
});

ui.cashOutBtn.addEventListener("click", () => {
  if (state.phase !== "running") return;
  finishRound(false);
});

window.addEventListener("resize", () => {
  if (state.phase !== "running") {
    placeBird(FIELD.birdStartX, FIELD.birdStartY);
    spawnPigs();
    clearPigs();
  }
});

startBet();
