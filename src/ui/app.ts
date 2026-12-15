import { GameSim, rankFor } from "../game/sim";
import { STAGES, getStage } from "../game/stages";
import { Renderer } from "../game/render";
import { BgmManager } from "../audio/bgm";
import { loadRecord, saveRecord } from "../game/storage";
import type { GateState } from "../game/types";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export class App {
  private sim: GameSim;
  private renderer: Renderer;
  private bgm = new BgmManager();
  private stageId = 1;
  private paused = false;
  private started = false;
  private last = performance.now();
  private acc = 0;
  private maxArmy = 0;
  private dangerCooldown = 0;
  private bannerTimer: number | null = null;

  constructor() {
    const holder = $("canvasHolder");
    this.sim = new GameSim(this.stageId);
    this.renderer = new Renderer(holder);
    this.buildSidePanels();
    this.buildTitle();
    this.bindInput();
    this.bindButtons();
    this.updateGatePanel();
    requestAnimationFrame((t) => this.loop(t));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.bgm.pause();
      else if (this.started) this.bgm.resume();
    });
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => undefined);
    }
  }

  private buildSidePanels(): void {
    const L = $("panelL"); const R = $("panelR");
    if (!L || !R) return;
    L.innerHTML = `
      <h2>GATE<em>RUSH</em></h2>
      <div class="card"><h3>STAGE SELECT</h3><div id="stageList"></div></div>
      <div class="card"><h3>SOUND</h3><div class="toggleRow">
        <button class="toggle" id="tglBgm">🎵 BGM ON</button>
        <button class="toggle" id="tglSe">🔊 SE ON</button></div></div>
      <div class="card"><h3>OPERATION</h3><p class="mini">スマホ: ドラッグで大砲移動＋自動連射<br/>PC: マウス／←→キー (A/D) ・ Space=巨兵<br/>巨兵ゲージ満タンで発射、FEVERで2倍速！</p></div>
      <div class="card"><h3>PROGRESS</h3><div id="progList"></div></div>`;
    R.innerHTML = `
      <div class="card"><h3>REALTIME</h3>
        <div class="kv"><span>味方大群</span><span id="rAlly">0</span></div>
        <div class="kv"><span>敵残り</span><span id="rEnemy">0</span></div>
        <div class="kv"><span>撃破</span><span id="rKills">0</span></div>
        <div class="kv"><span>時間</span><span id="rTime">0s</span></div>
        <div class="kv"><span>最大軍勢</span><span id="rMax">0</span></div></div>
      <div class="card"><h3>GATES</h3><div id="gateList"></div></div>
      <div class="card"><h3>GAUGE</h3>
        <div class="kv"><span>巨兵</span><span id="rGiant">0%</span></div>
        <div class="gbar"><div id="rGiantBar" class="gfill" style="background:linear-gradient(90deg,#fbbf24,#f59e0b)"></div></div>
        <div class="kv"><span>FEVER</span><span id="rFever">0%</span></div>
        <div class="gbar"><div id="rFeverBar" class="gfill" style="background:linear-gradient(90deg,#f0abfc,#67e8f9)"></div></div></div>
      <p class="mini">×20 / ×99 / ×999 を開通させて青の大津波を起こそう！<br/>ゲートHP注意：赤く点滅したら瀕死！</p>`;
    const refreshStages = () => {
      const list = $("stageList"); if (!list) return;
      list.innerHTML = "";
      for (const s of STAGES) {
        const rec = loadRecord(s.id);
        const b = document.createElement("button");
        b.className = "stageBtn" + (s.id === this.stageId ? " sel" : "");
        b.innerHTML = `<span>S${s.id} ${s.name}</span><small>${rec.cleared ? `★${rec.bestRank} ${rec.bestTime ? Math.round(rec.bestTime) + "s" : "-"}` : "NEW"}</small>`;
        b.addEventListener("click", () => { this.startStage(s.id); refreshStages(); });
        list.appendChild(b);
      }
      const prog = $("progList"); if (prog) {
        prog.innerHTML = STAGES.map((s) => {
          const r = loadRecord(s.id);
          return `<div class="kv"><span>S${s.id}</span><span>${r.cleared ? `★ ${r.bestRank}` : "未クリア"}</span></div>`;
        }).join("");
      }
    };
    refreshStages();
    (window as unknown as { __refreshStages?: () => void }).__refreshStages = refreshStages;
    $("tglBgm").addEventListener("click", () => {
      this.bgm.setBgm(!this.bgm.bgmOn);
      ($("tglBgm") as HTMLElement).textContent = this.bgm.bgmOn ? "🎵 BGM ON" : "🎵 BGM OFF";
      ($("tglBgm") as HTMLElement).classList.toggle("off", !this.bgm.bgmOn);
    });
    $("tglSe").addEventListener("click", () => {
      this.bgm.setSe(!this.bgm.seOn);
      ($("tglSe") as HTMLElement).textContent = this.bgm.seOn ? "🔊 SE ON" : "🔊 SE OFF";
      ($("tglSe") as HTMLElement).classList.toggle("off", !this.bgm.seOn);
    });
    ($("tglBgm") as HTMLElement).classList.toggle("off", !this.bgm.bgmOn);
    ($("tglSe") as HTMLElement).classList.toggle("off", !this.bgm.seOn);
  }

  private buildTitle(): void {
    const row = $("titleStageRow");
    row.innerHTML = "";
    for (const s of STAGES) {
      const rec = loadRecord(s.id);
      const b = document.createElement("button");
      b.className = "stageBtn" + (s.id === this.stageId ? " sel" : "");
      b.innerHTML = `<span>S${s.id}</span><small>${rec.cleared ? rec.bestRank! : "NEW"}</small>`;
      b.addEventListener("click", () => { this.stageId = s.id; this.buildTitle(); });
      row.appendChild(b);
    }
  }

  private bindInput(): void {
    const holder = $("canvasHolder");
    const toStageX = (clientX: number): number => {
      const r = holder.getBoundingClientRect();
      const nx = ((clientX - r.left) / r.width) * 2 - 1;
      return nx * 9;
    };
    let dragging = false;
    holder.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest("button") || (e.target as HTMLElement).closest("#titleScreen") || (e.target as HTMLElement).closest("#overlayScreen")) return;
      dragging = true;
      this.bgm.unlock();
      this.sim.setCannonX(toStageX(e.clientX));
      this.sim.firing = true;
    });
    window.addEventListener("pointermove", (e) => { if (dragging) this.sim.setCannonX(toStageX(e.clientX)); });
    window.addEventListener("pointerup", () => { dragging = false; this.sim.firing = false; });
    holder.addEventListener("pointerdown", () => $("moveHint").classList.add("hidden"), { once: true });
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") { this.sim.setCannonX(this.sim.cannonX - 2); this.sim.firing = true; }
      if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") { this.sim.setCannonX(this.sim.cannonX + 2); this.sim.firing = true; }
      if (e.key === " ") { e.preventDefault(); if (this.sim.giantReady) this.sim.fireGiant(); else this.sim.firing = true; }
    });
    window.addEventListener("keyup", (e) => {
      if (["ArrowLeft", "ArrowRight", "a", "d", "A", "D", " "].includes(e.key)) this.sim.firing = false;
    });
  }

  private bindButtons(): void {
    $("btnStart").addEventListener("click", () => { this.bgm.unlock(); this.startStage(this.stageId); });
    $("btnPause").addEventListener("click", () => {
      this.paused = !this.paused;
      ($("btnPause") as HTMLElement).textContent = this.paused ? "再開" : "一時停止";
    });
    $("btnAuto").addEventListener("click", () => {
      this.sim.autoFire = !this.sim.autoFire;
      ($("btnAuto") as HTMLElement).textContent = this.sim.autoFire ? "🔥 連射: ON" : "🔥 連射: OFF";
    });
    $("btnGiant").addEventListener("click", () => {
      if (this.sim.fireGiant()) { this.bgm.giant(); this.renderer.shakeIt(0.5); }
    });
    $("btnNext").addEventListener("click", () => this.startStage(Math.min(5, this.stageId + 1)));
    $("btnRetry").addEventListener("click", () => this.startStage(this.stageId));
    const bBg = $("btnBgmTop") as HTMLElement | null;
    const bSe = $("btnSeTop") as HTMLElement | null;
    const syncTop = () => {
      if (bBg) bBg.textContent = this.bgm.bgmOn ? "🎵" : "🚫";
      if (bSe) bSe.textContent = this.bgm.seOn ? "🔊" : "🔇";
    };
    bBg?.addEventListener("click", () => { this.bgm.unlock(); this.bgm.setBgm(!this.bgm.bgmOn); syncTop(); });
    bSe?.addEventListener("click", () => { this.bgm.unlock(); this.bgm.setSe(!this.bgm.seOn); syncTop(); });
    syncTop();
    $("btnHome").addEventListener("click", () => { $("overlayScreen").classList.remove("show"); $("titleScreen").classList.remove("hidden"); this.started = false; });
  }

  startStage(id: number): void {
    this.stageId = id;
    this.sim = new GameSim(id);
    this.maxArmy = 0;
    this.paused = false;
    this.started = true;
    this.renderer.buildGates(this.sim);
    $("titleScreen").classList.add("hidden");
    $("overlayScreen").classList.remove("show");
    ($("btnPause") as HTMLElement).textContent = "一時停止";
    this.updateGatePanel();
    this.banner(`STAGE ${id} START!!`);
    this.bgm.unlock();
    this.bgm.setTrack("normal");
  }

  private banner(text: string): void {
    const b = $("banner");
    b.textContent = text;
    b.classList.add("show");
    if (this.bannerTimer !== null) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => b.classList.remove("show"), 1600);
  }

  private pop(text: string, color: string, xPct: number, yPct: number): void {
    const layer = $("popupLayer");
    const el = document.createElement("div");
    el.className = "pop";
    el.textContent = text;
    el.style.color = color;
    el.style.left = `${xPct}%`;
    el.style.top = `${yPct}%`;
    layer.appendChild(el);
    window.setTimeout(() => el.remove(), 1000);
  }

  private updateGatePanel(): void {
    const list = $("gateList");
    if (!list) return;
    const labels: Record<GateState, string> = { running: "稼働中", digging: "雪掘り中", locked: "未開通", destroyed: "破壊" };
    list.innerHTML = this.sim.gates.map((g) => {
      const st = this.sim.gateState(g);
      const cls = st === "destroyed" ? "danger" : st === "running" ? "done" : "";
      const hp = g.open ? ` HP ${Math.max(0, Math.round((g.hp / g.maxHp) * 100))}%` : "";
      return `<div class="gstate ${cls}"><span>×${g.mult}</span><span>${labels[st]}${hp}</span></div>`;
    }).join("");
  }

  private handleEvents(): void {
    for (const ev of this.sim.events) {
      if (ev.kind === "gate_open" && ev.gateId) {
        const g = this.sim.gates.find((x) => x.id === ev.gateId);
        this.banner(`×${g?.mult ?? ""} 開通!!`);
        this.renderer.shakeIt(0.5);
        this.renderer.burst(g?.x ?? 0, 2, g?.z ?? 0, 60, 6);
        this.bgm.open();
        this.bgm.setTrack("fever");
        this.pop(`×${g?.mult}!!`, "#fde68a", 50, 38);
        if (g && g.mult >= 900) { this.banner("×999 TSUNAMI!!"); this.renderer.shakeIt(0.9); }
      } else if (ev.kind === "gate_through" && ev.gateId) {
        this.bgm.gateThrough(ev.amount ?? 20);
        this.renderer.pulseGate(ev.gateId);
        if ((ev.amount ?? 0) >= 500) this.pop("×999 TSUNAMI!!", "#c4b5fd", 50, 45);
        else if ((ev.amount ?? 0) >= 90) this.pop("+99!!", "#fde68a", 45, 45);
        else this.pop("+20!", "#7dd3fc", 40 + Math.random() * 20, 48);
        if (ev.x !== undefined) this.renderer.burst(ev.x, 1, ev.z ?? 0, 3, 2);
      } else if (ev.kind === "gate_destroyed" && ev.gateId) {
        const g = this.sim.gates.find((x) => x.id === ev.gateId);
        this.banner(`×${g?.mult ?? ""} がやられた!`);
        this.renderer.shakeIt(0.7);
        this.renderer.burst(g?.x ?? 0, 2, g?.z ?? 0, 50, 6);
        this.bgm.destroyed();
      } else if (ev.kind === "fever_on") {
        this.banner("⚡ FEVER TIME!! ⚡");
        $("feverVignette").classList.add("on");
        $("feverPill").style.display = "";
        this.bgm.setTrack("fever");
        this.renderer.shakeIt(0.4);
      } else if (ev.kind === "fever_off") {
        $("feverVignette").classList.remove("on");
        $("feverPill").style.display = "none";
        this.bgm.setTrack("normal");
      } else if (ev.kind === "giant_ready") {
        ($("btnGiant") as HTMLElement).style.display = "";
        this.banner("メガ巨兵チャージ満タン!");
      } else if (ev.kind === "breach") {
        this.renderer.burst(ev.x ?? 0, 1, 7, 8, 3);
        if (navigator.vibrate) navigator.vibrate(40);
      } else if (ev.kind === "won") {
        this.onWin();
      } else if (ev.kind === "lost") {
        this.onLose();
      }
    }
    this.sim.events.length = 0;
  }

  private onWin(): void {
    const rank = rankFor(this.sim.time, this.sim.kills);
    const rec = saveRecord(this.stageId, this.sim.time, rank, this.maxArmy);
    const emb = document.getElementById("ovEmblem") as HTMLImageElement | null;
    if (emb) emb.src = "./art/victory-emblem.jpg";
    this.bgm.fanfare();
    this.renderer.shakeIt(0.5);
    ($("ovTitle") as HTMLElement).textContent = "STAGE CLEAR!!";
    ($("ovScore") as HTMLElement).textContent = `ランク ${rank} / ${Math.round(this.sim.time)}s / 撃破 ${this.sim.kills} / 最大軍勢 ${rec.maxArmy}`;
    ($("btnNext") as HTMLElement).style.display = this.stageId >= 5 ? "none" : "";
    $("overlayScreen").classList.add("show");
    (window as unknown as { __refreshStages?: () => void }).__refreshStages?.();
  }

  private onLose(): void {
    const emb = document.getElementById("ovEmblem") as HTMLImageElement | null;
    if (emb) emb.src = "./art/defeat-emblem.jpg";
    this.banner("GAME OVER");
    this.bgm.destroyed();
    ($("ovTitle") as HTMLElement).textContent = "GAME OVER";
    ($("ovScore") as HTMLElement).textContent = `敵が防衛ラインを突破… / 撃破 ${this.sim.kills} / 最大軍勢 ${this.maxArmy}`;
    ($("btnNext") as HTMLElement).style.display = "none";
    $("overlayScreen").classList.add("show");
  }

  private loop(t: number): void {
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    this.acc += dt;
    const step = 1 / 60;
    let guard = 0;
    while (this.acc >= step && guard++ < 4) {
      if (!this.paused && this.sim.phase === "playing") this.sim.update(step);
      else if (this.sim.phase === "won" || this.sim.phase === "lost") this.sim.time += step;
      this.acc -= step;
    }
    this.handleEvents();
    this.maxArmy = Math.max(this.maxArmy, this.sim.nAlly);

    // gate danger warning
    this.dangerCooldown -= dt;
    const danger = this.sim.gates.some((g) => g.open && !g.destroyed && g.hp < g.maxHp * 0.35);
    if (danger && this.dangerCooldown <= 0) { this.bgm.danger(); this.dangerCooldown = 2; this.bgm.setTrack("fever"); }
    else if (!danger && !this.sim.feverActive && this.bgm.currentTrack() === "fever") this.bgm.setTrack("normal");

    this.renderer.render(this.sim, dt, this.sim.feverActive);
    this.updateHud();
    requestAnimationFrame((tt) => this.loop(tt));
  }

  private updateHud(): void {
    ($("allyCount") as HTMLElement).textContent = String(this.sim.nAlly);
    ($("enemyCount") as HTMLElement).textContent = String(this.sim.nEnemy + this.sim.enemyGauge);
    ($("enemyFill") as HTMLElement).style.width = `${(this.sim.enemyGauge / this.sim.enemyGaugeMax) * 100}%`;
    ($("stagePill") as HTMLElement).textContent = `STAGE ${this.sim.stage.id} ${this.sim.stage.name}`.slice(0, 40);
    ($("giantFill") as HTMLElement).style.width = `${this.sim.giantCharge}%`;
    ($("feverFill") as HTMLElement).style.width = `${this.sim.feverActive ? (this.sim.feverTime / 10) * 100 : this.sim.fever}%`;
    if (this.sim.giantReady) ($("btnGiant") as HTMLElement).style.display = "";
    else if (!this.sim.giantReady && this.sim.giantCharge < 100) ($("btnGiant") as HTMLElement).style.display = "none";
    const rAlly = $("rAlly"); if (rAlly) {
      rAlly.textContent = String(this.sim.nAlly);
      ($("rEnemy")!.textContent = String(this.sim.nEnemy + this.sim.enemyGauge));
      ($("rKills")!.textContent = String(this.sim.kills));
      ($("rTime")!.textContent = `${Math.round(this.sim.time)}s`);
      ($("rMax")!.textContent = String(this.maxArmy));
      ($("rGiant")!.textContent = `${Math.round(this.sim.giantCharge)}%`);
      ($("rGiantBar")!.style.width = `${this.sim.giantCharge}%`);
      ($("rFever")!.textContent = `${Math.round(this.sim.feverActive ? (this.sim.feverTime / 10) * 100 : this.sim.fever)}%`);
      ($("rFeverBar")!.style.width = `${this.sim.feverActive ? (this.sim.feverTime / 10) * 100 : this.sim.fever}%`);
      this.updateGatePanel();
    }
    // keep hint only pre-start on fresh screens
    const hint = $("moveHint");
    hint.classList.toggle("hidden", this.sim.time > 2);
  }
}
// expose for e2e/debug
