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
  private enemyMesh: THREE.InstancedMesh;
  private snowMesh: THREE.InstancedMesh;
  private particleMesh: THREE.InstancedMesh;
  private cannonGroup: THREE.Group;
  private gateMeshes = new Map<string, THREE.Mesh & { userData: { gateId: string } }>();
  private gateMats = new Map<string, THREE.MeshBasicMaterial>();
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
      const dbg = g.getExtension("WEBGL_debug_renderer_info") as WebGLDebugRendererInfo | null;
      const name = dbg ? String(g.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
      swift = /swiftshader|llvmpipe|softpipe/i.test(name);
    } catch { /* keep shadows */ }
    this.renderer.shadowMap.enabled = !swift;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    holder.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87bfe8);
    this.scene.fog = new THREE.Fog(0x87bfe8, 30, 70);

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

    // ground diorama
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_HALF_X * 2 + 10, FIELD_HALF_Z * 2 + 14),
      new THREE.MeshStandardMaterial({ color: 0xdfeefc, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const lane = new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_HALF_X * 2, FIELD_HALF_Z * 2 + 2),
      new THREE.MeshStandardMaterial({ color: 0xcfe6f7, roughness: 1 }),
    );
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(0, 0.01, -1);
    lane.receiveShadow = true;
    this.scene.add(lane);
    // side snow banks
    const bankMat = new THREE.MeshStandardMaterial({ color: 0xf4fbff, roughness: 1 });
    for (const sx of [-1, 1]) {
      const bank = new THREE.Mesh(new THREE.BoxGeometry(4, 1.2, FIELD_HALF_Z * 2), bankMat);
      bank.position.set(sx * (FIELD_HALF_X + 3), 0.6, -1);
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
    const allyGeo = new THREE.SphereGeometry(0.32, 10, 8);
    const allyMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.5, emissive: 0x0c4a6e });
    this.allyMesh = new THREE.InstancedMesh(allyGeo, allyMat, AGENT_VIS_MAX);
    this.allyMesh.castShadow = true;
    this.allyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.allyMesh);

    const enemyGeo = new THREE.SphereGeometry(0.32, 10, 8);
    const enemyMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5, emissive: 0x450a0a });
    this.enemyMesh = new THREE.InstancedMesh(enemyGeo, enemyMat, AGENT_VIS_MAX);
    this.enemyMesh.castShadow = true;
    this.enemyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.enemyMesh);

    const snowGeo = new THREE.BoxGeometry(0.9, 0.7, 0.8);
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fcff, roughness: 0.9 });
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
    const body = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.4 }));
    body.scale.set(1.2, 0.8, 1.0);
    body.castShadow = true;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.48, 1.8, 12), new THREE.MeshStandardMaterial({ color: 0x1e40af, roughness: 0.35 }));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.55, -0.9);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc });
    for (const wx of [-0.9, 0.9]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.3, 14), wheelMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, -0.45, 0.2);
      this.cannonGroup.add(w);
    }
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.5), new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xb45309 }));
    star.position.set(0, 1.5, -0.2);
    this.cannonGroup.add(body, barrel, star);
    this.cannonGroup.position.set(0, 0.85, 10);
    this.scene.add(this.cannonGroup);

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
    this.camera.updateProjectionMatrix();
  }

  buildGates(sim: GameSim): void {
    for (const g of this.gateMeshes.values()) this.scene.remove(g);
    this.gateMeshes.clear();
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

  render(sim: GameSim, dt: number, fever: boolean): void {
    const t = sim.time;
    // allies
    const na = Math.min(sim.nAlly, AGENT_VIS_MAX);
    for (let i = 0; i < na; i++) {
      const p = sim.ap[i];
      const scale = p >= 12 ? 2.6 : p >= 6 ? 1.5 + Math.min(0.5, p * 0.05) : 1;
      const hop = Math.abs(Math.sin(t * 8 + i * 0.7)) * 0.22 * scale;
      this.dummy.position.set(sim.ax[i], 0.35 * scale + hop, sim.az[i]);
      this.dummy.scale.setScalar(scale);
      this.dummy.rotation.set(0, Math.sin(t * 8 + i) * 0.2, 0);
      this.dummy.updateMatrix();
      this.allyMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.allyMesh.count = na;
    this.allyMesh.instanceMatrix.needsUpdate = true;

    const ne = Math.min(sim.nEnemy, AGENT_VIS_MAX);
    for (let i = 0; i < ne; i++) {
      const p = sim.ep[i];
      const scale = p >= 30 ? 3.0 : p >= 8 ? 1.8 : 1;
      const hop = Math.abs(Math.sin(t * 6 + i * 0.6)) * 0.18 * scale;
      this.dummy.position.set(sim.ex[i], 0.35 * scale + hop, sim.ez[i]);
      this.dummy.scale.setScalar(scale);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.enemyMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.enemyMesh.count = ne;
    this.enemyMesh.instanceMatrix.needsUpdate = true;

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
    const recoil = this.flash > 0 ? Math.sin(t * 40) * 0.06 : 0;
    this.cannonGroup.position.z = 10 + recoil;
    const starMesh = this.cannonGroup.children[2] as THREE.Mesh;
    starMesh.rotation.y = t * (fever ? 6 : 2);
    const barrel = this.cannonGroup.children[1] as THREE.Mesh;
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

    if (this.shake > 0.001) {
      this.shake *= Math.pow(0.001, dt);
      this.camera.position.set((Math.random() - 0.5) * this.shake, 16 + (Math.random() - 0.5) * this.shake, 20);
      this.camera.lookAt(0, 0, -1);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
