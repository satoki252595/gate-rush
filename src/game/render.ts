import * as THREE from "three";
import { GameSim } from "./sim";
import { FIELD_HALF_X, FIELD_HALF_Z } from "./sim";

const AGENT_VIS_MAX = 2500;

function gateTexture(label: string, bg: string, fg = "#ffffff"): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 160;
  const g = c.getContext("2d")!;
  g.fillStyle = bg;
  g.beginPath(); (g as CanvasRenderingContext2D).roundRect(4, 4, 248, 152, 24); g.fill();
  g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = 10;
  g.beginPath(); (g as CanvasRenderingContext2D).roundRect(10, 10, 236, 140, 20); g.stroke();
  g.fillStyle = fg;
  g.font = "1000 84px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 0; g.shadowOffsetY = 5;
  g.fillText(label, 128, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

export class Renderer {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  private allyMesh: THREE.InstancedMesh;
  private allyHeadMesh: THREE.InstancedMesh;
  private enemyMesh: THREE.InstancedMesh;
  private enemyHeadMesh: THREE.InstancedMesh;
  private snowMesh: THREE.InstancedMesh;
  private particleMesh: THREE.InstancedMesh;
  private cannonGroup: THREE.Group;
  private aimLine: THREE.Line;
  private gateMeshes = new Map<string, THREE.Mesh & { userData: { gateId: string } }>();
  private gateMats = new Map<string, THREE.MeshBasicMaterial>();
  private gateGlows = new Map<string, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; base: number }>();
  private gateSigns = new Map<string, THREE.Mesh[]>();
  private gatePulse = new Map<string, number>();
  private particles: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }[] = [];
  private dummy = new THREE.Object3D();
  private shake = 0;
  private flash = 0;

  constructor(holder: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // SwiftShader/headless Chrome fails MeshDepthMaterial validation (console shader errors).
    // Fall back to no shadows there; real GPUs keep full shadows.
    let swift = false;
    try {
      const g = this.renderer.getContext();
      const dbg = g.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_RENDERER_WEBGL: number } | null;
      const name = dbg ? String(g.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
      swift = /swiftshader|llvmpipe|softpipe/i.test(name);
    } catch { /* keep shadows */ }
    this.renderer.shadowMap.enabled = !swift;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    holder.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87bfe8);
    this.scene.fog = new THREE.Fog(0x87bfe8, 45, 110);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    this.camera.position.set(0, 16, 20);
    this.camera.lookAt(0, 0, -1);

    const hemi = new THREE.HemisphereLight(0xdff4ff, 0x4a6b9a, 0.9);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(8, 18, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
    sun.shadow.camera.top = 20; sun.shadow.camera.bottom = -20;
    this.scene.add(sun);
    const amb = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(amb);

    // PBR floor texture (AAAA tile albedo, seamless)
    const tileTex = new THREE.TextureLoader().load("./textures/floor-tile.jpg");
    tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping; tileTex.repeat.set(4, 6); tileTex.anisotropy = 4;
    const wallTex = new THREE.TextureLoader().load("./textures/wall-tile.jpg");
    wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping; wallTex.repeat.set(2, 1); wallTex.anisotropy = 4;
    const snowTex = new THREE.TextureLoader().load("./textures/snow-tile.jpg");
    snowTex.wrapS = snowTex.wrapT = THREE.RepeatWrapping; snowTex.anisotropy = 4;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_HALF_X * 2 + 10, FIELD_HALF_Z * 2 + 14),
      new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.9 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    // concrete channel walls: outer shell + tunnel funnels (dark slate)
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, color: 0x9aa7b5, roughness: 0.85 });
    const wallTopMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.8 });
    const addWall = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      const top = new THREE.Mesh(new THREE.BoxGeometry(w + 0.15, 0.14, d + 0.15), wallTopMat);
      top.position.set(x, y + h / 2 + 0.07, z);
      this.scene.add(m, top);
    };
    // outer side walls
    addWall(1.2, 2.4, 30, -11.2, 1.2, -1);
    addWall(1.2, 2.4, 30, 11.2, 1.2, -1);
    // top back wall of red-sea plaza
    addWall(24, 2.8, 1.2, 0, 1.4, -15.6);
    // tunnel dividers (left/right/center channels + right zigzag funnel)
    addWall(1.0, 2.2, 10, -4.2, 1.1, 0.0);
    addWall(1.0, 2.2, 10, 4.2, 1.1, 0.0);
    addWall(1.0, 2.2, 7, 4.2, 1.1, -6.5);
    // zigzag step wall at back of left tunnel (kept clear of the gate sightline)
    addWall(8, 2.2, 1.0, -7.0, 1.1, -4.6);
    // castle backdrop: crenellated rampart + towers + banners + snowy pines (fills top of frame)
    const castleMat = new THREE.MeshStandardMaterial({ map: wallTex, color: 0xb8c4d4, roughness: 0.9 });
    const rampart = new THREE.Mesh(new THREE.BoxGeometry(26, 3.4, 1.0), castleMat);
    rampart.position.set(0, 1.7, -17.4); rampart.castShadow = true;
    this.scene.add(rampart);
    for (let i = 0; i < 13; i++) {
      const merlon = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.8, 1.0), castleMat);
      merlon.position.set(-12 + i * 2, 3.8, -17.4);
      this.scene.add(merlon);
    }
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1f3a5f, roughness: 0.8 });
    for (const tx of [-10.5, 0, 10.5]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.9, 6.5, 10), towerMat);
      tower.position.set(tx, 3.25, -17.6); tower.castShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.0, 2.2, 10), roofMat);
      roof.position.set(tx, 7.6, -17.6);
      this.scene.add(tower, roof);
      // crimson banner
      const flag = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.4, 0.06), new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x7f1d1d, emissiveIntensity: 0.4 }));
      flag.position.set(tx, 5.6, -16.5);
      this.scene.add(flag);
    }
    // snowy pine forest behind wall
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.9 });
    const snowCapMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.95 });
    for (let i = 0; i < 14; i++) {
      const px = -13 + i * 2.1 + (i % 3) * 0.3; const pz = -20 - (i % 2) * 1.4;
      const pine = new THREE.Mesh(new THREE.ConeGeometry(1.0, 3.2, 7), pineMat);
      pine.position.set(px, 1.6, pz);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.2, 7), snowCapMat);
      cap.position.set(px, 2.9, pz);
      this.scene.add(pine, cap);
    }
    // side snow banks (decor beyond walls)
    const bankMat = new THREE.MeshStandardMaterial({ color: 0xf4fbff, roughness: 1 });
    for (const sx of [-1, 1]) {
      const bank = new THREE.Mesh(new THREE.BoxGeometry(3, 1.0, FIELD_HALF_Z * 2), bankMat);
      bank.position.set(sx * (FIELD_HALF_X + 4), 0.5, -1);
      bank.castShadow = true;
      this.scene.add(bank);
    }
    // tree decor (cones)
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a5a33 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x34d399 });
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = -12 + (i * 3.4) % 26;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 1.2, 6), trunkMat);
      trunk.position.set(side * (FIELD_HALF_X + 3.2), 0.6, z);
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.6, 8), leafMat);
      leaf.position.set(side * (FIELD_HALF_X + 3.2), 2.6, z);
      leaf.castShadow = true;
      this.scene.add(trunk, leaf);
    }

    // instanced units: cute round-headed soldiers (capsule-ish: sphere + body merged via two meshes per type — use one merged geom approximation: low-poly box? Use sphere for head look)
    // toy soldiers: rounded body + head/helmet (2 instanced meshes per side)
    const bodyGeo = new THREE.CapsuleGeometry(0.22, 0.28, 3, 8);
    const headGeo = new THREE.SphereGeometry(0.21, 10, 8);
    const allyMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.35, emissive: 0x1e3a8a, emissiveIntensity: 0.35 });
    const allyHeadMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.3, emissive: 0x0369a1, emissiveIntensity: 0.3 });
    this.allyMesh = new THREE.InstancedMesh(bodyGeo, allyMat, AGENT_VIS_MAX);
    this.allyHeadMesh = new THREE.InstancedMesh(headGeo, allyHeadMat, AGENT_VIS_MAX);
    const enemyMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4, emissive: 0x7f1d1d, emissiveIntensity: 0.4 });
    const enemyHeadMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.4, emissive: 0x450a0a, emissiveIntensity: 0.3 });
    this.enemyMesh = new THREE.InstancedMesh(bodyGeo, enemyMat, AGENT_VIS_MAX);
    this.enemyHeadMesh = new THREE.InstancedMesh(headGeo, enemyHeadMat, AGENT_VIS_MAX);
    for (const m of [this.allyMesh, this.allyHeadMesh, this.enemyMesh, this.enemyHeadMesh]) {
      m.castShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(m);
    }

    const snowGeo = new THREE.BoxGeometry(1.02, 0.7, 0.9);
    const snowMat = new THREE.MeshStandardMaterial({ map: snowTex, color: 0xffffff, roughness: 0.9 });
    this.snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, 400);
    this.snowMesh.castShadow = true;
    this.snowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.snowMesh);

    const partGeo = new THREE.SphereGeometry(0.12, 6, 5);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(partGeo, partMat, 600);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.particleMesh);

    this.cannonGroup = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.8, 1.4), new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.4 }));
    body.position.y = 0.75; body.castShadow = true;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 1.46), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 }));
    trim.position.y = 1.12;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 1.6, 12), new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.25, emissive: 0xf59e0b, emissiveIntensity: 0.18 }));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.95, -0.9);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.25, 12), new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.3, emissive: 0x92400e }));
    muzzle.rotation.x = Math.PI / 2;
    muzzle.position.set(0, 0.95, -1.7);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.55 }); // wood
    for (const wx of [-0.72, 0.72]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.22, 14), wheelMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, 0.42, 0.35);
      this.cannonGroup.add(w);
      const hub = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfbbf24 }));
      hub.position.set(wx, 0.42, 0.35);
      this.cannonGroup.add(hub);
    }
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xb45309 }));
    star.position.set(0, 1.7, 0.1);
    this.cannonGroup.add(body, trim, barrel, muzzle, star);
    this.cannonGroup.position.set(0, 0.0, 10);
    this.scene.add(this.cannonGroup);
    // aim guide: dotted line toward targeted lane
    const aimGeo = new THREE.BufferGeometry().setFromPoints(new Array(24).fill(0).map((_, i) => new THREE.Vector3(0, 0.02, 9 - i * 0.9)));
    this.aimLine = new THREE.Line(aimGeo, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.35, gapSize: 0.25, transparent: true, opacity: 0.5 }));
    this.aimLine.computeLineDistances();
    this.scene.add(this.aimLine);

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  resize(): void {
    const holder = this.renderer.domElement.parentElement;
    if (!holder) return;
    const w = holder.clientWidth || 1;
    const h = holder.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.fitCamera();
  }

  // fit whole field (lanes + red sea + cannon) into any viewport, 52-58deg look-down
  fitCamera(): void {
    const a = this.camera.aspect;
    const needW = FIELD_HALF_X * 2 + 5; // 25
    const needH = FIELD_HALF_Z * 2 + 4; // 32
    const fov = a < 0.7 ? 58 : 46;
    this.camera.fov = fov;
    const fitH = (needH / 2) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const fitW = (needW / 2) / Math.tan(THREE.MathUtils.degToRad(fov / 2)) / a;
    const dist = Math.max(fitH, fitW) * 1.12;
    const pitch = THREE.MathUtils.degToRad(55);
    this.camera.position.set(0, Math.sin(pitch) * dist * 0.78, Math.cos(pitch) * dist * 0.78 + 6);
    this.camera.lookAt(0, 0, -2.5);
    this.camera.updateProjectionMatrix();
  }

  buildGates(sim: GameSim): void {
    for (const g of this.gateMeshes.values()) this.scene.remove(g);
    for (const gg of this.gateGlows.values()) this.scene.remove(gg.mesh);
    for (const arr of this.gateSigns.values()) for (const m of arr) this.scene.remove(m);
    this.gateMeshes.clear(); this.gateGlows.clear(); this.gateSigns.clear();
    this.gateMats.clear();
    for (const g of sim.gates) {
      const bg = g.mult >= 900 ? "#7c3aed" : g.mult >= 90 ? "#d97706" : g.mult >= 50 ? "#16a34a" : "#0891b2";
      const tex = gateTexture("×" + g.mult, bg);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: false });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.7, 0.25), mat) as unknown as THREE.Mesh & { userData: { gateId: string } };
      mesh.userData = { gateId: g.id };
      mesh.position.set(g.x, 1.35, g.z);
      mesh.castShadow = true;
      this.gateMeshes.set(g.id, mesh);
      this.gateMats.set(g.id, mat);
      this.scene.add(mesh);
      // gate pillars + glow plane
      const colHex = g.mult >= 900 ? 0xc4b5fd : g.mult >= 90 ? 0xfbbf24 : 0x38bdf8;
      const pillarMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, emissive: colHex, emissiveIntensity: 0.35 });
      for (const px of [-1.45, 1.45]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.6, 0.28), pillarMat);
        pil.position.set(g.x + px, 1.3, g.z + 0.1);
        pil.castShadow = true;
        this.scene.add(pil);
      }
      // opaque 3D signboard with dark rim + bright label (readable at a glance)
      const signTex = gateTexture("×" + g.mult, g.mult >= 900 ? "#7c3aed" : g.mult >= 90 ? "#d97706" : "#0891b2");
      const signMat = new THREE.MeshBasicMaterial({ map: signTex });
      const sign = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.0, 0.3), signMat);
      sign.position.set(g.x, 3.1, g.z);
      sign.castShadow = true;
      this.scene.add(sign);
      const beamMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.4 });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.22, 0.34), beamMat);
      beam.position.set(g.x, 3.68, g.z);
      this.scene.add(beam);
      this.gateSigns.set(g.id, [sign, beam]);
      const glowMat = new THREE.MeshBasicMaterial({ color: colHex, transparent: true, opacity: 0.22, side: THREE.DoubleSide });
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.2), glowMat);
      glow.position.set(g.x, 1.3, g.z + 0.2);
      this.scene.add(glow);
      this.gateGlows.set(g.id, { mesh: glow, mat: glowMat, base: g.x });
    }
  }

  burst(x: number, y: number, z: number, n: number, speed = 4): void {
    for (let i = 0; i < n && this.particles.length < 600; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({
        x, y, z,
        vx: Math.cos(a) * speed * Math.random(), vy: 3 + Math.random() * 4, vz: Math.sin(a) * speed * Math.random(),
        life: 0.6 + Math.random() * 0.5,
      });
    }
  }

  shakeIt(v = 0.4): void { this.shake = Math.max(this.shake, v); }
  pulseGate(id: string): void { this.gatePulse.set(id, 1); }

  render(sim: GameSim, dt: number, fever: boolean): void {
    const t = sim.time;
    // allies
    const na = Math.min(sim.nAlly, AGENT_VIS_MAX);
    for (let i = 0; i < na; i++) {
      const p = sim.ap[i];
      const scale = p >= 12 ? 2.0 : p >= 6 ? 1.25 : 0.85;
      const hop = Math.abs(Math.sin(t * 9 + i * 0.7)) * 0.16 * scale;
      const yaw = Math.sin(t * 9 + i) * 0.25;
      this.dummy.position.set(sim.ax[i], 0.34 * scale + hop, sim.az[i]);
      this.dummy.scale.setScalar(scale);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.updateMatrix();
      this.allyMesh.setMatrixAt(i, this.dummy.matrix);
      this.dummy.position.set(sim.ax[i], 0.52 * scale + hop, sim.az[i]);
      this.dummy.updateMatrix();
      this.allyHeadMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.allyMesh.count = na; this.allyHeadMesh.count = na;
    this.allyMesh.instanceMatrix.needsUpdate = true;
    this.allyHeadMesh.instanceMatrix.needsUpdate = true;

    const ne = Math.min(sim.nEnemy, AGENT_VIS_MAX);
    for (let i = 0; i < ne; i++) {
      const p = sim.ep[i];
      const scale = p >= 30 ? 2.2 : p >= 8 ? 1.3 : 0.85;
      const hop = Math.abs(Math.sin(t * 7 + i * 0.6)) * 0.14 * scale;
      this.dummy.position.set(sim.ex[i], 0.34 * scale + hop, sim.ez[i]);
      this.dummy.scale.setScalar(scale);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.enemyMesh.setMatrixAt(i, this.dummy.matrix);
      this.dummy.position.set(sim.ex[i], 0.52 * scale + hop, sim.ez[i]);
      this.dummy.updateMatrix();
      this.enemyHeadMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.enemyMesh.count = ne; this.enemyHeadMesh.count = ne;
    this.enemyMesh.instanceMatrix.needsUpdate = true;
    this.enemyHeadMesh.instanceMatrix.needsUpdate = true;

    // snow
    let si = 0;
    for (const b of sim.snow) {
      if (!b.alive || si >= 400) continue;
      const shrink = Math.max(0.1, b.hp / b.maxHp);
      this.dummy.position.set(b.x, 0.35 * shrink + 0.02, b.z);
      this.dummy.scale.set(1, 0.4 + shrink * 0.6, 1);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.snowMesh.setMatrixAt(si++, this.dummy.matrix);
    }
    this.snowMesh.count = si;
    this.snowMesh.instanceMatrix.needsUpdate = true;

    // particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vy -= 9 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.life <= 0 || p.y < 0) { this.particles.splice(i, 1); continue; }
      if (i >= 600) continue;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(Math.max(0.2, p.life * 1.4));
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.particleMesh.count = Math.min(this.particles.length, 600);
    this.particleMesh.instanceMatrix.needsUpdate = true;

    // cannon
    this.cannonGroup.position.x = sim.cannonX;
    this.aimLine.position.x = sim.cannonX;
    const recoil = this.flash > 0 ? Math.sin(t * 40) * 0.06 : 0;
    this.cannonGroup.position.z = 10 + recoil;
    const starMesh = this.cannonGroup.children[8] as THREE.Mesh;
    starMesh.rotation.y = t * (fever ? 6 : 2);
    const barrel = this.cannonGroup.children[6] as THREE.Mesh;
    const bmat = barrel.material as THREE.MeshStandardMaterial;
    if (fever) bmat.color.setHex(0xf59e0b);
    else bmat.color.setHex(0x1e40af);

    // gates: bob + danger flash
    for (const g of sim.gates) {
      const mesh = this.gateMeshes.get(g.id);
      if (!mesh) continue;
      mesh.position.x = g.x;
      mesh.position.y = 1.35 + Math.sin(t * 3 + g.phase) * 0.12;
      const mat = this.gateMats.get(g.id)!;
      if (g.destroyed) mat.opacity = 0.25;
      else if (!g.open) mat.opacity = 0.55;
      else mat.opacity = 1;
      mat.transparent = true;
      if (g.open && !g.destroyed && g.hp < g.maxHp * 0.35) {
        mat.color.setHex(Math.sin(t * 16) > 0 ? 0xff6b6b : 0xffffff);
      } else mat.color.setHex(0xffffff);
    }

    for (const g of sim.gates) {
      const gg = this.gateGlows.get(g.id);
      if (!gg) continue;
      gg.mesh.position.x = g.x;
      for (const m of this.gateSigns.get(g.id) ?? []) m.position.x = g.x;
      const pulse = this.gatePulse.get(g.id) ?? 0;
      if (pulse > 0) this.gatePulse.set(g.id, Math.max(0, pulse - dt * 3));
      gg.mat.opacity = g.open && !g.destroyed ? 0.22 + Math.sin(t * 4) * 0.06 + pulse * 0.5 : 0.1;
    }
    if (this.shake > 0.001) {
      this.shake *= Math.pow(0.001, dt);
      this.camera.position.set((Math.random() - 0.5) * this.shake, 16 + (Math.random() - 0.5) * this.shake, 20);
      this.camera.lookAt(0, 0, -1);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
