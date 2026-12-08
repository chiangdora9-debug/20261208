const SERVER_URL = 'https://cfchen58.synology.me:3443';

let renderer;
let camera;

let viewSize = 42;
let targetViewSize = 42;
let pitchAngle = 35;
let targetPitchAngle = 35;
let yawAngle = Math.PI / 4;
let targetYawAngle = Math.PI / 4;

let prevMouseX = 0;
let prevMouseY = 0;
let downMouseX = 0;
let downMouseY = 0;
let isDraggingCamera = false;
let hasMouseMoved = false;
let lastTime = 0;

let isMPConnected = false;
let lastSentMoveTime = 0;
let lastStampedCount = 0;

// 存放其他線上玩家在 3D 場景中的物件（key 為玩家 id）
const remotePlayerMeshes = new Map();

const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();

function isCustomizerOpen() {
  const overlay = document.getElementById('customizer-overlay');
  return overlay && !overlay.classList.contains('hidden');
}

function enterPlatformOverlay() {
  const overlay = document.getElementById('customizer-overlay');
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.style.display = 'none';
  }
}

function openCustomizerOverlay() {
  const overlay = document.getElementById('customizer-overlay');
  if (overlay) {
    overlay.classList.remove('hidden');
    overlay.style.display = 'flex';
  }
}

function getCurrentNickname() {
  const raw = document.getElementById('input-nickname')?.value || '淡水探險家';
  return Array.from(raw.trim()).slice(0, 12).join('') || '淡水探險家';
}

function getCurrentAppearance() {
  return {
    nickname: getCurrentNickname(),
    shirtColor: document.getElementById('input-shirt')?.value || '#3b82f6',
    hairColor: document.getElementById('input-hair')?.value || '#3f2305',
    hasHat: Boolean(document.getElementById('input-hat')?.checked),
    hasBackpack: Boolean(document.getElementById('input-backpack')?.checked),
    hasPet: Boolean(document.getElementById('input-pet')?.checked)
  };
}

function appendChatMessage(sender, text) {
  const logEl = document.getElementById('mp-chat-log');
  if (!logEl) return;
  const div = document.createElement('div');
  div.className = 'mp-chat-msg';
  div.textContent = `${sender}：${text}`;
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function getStampedCount() {
  if (!Array.isArray(stampPoints)) return 0;
  return stampPoints.filter((s) => s.stamped).length;
}

function syncProgressToMP(force = false) {
  const count = getStampedCount();
  const total = Array.isArray(stampPoints) ? stampPoints.length : 5;
  const progText = document.getElementById('mp-progress-text');
  if (progText) {
    progText.textContent = `集章進度：${count} / ${total}`;
  }

  if (!force && count === lastStampedCount) return;
  lastStampedCount = count;

  if (typeof MP !== 'undefined' && typeof MP.progress === 'function') {
    MP.progress({
      nickname: getCurrentNickname(),
      stampedCount: count,
      totalStamps: total,
      completed: count === total
    });
  }
  if (typeof MP !== 'undefined' && typeof MP.send === 'function') {
    MP.send('stamp_progress', {
      nickname: getCurrentNickname(),
      stampedCount: count,
      totalStamps: total
    });
  }
}

function syncMoveToMP(force = false) {
  if (!player || typeof MP === 'undefined' || typeof MP.move !== 'function') return;
  const now = performance.now();
  if (!force && now - lastSentMoveTime < 100) return;
  lastSentMoveTime = now;

  MP.move({
    x: Number(player.mesh.position.x.toFixed(2)),
    z: Number(player.mesh.position.z.toFixed(2)),
    facing: Number(player.mesh.rotation.y.toFixed(3)),
    appearance: getCurrentAppearance()
  });
}

function renderRemotePlayers(playersData) {
  if (!scene) return;
  const list = Array.isArray(playersData)
    ? playersData
    : playersData && typeof playersData === 'object'
      ? Object.entries(playersData).map(([id, val]) => ({ id, ...(val || {}) }))
      : [];

  const myId = typeof MP !== 'undefined' && MP.id ? MP.id : null;
  const activeIds = new Set();

  for (const p of list) {
    if (!p) continue;
    const pid = p.id || p.socketId || p.userId;
    if (!pid || (myId && pid === myId)) continue;

    const px = Number(p.x);
    const pz = Number(p.z);
    if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;

    activeIds.add(pid);

    const appCfg = p.appearance || {};
    const nick = appCfg.nickname || p.nickname || '同學';
    const shirt = appCfg.shirtColor || p.shirtColor || 0x10b981;
    const hair = appCfg.hairColor || p.hairColor || 0x1e293b;
    const hat = appCfg.hasHat !== undefined ? Boolean(appCfg.hasHat) : true;
    const pack = appCfg.hasBackpack !== undefined ? Boolean(appCfg.hasBackpack) : true;

    const sig = `${nick}|${shirt}|${hair}|${hat}|${pack}`;
    let entry = remotePlayerMeshes.get(pid);

    if (!entry || entry.sig !== sig) {
      if (entry) {
        scene.remove(entry.mesh);
      }
      const mesh = createCharacterMesh({
        shirtColor: shirt,
        hairColor: hair,
        hasHat: hat,
        hasBackpack: pack,
        hasPet: false,
        isCyclist: false
      });
      const tag = createNameTagSprite(nick);
      mesh.add(tag);
      mesh.position.set(px, 2, pz);
      mesh.rotation.y = Number.isFinite(Number(p.facing)) ? Number(p.facing) : 0;
      scene.add(mesh);

      entry = {
        mesh,
        sig,
        targetX: px,
        targetZ: pz,
        targetFacing: Number.isFinite(Number(p.facing)) ? Number(p.facing) : 0
      };
      remotePlayerMeshes.set(pid, entry);
    } else {
      entry.targetX = px;
      entry.targetZ = pz;
      if (Number.isFinite(Number(p.facing))) {
        entry.targetFacing = Number(p.facing);
      }
    }
  }

  for (const [pid, entry] of remotePlayerMeshes.entries()) {
    if (!activeIds.has(pid)) {
      scene.remove(entry.mesh);
      remotePlayerMeshes.delete(pid);
    }
  }
}

function updateRemotePlayers(dt) {
  for (const entry of remotePlayerMeshes.values()) {
    entry.mesh.position.x = THREE.MathUtils.lerp(entry.mesh.position.x, entry.targetX, Math.min(1, dt * 10));
    entry.mesh.position.y = 2;
    entry.mesh.position.z = THREE.MathUtils.lerp(entry.mesh.position.z, entry.targetZ, Math.min(1, dt * 10));
    entry.mesh.rotation.y = lerpAngle(entry.mesh.rotation.y, entry.targetFacing, dt * 10);
  }
}

function initMultiplayer() {
  const statusEl = document.getElementById('mp-conn-status');
  if (typeof MP === 'undefined' || typeof MP.connect !== 'function') {
    if (statusEl) statusEl.textContent = '未載入 mp.js';
    return;
  }

  const appearance = getCurrentAppearance();
  MP.connect(SERVER_URL, {
    nickname: appearance.nickname,
    appearance
  });
  isMPConnected = true;
  if (statusEl) {
    statusEl.textContent = `已連線至 ${SERVER_URL}`;
  }

  if (typeof MP.on === 'function') {
    MP.on('players', (playersData) => {
      renderRemotePlayers(playersData);
    });
  }

  if (typeof MP.onMessage === 'function') {
    MP.onMessage((msg) => {
      if (!msg) return;
      if (msg.type === 'chat' || msg.message || msg.text) {
        const sender = msg.nickname || msg.from || msg.sender || '玩家';
        const content = msg.message || msg.text || '';
        if (content) appendChatMessage(sender, content);
      } else if (msg.type === 'stamp_progress' && msg.data) {
        appendChatMessage(msg.data.nickname || '玩家', `集章進度 ${msg.data.stampedCount}/${msg.data.totalStamps}`);
      }
    });
  }

  syncMoveToMP(true);
  syncProgressToMP(true);
}

function applyPlayerCustomization() {
  const appearance = getCurrentAppearance();
  setupPlayerCharacter(appearance);
  if (isMPConnected) {
    syncMoveToMP(true);
  }
}

function bindUIEvents() {
  const confirmBtn = document.getElementById('btn-confirm-player');
  if (confirmBtn && !confirmBtn.dataset.bound) {
    confirmBtn.dataset.bound = '1';
    confirmBtn.addEventListener('click', () => {
      try {
        applyPlayerCustomization();
      } catch (e) {
        console.error(e);
      }
      enterPlatformOverlay();
    });
  }

  const openBtn = document.getElementById('btn-open-customizer');
  if (openBtn && !openBtn.dataset.bound) {
    openBtn.dataset.bound = '1';
    openBtn.addEventListener('click', () => {
      openCustomizerOverlay();
    });
  }

  const syncProgBtn = document.getElementById('btn-sync-progress');
  if (syncProgBtn && !syncProgBtn.dataset.bound) {
    syncProgBtn.dataset.bound = '1';
    syncProgBtn.addEventListener('click', () => {
      syncProgressToMP(true);
    });
  }

  const sendChatBtn = document.getElementById('btn-send-chat');
  const chatInput = document.getElementById('input-mp-chat');
  if (sendChatBtn && chatInput && !sendChatBtn.dataset.bound) {
    sendChatBtn.dataset.bound = '1';
    const sendAction = () => {
      const text = chatInput.value.trim();
      if (!text) return;
      const nick = getCurrentNickname();
      if (typeof MP !== 'undefined' && typeof MP.chat === 'function') {
        MP.chat(text);
      }
      if (typeof MP !== 'undefined' && typeof MP.send === 'function') {
        MP.send('chat', { nickname: nick, text });
      }
      appendChatMessage(nick, text);
      chatInput.value = '';
    };
    sendChatBtn.addEventListener('click', sendAction);
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendAction();
    });
  }
}

document.addEventListener('DOMContentLoaded', bindUIEvents);

function setup() {
  bindUIEvents();

  const p5Canvas = createCanvas(windowWidth, windowHeight);
  p5Canvas.style('display', 'none');

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(windowWidth, windowHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.appendChild(renderer.domElement);

  camera = new THREE.PerspectiveCamera(45, windowWidth / windowHeight, 0.1, 500);

  initScene();
  applyPlayerCustomization();
  updateCameraPosition();
  initMultiplayer();

  lastTime = millis();
}

function updateCameraPosition() {
  const lookTarget = new THREE.Vector3(4, 2, 4);
  const pitchRad = radians(pitchAngle);
  const horizDist = Math.cos(pitchRad) * viewSize;
  const vertDist = Math.sin(pitchRad) * viewSize;
  const offsetX = Math.cos(yawAngle) * horizDist;
  const offsetZ = Math.sin(yawAngle) * horizDist;

  camera.position.set(
    lookTarget.x + offsetX,
    lookTarget.y + vertDist,
    lookTarget.z + offsetZ
  );
  camera.lookAt(lookTarget);
}

function draw() {
  const now = millis();
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  viewSize = lerp(viewSize, targetViewSize, 0.12);
  pitchAngle = lerp(pitchAngle, targetPitchAngle, 0.14);
  yawAngle = lerp(yawAngle, targetYawAngle, 0.14);

  updateCameraPosition();
  updateScene(dt);
  updatePlayer(dt);
  updateRemotePlayers(dt);

  syncProgressToMP(false);

  if (player && player.pathQueue && player.pathQueue.length > 0) {
    syncMoveToMP(false);
  }

  renderer.render(scene, camera);
}

function mouseMoved() {
  if (isCustomizerOpen()) return;
  if (!hasMouseMoved) {
    prevMouseX = mouseX;
    prevMouseY = mouseY;
    hasMouseMoved = true;
    return;
  }
  const dy = mouseY - prevMouseY;
  targetPitchAngle = constrain(targetPitchAngle - dy * 0.15, 15, 50);
  prevMouseX = mouseX;
  prevMouseY = mouseY;
}

function mousePressed(event) {
  if (isCustomizerOpen() || (event && event.target !== renderer.domElement)) return;

  prevMouseX = mouseX;
  prevMouseY = mouseY;
  downMouseX = mouseX;
  downMouseY = mouseY;
  isDraggingCamera = false;
  hasMouseMoved = true;
}

function mouseDragged(event) {
  if (isCustomizerOpen() || (event && event.target !== renderer.domElement)) return;

  if (dist(downMouseX, downMouseY, mouseX, mouseY) > 5) {
    isDraggingCamera = true;
  }

  if (mouseButton === LEFT && isDraggingCamera) {
    const dx = mouseX - prevMouseX;
    targetYawAngle -= dx * 0.008;
    const dy = mouseY - prevMouseY;
    targetPitchAngle = constrain(targetPitchAngle - dy * 0.15, 15, 50);
  }

  prevMouseX = mouseX;
  prevMouseY = mouseY;
}

function mouseReleased(event) {
  if (isCustomizerOpen() || (event && event.target !== renderer.domElement)) return;

  if (mouseButton === LEFT && !isDraggingCamera) {
    pointerNDC.x = (mouseX / windowWidth) * 2 - 1;
    pointerNDC.y = -(mouseY / windowHeight) * 2 + 1;

    raycaster.setFromCamera(pointerNDC, camera);

    const stampHits = raycaster.intersectObjects(stampClickableMeshes, false);
    if (stampHits.length > 0 && stampHits[0].object.userData.stampData) {
      const sData = stampHits[0].object.userData.stampData;
      setPlayerDestination(new THREE.Vector3(sData.x, 2, sData.z));
      syncMoveToMP(true);
      isDraggingCamera = false;
      return;
    }

    const walkHits = raycaster.intersectObjects(walkableMeshes, false);
    if (walkHits.length > 0) {
      setPlayerDestination(walkHits[0].point);
      syncMoveToMP(true);
    }
  }
  isDraggingCamera = false;
}

function mouseWheel(event) {
  if (isCustomizerOpen()) return;
  targetViewSize = constrain(targetViewSize + event.delta * 0.03, 18, 95);
  return false;
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  camera.aspect = windowWidth / windowHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(windowWidth, windowHeight);
}