let scene;
let movers = [];
let walkableMeshes = [];
let walkableZones = [];
let navNodes = [];
let navEdges = {};
let stampPoints = [];
let stampClickableMeshes = [];
let player = null;
let targetMarker = null;

function initScene() {
  walkableMeshes = [];
  walkableZones = [];
  navNodes = [];
  navEdges = {};
  stampPoints = [];
  stampClickableMeshes = [];

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd6effc);
  scene.fog = new THREE.FogExp2(0xd6effc, 0.0075);

  setupLights();
  createWater();
  createPlatformsAndBridges();
  buildNavigationGraph();
  createEnvironmentProps();
  createMovers();
  createStampPoints();
  refreshStampHUD();
}

function setupLights() {
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x8ecae6, 0.65);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfff9ea, 0.9);
  dirLight.position.set(35, 55, 30);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;

  const shadowRange = 45;
  dirLight.shadow.camera.left = -shadowRange;
  dirLight.shadow.camera.right = shadowRange;
  dirLight.shadow.camera.top = shadowRange;
  dirLight.shadow.camera.bottom = -shadowRange;
  dirLight.shadow.camera.near = 1;
  dirLight.shadow.camera.far = 150;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);
}

function createWater() {
  const waterGeo = new THREE.PlaneGeometry(300, 300);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x89cff0,
    roughness: 0.25,
    metalness: 0.1
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0;
  water.receiveShadow = true;
  scene.add(water);
}

function createHazardTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#1e293b';
  const stripeWidth = 32;
  for (let x = -64; x < canvas.width + 64; x += stripeWidth * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + stripeWidth, 0);
    ctx.lineTo(x + stripeWidth - 32, canvas.height);
    ctx.lineTo(x - 32, canvas.height);
    ctx.closePath();
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.repeat.set(6, 1);
  return texture;
}

// 註冊合法行走矩形區域（微調 margin 讓平台與橋樑無縫銜接）
function registerWalkableRect(id, cx, cz, width, depth, margin = 0.25) {
  const halfW = Math.max(0.2, width / 2 - margin);
  const halfD = Math.max(0.2, depth / 2 - margin);
  walkableZones.push({
    id,
    cx,
    cz,
    minX: cx - halfW,
    maxX: cx + halfW,
    minZ: cz - halfD,
    maxZ: cz + halfD
  });
}

function isPointOnWalkableArea(x, z) {
  return walkableZones.some(
    (box) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ
  );
}

function clampToWalkableArea(x, z) {
  if (isPointOnWalkableArea(x, z)) {
    return { x, z };
  }
  let bestX = x;
  let bestZ = z;
  let bestDistSq = Infinity;

  walkableZones.forEach((box) => {
    const cx = Math.max(box.minX, Math.min(box.maxX, x));
    const cz = Math.max(box.minZ, Math.min(box.maxZ, z));
    const dx = x - cx;
    const dz = z - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestX = cx;
      bestZ = cz;
    }
  });

  return { x: bestX, z: bestZ };
}

// 嘗試移動一步，若斜向撞到欄杆或邊緣則沿單軸滑行，絕不下水
function moveWithinWalkableArea(currX, currZ, nextX, nextZ) {
  if (isPointOnWalkableArea(nextX, nextZ)) {
    return { x: nextX, z: nextZ };
  }
  if (isPointOnWalkableArea(nextX, currZ)) {
    return { x: nextX, z: currZ };
  }
  if (isPointOnWalkableArea(currX, nextZ)) {
    return { x: currX, z: nextZ };
  }
  return clampToWalkableArea(nextX, nextZ);
}

// 建立導航節點與橋樑連接關係（確保所有節點都在重疊可走區域內）
function buildNavigationGraph() {
  const nodes = [
    // 平台 1
    { id: 'p1_center', x: -16, z: -10, zone: 'p1' },
    { id: 'p1_bridge1_in', x: -8.6, z: -10, zone: 'p1' },

    // 水平橋 1（x: -8.5 ~ +6.5, z: -10）
    { id: 'b1_left', x: -7.5, z: -10, zone: 'b1' },
    { id: 'b1_mid', x: -1, z: -10, zone: 'b1' },
    { id: 'b1_right', x: 5.5, z: -10, zone: 'b1' },

    // 平台 2（x: 6 ~ 22, z: -18 ~ -2）
    { id: 'p2_bridge1_out', x: 6.6, z: -10, zone: 'p2' },
    { id: 'p2_center', x: 14, z: -10, zone: 'p2' },
    { id: 'p2_bridge2_in', x: 14, z: -2.6, zone: 'p2' },

    // 垂直橋 2（x: 14, z: -2.5 ~ +10.5）
    { id: 'b2_top', x: 14, z: -1.5, zone: 'b2' },
    { id: 'b2_mid', x: 14, z: 4, zone: 'b2' },
    { id: 'b2_bottom', x: 14, z: 9.5, zone: 'b2' },

    // 平台 3（x: 6 ~ 22, z: 10 ~ 26）
    { id: 'p3_bridge2_out', x: 14, z: 10.6, zone: 'p3' },
    { id: 'p3_center', x: 14, z: 18, zone: 'p3' }
  ];

  navNodes = nodes;
  navEdges = {};
  nodes.forEach((n) => {
    navEdges[n.id] = [];
  });

  function linkNodes(aId, bId) {
    const a = navNodes.find((n) => n.id === aId);
    const b = navNodes.find((n) => n.id === bId);
    if (!a || !b) return;
    const cost = Math.hypot(a.x - b.x, a.z - b.z);
    navEdges[aId].push({ to: bId, cost });
    navEdges[bId].push({ to: aId, cost });
  }

  // 平台 1 -> 水平橋 1 -> 平台 2
  linkNodes('p1_center', 'p1_bridge1_in');
  linkNodes('p1_bridge1_in', 'b1_left');
  linkNodes('b1_left', 'b1_mid');
  linkNodes('b1_mid', 'b1_right');
  linkNodes('b1_right', 'p2_bridge1_out');

  // 平台 2 轉彎 -> 垂直橋 2 -> 平台 3
  linkNodes('p2_bridge1_out', 'p2_center');
  linkNodes('p2_center', 'p2_bridge2_in');
  linkNodes('p2_bridge2_in', 'b2_top');
  linkNodes('b2_top', 'b2_mid');
  linkNodes('b2_mid', 'b2_bottom');
  linkNodes('b2_bottom', 'p3_bridge2_out');

  // 平台 3 內部
  linkNodes('p3_bridge2_out', 'p3_center');
}

function findZoneAt(x, z) {
  for (const box of walkableZones) {
    if (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) {
      return box.id;
    }
  }
  return null;
}

function findNearestNodeInZone(x, z, zoneId) {
  let best = null;
  let bestDist = Infinity;
  navNodes.forEach((n) => {
    if (zoneId && n.zone !== zoneId) return;
    const d = Math.hypot(n.x - x, n.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = n;
    }
  });
  return best;
}

function findShortestNodePath(startNodeId, goalNodeId) {
  if (!startNodeId || !goalNodeId) return [];
  if (startNodeId === goalNodeId) return [startNodeId];

  const dist = {};
  const prev = {};
  const visited = new Set();

  navNodes.forEach((n) => {
    dist[n.id] = Infinity;
    prev[n.id] = null;
  });
  dist[startNodeId] = 0;

  while (visited.size < navNodes.length) {
    let curr = null;
    let minD = Infinity;
    for (const n of navNodes) {
      if (!visited.has(n.id) && dist[n.id] < minD) {
        minD = dist[n.id];
        curr = n.id;
      }
    }
    if (!curr || curr === goalNodeId) break;
    visited.add(curr);

    for (const edge of navEdges[curr] || []) {
      if (visited.has(edge.to)) continue;
      const alt = dist[curr] + edge.cost;
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt;
        prev[edge.to] = curr;
      }
    }
  }

  const path = [];
  let trace = goalNodeId;
  while (trace) {
    path.unshift(trace);
    trace = prev[trace];
  }
  return path[0] === startNodeId ? path : [];
}

function computeNavigationQueue(fromX, fromZ, toX, toZ) {
  const safeFrom = clampToWalkableArea(fromX, fromZ);
  const safeTo = clampToWalkableArea(toX, toZ);

  const startZone = findZoneAt(safeFrom.x, safeFrom.z);
  const goalZone = findZoneAt(safeTo.x, safeTo.z);
  const finalVec = new THREE.Vector3(safeTo.x, 2, safeTo.z);

  if (startZone && goalZone && startZone === goalZone) {
    return [finalVec];
  }

  const startNode =
    findNearestNodeInZone(safeFrom.x, safeFrom.z, startZone) ||
    findNearestNodeInZone(safeFrom.x, safeFrom.z, null);
  const goalNode =
    findNearestNodeInZone(safeTo.x, safeTo.z, goalZone) ||
    findNearestNodeInZone(safeTo.x, safeTo.z, null);

  const nodeIds = findShortestNodePath(startNode?.id, goalNode?.id);
  const queue = [];

  nodeIds.forEach((id) => {
    const n = navNodes.find((item) => item.id === id);
    if (n) {
      queue.push(new THREE.Vector3(n.x, 2, n.z));
    }
  });

  queue.push(finalVec);
  return queue;
}

function lerpAngle(current, target, t) {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, t);
}

function createPlatformsAndBridges() {
  const hazardTex = createHazardTexture();

  const sideMat = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6 });
  const topMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.8 });
  const bottomMat = new THREE.MeshStandardMaterial({ color: 0x64748b });

  const platformMaterials = [sideMat, sideMat, topMat, bottomMat, sideMat, sideMat];

  const platforms = [
    { id: 'p1', x: -16, z: -10, w: 16, d: 16 },
    { id: 'p2', x: 14, z: -10, w: 16, d: 16 },
    { id: 'p3', x: 14, z: 18, w: 16, d: 16 }
  ];

  platforms.forEach((p) => {
    const geo = new THREE.BoxGeometry(p.w, 2, p.d);
    const mesh = new THREE.Mesh(geo, platformMaterials);
    mesh.position.set(p.x, 1, p.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    walkableMeshes.push(mesh);
    registerWalkableRect(p.id, p.x, p.z, p.w, p.d, 0.25);
  });

  // 橋樑兩端微微延伸並重疊進平台邊緣，確保上橋無縫隙
  createBridge('b1', -1, -10, 15.6, 4.6, false);
  createBridge('b2', 14, 4, 4.6, 13.6, true);
}

function createBridge(id, cx, cz, width, depth, isVertical) {
  const bridgeGroup = new THREE.Group();
  bridgeGroup.position.set(cx, 2, cz);

  const deckMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 });
  const deckGeo = new THREE.BoxGeometry(width, 0.35, depth);
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.position.y = -0.175;
  deck.castShadow = true;
  deck.receiveShadow = true;
  bridgeGroup.add(deck);
  walkableMeshes.push(deck);
  registerWalkableRect(id, cx, cz, width, depth, 0.35);

  const railMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 });
  const span = isVertical ? depth : width;
  const halfBreadth = (isVertical ? width : depth) / 2 - 0.25;
  const railHeight = 1.1;

  [-halfBreadth, halfBreadth].forEach((offset) => {
    const topRailGeo = isVertical
      ? new THREE.BoxGeometry(0.18, 0.18, span)
      : new THREE.BoxGeometry(span, 0.18, 0.18);
    const topRail = new THREE.Mesh(topRailGeo, railMat);
    topRail.position.set(isVertical ? offset : 0, railHeight, isVertical ? 0 : offset);
    topRail.castShadow = true;
    bridgeGroup.add(topRail);

    const midRail = topRail.clone();
    midRail.position.y = railHeight * 0.5;
    bridgeGroup.add(midRail);

    const postCount = 5;
    for (let i = 0; i < postCount; i++) {
      const t = -span / 2 + 0.3 + (i * (span - 0.6)) / (postCount - 1);
      const postGeo = new THREE.BoxGeometry(0.2, railHeight, 0.2);
      const post = new THREE.Mesh(postGeo, railMat);
      post.position.set(isVertical ? offset : t, railHeight / 2, isVertical ? t : offset);
      post.castShadow = true;
      bridgeGroup.add(post);
    }
  });

  scene.add(bridgeGroup);
}

function createLowPolyTree(x, z, scale = 1, isPurple = false) {
  const treeGroup = new THREE.Group();
  treeGroup.position.set(x, 2, z);
  treeGroup.scale.set(scale, scale, scale);

  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.35, 1.8, 8);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9, flatShading: true });
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.position.y = 0.9;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  treeGroup.add(trunk);

  const palette = isPurple ? [0x9333ea, 0xa855f7, 0xc084fc] : [0x16a34a, 0x22c55e, 0x4ade80];
  const crownSpecs = [
    { r: 1.35, x: 0, y: 2.3, z: 0, color: palette[0] },
    { r: 1.05, x: 0.55, y: 3.1, z: 0.35, color: palette[1] },
    { r: 0.85, x: -0.45, y: 3.6, z: -0.25, color: palette[2] }
  ];

  crownSpecs.forEach((spec) => {
    const crownGeo = new THREE.IcosahedronGeometry(spec.r, 0);
    const crownMat = new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.75, flatShading: true });
    const crown = new THREE.Mesh(crownGeo, crownMat);
    crown.position.set(spec.x, spec.y, spec.z);
    crown.rotation.set(spec.r, spec.x, spec.z);
    crown.castShadow = true;
    crown.receiveShadow = true;
    treeGroup.add(crown);
  });

  scene.add(treeGroup);
}

function createBench(x, z, rotY = 0) {
  const benchGroup = new THREE.Group();
  benchGroup.position.set(x, 2, z);
  benchGroup.rotation.y = rotY;

  const woodMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 });
  const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 });

  const seatGeo = new THREE.BoxGeometry(2.2, 0.15, 0.85);
  const seat = new THREE.Mesh(seatGeo, woodMat);
  seat.position.y = 0.55;
  seat.castShadow = true;
  seat.receiveShadow = true;
  benchGroup.add(seat);

  const backGeo = new THREE.BoxGeometry(2.2, 0.65, 0.14);
  const back = new THREE.Mesh(backGeo, woodMat);
  back.position.set(0, 0.95, -0.36);
  back.rotation.x = -0.18;
  back.castShadow = true;
  back.receiveShadow = true;
  benchGroup.add(back);

  const legGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.55, 6);
  const legPositions = [
    [-0.9, 0.275, 0.3],
    [0.9, 0.275, 0.3],
    [-0.9, 0.275, -0.3],
    [0.9, 0.275, -0.3]
  ];
  legPositions.forEach((pos) => {
    const leg = new THREE.Mesh(legGeo, legMat);
    leg.position.set(pos[0], pos[1], pos[2]);
    leg.castShadow = true;
    benchGroup.add(leg);
  });

  scene.add(benchGroup);
}

function createStreetLamp(x, z) {
  const lampGroup = new THREE.Group();
  lampGroup.position.set(x, 2, z);

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.5 });

  const baseGeo = new THREE.CylinderGeometry(0.28, 0.38, 0.4, 8);
  const base = new THREE.Mesh(baseGeo, poleMat);
  base.position.y = 0.2;
  base.castShadow = true;
  lampGroup.add(base);

  const poleGeo = new THREE.CylinderGeometry(0.1, 0.14, 4.2, 8);
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = 2.2;
  pole.castShadow = true;
  lampGroup.add(pole);

  const armGeo = new THREE.BoxGeometry(0.9, 0.14, 0.14);
  const arm = new THREE.Mesh(armGeo, poleMat);
  arm.position.set(0.35, 4.2, 0);
  arm.castShadow = true;
  lampGroup.add(arm);

  const bulbGeo = new THREE.IcosahedronGeometry(0.32, 0);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfacc15,
    emissiveIntensity: 0.85,
    flatShading: true
  });
  const bulb = new THREE.Mesh(bulbGeo, bulbMat);
  bulb.position.set(0.75, 4.0, 0);
  lampGroup.add(bulb);

  scene.add(lampGroup);
}

function createEnvironmentProps() {
  createLowPolyTree(-21, -15, 1.15, false);
  createLowPolyTree(-19, -13, 0.85, true);
  createLowPolyTree(-21, -5, 1.0, false);
  createBench(-16, -15.5, 0);
  createStreetLamp(-10, -14);

  createLowPolyTree(19, -15, 1.2, true);
  createLowPolyTree(16, -16, 0.9, false);
  createLowPolyTree(20, -11, 0.95, false);
  createBench(11, -15.5, 0);
  createStreetLamp(8, -13.5);
  createStreetLamp(18, -5.5);

  createLowPolyTree(19, 23, 1.25, false);
  createLowPolyTree(9, 22, 1.05, true);
  createLowPolyTree(11, 24, 0.8, false);
  createBench(14, 24, Math.PI);
  createBench(8.5, 17, Math.PI / 2);
  createStreetLamp(19.5, 13);
}

function createCapsuleGeometry(radius, length, capSegments = 8, radialSegments = 10) {
  if (typeof THREE.CapsuleGeometry === 'function') {
    return new THREE.CapsuleGeometry(radius, length, capSegments, radialSegments);
  }
  const cylGeo = new THREE.CylinderGeometry(radius, radius, length, radialSegments, 1);
  const topCapGeo = new THREE.SphereGeometry(radius, radialSegments, capSegments, 0, Math.PI * 2, 0, Math.PI / 2);
  topCapGeo.translate(0, length / 2, 0);
  const botCapGeo = new THREE.SphereGeometry(radius, radialSegments, capSegments, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  botCapGeo.translate(0, -length / 2, 0);
  return { _isFallbackCapsule: true, cylGeo, topCapGeo, botCapGeo };
}

function createCapsuleMesh(radius, length, material, castShadow = true, receiveShadow = false) {
  const geo = createCapsuleGeometry(radius, length, 8, 10);
  if (!geo._isFallbackCapsule) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }
  const group = new THREE.Group();
  const cyl = new THREE.Mesh(geo.cylGeo, material);
  cyl.castShadow = castShadow;
  cyl.receiveShadow = receiveShadow;
  group.add(cyl);

  const topCap = new THREE.Mesh(geo.topCapGeo, material);
  topCap.castShadow = castShadow;
  group.add(topCap);

  const botCap = new THREE.Mesh(geo.botCapGeo, material);
  botCap.castShadow = castShadow;
  group.add(botCap);

  return group;
}

function createPetMesh(petColor = 0xf59e0b) {
  const petGroup = new THREE.Group();
  const petMat = new THREE.MeshStandardMaterial({ color: petColor, roughness: 0.65, flatShading: true });

  const body = createCapsuleMesh(0.16, 0.34, petMat, true, true);
  body.rotation.x = Math.PI / 2;
  body.position.set(0, 0.32, 0);
  petGroup.add(body);

  const headGeo = new THREE.SphereGeometry(0.18, 12, 10);
  const head = new THREE.Mesh(headGeo, petMat);
  head.position.set(0, 0.48, 0.24);
  head.castShadow = true;
  petGroup.add(head);

  const petLegs = [];
  const legPivots = [
    [-0.11, 0.24, 0.14],
    [0.11, 0.24, 0.14],
    [-0.11, 0.24, -0.14],
    [0.11, 0.24, -0.14]
  ];
  legPivots.forEach((pos) => {
    const pivot = new THREE.Group();
    pivot.position.set(pos[0], pos[1], pos[2]);
    const legMesh = createCapsuleMesh(0.05, 0.12, petMat, true, false);
    legMesh.position.y = -0.1;
    pivot.add(legMesh);
    petGroup.add(pivot);
    petLegs.push(pivot);
  });

  petGroup.userData = { petLegs };
  return petGroup;
}

function createCharacterMesh(options = {}) {
  const {
    shirtColor = 0x3b82f6,
    hairColor = 0x3f2305,
    hasHat = false,
    hasBackpack = false,
    hasPet = false,
    petColor = 0xf59e0b,
    pantsColor = 0x1e293b,
    skinColor = 0xfde68a,
    isCyclist = false,
    bikeColor = 0xef4444
  } = options;

  const character = new THREE.Group();

  const headRadius = 0.25;
  const headDiameter = headRadius * 2;
  const bodyTotalHeight = headDiameter * 1.5;
  const bodyRadius = 0.19;
  const bodyCylLength = Math.max(0.1, bodyTotalHeight - bodyRadius * 2);

  const legRadius = 0.075;
  const legCylLength = 0.28;
  const legTotalHeight = legCylLength + legRadius * 2;

  const armRadius = 0.065;
  const armCylLength = 0.24;
  const armTotalHeight = armCylLength + armRadius * 2;

  const hipY = isCyclist ? 0.62 : legTotalHeight;
  const bodyCenterY = hipY + bodyTotalHeight * 0.45;
  const shoulderY = hipY + bodyTotalHeight * 0.85;
  const headCenterY = hipY + bodyTotalHeight + headRadius * 0.88;

  const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.65, flatShading: true });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.75, flatShading: true });
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.6, flatShading: true });
  const limbMat = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.7, flatShading: true });

  const headGeo = new THREE.SphereGeometry(headRadius, 14, 12);
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.position.set(0, headCenterY, 0);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  character.add(headMesh);

  const hairTopGeo = new THREE.SphereGeometry(headRadius * 1.04, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const hairTopMesh = new THREE.Mesh(hairTopGeo, hairMat);
  hairTopMesh.position.set(0, headCenterY + 0.01, -0.01);
  hairTopMesh.castShadow = true;
  character.add(hairTopMesh);

  const hairBackGeo = new THREE.SphereGeometry(headRadius * 0.88, 12, 10);
  const hairBackMesh = new THREE.Mesh(hairBackGeo, hairMat);
  hairBackMesh.position.set(0, headCenterY + 0.02, -0.09);
  hairBackMesh.castShadow = true;
  character.add(hairBackMesh);

  if (hasHat) {
    const brimGeo = new THREE.CylinderGeometry(headRadius * 1.35, headRadius * 1.35, 0.05, 14);
    const brimMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5, flatShading: true });
    const brimMesh = new THREE.Mesh(brimGeo, brimMat);
    brimMesh.position.set(0, headCenterY + headRadius * 0.72, 0.02);
    brimMesh.castShadow = true;
    character.add(brimMesh);

    const crownGeo = new THREE.SphereGeometry(headRadius * 0.85, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const crownMesh = new THREE.Mesh(crownGeo, brimMat);
    crownMesh.position.set(0, headCenterY + headRadius * 0.72, 0);
    crownMesh.castShadow = true;
    character.add(crownMesh);
  }

  const bodyMesh = createCapsuleMesh(bodyRadius, bodyCylLength, shirtMat, true, true);
  bodyMesh.position.set(0, bodyCenterY, 0);
  character.add(bodyMesh);

  if (hasBackpack) {
    const packMat = new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.7, flatShading: true });
    const packBody = createCapsuleMesh(0.14, 0.24, packMat, true, true);
    packBody.position.set(0, bodyCenterY + 0.03, -(bodyRadius + 0.09));
    character.add(packBody);

    const pocketGeo = new THREE.BoxGeometry(0.22, 0.14, 0.08);
    const pocketMesh = new THREE.Mesh(pocketGeo, packMat);
    pocketMesh.position.set(0, bodyCenterY - 0.06, -(bodyRadius + 0.21));
    pocketMesh.castShadow = true;
    character.add(pocketMesh);
  }

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.1, hipY, 0);
  const leftLegMesh = createCapsuleMesh(legRadius, legCylLength, limbMat, true, true);
  leftLegMesh.position.y = -legTotalHeight * 0.5;
  leftLegPivot.add(leftLegMesh);
  character.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.1, hipY, 0);
  const rightLegMesh = createCapsuleMesh(legRadius, legCylLength, limbMat, true, true);
  rightLegMesh.position.y = -legTotalHeight * 0.5;
  rightLegPivot.add(rightLegMesh);
  character.add(rightLegPivot);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-(bodyRadius + armRadius * 0.75), shoulderY, 0);
  const leftArmMesh = createCapsuleMesh(armRadius, armCylLength, shirtMat, true, true);
  leftArmMesh.position.y = -armTotalHeight * 0.5;
  if (isCyclist) leftArmPivot.rotation.x = -0.85;
  leftArmPivot.add(leftArmMesh);
  character.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(bodyRadius + armRadius * 0.75, shoulderY, 0);
  const rightArmMesh = createCapsuleMesh(armRadius, armCylLength, shirtMat, true, true);
  rightArmMesh.position.y = -armTotalHeight * 0.5;
  if (isCyclist) rightArmPivot.rotation.x = -0.85;
  rightArmPivot.add(rightArmMesh);
  character.add(rightArmPivot);

  let frontWheel = null;
  let backWheel = null;
  if (isCyclist) {
    bodyMesh.rotation.x = 0.22;
    headMesh.position.z += 0.06;
    hairTopMesh.position.z += 0.06;
    hairBackMesh.position.z += 0.06;

    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.09, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 });

    frontWheel = new THREE.Mesh(wheelGeo, wheelMat);
    frontWheel.position.set(0, 0.34, 0.62);
    frontWheel.castShadow = true;
    character.add(frontWheel);

    backWheel = new THREE.Mesh(wheelGeo, wheelMat);
    backWheel.position.set(0, 0.34, -0.62);
    backWheel.castShadow = true;
    character.add(backWheel);

    const bikeMat = new THREE.MeshStandardMaterial({ color: bikeColor, roughness: 0.45 });
    const frameGeo = new THREE.BoxGeometry(0.08, 0.09, 1.2);
    const frameMesh = new THREE.Mesh(frameGeo, bikeMat);
    frameMesh.position.set(0, 0.52, 0);
    frameMesh.castShadow = true;
    character.add(frameMesh);

    const handleGeo = new THREE.BoxGeometry(0.52, 0.07, 0.07);
    const handleMesh = new THREE.Mesh(handleGeo, bikeMat);
    handleMesh.position.set(0, 0.88, 0.52);
    handleMesh.castShadow = true;
    character.add(handleMesh);
  }

  let petObj = null;
  if (hasPet) {
    const petMesh = createPetMesh(petColor);
    scene.add(petMesh);
    petObj = {
      mesh: petMesh,
      followOffset: new THREE.Vector3(-0.75, 0, -0.65),
      phase: 0
    };
  }

  character.userData = {
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    frontWheel,
    backWheel,
    isCyclist,
    petObj
  };

  return character;
}

function createMovers() {
  movers = [];

  const cyclistA = createCharacterMesh({
    shirtColor: 0x2563eb, hairColor: 0x3b1f0e, hasHat: true, hasBackpack: true,
    hasPet: true, petColor: 0xf59e0b, isCyclist: true, bikeColor: 0xef4444
  });
  scene.add(cyclistA);
  movers.push({
    mesh: cyclistA, speed: 5.0, phase: 0, currentIndex: 0,
    waypoints: [new THREE.Vector3(-18, 2, -10), new THREE.Vector3(14, 2, -10), new THREE.Vector3(14, 2, 20)]
  });

  const cyclistB = createCharacterMesh({
    shirtColor: 0xf97316, hairColor: 0x7f1d1d, hasHat: false, hasBackpack: true,
    hasPet: false, isCyclist: true, bikeColor: 0x10b981
  });
  scene.add(cyclistB);
  movers.push({
    mesh: cyclistB, speed: 4.5, phase: 1.4, currentIndex: 0,
    waypoints: [new THREE.Vector3(15.2, 2, 19), new THREE.Vector3(15.2, 2, -11.2), new THREE.Vector3(-17, 2, -11.2)]
  });

  const walkerA = createCharacterMesh({
    shirtColor: 0xec4899, hairColor: 0x111827, hasHat: true, hasBackpack: false,
    hasPet: true, petColor: 0xf8fafc, isCyclist: false
  });
  scene.add(walkerA);
  movers.push({
    mesh: walkerA, speed: 2.1, phase: 0, currentIndex: 0,
    waypoints: [new THREE.Vector3(-14, 2, -8.8), new THREE.Vector3(11, 2, -8.8)]
  });

  const walkerB = createCharacterMesh({
    shirtColor: 0x8b5cf6, hairColor: 0xeab308, hasHat: false, hasBackpack: true,
    hasPet: false, isCyclist: false
  });
  scene.add(walkerB);
  movers.push({
    mesh: walkerB, speed: 2.3, phase: 2.0, currentIndex: 0,
    waypoints: [new THREE.Vector3(12.8, 2, -7), new THREE.Vector3(12.8, 2, 16)]
  });

  const walkerC = createCharacterMesh({
    shirtColor: 0x14b8a6, hairColor: 0x334155, hasHat: true, hasBackpack: true,
    hasPet: true, petColor: 0xb45309, isCyclist: false
  });
  scene.add(walkerC);
  movers.push({
    mesh: walkerC, speed: 1.9, phase: 1.0, currentIndex: 0,
    waypoints: [new THREE.Vector3(10, 2, 14), new THREE.Vector3(18, 2, 21)]
  });

  movers.forEach((m) => {
    m.mesh.position.copy(m.waypoints[0]);
    if (m.mesh.userData.petObj) {
      m.mesh.userData.petObj.mesh.position.copy(m.mesh.position);
      m.mesh.userData.petObj.mesh.position.add(m.mesh.userData.petObj.followOffset);
    }
  });
}

function updateScene(dt) {
  movers.forEach((m) => {
    const nextIndex = (m.currentIndex + 1) % m.waypoints.length;
    const target = m.waypoints[nextIndex];
    const currentPos = m.mesh.position;

    const dir = new THREE.Vector3().subVectors(target, currentPos);
    const dist = dir.length();

    if (dist < 0.25) {
      if (nextIndex === m.waypoints.length - 1) {
        m.waypoints.reverse();
        m.currentIndex = 0;
      } else {
        m.currentIndex = nextIndex;
      }
      return;
    }

    dir.normalize();
    currentPos.addScaledVector(dir, m.speed * dt);
    const targetAngle = Math.atan2(dir.x, dir.z);
    m.mesh.rotation.y = lerpAngle(m.mesh.rotation.y, targetAngle, dt * 10);
    m.phase += dt * m.speed * 3.8;

    const { leftArmPivot, rightArmPivot, leftLegPivot, rightLegPivot, frontWheel, backWheel, isCyclist, petObj } = m.mesh.userData;

    if (!isCyclist) {
      const swingAngle = Math.sin(m.phase) * 0.65;
      leftLegPivot.rotation.x = swingAngle;
      rightLegPivot.rotation.x = -swingAngle;
      leftArmPivot.rotation.x = -swingAngle * 0.85;
      rightArmPivot.rotation.x = swingAngle * 0.85;
      m.mesh.position.y = 2 + Math.abs(Math.cos(m.phase)) * 0.04;
    } else {
      const pedalSwing = Math.sin(m.phase * 1.4) * 0.45;
      leftLegPivot.rotation.x = pedalSwing;
      rightLegPivot.rotation.x = -pedalSwing;
      frontWheel.rotation.x += m.speed * dt * 2.8;
      backWheel.rotation.x += m.speed * dt * 2.8;
    }

    if (petObj) {
      const rotatedOffset = petObj.followOffset.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), m.mesh.rotation.y);
      const desiredPetPos = currentPos.clone().add(rotatedOffset);
      const clampedPet = clampToWalkableArea(desiredPetPos.x, desiredPetPos.z);
      petObj.mesh.position.x = THREE.MathUtils.lerp(petObj.mesh.position.x, clampedPet.x, Math.min(1, dt * 6));
      petObj.mesh.position.z = THREE.MathUtils.lerp(petObj.mesh.position.z, clampedPet.z, Math.min(1, dt * 6));
      petObj.mesh.position.y = 2;

      const petToTarget = new THREE.Vector3().subVectors(currentPos, petObj.mesh.position);
      if (petToTarget.length() > 0.35) {
        const petAngle = Math.atan2(petToTarget.x, petToTarget.z);
        petObj.mesh.rotation.y = lerpAngle(petObj.mesh.rotation.y, petAngle, dt * 10);
        petObj.phase += dt * m.speed * 5.2;
        const petSwing = Math.sin(petObj.phase) * 0.55;
        petObj.mesh.userData.petLegs.forEach((legPivot, idx) => {
          legPivot.rotation.x = idx % 2 === 0 ? petSwing : -petSwing;
        });
      }
    }
  });
}

function drawStampCapsuleCanvas(pg, code, title, stamped) {
  pg.clear();

  pg.noStroke();
  pg.fill(255, 255, 255, 248);
  pg.rect(10, 14, 380, 68, 34);

  if (stamped) {
    pg.stroke(22, 163, 74);
  } else {
    pg.stroke(249, 115, 22);
  }
  pg.strokeWeight(4);
  pg.noFill();
  pg.rect(10, 14, 380, 68, 34);

  pg.noStroke();
  pg.fill(stamped ? 22 : 249, stamped ? 163 : 115, stamped ? 74 : 22);
  pg.circle(48, 48, 40);

  pg.fill(255);
  pg.textAlign(CENTER, CENTER);
  pg.textSize(20);
  pg.textStyle(BOLD);
  pg.text(code, 48, 49);

  pg.fill(15, 23, 42);
  pg.textAlign(LEFT, CENTER);
  pg.textSize(24);
  pg.textStyle(BOLD);
  pg.text(title + (stamped ? ' ✓' : ''), 78, 49);
}

function createStampLabelSprite(stampData) {
  const pg = createGraphics(400, 96);
  drawStampCapsuleCanvas(pg, stampData.code, stampData.name, false);

  const texture = new THREE.CanvasTexture(pg.elt);
  texture.needsUpdate = true;

  const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.scale.set(3.4, 0.82, 1);
  sprite.position.set(0, 2.35, 0);

  stampData.pg = pg;
  stampData.spriteTexture = texture;
  return sprite;
}

function createStampPoints() {
  stampPoints = [];
  stampClickableMeshes = [];

  const configs = [
    {
      id: 's1', code: '01', name: '觀海長椅', x: -16, z: -12.5, radius: 1.5,
      desc: '位於左後方平台北側，可眺望淡藍水面與跨海橋樑，是休息看海的最佳角落。'
    },
    {
      id: 's2', code: '02', name: '轉角紫樹', x: 16.5, z: -12.5, radius: 1.5,
      desc: '右後方轉角平台聚集了夢幻的紫葉低多邊形樹木與長椅，光影層次豐富。'
    },
    {
      id: 's3', code: '03', name: '跨橋路口', x: 14, z: -3.5, radius: 1.5,
      desc: '連接東西向與南北向黃色欄杆橋樑的交會處，行人與單車族往來頻繁。'
    },
    {
      id: 's4', code: '04', name: '南岸燈塔', x: 17.5, z: 14.5, radius: 1.5,
      desc: '靠近南向橋口與暖黃路燈的巡禮點，傍晚時分燈光與水面波光相映成趣。'
    },
    {
      id: 's5', code: '05', name: '迎風廣場', x: 13.5, z: 21, radius: 1.5,
      desc: '位於最前方的開闊平台，迎著海風俯瞰整座水上平台群，適合替旅程畫下句點。'
    }
  ];

  configs.forEach((cfg) => {
    const safePos = clampToWalkableArea(cfg.x, cfg.z);
    const group = new THREE.Group();
    group.position.set(safePos.x, 2, safePos.z);

    const outerRingGeo = new THREE.RingGeometry(0.75, 1.05, 32);
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xf97316, side: THREE.DoubleSide, transparent: true, opacity: 0.92
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.y = 0.03;
    group.add(outerRing);

    const innerCircleGeo = new THREE.CircleGeometry(0.72, 32);
    innerCircleGeo.rotateX(-Math.PI / 2);
    const innerCircleMat = new THREE.MeshBasicMaterial({
      color: 0xfb923c, side: THREE.DoubleSide, transparent: true, opacity: 0.28
    });
    const innerCircle = new THREE.Mesh(innerCircleGeo, innerCircleMat);
    innerCircle.position.y = 0.025;
    group.add(innerCircle);

    const stampObj = {
      ...cfg,
      x: safePos.x,
      z: safePos.z,
      stamped: false,
      group,
      outerRing,
      innerCircle,
      outerRingMat,
      innerCircleMat,
      labelSprite: null,
      pg: null,
      spriteTexture: null
    };

    const labelSprite = createStampLabelSprite(stampObj);
    stampObj.labelSprite = labelSprite;
    group.add(labelSprite);

    labelSprite.userData = { stampData: stampObj };
    outerRing.userData = { stampData: stampObj };
    innerCircle.userData = { stampData: stampObj };
    stampClickableMeshes.push(labelSprite, outerRing, innerCircle);

    scene.add(group);
    stampPoints.push(stampObj);
  });
}

function refreshStampHUD() {
  const countEl = document.getElementById('stamp-count');
  const listEl = document.getElementById('stamp-checklist');
  const bannerEl = document.getElementById('complete-banner');

  const stampedCount = stampPoints.filter((s) => s.stamped).length;
  if (countEl) countEl.textContent = String(stampedCount);

  if (listEl) {
    listEl.innerHTML = '';
    stampPoints.forEach((s) => {
      const li = document.createElement('li');
      li.className = 'stamp-item' + (s.stamped ? ' stamped' : '');
      li.textContent = `${s.stamped ? '✅' : '⬜'} ${s.code} ${s.name}`;
      listEl.appendChild(li);
    });
  }

  if (bannerEl) {
    if (stampedCount === stampPoints.length && stampPoints.length > 0) {
      bannerEl.classList.remove('hidden');
    } else {
      bannerEl.classList.add('hidden');
    }
  }
}

function showLocationDescription(stampData) {
  const box = document.getElementById('location-info-box');
  const header = document.getElementById('info-header');
  const desc = document.getElementById('info-desc');
  if (!box || !header || !desc) return;

  header.textContent = `📍 ${stampData.code} ${stampData.name}（已蓋章）`;
  desc.textContent = stampData.desc;
  box.classList.remove('hidden');
}

function collectStamp(stampData) {
  if (!stampData.stamped) {
    stampData.stamped = true;
    stampData.outerRingMat.color.setHex(0x16a34a);
    stampData.innerCircleMat.color.setHex(0x22c55e);
    stampData.innerCircleMat.opacity = 0.35;

    drawStampCapsuleCanvas(stampData.pg, stampData.code, stampData.name, true);
    stampData.spriteTexture.needsUpdate = true;

    refreshStampHUD();
  }
  showLocationDescription(stampData);
}

function createNameTagSprite(nickname) {
  const pg = createGraphics(320, 80);
  pg.clear();

  pg.noStroke();
  pg.fill(15, 23, 42, 200);
  pg.rect(10, 14, 300, 52, 26);

  pg.stroke(250, 204, 21);
  pg.strokeWeight(3);
  pg.noFill();
  pg.rect(10, 14, 300, 52, 26);

  pg.noStroke();
  pg.fill(255);
  pg.textAlign(CENTER, CENTER);
  pg.textSize(26);
  pg.textStyle(BOLD);
  pg.text(nickname || '無名玩家', 160, 41);

  const texture = new THREE.CanvasTexture(pg.elt);
  texture.needsUpdate = true;

  const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.scale.set(2.4, 0.6, 1);
  sprite.position.set(0, 2.05, 0);
  return sprite;
}

function setupPlayerCharacter(config) {
  const initialSafe = clampToWalkableArea(-15, -10);
  const spawnPos = player
    ? new THREE.Vector3(
        clampToWalkableArea(player.mesh.position.x, player.mesh.position.z).x,
        2,
        clampToWalkableArea(player.mesh.position.x, player.mesh.position.z).z
      )
    : new THREE.Vector3(initialSafe.x, 2, initialSafe.z);
  const currentRotY = player ? player.mesh.rotation.y : 0;
  const keptQueue = player ? [...player.pathQueue] : [];

  if (player) {
    if (player.mesh.userData.petObj) {
      scene.remove(player.mesh.userData.petObj.mesh);
    }
    scene.remove(player.mesh);
  }

  const playerMesh = createCharacterMesh({
    shirtColor: config.shirtColor,
    hairColor: config.hairColor,
    hasHat: config.hasHat,
    hasBackpack: config.hasBackpack,
    hasPet: config.hasPet,
    petColor: 0xf59e0b,
    isCyclist: false
  });

  const nameSprite = createNameTagSprite(config.nickname);
  playerMesh.add(nameSprite);

  playerMesh.position.copy(spawnPos);
  playerMesh.rotation.y = currentRotY;
  scene.add(playerMesh);

  if (playerMesh.userData.petObj) {
    const petMesh = playerMesh.userData.petObj.mesh;
    const petSafe = clampToWalkableArea(
      spawnPos.x + playerMesh.userData.petObj.followOffset.x,
      spawnPos.z + playerMesh.userData.petObj.followOffset.z
    );
    petMesh.position.set(petSafe.x, 2, petSafe.z);
  }

  player = {
    mesh: playerMesh,
    pathQueue: keptQueue,
    speed: 5.2,
    phase: 0
  };

  if (!targetMarker) {
    const ringGeo = new THREE.RingGeometry(0.25, 0.42, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9
    });
    targetMarker = new THREE.Mesh(ringGeo, ringMat);
    targetMarker.visible = false;
    scene.add(targetMarker);
  }
}

function setPlayerDestination(point) {
  if (!player) return;
  const currentPos = player.mesh.position;
  const queue = computeNavigationQueue(currentPos.x, currentPos.z, point.x, point.z);
  player.pathQueue = queue;

  const finalPoint = queue[queue.length - 1];
  if (targetMarker && finalPoint) {
    targetMarker.position.set(finalPoint.x, 2.03, finalPoint.z);
    targetMarker.visible = true;
    targetMarker.scale.set(1, 1, 1);
  }
}

function updatePlayer(dt) {
  if (!player) return;

  const { leftArmPivot, rightArmPivot, leftLegPivot, rightLegPivot, petObj } = player.mesh.userData;
  const currentPos = player.mesh.position;

  if (player.pathQueue && player.pathQueue.length > 0) {
    const waypoint = player.pathQueue[0];
    const dir = new THREE.Vector3().subVectors(waypoint, currentPos);
    dir.y = 0;
    const dist = dir.length();

    if (targetMarker && targetMarker.visible) {
      const pulse = 1 + Math.sin(millis() * 0.01) * 0.15;
      targetMarker.scale.set(pulse, 1, pulse);
    }

    if (dist > 0.16) {
      dir.normalize();
      const step = Math.min(dist, player.speed * dt);
      const nextX = currentPos.x + dir.x * step;
      const nextZ = currentPos.z + dir.z * step;
      const moved = moveWithinWalkableArea(currentPos.x, currentPos.z, nextX, nextZ);

      currentPos.x = moved.x;
      currentPos.z = moved.z;

      const targetAngle = Math.atan2(dir.x, dir.z);
      player.mesh.rotation.y = lerpAngle(player.mesh.rotation.y, targetAngle, dt * 12);

      player.phase += dt * player.speed * 4.2;
      const swingAngle = Math.sin(player.phase) * 0.7;
      leftLegPivot.rotation.x = swingAngle;
      rightLegPivot.rotation.x = -swingAngle;
      leftArmPivot.rotation.x = -swingAngle * 0.85;
      rightArmPivot.rotation.x = swingAngle * 0.85;
      currentPos.y = 2 + Math.abs(Math.cos(player.phase)) * 0.05;
    } else {
      player.pathQueue.shift();
      if (player.pathQueue.length === 0) {
        currentPos.y = 2;
        if (targetMarker) targetMarker.visible = false;
        leftLegPivot.rotation.x = 0;
        rightLegPivot.rotation.x = 0;
        leftArmPivot.rotation.x = 0;
        rightArmPivot.rotation.x = 0;
      }
    }
  }

  const safeStay = clampToWalkableArea(currentPos.x, currentPos.z);
  currentPos.x = safeStay.x;
  currentPos.z = safeStay.z;

  stampPoints.forEach((s) => {
    const d = Math.hypot(currentPos.x - s.x, currentPos.z - s.z);
    if (d <= s.radius) {
      collectStamp(s);
    }
  });

  if (petObj) {
    const rotatedOffset = petObj.followOffset
      .clone()
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), player.mesh.rotation.y);
    const desiredPetPos = currentPos.clone().add(rotatedOffset);
    const safePetTarget = clampToWalkableArea(desiredPetPos.x, desiredPetPos.z);

    petObj.mesh.position.x = THREE.MathUtils.lerp(petObj.mesh.position.x, safePetTarget.x, Math.min(1, dt * 6));
    petObj.mesh.position.z = THREE.MathUtils.lerp(petObj.mesh.position.z, safePetTarget.z, Math.min(1, dt * 6));
    petObj.mesh.position.y = 2;

    const petToPlayer = new THREE.Vector3().subVectors(currentPos, petObj.mesh.position);
    petToPlayer.y = 0;
    if (petToPlayer.length() > 0.85) {
      const petAngle = Math.atan2(petToPlayer.x, petToPlayer.z);
      petObj.mesh.rotation.y = lerpAngle(petObj.mesh.rotation.y, petAngle, dt * 10);
      petObj.phase += dt * player.speed * 5.2;
      const petSwing = Math.sin(petObj.phase) * 0.55;
      petObj.mesh.userData.petLegs.forEach((legPivot, idx) => {
        legPivot.rotation.x = idx % 2 === 0 ? petSwing : -petSwing;
      });
    } else {
      petObj.mesh.userData.petLegs.forEach((legPivot) => {
        legPivot.rotation.x = 0;
      });
    }
  }
}