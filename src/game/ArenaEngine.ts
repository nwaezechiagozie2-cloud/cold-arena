import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  createBombRig,
  createBottleRig,
  createCrateMesh,
  createRunnerRig,
  type BombRig,
  type BottleRig,
  type RunnerRig,
} from './assetFactory';
import {
  BASE_MOVE_SPEED,
  BOMB_SPEED_MULTIPLIER,
  BOMB_TAG_COOLDOWN_MS,
  canTransferBomb,
  clampToArena,
  directionVector,
  generateBottleWave,
  generateCircuitTick,
  generateEbbCue,
  generateTrapdoorWave,
  laneFromPosition,
  makeCrateAabb,
  resolveCircleAabb,
  resolveRunnerSeparation,
  RUNNER_RADIUS,
  scoreBottleMatch,
  scoreCircuitTick,
  seededInitialCarrier,
  type Aabb,
  type BottleWaveSpec,
  type CircuitTickSpec,
  type EbbCueSpec,
  type TrapdoorWaveSpec,
} from './physics';
import { deriveSeed, mulberry32 } from './rng';
import { SoundEngine } from './SoundEngine';
import {
  createAcousticStageTexture,
  createConcourseFloorTexture,
  createContactShadowTexture,
  createCrateTexture,
  createHelipadTexture,
  createMagmaTexture,
  createSubstationFloorTexture,
  drawBottlePadCanvas,
  drawCircuitPadCanvas,
  drawLaneSignTexture,
  drawTrapdoorIconCanvas,
} from './textures';
import {
  ROUND_DURATION_MS,
  SEAT_TINTS,
  type ArenaHudSnapshot,
  type Direction,
  type GameId,
  type LiveSeatHud,
  type Participant,
} from './types';

interface SimRunner {
  participant: Participant;
  seatIndex: number;
  rig: RunnerRig;
  x: number;
  z: number;
  y: number;
  vy: number;
  vx: number;
  vz: number;
  facing: number;
  stride: number;
  roundRaw: number;
  statusTag: string;
  lockedPad: number | null;
  lockTimeMs: number | null;
  submittedAtMs: number;
  dropped: boolean;
  movedSinceTick: boolean;
  lastTickX: number;
  lastTickZ: number;
  burstCooldownMs: number;
  burstActiveMs: number;
  botTargetX: number;
  botTargetZ: number;
  botDecisionTimer: number;
  botReactDelayMs: number;
  botWillErr: boolean;
  lastWaveHandled: number;
  rulingSummary: string;
  hitFlashMs: number;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

export interface RoundCompletionPayload {
  results: Map<
    string,
    { rawDelta: number; submittedAtMs: number; ruling: string; payloadSummary: string }
  >;
}

interface EngineCallbacks {
  onHudUpdate: (snapshot: ArenaHudSnapshot) => void;
  onRoundComplete: (payload: RoundCompletionPayload) => void;
}

// Reusable scratch math objects (zero GC in loop)
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _axisY = new THREE.Vector3(0, 1, 0);
const _color = new THREE.Color();

const MAX_PARTICLES = 48;

export class ArenaEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private sound: SoundEngine;
  private callbacks: EngineCallbacks;

  private arenaGroup = new THREE.Group();
  private runnersGroup = new THREE.Group();
  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private stageSpotLights: THREE.SpotLight[] = [];

  // Shared textures
  private shadowTex: THREE.CanvasTexture;
  private crateTex: THREE.CanvasTexture;
  private magmaTex: THREE.CanvasTexture;
  private floorTextures: Record<string, THREE.CanvasTexture>;

  // Pooled particles
  private particles: ParticleSlot[] = [];
  private particleMesh: THREE.InstancedMesh;

  // Game & loop state
  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private hudEmitAccumMs = 0;
  private mode: 'preview' | 'playing' | 'paused' | 'frozen' = 'preview';
  private activeGameId: GameId = 'hot_potato';
  private roundSeed = 2026;
  private elapsedMs = 0;
  private hitstopMs = 0;
  private shakeTrauma = 0;
  private previewTime = 0;
  private bannerFlash: ArenaHudSnapshot['bannerFlash'] = null;
  private bannerFlashTimerMs = 0;
  private bannerFlashSeq = 0;
  private resizeObserver: ResizeObserver;

  // Runners & obstacles
  private runners: SimRunner[] = [];
  private obstacles: Aabb[] = [];
  private arenaHalfW = 5.4;
  private arenaHalfH = 5.4;

  // Input state
  private keys = new Set<string>();
  private virtualMove = { x: 0, z: 0 };
  private pendingLockAction = false;
  private pendingQuickPad: number | null = null;
  private lastCountdownBeepSec = -1;

  // Per-game runtime state
  // [01] Circuit Breaker
  private cbTickIdx = 0;
  private cbTickElapsedMs = 0;
  private cbTickDurationMs = 3500;
  private cbSpec: CircuitTickSpec | null = null;
  private cbPadCoords = [
    { x: -2.4, z: -2.2 },
    { x: 2.4, z: -2.2 },
    { x: -2.4, z: 2.2 },
    { x: 2.4, z: 2.2 },
  ];
  private cbPadCanvases: {
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    mesh: THREE.Mesh;
  }[] = [];

  // [02] Bottle Chime
  private bcWaveIdx = 0;
  private bcWaveElapsedMs = 0;
  private bcWaveDurationMs = 7500;
  private bcSpec: BottleWaveSpec | null = null;
  private bcBottles: BottleRig[] = [];
  private bcStrikerPivot: THREE.Group | null = null;
  private bcRefRingMat: THREE.MeshStandardMaterial | null = null;
  private bcCueStep = -1; // -1 none, 0 ref, 1 b0, 2 b1, 3 b2, 4 sprint
  private bcPadCoords = [
    { x: -2.8, z: 2.2 },
    { x: 0, z: 2.2 },
    { x: 2.8, z: 2.2 },
  ];
  private bcPadCanvases: {
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
  }[] = [];
  private bcSprintStartMs = 0;

  // [03] Ebb & Flow
  private efCueIdx = 0;
  private efCueElapsedMs = 0;
  private efSpec: EbbCueSpec | null = null;
  private efSwarmMesh: THREE.InstancedMesh | null = null;
  private efSwarmData: { x: number; z: number; phase: number }[] = [];
  private efBayLights: Record<Direction, THREE.MeshBasicMaterial | null> = {
    NORTH: null,
    SOUTH: null,
    EAST: null,
    WEST: null,
  };

  // [04] Trapdoor Memory
  private tmWaveIdx = 0;
  private tmWaveElapsedMs = 0;
  private tmWaveDurationMs = 10000;
  private tmSpec: TrapdoorWaveSpec | null = null;
  private tmPhase: 'reveal' | 'hide' | 'swap' | 'sprint' | 'drop' = 'reveal';
  private tmSlots: {
    pivot: THREE.Group;
    baseX: number;
    baseZ: number;
    x: number;
    z: number;
    currentIconIdx: number;
    icon: string;
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    hingeAngle: number;
    targetHinge: number;
  }[] = [];
  private tmDroppedSounded = false;
  private tmSwapProgressIdx = -1;

  // [05] Hot Potato
  private hpBombRig: BombRig | null = null;
  private hpCarrierIdx = 0;
  private hpFuseNum = 0;
  private hpFuseRemainingMs = 15000;
  private hpTagCooldownMs = 0;
  private hpLastBeepStep = -1;

  constructor(container: HTMLElement, sound: SoundEngine, callbacks: EngineCallbacks) {
    this.container = container;
    this.sound = sound;
    this.callbacks = callbacks;

    this.isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x0c0e12, 1);

    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(240, container.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0e12);
    this.scene.fog = new THREE.FogExp2(0x0c0e12, 0.018);

    // Studio RoomEnvironment reflection map on every device (keeps metals & glass crisp)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Locked 90-degree overhead PerspectiveCamera (35 deg FOV) at (0, 18, 0)
    this.camera = new THREE.PerspectiveCamera(35, w / h, 0.5, 120);
    this.camera.up.set(0, 0, -1); // -Z points UP (North)
    this.camera.position.set(0, this.computeCameraHeight(w, h), 0);
    this.camera.lookAt(0, 0, 0);

    // 3-point warm/cool studio lighting rig
    this.hemiLight = new THREE.HemisphereLight(0xbcd8ff, 0x1a1e26, 0.9);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff1dc, 1.9);
    this.keyLight.position.set(7, 18, 6);
    if (!this.isSoftwareGl) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.camera.left = -8;
      this.keyLight.shadow.camera.right = 8;
      this.keyLight.shadow.camera.top = 8;
      this.keyLight.shadow.camera.bottom = -8;
      this.keyLight.shadow.camera.near = 2;
      this.keyLight.shadow.camera.far = 36;
      this.keyLight.shadow.bias = -0.0005;
      this.keyLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x8ec5ff, 0.65);
    this.rimLight.position.set(-8, 12, -8);
    this.scene.add(this.rimLight);

    this.scene.add(this.arenaGroup);
    this.scene.add(this.runnersGroup);

    // Shared procedural textures
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.shadowTex = createContactShadowTexture(maxAniso);
    this.crateTex = createCrateTexture(maxAniso);
    this.magmaTex = createMagmaTexture(maxAniso);
    this.floorTextures = {
      circuit_breaker: createSubstationFloorTexture(maxAniso),
      bottle_chime: createAcousticStageTexture(maxAniso),
      ebb_flow: createConcourseFloorTexture(maxAniso),
      hot_potato: createHelipadTexture(maxAniso),
    };

    // Pooled particle ring buffer (zero GC)
    const pGeo = new THREE.OctahedronGeometry(0.11, 0);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.4,
        scale: 0,
        color: new THREE.Color(0xffffff),
      });
      _mat4.makeScale(0, 0, 0);
      this.particleMesh.setMatrixAt(i, _mat4);
      this.particleMesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.scene.add(this.particleMesh);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Window & container listeners
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.lastTimestamp = performance.now();
    this.frameId = requestAnimationFrame(() => this.tick());
  }

  private computeCameraHeight(w: number, h: number): number {
    const aspect = w / Math.max(1, h);
    // Guarantee full ~12x12 arena visibility at 35deg FOV across desktop & narrow mobile viewports
    if (aspect >= 1.2) return 21.5;
    if (aspect >= 0.85) return 24.5;
    return Math.min(36, 22 / Math.max(0.55, aspect));
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(320, this.container.clientWidth || window.innerWidth);
    const h = Math.max(240, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.position.y = this.computeCameraHeight(w, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    if (
      key === 'arrowup' ||
      key === 'arrowdown' ||
      key === 'arrowleft' ||
      key === 'arrowright' ||
      key === ' '
    ) {
      if (this.mode === 'playing') {
        e.preventDefault();
      }
    }
    this.keys.add(key);

    if (this.mode === 'playing') {
      if (key === ' ') {
        this.pendingLockAction = true;
      } else if (key === '1') {
        this.pendingQuickPad = 0;
      } else if (key === '2') {
        this.pendingQuickPad = 1;
      } else if (key === '3') {
        this.pendingQuickPad = 2;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private handleWindowBlur = (): void => {
    this.keys.clear();
    this.virtualMove.x = 0;
    this.virtualMove.z = 0;
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.keys.clear();
      this.virtualMove.x = 0;
      this.virtualMove.z = 0;
    }
  };

  public setVirtualMove(dx: number, dz: number): void {
    this.virtualMove.x = Math.max(-1, Math.min(1, dx));
    this.virtualMove.z = Math.max(-1, Math.min(1, dz));
  }

  public triggerActionLock(): void {
    if (this.mode === 'playing') this.pendingLockAction = true;
  }

  public triggerQuickPad(index: number): void {
    if (this.mode === 'playing') this.pendingQuickPad = index;
  }

  public setMode(mode: 'preview' | 'playing' | 'paused' | 'frozen'): void {
    this.mode = mode;
    if (mode !== 'playing') {
      this.keys.clear();
      this.virtualMove.x = 0;
      this.virtualMove.z = 0;
    }
  }

  public loadPreview(gameId: GameId): void {
    this.mode = 'preview';
    this.activeGameId = gameId;
    this.roundSeed = deriveSeed(202612, gameId);
    const demoSeats: Participant[] = SEAT_TINTS.map((t, i) => ({
      id: `preview-${i}`,
      handle: i === 0 ? 'YOU' : `BOT-0${i}`,
      walletAddress: 'preview',
      isHuman: i === 0,
      isBot: i !== 0,
      skillRating: 0.7,
      totalWeightedScore: 0,
      rawScoreTotal: 0,
      earliestFinalSubmitMs: 0,
      globalRank: i + 1,
      previousRank: i + 1,
      currentTableId: 1,
      previousTableId: 1,
      seatIndex: i,
      roundScores: [],
      lastRoundRaw: 0,
      lastRoundWeighted: 0,
      lastRoundRuling: 'READY',
    }));
    this.buildArenaAndRunners(gameId, demoSeats, this.roundSeed);
    this.applyPreviewCamera(0);
    this.renderer.render(this.scene, this.camera);
  }

  public startRound(gameId: GameId, seats: Participant[], roundSeed: number): void {
    this.activeGameId = gameId;
    this.roundSeed = roundSeed;
    this.elapsedMs = 0;
    this.hitstopMs = 0;
    this.shakeTrauma = 0;
    this.bannerFlash = null;
    this.bannerFlashTimerMs = 0;
    this.lastCountdownBeepSec = -1;
    this.keys.clear();
    this.pendingLockAction = false;
    this.pendingQuickPad = null;

    this.buildArenaAndRunners(gameId, seats, roundSeed);
    this.mode = 'playing';
    const w = this.renderer.domElement.clientWidth || 1440;
    const h = this.renderer.domElement.clientHeight || 900;
    this.camera.position.set(0, this.computeCameraHeight(w, h), 0);
    this.camera.lookAt(0, 0, 0);
    this.sound.playRoundBell();
    this.emitHudSnapshot();
    this.syncRunnerMeshes(0.016);
    this.renderer.render(this.scene, this.camera);
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) {
          const mesh = node as THREE.Mesh;
          if (mesh.geometry && mesh !== this.particleMesh) {
            mesh.geometry.dispose();
          }
          const mat = mesh.material;
          if (Array.isArray(mat)) {
            mat.forEach((m) => m.dispose());
          } else if (mat) {
            mat.dispose();
          }
        }
      });
    }
  }

  private clearSpotLights(): void {
    this.stageSpotLights.forEach((sp) => {
      this.scene.remove(sp.target);
      this.scene.remove(sp);
    });
    this.stageSpotLights = [];
  }

  private buildArenaAndRunners(gameId: GameId, seats: Participant[], seed: number): void {
    this.clearGroup(this.arenaGroup);
    this.clearGroup(this.runnersGroup);
    this.clearSpotLights();
    this.obstacles = [];
    this.runners = [];
    this.cbPadCanvases = [];
    this.bcBottles = [];
    this.bcPadCanvases = [];
    this.bcStrikerPivot = null;
    this.bcRefRingMat = null;
    this.efSwarmMesh = null;
    this.efSwarmData = [];
    this.efBayLights = { NORTH: null, SOUTH: null, EAST: null, WEST: null };
    this.tmSlots = [];
    this.hpBombRig = null;

    // Reset base lighting per arena
    this.hemiLight.intensity = 0.9;
    this.keyLight.intensity = 1.9;
    this.rimLight.intensity = 0.65;
    this.scene.background = new THREE.Color(0x0c0e12);
    (this.scene.fog as THREE.FogExp2).color.setHex(0x0c0e12);

    this.arenaHalfW = 5.2;
    this.arenaHalfH = 4.6;

    // Spawn 4 normalized runner rigs
    const spawnPositions: [number, number][] = [
      [-1.3, 1.3],
      [1.3, 1.3],
      [-1.3, -1.3],
      [1.3, -1.3],
    ];
    seats.slice(0, 4).forEach((p, idx) => {
      const tint = SEAT_TINTS[idx % 4];
      const rig = createRunnerRig(tint.hex, this.shadowTex, p.isHuman);
      const [sx, sz] = spawnPositions[idx % 4];
      rig.group.position.set(sx, 0, sz);
      this.runnersGroup.add(rig.group);
      this.runners.push({
        participant: p,
        seatIndex: idx,
        rig,
        x: sx,
        z: sz,
        y: 0,
        vy: 0,
        vx: 0,
        vz: 0,
        facing: 0,
        stride: 0,
        roundRaw: 0,
        statusTag: p.isHuman ? 'READY' : 'BOT',
        lockedPad: null,
        lockTimeMs: null,
        submittedAtMs: 0,
        dropped: false,
        movedSinceTick: false,
        lastTickX: sx,
        lastTickZ: sz,
        burstCooldownMs: 0,
        burstActiveMs: 0,
        botTargetX: sx,
        botTargetZ: sz,
        botDecisionTimer: 0,
        botReactDelayMs: 600,
        botWillErr: false,
        lastWaveHandled: -1,
        rulingSummary: 'READY',
        hitFlashMs: 0,
      });
    });

    if (gameId === 'circuit_breaker') this.setupCircuitBreaker(seed);
    else if (gameId === 'bottle_chime') this.setupBottleChime(seed);
    else if (gameId === 'ebb_flow') this.setupEbbFlow(seed);
    else if (gameId === 'trapdoor_memory') this.setupTrapdoorMemory(seed);
    else if (gameId === 'hot_potato') this.setupHotPotato(seed);
  }

  private addArenaPerimeter(halfW: number, halfH: number, rimColor = 0x252a36, trimColor = 0x38bdf8): void {
    const rimThick = 0.28;
    const rimH = 0.34;
    const rimMat = new THREE.MeshStandardMaterial({ color: rimColor, roughness: 0.55, metalness: 0.65 });
    const trimMat = new THREE.MeshStandardMaterial({
      color: trimColor,
      emissive: trimColor,
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.6,
    });

    const addWall = (w: number, d: number, x: number, z: number, horizontal: boolean) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, rimH, d), rimMat);
      m.position.set(x, rimH * 0.5, z);
      m.receiveShadow = true;
      this.arenaGroup.add(m);
      const tw = horizontal ? w : w * 0.28;
      const td = horizontal ? d * 0.28 : d;
      const t = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.05, td), trimMat);
      t.position.set(x, rimH + 0.02, z);
      this.arenaGroup.add(t);
    };

    addWall(halfW * 2 + rimThick * 2, rimThick, 0, -halfH - rimThick * 0.5, true);
    addWall(halfW * 2 + rimThick * 2, rimThick, 0, halfH + rimThick * 0.5, true);
    addWall(rimThick, halfH * 2, -halfW - rimThick * 0.5, 0, false);
    addWall(rimThick, halfH * 2, halfW + rimThick * 0.5, 0, false);

    // 4 grounded corner pylons
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.42, metalness: 0.78 });
    [
      [-halfW - 0.14, -halfH - 0.14],
      [halfW + 0.14, -halfH - 0.14],
      [-halfW - 0.14, halfH + 0.14],
      [halfW + 0.14, halfH + 0.14],
    ].forEach(([px, pz]) => {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.72, 8), pylonMat);
      p.position.set(px, 0.36, pz);
      p.castShadow = true;
      this.arenaGroup.add(p);
    });
  }

  // =========================================================================
  // [01] CIRCUIT BREAKER — High-Voltage Substation Floor
  // =========================================================================
  private setupCircuitBreaker(seed: number): void {
    this.arenaHalfW = 5.2;
    this.arenaHalfH = 4.6;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10.8, 0.4, 9.6),
      new THREE.MeshStandardMaterial({
        map: this.floorTextures.circuit_breaker,
        color: 0xffffff,
        roughness: 0.76,
        metalness: 0.18,
      }),
    );
    floor.position.y = -0.2;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    this.addArenaPerimeter(this.arenaHalfW, this.arenaHalfH, 0x222731, 0x38bdf8);

    // 4 recessed circuit pads (2.4 x 2.4 readable from 90° aerial camera)
    this.cbPadCoords.forEach((coord) => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;

      const padGroup = new THREE.Group();
      padGroup.position.set(coord.x, 0.02, coord.z);
      padGroup.userData.assetId = 'tile';

      const bezel = new THREE.Mesh(
        new THREE.BoxGeometry(2.65, 0.08, 2.45),
        new THREE.MeshStandardMaterial({ color: 0x28303e, roughness: 0.4, metalness: 0.75 }),
      );
      bezel.position.y = 0.02;
      padGroup.add(bezel);

      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(2.42, 2.22),
        new THREE.MeshBasicMaterial({ map: tex }),
      );
      face.rotation.x = -Math.PI / 2;
      face.position.y = 0.068;
      padGroup.add(face);

      this.arenaGroup.add(padGroup);
      this.cbPadCanvases.push({ ctx, tex, mesh: face });
    });

    // Spawn runners centered in the open crossway between the 4 pads
    const starts: [number, number][] = [
      [-0.65, 0.65],
      [0.65, 0.65],
      [-0.65, -0.65],
      [0.65, -0.65],
    ];
    this.runners.forEach((r, i) => {
      r.x = starts[i][0];
      r.z = starts[i][1];
      r.lastTickX = r.x;
      r.lastTickZ = r.z;
    });

    this.cbTickIdx = 0;
    this.cbTickElapsedMs = 0;
    this.cbSpec = generateCircuitTick(seed, 0);
    this.refreshCircuitPads('none');
  }

  private refreshCircuitPads(highlight: 'none' | 'active' | 'ok' | 'bad', flashIdx = -1): void {
    if (!this.cbSpec) return;
    this.cbPadCanvases.forEach((pad, idx) => {
      const p = this.cbSpec!.pads[idx];
      const h = flashIdx === idx ? highlight : this.cbSpec!.mode === 'FREEZE' && highlight !== 'none' ? highlight : 'none';
      drawCircuitPadCanvas(pad.ctx, this.cbSpec!.mode, p.value, p.word, p.inkHex, h);
      pad.tex.needsUpdate = true;
    });
  }

  // =========================================================================
  // [02] BOTTLE CHIME — Dark Acoustic Broadcast Stage
  // =========================================================================
  private setupBottleChime(seed: number): void {
    this.arenaHalfW = 5.2;
    this.arenaHalfH = 4.6;
    this.hemiLight.intensity = 0.48;
    this.keyLight.intensity = 1.05;
    this.scene.background = new THREE.Color(0x09080b);
    (this.scene.fog as THREE.FogExp2).color.setHex(0x09080b);

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10.8, 0.4, 9.6),
      new THREE.MeshStandardMaterial({
        map: this.floorTextures.bottle_chime,
        color: 0xffffff,
        roughness: 0.85,
        metalness: 0.08,
      }),
    );
    floor.position.y = -0.2;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    this.addArenaPerimeter(this.arenaHalfW, this.arenaHalfH, 0x1c191f, 0xeab308);

    // Stage apron riser on North holding reference chime + 3 glass bottles
    const riser = new THREE.Mesh(
      new THREE.BoxGeometry(8.6, 0.45, 2.3),
      new THREE.MeshStandardMaterial({ color: 0x1c1a20, roughness: 0.55, metalness: 0.3 }),
    );
    riser.position.set(0, 0.22, -2.6);
    riser.receiveShadow = true;
    this.arenaGroup.add(riser);
    this.obstacles.push({ minX: -4.4, maxX: 4.4, minZ: -4.6, maxZ: -1.35 });

    // Reference chime post (center back)
    const refPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.24, 1.35, 16),
      new THREE.MeshStandardMaterial({ color: 0x3b3528, roughness: 0.3, metalness: 0.85 }),
    );
    refPost.position.set(0, 1.12, -3.35);
    this.arenaGroup.add(refPost);
    this.bcRefRingMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      emissive: 0xeab308,
      emissiveIntensity: 0.3,
      roughness: 0.2,
      metalness: 0.85,
    });
    const refRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 8, 24), this.bcRefRingMat);
    refRing.rotation.x = Math.PI / 2;
    refRing.position.set(0, 1.8, -3.35);
    this.arenaGroup.add(refRing);

    // 3 Glass bottles with spotlights
    const bottleX = [-2.8, 0, 2.8];
    const bottleAccent = ['#38BDF8', '#EAB308', '#4ADE80'];
    this.bcWaveIdx = 0;
    this.bcWaveElapsedMs = 0;
    this.bcCueStep = -1;
    this.bcSpec = generateBottleWave(seed, 0);

    bottleX.forEach((bx, idx) => {
      const hz = this.bcSpec!.bottlesHz[idx];
      const norm = (hz - 330) / (830.61 - 330);
      const rig = createBottleRig(Math.max(0, Math.min(1, norm)), bottleAccent[idx], this.isSoftwareGl);
      rig.group.position.set(bx, 0.45, -2.3);
      this.arenaGroup.add(rig.group);
      this.bcBottles.push(rig);

      if (!this.isSoftwareGl) {
        const spot = new THREE.SpotLight(0xfff4d6, 12, 14, Math.PI / 7, 0.6, 1.5);
        spot.position.set(bx, 6.2, -1.2);
        spot.target.position.set(bx, 0.6, -2.3);
        this.scene.add(spot.target);
        this.scene.add(spot);
        this.stageSpotLights.push(spot);
      }

      // Matching floor pad on south deck (1, 2, 3)
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      drawBottlePadCanvas(ctx, String(idx + 1), bottleAccent[idx], 'none');
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;

      const pad = new THREE.Mesh(
        new THREE.PlaneGeometry(2.2, 2.0),
        new THREE.MeshBasicMaterial({ map: tex }),
      );
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(this.bcPadCoords[idx].x, 0.03, this.bcPadCoords[idx].z);
      this.arenaGroup.add(pad);
      this.bcPadCanvases.push({ ctx, tex });
    });

    // Swinging cylinder striker arm anchored on north rail
    const pivot = new THREE.Group();
    pivot.position.set(0, 1.9, -1.1);
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 1.4, 12),
      new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.25, metalness: 0.9 }),
    );
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, 0, -0.65);
    pivot.add(arm);
    const mallet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.28, 12),
      new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.3, metalness: 0.65 }),
    );
    mallet.position.set(0, 0, -1.3);
    pivot.add(mallet);
    this.arenaGroup.add(pivot);
    this.bcStrikerPivot = pivot;

    // Position runners along center corridor ready to sprint south
    this.runners.forEach((r, i) => {
      r.x = -2.1 + i * 1.4;
      r.z = 0.05;
    });
  }

  private refreshBottleVisualsForWave(): void {
    if (!this.bcSpec) return;
    const accents = ['#38BDF8', '#EAB308', '#4ADE80'];
    this.bcBottles.forEach((b, i) => {
      const hz = this.bcSpec!.bottlesHz[i];
      const norm = Math.max(0, Math.min(1, (hz - 330) / (830.61 - 330)));
      const h = 0.22 + (1 - norm) * 0.62;
      b.liquidMesh.scale.y = h / 0.55;
      b.liquidMesh.position.y = 0.24 + (1 - norm) * 0.22;
      b.neckRingMat.emissiveIntensity = 0.18;
      drawBottlePadCanvas(this.bcPadCanvases[i].ctx, String(i + 1), accents[i], 'none');
      this.bcPadCanvases[i].tex.needsUpdate = true;
    });
  }

  // =========================================================================
  // [03] EBB & FLOW — Automated Sorting Concourse
  // =========================================================================
  private setupEbbFlow(seed: number): void {
    this.arenaHalfW = 5.2;
    this.arenaHalfH = 4.6;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10.8, 0.4, 9.6),
      new THREE.MeshStandardMaterial({
        map: this.floorTextures.ebb_flow,
        color: 0xffffff,
        roughness: 0.72,
        metalness: 0.15,
      }),
    );
    floor.position.y = -0.2;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    this.addArenaPerimeter(this.arenaHalfW, this.arenaHalfH, 0x2a303c, 0x4ade80);

    // 4 corner crate lane dividers (forming clean crossway lanes >= 3.2m wide!)
    const dividerCoords: [number, number][] = [
      [-3.1, -2.5],
      [3.1, -2.5],
      [-3.1, 2.5],
      [3.1, 2.5],
    ];
    dividerCoords.forEach(([cx, cz]) => {
      const crate = createCrateMesh(this.crateTex);
      crate.position.set(cx, 0, cz);
      this.arenaGroup.add(crate);
      this.obstacles.push(makeCrateAabb(cx, cz, 1.0));
    });

    // 4 directional bay floor pads + crisp label plates
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const bays: { dir: Direction; x: number; z: number; w: number; d: number }[] = [
      { dir: 'NORTH', x: 0, z: -3.4, w: 3.4, d: 1.9 },
      { dir: 'SOUTH', x: 0, z: 3.4, w: 3.4, d: 1.9 },
      { dir: 'EAST', x: 3.8, z: 0, w: 2.1, d: 3.2 },
      { dir: 'WEST', x: -3.8, z: 0, w: 2.1, d: 3.2 },
    ];
    bays.forEach((b) => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x1e2430,
        transparent: true,
        opacity: 0.65,
      });
      const bayMesh = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.d), mat);
      bayMesh.rotation.x = -Math.PI / 2;
      bayMesh.position.set(b.x, 0.025, b.z);
      this.arenaGroup.add(bayMesh);
      this.efBayLights[b.dir] = mat;

      const labelTex = drawLaneSignTexture(b.dir, maxAniso);
      const label = new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 0.8),
        new THREE.MeshBasicMaterial({ map: labelTex, transparent: true }),
      );
      label.rotation.x = -Math.PI / 2;
      label.position.set(b.x, 0.04, b.z);
      this.arenaGroup.add(label);
    });

    // Instanced arrow swarm (28 geometric chevron arrows drifting across concourse)
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.42);
    shape.lineTo(0.32, -0.22);
    shape.lineTo(0.11, -0.14);
    shape.lineTo(0.11, -0.4);
    shape.lineTo(-0.11, -0.4);
    shape.lineTo(-0.11, -0.14);
    shape.lineTo(-0.32, -0.22);
    shape.closePath();
    const arrowGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false });
    arrowGeo.rotateX(-Math.PI / 2);

    const arrowMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.55,
      roughness: 0.35,
      metalness: 0.4,
    });
    const count = 24;
    this.efSwarmMesh = new THREE.InstancedMesh(arrowGeo, arrowMat, count);
    this.efSwarmMesh.frustumCulled = false;
    this.efSwarmData = [];
    const rng = mulberry32(deriveSeed(seed, 'swarm'));
    for (let i = 0; i < count; i++) {
      this.efSwarmData.push({
        x: (rng() - 0.5) * 8.4,
        z: (rng() - 0.5) * 7.2,
        phase: rng() * Math.PI * 2,
      });
    }
    this.arenaGroup.add(this.efSwarmMesh);

    this.efCueIdx = 0;
    this.efCueElapsedMs = 0;
    this.efSpec = generateEbbCue(seed, 0, 0);
  }

  // =========================================================================
  // [04] TRAPDOOR MEMORY — Molten Foundry Containment Pit
  // =========================================================================
  private setupTrapdoorMemory(seed: number): void {
    this.arenaHalfW = 4.5;
    this.arenaHalfH = 4.5;
    this.scene.background = new THREE.Color(0x140b08);
    (this.scene.fog as THREE.FogExp2).color.setHex(0x140b08);

    // Glowing molten magma pit floor contained strictly inside the foundry pit rim
    const magma = new THREE.Mesh(
      new THREE.PlaneGeometry(9.2, 9.2),
      new THREE.MeshBasicMaterial({ map: this.magmaTex }),
    );
    magma.rotation.x = -Math.PI / 2;
    magma.position.y = -1.75;
    this.arenaGroup.add(magma);

    // Inner pit walls descending from catwalk to magma floor
    const pitWallMat = new THREE.MeshStandardMaterial({ color: 0x191616, roughness: 0.72, metalness: 0.6 });
    [
      [9.4, 1.8, 0.3, 0, -0.9, -4.65],
      [9.4, 1.8, 0.3, 0, -0.9, 4.65],
      [0.3, 1.8, 9.4, -4.65, -0.9, 0],
      [0.3, 1.8, 9.4, 4.65, -0.9, 0],
    ].forEach(([w, h, d, x, y, z]) => {
      const pw = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), pitWallMat);
      pw.position.set(x, y, z);
      this.arenaGroup.add(pw);
    });

    // Outer riveted foundry catwalk frame
    const catMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.5, metalness: 0.72 });
    const makeCat = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.35, d), catMat);
      m.position.set(x, -0.18, z);
      this.arenaGroup.add(m);
    };
    makeCat(12, 1.4, 0, -4.9);
    makeCat(12, 1.4, 0, 4.9);
    makeCat(1.4, 8.6, -4.9, 0);
    makeCat(1.4, 8.6, 4.9, 0);
    this.addArenaPerimeter(this.arenaHalfW, this.arenaHalfH, 0x2a2626, 0xfb923c);

    // 4x4 grid of 16 recessed hinging tile hatches
    this.tmWaveIdx = 0;
    this.tmWaveElapsedMs = 0;
    this.tmPhase = 'reveal';
    this.tmDroppedSounded = false;
    this.tmSwapProgressIdx = -1;
    this.tmSpec = generateTrapdoorWave(seed, 0);

    const tilePitch = 1.9;
    const startX = -1.5 * tilePitch;
    const startZ = -1.5 * tilePitch;

    for (let idx = 0; idx < 16; idx++) {
      const row = Math.floor(idx / 4);
      const col = idx % 4;
      const bx = startX + col * tilePitch;
      const bz = startZ + row * tilePitch;

      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      drawTrapdoorIconCanvas(ctx, this.tmSpec.initialIcons[idx]);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;

      // Hinge pivot positioned on the left edge so rotation.z = -PI/2 drops cleanly into the pit!
      const pivot = new THREE.Group();
      pivot.position.set(bx - 0.85, 0, bz);
      pivot.userData.assetId = 'tile';

      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(1.7, 0.14, 1.7),
        new THREE.MeshStandardMaterial({ color: 0x2b313d, roughness: 0.48, metalness: 0.7 }),
      );
      plate.position.set(0.85, -0.07, 0);
      plate.receiveShadow = true;
      pivot.add(plate);

      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(1.56, 1.56),
        new THREE.MeshBasicMaterial({ map: tex }),
      );
      face.rotation.x = -Math.PI / 2;
      face.position.set(0.85, 0.015, 0);
      pivot.add(face);

      this.arenaGroup.add(pivot);
      this.tmSlots.push({
        pivot,
        baseX: bx,
        baseZ: bz,
        x: bx,
        z: bz,
        currentIconIdx: idx,
        icon: this.tmSpec.initialIcons[idx],
        ctx,
        tex,
        hingeAngle: 0,
        targetHinge: 0,
      });
    }

    // Center runners neatly on inner tiles
    this.runners.forEach((r, i) => {
      r.x = -0.95 + (i % 2) * 1.9;
      r.z = -0.95 + Math.floor(i / 2) * 1.9;
      r.y = 0;
      r.dropped = false;
    });
  }

  private startTrapdoorWave(waveIdx: number): void {
    this.tmWaveIdx = waveIdx;
    this.tmWaveElapsedMs = 0;
    this.tmPhase = 'reveal';
    this.tmDroppedSounded = false;
    this.tmSwapProgressIdx = -1;
    this.tmSpec = generateTrapdoorWave(this.roundSeed, waveIdx);

    const tilePitch = 1.9;
    const startX = -1.5 * tilePitch;
    const startZ = -1.5 * tilePitch;

    this.tmSlots.forEach((slot, idx) => {
      const row = Math.floor(idx / 4);
      const col = idx % 4;
      slot.baseX = startX + col * tilePitch;
      slot.baseZ = startZ + row * tilePitch;
      slot.x = slot.baseX;
      slot.z = slot.baseZ;
      slot.hingeAngle = 0;
      slot.targetHinge = 0;
      slot.pivot.position.set(slot.x - 0.85, 0, slot.z);
      slot.pivot.rotation.z = 0;
      slot.icon = this.tmSpec!.initialIcons[idx];
      drawTrapdoorIconCanvas(slot.ctx, this.tmSpec!.initialIcons[idx]);
      slot.tex.needsUpdate = true;
    });

    this.runners.forEach((r, i) => {
      if (r.dropped) {
        r.dropped = false;
        r.y = 0;
        r.vy = 0;
        r.x = -0.95 + (i % 2) * 1.9;
        r.z = -0.95 + Math.floor(i / 2) * 1.9;
      }
      r.statusTag = 'WATCH';
    });
  }

  // =========================================================================
  // [05] HOT POTATO — High-Altitude Rooftop Helipad
  // =========================================================================
  private setupHotPotato(seed: number): void {
    this.arenaHalfW = 5.4;
    this.arenaHalfH = 4.6;
    this.scene.background = new THREE.Color(0x131922);
    (this.scene.fog as THREE.FogExp2).color.setHex(0x131922);

    // Rooftop concrete deck slab
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(11.4, 0.8, 9.8),
      new THREE.MeshStandardMaterial({
        map: this.floorTextures.hot_potato,
        color: 0xffffff,
        roughness: 0.82,
        metalness: 0.08,
      }),
    );
    deck.position.y = -0.4;
    deck.receiveShadow = true;
    this.arenaGroup.add(deck);

    // Lower rooftop silhouette ledges for aerial altitude depth
    const subMat = new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.9, metalness: 0.1 });
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(12.2, 4, 10.6), subMat);
    skirt.position.y = -2.8;
    this.arenaGroup.add(skirt);

    this.addArenaPerimeter(this.arenaHalfW, this.arenaHalfH, 0x262c36, 0xeab308);

    // 4 aviation corner beacons
    [
      [-5.1, -4.3],
      [5.1, -4.3],
      [-5.1, 4.3],
      [5.1, 4.3],
    ].forEach(([bx, bz]) => {
      const beacon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.14, 0.22, 12),
        new THREE.MeshStandardMaterial({
          color: 0xf87171,
          emissive: 0xef4444,
          emissiveIntensity: 1.6,
          roughness: 0.25,
        }),
      );
      beacon.position.set(bx, 0.11, bz);
      this.arenaGroup.add(beacon);
    });

    // 4 tactical 1x1x1 cargo cover crates leaving generous >= 2.6m lanes everywhere
    const crateCoords: [number, number][] = [
      [-2.4, -1.8],
      [2.4, -1.8],
      [-2.4, 1.8],
      [2.4, 1.8],
    ];
    crateCoords.forEach(([cx, cz]) => {
      const crate = createCrateMesh(this.crateTex);
      crate.position.set(cx, 0, cz);
      this.arenaGroup.add(crate);
      this.obstacles.push(makeCrateAabb(cx, cz, 1.0));
    });

    // Wide corner spawns so no runner starts next to a wall or instant-tagged
    const spawns: [number, number][] = [
      [-3.8, 3.0],
      [3.8, 3.0],
      [-3.8, -3.0],
      [3.8, -3.0],
    ];
    this.runners.forEach((r, i) => {
      r.x = spawns[i][0];
      r.z = spawns[i][1];
    });

    this.hpBombRig = createBombRig();
    this.hpFuseNum = 0;
    this.hpFuseRemainingMs = 15000;
    this.hpTagCooldownMs = 600;
    this.hpLastBeepStep = -1;
    this.hpCarrierIdx = seededInitialCarrier(seed, 0);
    this.attachBombToRunner(this.hpCarrierIdx);
  }

  private attachBombToRunner(idx: number): void {
    if (!this.hpBombRig) return;
    this.runners.forEach((r, i) => {
      if (i === idx) {
        r.rig.bombSocket.add(this.hpBombRig!.group);
        r.statusTag = 'CARRIER';
      } else if (r.statusTag === 'CARRIER') {
        r.statusTag = 'CLEAR';
      }
    });
  }

  private spawnBurst(x: number, y: number, z: number, colorHex: number, count: number, speed = 3.2): void {
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES && spawned < count; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.x = x;
        p.y = y;
        p.z = z;
        const angle = (spawned / Math.max(1, count)) * Math.PI * 2 + (Math.sin(i * 12.9) * 0.4);
        const mag = speed * (0.45 + Math.abs(Math.cos(i * 7.3)) * 0.75);
        p.vx = Math.cos(angle) * mag;
        p.vy = 1.6 + Math.abs(Math.sin(i * 4.1)) * 2.4;
        p.vz = Math.sin(angle) * mag;
        p.life = 0;
        p.maxLife = 0.34 + (i % 4) * 0.08;
        p.scale = 1.0;
        p.color.setHex(colorHex);
        spawned++;
      }
    }
  }

  private triggerBanner(text: string, tone: 'ok' | 'bad' | 'info' | 'warn'): void {
    this.bannerFlash = { text, tone, id: ++this.bannerFlashSeq };
    this.bannerFlashTimerMs = 1350;
  }

  private scheduleNextTick(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    gl.flush();
    if (!sync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const poll = () => {
      if (this.disposed) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 6);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 6);
  }

  private tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.max(0.001, (now - this.lastTimestamp) / 1000);
    this.lastTimestamp = now;
    const dt = Math.min(rawDt, 0.05);

    if (this.mode === 'preview') {
      this.previewTime += dt;
      this.stepPreview(dt);
    } else if (this.mode === 'playing') {
      if (this.hitstopMs > 0) {
        this.hitstopMs = Math.max(0, this.hitstopMs - dt * 1000);
      } else {
        this.stepSimulation(dt);
      }
      this.updateCameraShake(dt);
    } else if (this.mode === 'frozen') {
      this.updateCameraShake(dt);
    }

    this.updateParticles(dt);
    this.syncRunnerMeshes(dt);
    this.renderer.render(this.scene, this.camera);

    if (this.mode === 'playing') {
      this.hudEmitAccumMs += dt * 1000;
      if (this.hudEmitAccumMs >= 95) {
        this.hudEmitAccumMs = 0;
        this.emitHudSnapshot();
      }
    }

    this.scheduleNextTick();
  }

  private applyPreviewCamera(time: number): void {
    const w = this.renderer.domElement.clientWidth || 1440;
    const h = this.renderer.domElement.clientHeight || 900;
    const baseH = this.computeCameraHeight(w, h);
    // Offset X slightly negative on wide desktop screens so the arena centers cleanly
    // inside the open right viewport beside the 490px lobby panel.
    const centerOffsetX = w >= 1024 ? -2.9 : 0;
    const cx = centerOffsetX + Math.sin(time * 0.35) * 0.55;
    const cz = Math.cos(time * 0.25) * 0.35;
    this.camera.position.set(cx, baseH, cz);
    this.camera.lookAt(cx, 0, cz);
  }

  private stepPreview(dt: number): void {
    this.applyPreviewCamera(this.previewTime);

    // Subtle idle orbit for runners in preview
    this.runners.forEach((r, i) => {
      if (this.activeGameId === 'hot_potato') {
        const a = this.previewTime * 0.55 + (i * Math.PI) / 2;
        r.x = Math.cos(a) * 3.1;
        r.z = Math.sin(a) * 2.5;
        r.facing = Math.atan2(-Math.sin(a), Math.cos(a));
        r.stride += dt * 3.8;
      } else {
        r.facing = Math.sin(this.previewTime * 0.8 + i) * 0.5;
      }
    });

    if (this.activeGameId === 'ebb_flow' && this.efSpec) {
      this.updateSwarm(dt);
    }
    if (this.activeGameId === 'trapdoor_memory') {
      this.magmaTex.offset.x += dt * 0.04;
      this.magmaTex.offset.y += dt * 0.03;
    }
    if (this.activeGameId === 'hot_potato' && this.hpBombRig) {
      this.hpBombRig.fuseTipMat.emissiveIntensity = 1.8 + Math.sin(this.previewTime * 10) * 1.1;
    }
  }

  private updateCameraShake(dt: number): void {
    const baseH = this.computeCameraHeight(
      this.renderer.domElement.clientWidth || 1440,
      this.renderer.domElement.clientHeight || 900,
    );
    if (this.shakeTrauma > 0.001) {
      const mag = this.shakeTrauma * this.shakeTrauma * 0.55;
      const ox = Math.sin(this.elapsedMs * 0.09) * mag;
      const oz = Math.cos(this.elapsedMs * 0.11) * mag;
      this.camera.position.set(ox, baseH, oz);
      this.camera.lookAt(ox * 0.4, 0, oz * 0.4);
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.4);
    } else {
      this.camera.position.set(0, baseH, 0);
      this.camera.lookAt(0, 0, 0);
    }
  }

  private stepSimulation(dt: number): void {
    const dtMs = dt * 1000;
    this.elapsedMs += dtMs;

    if (this.bannerFlashTimerMs > 0) {
      this.bannerFlashTimerMs = Math.max(0, this.bannerFlashTimerMs - dtMs);
      if (this.bannerFlashTimerMs === 0) this.bannerFlash = null;
    }

    // Final 5.0s countdown ticks
    const remainingMs = Math.max(0, ROUND_DURATION_MS - this.elapsedMs);
    if (remainingMs <= 5000 && remainingMs > 0) {
      const sec = Math.ceil(remainingMs / 1000);
      if (sec !== this.lastCountdownBeepSec) {
        this.lastCountdownBeepSec = sec;
        this.sound.playTick(true);
      }
    }

    // Advance active game mechanics
    if (this.activeGameId === 'circuit_breaker') this.stepCircuitBreaker(dt, dtMs);
    else if (this.activeGameId === 'bottle_chime') this.stepBottleChime(dt, dtMs);
    else if (this.activeGameId === 'ebb_flow') this.stepEbbFlow(dt, dtMs);
    else if (this.activeGameId === 'trapdoor_memory') this.stepTrapdoorMemory(dt, dtMs);
    else if (this.activeGameId === 'hot_potato') this.stepHotPotato(dt, dtMs);

    // Move runners (human + bots)
    this.stepRunnerMovement(dt, dtMs);

    // Clear one-shot actions
    this.pendingLockAction = false;
    this.pendingQuickPad = null;

    // Check round deadline (30,000 ms)
    if (this.elapsedMs >= ROUND_DURATION_MS) {
      this.finishRound();
    }
  }

  private stepRunnerMovement(dt: number, dtMs: number): void {
    for (let i = 0; i < this.runners.length; i++) {
      const r = this.runners[i];
      if (r.burstCooldownMs > 0) r.burstCooldownMs = Math.max(0, r.burstCooldownMs - dtMs);
      if (r.burstActiveMs > 0) r.burstActiveMs = Math.max(0, r.burstActiveMs - dtMs);
      if (r.hitFlashMs > 0) r.hitFlashMs = Math.max(0, r.hitFlashMs - dtMs);

      if (r.dropped) {
        r.vy -= 14 * dt;
        r.y = Math.max(-2.4, r.y + r.vy * dt);
        continue;
      }

      let moveX = 0;
      let moveZ = 0;

      if (r.participant.isHuman) {
        if (this.keys.has('a') || this.keys.has('arrowleft')) moveX -= 1;
        if (this.keys.has('d') || this.keys.has('arrowright')) moveX += 1;
        if (this.keys.has('w') || this.keys.has('arrowup')) moveZ -= 1;
        if (this.keys.has('s') || this.keys.has('arrowdown')) moveZ += 1;
        if (Math.abs(this.virtualMove.x) > 0.05 || Math.abs(this.virtualMove.z) > 0.05) {
          moveX = this.virtualMove.x;
          moveZ = this.virtualMove.z;
        }
        // Space burst step in Hot Potato
        if (this.pendingLockAction && this.activeGameId === 'hot_potato' && r.burstCooldownMs <= 0) {
          r.burstActiveMs = 190;
          r.burstCooldownMs = 1400;
          this.sound.playTick(false);
          this.spawnBurst(r.x, 0.25, r.z, SEAT_TINTS[r.seatIndex].num, 6, 2.2);
        }
      } else {
        const ai = this.computeBotSteering(r, dtMs);
        moveX = ai.x;
        moveZ = ai.z;
      }

      const mag = Math.hypot(moveX, moveZ);
      if (mag > 1) {
        moveX /= mag;
        moveZ /= mag;
      }

      let speed = BASE_MOVE_SPEED;
      if (this.activeGameId === 'hot_potato' && i === this.hpCarrierIdx) {
        speed *= BOMB_SPEED_MULTIPLIER;
      }
      if (r.burstActiveMs > 0) speed *= 1.55;

      // Freeze check in Circuit Breaker
      if (this.activeGameId === 'circuit_breaker' && this.cbSpec?.mode === 'FREEZE') {
        const dist = Math.hypot(r.x - r.lastTickX, r.z - r.lastTickZ);
        if (dist > 0.28 || mag > 0.25) {
          r.movedSinceTick = true;
        }
      }

      // Exponential smoothing for responsive acceleration without skating
      const accel = 1 - Math.exp(-14 * dt);
      r.vx += (moveX * speed - r.vx) * accel;
      r.vz += (moveZ * speed - r.vz) * accel;

      r.x += r.vx * dt;
      r.z += r.vz * dt;

      // Resolve crate collisions
      for (const box of this.obstacles) {
        resolveCircleAabb(r, RUNNER_RADIUS, box);
      }
      clampToArena(r, this.arenaHalfW, this.arenaHalfH, RUNNER_RADIUS);

      const curSpeed = Math.hypot(r.vx, r.vz);
      if (curSpeed > 0.15) {
        r.facing = Math.atan2(r.vx, r.vz);
        r.stride += curSpeed * dt * 2.4;
      }
    }

    // Soft runner-to-runner separation
    for (let i = 0; i < this.runners.length; i++) {
      for (let j = i + 1; j < this.runners.length; j++) {
        if (this.runners[i].dropped || this.runners[j].dropped) continue;
        resolveRunnerSeparation(this.runners[i], this.runners[j], RUNNER_RADIUS * 2.05);
      }
    }
  }

  private computeBotSteering(r: SimRunner, dtMs: number): { x: number; z: number } {
    r.botDecisionTimer -= dtMs;
    const skill = r.participant.skillRating;
    const rng = mulberry32(deriveSeed(this.roundSeed, 'ai', r.seatIndex, Math.floor(this.elapsedMs / 500)));

    if (this.activeGameId === 'circuit_breaker' && this.cbSpec) {
      if (this.cbSpec.mode === 'FREEZE') {
        // High-skill bots hold still; low-skill occasionally twitches
        if (r.botDecisionTimer <= 0) {
          r.botDecisionTimer = 600;
          r.botWillErr = rng() > 0.55 + skill * 0.4;
        }
        return r.botWillErr ? { x: 0.4, z: 0 } : { x: 0, z: 0 };
      }
      if (r.botDecisionTimer <= 0) {
        r.botDecisionTimer = 450;
        const pickErr = rng() > 0.5 + skill * 0.44;
        const padIdx = pickErr ? (this.cbSpec.validPadIndex + 1 + r.seatIndex) % 4 : this.cbSpec.validPadIndex;
        const coord = this.cbPadCoords[padIdx];
        r.botTargetX = coord.x + (rng() - 0.5) * 0.8;
        r.botTargetZ = coord.z + (rng() - 0.5) * 0.8;
      }
    } else if (this.activeGameId === 'bottle_chime' && this.bcSpec) {
      if (this.bcCueStep < 4) {
        return { x: 0 - r.x, z: 0.0 - r.z };
      }
      if (r.lastWaveHandled !== this.bcWaveIdx) {
        const waveElapsed = this.bcWaveElapsedMs - this.bcSprintStartMs;
        if (waveElapsed > r.botReactDelayMs) {
          const padIdx = r.botWillErr ? (this.bcSpec.correctIndex + 1) % 3 : this.bcSpec.correctIndex;
          r.botTargetX = this.bcPadCoords[padIdx].x;
          r.botTargetZ = this.bcPadCoords[padIdx].z;
        } else {
          return { x: 0, z: 0 };
        }
      }
    } else if (this.activeGameId === 'ebb_flow' && this.efSpec) {
      if (r.botDecisionTimer <= 0) {
        r.botDecisionTimer = 380;
        const err = rng() > 0.48 + skill * 0.44;
        const dir: Direction = err ? this.efSpec.arrowDir : this.efSpec.correctDir;
        const v = directionVector(dir);
        r.botTargetX = v.x * 3.4;
        r.botTargetZ = v.z * 3.2;
      }
    } else if (this.activeGameId === 'trapdoor_memory' && this.tmSpec) {
      if (this.tmPhase === 'sprint') {
        if (r.botDecisionTimer <= 0) {
          r.botDecisionTimer = 500;
          const chooseSafe = rng() < 0.42 + skill * 0.48;
          const pool = chooseSafe
            ? this.tmSpec.safeSlots
            : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
          const slotIdx = pool[Math.floor(rng() * pool.length)];
          r.botTargetX = this.tmSlots[slotIdx].baseX;
          r.botTargetZ = this.tmSlots[slotIdx].baseZ;
        }
      } else {
        return { x: 0, z: 0 };
      }
    } else if (this.activeGameId === 'hot_potato') {
      const carrier = this.runners[this.hpCarrierIdx];
      if (r.seatIndex === this.hpCarrierIdx) {
        // Chase nearest non-carrier runner
        let best = this.runners[(r.seatIndex + 1) % 4];
        let bestD = Infinity;
        for (const o of this.runners) {
          if (o.seatIndex === r.seatIndex) continue;
          const d = Math.hypot(o.x - r.x, o.z - r.z);
          if (d < bestD) {
            bestD = d;
            best = o;
          }
        }
        return { x: best.x - r.x, z: best.z - r.z };
      } else {
        // Evade carrier while circling arena center
        const dx = r.x - carrier.x;
        const dz = r.z - carrier.z;
        const dist = Math.max(0.2, Math.hypot(dx, dz));
        const pullCenterX = -r.x * 0.22;
        const pullCenterZ = -r.z * 0.22;
        return { x: dx / dist + pullCenterX, z: dz / dist + pullCenterZ };
      }
    }

    const tx = r.botTargetX - r.x;
    const tz = r.botTargetZ - r.z;
    const td = Math.hypot(tx, tz);
    if (td < 0.22) return { x: 0, z: 0 };
    return { x: tx / td, z: tz / td };
  }

  // =========================================================================
  // PER-GAME STEP LOGIC
  // =========================================================================
  private stepCircuitBreaker(_dt: number, dtMs: number): void {
    this.cbTickElapsedMs += dtMs;
    if (!this.cbSpec) return;

    if (this.cbTickElapsedMs >= this.cbTickDurationMs) {
      // Score every runner at tick boundary
      this.runners.forEach((r) => {
        const padIdx = this.findCircuitPad(r.x, r.z);
        const res = scoreCircuitTick(this.cbSpec!, padIdx, r.movedSinceTick);
        r.roundRaw += res.delta;
        r.statusTag = res.ruling;
        r.rulingSummary = res.ruling;
        r.lastTickX = r.x;
        r.lastTickZ = r.z;
        r.movedSinceTick = false;
        if (r.participant.isHuman) {
          if (res.delta > 0) {
            this.sound.playLockIn();
            this.triggerBanner(`${res.ruling} +${res.delta}`, 'ok');
            this.spawnBurst(r.x, 0.35, r.z, 0x4ade80, 10, 3.0);
          } else {
            this.sound.playBuzzer();
            this.triggerBanner(`${res.ruling} ${res.delta}`, 'bad');
            this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.45);
            this.spawnBurst(r.x, 0.35, r.z, 0xef4444, 12, 3.4);
          }
        }
      });

      this.refreshCircuitPads('ok', this.cbSpec.validPadIndex);

      // Advance to next rule plate
      this.cbTickIdx++;
      this.cbTickElapsedMs = 0;
      this.cbSpec = generateCircuitTick(this.roundSeed, this.cbTickIdx);
      this.refreshCircuitPads('none');
      this.emitHudSnapshot();
    }
  }

  private findCircuitPad(x: number, z: number): number {
    for (let i = 0; i < 4; i++) {
      const c = this.cbPadCoords[i];
      if (Math.abs(x - c.x) <= 1.32 && Math.abs(z - c.z) <= 1.22) return i;
    }
    return -1;
  }

  private stepBottleChime(dt: number, dtMs: number): void {
    this.bcWaveElapsedMs += dtMs;
    if (!this.bcSpec) return;

    const t = this.bcWaveElapsedMs;
    let targetAngle = 0;
    let nextStep = this.bcCueStep;

    if (t < 900) {
      nextStep = 0; // Reference chime
      targetAngle = 0;
    } else if (t < 1600) {
      nextStep = 1; // Bottle 0
      targetAngle = 0.72;
    } else if (t < 2300) {
      nextStep = 2; // Bottle 1
      targetAngle = 0;
    } else if (t < 3000) {
      nextStep = 3; // Bottle 2
      targetAngle = -0.72;
    } else {
      nextStep = 4; // Sprint & Lock window
      targetAngle = 0;
    }

    if (this.bcStrikerPivot) {
      const k = 1 - Math.exp(-14 * dt);
      this.bcStrikerPivot.rotation.y += (targetAngle - this.bcStrikerPivot.rotation.y) * k;
    }

    if (nextStep !== this.bcCueStep) {
      this.bcCueStep = nextStep;
      this.bcBottles.forEach((b) => (b.neckRingMat.emissiveIntensity = 0.12));
      if (this.bcRefRingMat) this.bcRefRingMat.emissiveIntensity = 0.25;

      if (nextStep === 0) {
        this.sound.playBottleChime(this.bcSpec.targetHz, true);
        if (this.bcRefRingMat) this.bcRefRingMat.emissiveIntensity = 2.4;
      } else if (nextStep >= 1 && nextStep <= 3) {
        const bi = nextStep - 1;
        this.sound.playBottleChime(this.bcSpec.bottlesHz[bi], false);
        this.bcBottles[bi].neckRingMat.emissiveIntensity = 2.6;
        this.spawnBurst(
          this.bcBottles[bi].group.position.x,
          1.7,
          -2.3,
          0xeab308,
          6,
          1.8,
        );
      } else if (nextStep === 4) {
        this.bcSprintStartMs = t;
        this.runners.forEach((r) => {
          const rng = mulberry32(deriveSeed(this.roundSeed, 'bc-ai', this.bcWaveIdx, r.seatIndex));
          r.botReactDelayMs = Math.round((1.0 - r.participant.skillRating * 0.6) * 1400 + rng() * 600);
          r.botWillErr = rng() > 0.4 + r.participant.skillRating * 0.5;
          r.lockedPad = null;
          r.statusTag = 'LISTEN';
        });
      }
      this.emitHudSnapshot();
    }

    // Lock-in check during sprint phase
    if (this.bcCueStep === 4) {
      const accents = ['#38BDF8', '#EAB308', '#4ADE80'];
      for (const r of this.runners) {
        if (r.lastWaveHandled === this.bcWaveIdx) continue;
        let padIdx = -1;
        if (r.participant.isHuman && this.pendingQuickPad !== null) {
          padIdx = this.pendingQuickPad;
          r.x = this.bcPadCoords[padIdx].x;
          r.z = this.bcPadCoords[padIdx].z;
        } else {
          for (let i = 0; i < 3; i++) {
            const c = this.bcPadCoords[i];
            if (Math.abs(r.x - c.x) <= 1.1 && Math.abs(r.z - c.z) <= 1.0) {
              padIdx = i;
              break;
            }
          }
        }
        if (padIdx !== -1 && (!r.participant.isHuman || this.pendingLockAction || this.pendingQuickPad !== null || Math.abs(r.z - 2.2) < 0.72)) {
          r.lastWaveHandled = this.bcWaveIdx;
          r.lockedPad = padIdx;
          const reactionMs = Math.max(0, this.bcWaveElapsedMs - this.bcSprintStartMs);
          const ok = padIdx === this.bcSpec.correctIndex;
          const scored = scoreBottleMatch(ok, reactionMs);
          r.roundRaw += scored.delta;
          r.statusTag = scored.ruling;
          r.rulingSummary = scored.ruling;
          r.submittedAtMs = Math.round(this.elapsedMs);
          if (r.participant.isHuman) {
            drawBottlePadCanvas(this.bcPadCanvases[padIdx].ctx, String(padIdx + 1), accents[padIdx], ok ? 'ok' : 'bad');
            this.bcPadCanvases[padIdx].tex.needsUpdate = true;
            if (ok) {
              this.sound.playLockIn();
              this.triggerBanner(`MATCH +${scored.delta}`, 'ok');
              this.spawnBurst(r.x, 0.4, r.z, 0x4ade80, 10, 3.0);
            } else {
              this.sound.playBuzzer();
              this.triggerBanner('VOID — WRONG CHIME', 'bad');
            }
            this.emitHudSnapshot();
          }
        }
      }
    }

    if (this.bcWaveElapsedMs >= this.bcWaveDurationMs && this.elapsedMs < ROUND_DURATION_MS - 1200) {
      this.bcWaveIdx++;
      this.bcWaveElapsedMs = 0;
      this.bcCueStep = -1;
      this.bcSpec = generateBottleWave(this.roundSeed, this.bcWaveIdx);
      this.refreshBottleVisualsForWave();
      this.runners.forEach((r) => {
        r.z = Math.min(r.z, 0.25);
        r.lockedPad = null;
      });
      this.emitHudSnapshot();
    }
  }

  private stepEbbFlow(dt: number, dtMs: number): void {
    this.updateSwarm(dt);
    if (!this.efSpec) return;

    this.efCueElapsedMs += dtMs;
    const activeHex = this.efSpec.mode === 'ARROWS' ? 0x38bdf8 : 0xeab308;
    (['NORTH', 'SOUTH', 'EAST', 'WEST'] as Direction[]).forEach((d) => {
      const m = this.efBayLights[d];
      if (!m) return;
      m.color.setHex(0x1e2430);
      m.opacity = 0.58;
    });

    if (this.efCueElapsedMs >= this.efSpec.intervalMs) {
      this.runners.forEach((r) => {
        const lane = laneFromPosition(r, 1.55);
        const ok = lane === this.efSpec!.correctDir;
        if (ok) {
          r.roundRaw += 20;
          r.statusTag = 'LANE +20';
          r.rulingSummary = `${this.efCueIdx + 1} CUE`;
          if (r.participant.isHuman) {
            this.sound.playLockIn();
            this.triggerBanner(`LANE ${lane} +20`, 'ok');
            this.spawnBurst(r.x, 0.3, r.z, activeHex, 8, 2.5);
          }
        } else {
          r.statusTag = 'MISS';
          if (r.participant.isHuman) {
            this.sound.playBuzzer();
            this.triggerBanner(`NEED ${this.efSpec!.correctDir}`, 'warn');
          }
        }
      });

      const correctMat = this.efBayLights[this.efSpec.correctDir];
      if (correctMat) {
        correctMat.color.setHex(0x4ade80);
        correctMat.opacity = 0.85;
      }

      this.efCueIdx++;
      this.efCueElapsedMs = 0;
      this.efSpec = generateEbbCue(this.roundSeed, this.efCueIdx, this.elapsedMs);
      this.emitHudSnapshot();
    }
  }

  private updateSwarm(dt: number): void {
    if (!this.efSwarmMesh || !this.efSpec) return;
    const driftV = directionVector(this.efSpec.driftDir);
    const arrowV = directionVector(this.efSpec.arrowDir);
    const arrowAngle = Math.atan2(arrowV.x, -arrowV.z);
    const speed = 2.6 + Math.min(2.2, (this.elapsedMs / 30000) * 2.2);

    const swarmMat = this.efSwarmMesh.material as THREE.MeshStandardMaterial;
    const tint = this.efSpec.mode === 'ARROWS' ? 0x38bdf8 : 0xeab308;
    swarmMat.color.setHex(tint);
    swarmMat.emissive.setHex(tint);

    _quat.setFromAxisAngle(_axisY, -arrowAngle);
    for (let i = 0; i < this.efSwarmData.length; i++) {
      const s = this.efSwarmData[i];
      s.x += driftV.x * speed * dt;
      s.z += driftV.z * speed * dt;
      if (s.x > 4.4) s.x -= 8.8;
      if (s.x < -4.4) s.x += 8.8;
      if (s.z > 3.8) s.z -= 7.6;
      if (s.z < -3.8) s.z += 7.6;
      _pos.set(s.x, 0.14 + Math.sin(this.elapsedMs * 0.004 + s.phase) * 0.02, s.z);
      _scale.setScalar(0.85);
      _mat4.compose(_pos, _quat, _scale);
      this.efSwarmMesh.setMatrixAt(i, _mat4);
    }
    this.efSwarmMesh.instanceMatrix.needsUpdate = true;
  }

  private stepTrapdoorMemory(dt: number, dtMs: number): void {
    this.magmaTex.offset.x += dt * 0.055;
    this.magmaTex.offset.y += dt * 0.032;
    this.tmWaveElapsedMs += dtMs;
    if (!this.tmSpec) return;

    const t = this.tmWaveElapsedMs;
    if (t < 3000) {
      this.tmPhase = 'reveal';
    } else if (t < 6000) {
      if (this.tmPhase === 'reveal') {
        this.tmPhase = 'swap';
        // Hide all icons before visible swaps
        this.tmSlots.forEach((slot) => {
          drawTrapdoorIconCanvas(slot.ctx, 'hidden');
          slot.tex.needsUpdate = true;
        });
        this.sound.playTick(false);
        this.emitHudSnapshot();
      }
      // Execute kinetic visible tile swaps across the 3.0s window
      const swapCount = this.tmSpec.swaps.length;
      const segDur = 3000 / Math.max(1, swapCount);
      const sIdx = Math.min(swapCount - 1, Math.floor((t - 3000) / segDur));
      const localU = Math.min(1, ((t - 3000) - sIdx * segDur) / segDur);

      if (sIdx > this.tmSwapProgressIdx) {
        // Commit previous swap into canonical positions
        if (this.tmSwapProgressIdx >= 0) {
          const [pa, pb] = this.tmSpec.swaps[this.tmSwapProgressIdx];
          const tmp = this.tmSlots[pa];
          this.tmSlots[pa] = this.tmSlots[pb];
          this.tmSlots[pb] = tmp;
          // Re-snap base positions to slot grid
          const tilePitch = 1.9;
          [pa, pb].forEach((idx) => {
            const row = Math.floor(idx / 4);
            const col = idx % 4;
            this.tmSlots[idx].baseX = -1.5 * tilePitch + col * tilePitch;
            this.tmSlots[idx].baseZ = -1.5 * tilePitch + row * tilePitch;
            this.tmSlots[idx].pivot.position.set(this.tmSlots[idx].baseX - 0.85, 0, this.tmSlots[idx].baseZ);
          });
        }
        this.tmSwapProgressIdx = sIdx;
        this.sound.playTick(false);
      }

      const [a, b] = this.tmSpec.swaps[sIdx];
      const slotA = this.tmSlots[a];
      const slotB = this.tmSlots[b];
      const smooth = localU * localU * (3 - 2 * localU);
      const arc = Math.sin(smooth * Math.PI) * 0.42;
      const ax = slotA.baseX + (slotB.baseX - slotA.baseX) * smooth;
      const az = slotA.baseZ + (slotB.baseZ - slotA.baseZ) * smooth + arc;
      const bx = slotB.baseX + (slotA.baseX - slotB.baseX) * smooth;
      const bz = slotB.baseZ + (slotA.baseZ - slotB.baseZ) * smooth - arc;
      slotA.pivot.position.set(ax - 0.85, 0.08 * arc, az);
      slotB.pivot.position.set(bx - 0.85, 0.08 * arc, bz);
    } else if (t < 9000) {
      if (this.tmPhase === 'swap') {
        // Finalize last swap
        if (this.tmSwapProgressIdx >= 0 && this.tmSwapProgressIdx < this.tmSpec.swaps.length) {
          const [pa, pb] = this.tmSpec.swaps[this.tmSwapProgressIdx];
          const tmp = this.tmSlots[pa];
          this.tmSlots[pa] = this.tmSlots[pb];
          this.tmSlots[pb] = tmp;
          const tilePitch = 1.9;
          [pa, pb].forEach((idx) => {
            const row = Math.floor(idx / 4);
            const col = idx % 4;
            this.tmSlots[idx].baseX = -1.5 * tilePitch + col * tilePitch;
            this.tmSlots[idx].baseZ = -1.5 * tilePitch + row * tilePitch;
            this.tmSlots[idx].pivot.position.set(this.tmSlots[idx].baseX - 0.85, 0, this.tmSlots[idx].baseZ);
          });
        }
        this.tmPhase = 'sprint';
        this.triggerBanner('SPRINT TO TARGET TILE', 'info');
        this.emitHudSnapshot();
      }
    } else {
      if (this.tmPhase !== 'drop') {
        this.tmPhase = 'drop';
        if (!this.tmDroppedSounded) {
          this.tmDroppedSounded = true;
          this.sound.playHatchSlam();
          this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.55);

          // Reveal faces and hinge open all non-target / skull hatches
          const safeSet = new Set(this.tmSpec.safeSlots);
          this.tmSlots.forEach((slot, idx) => {
            drawTrapdoorIconCanvas(slot.ctx, this.tmSpec!.finalIcons[idx]);
            slot.tex.needsUpdate = true;
            if (!safeSet.has(idx)) {
              slot.targetHinge = -Math.PI * 0.52;
            }
          });

          // Evaluate survivors
          this.runners.forEach((r) => {
            const slotIdx = this.findTrapdoorSlot(r.x, r.z);
            if (slotIdx !== -1 && safeSet.has(slotIdx)) {
              r.roundRaw += 50;
              r.statusTag = 'SAFE +50';
              r.rulingSummary = 'SURVIVED';
              if (r.participant.isHuman) {
                this.sound.playLockIn();
                this.triggerBanner('SAFE HATCH +50', 'ok');
                this.spawnBurst(r.x, 0.25, r.z, 0x4ade80, 12, 3.2);
              }
            } else {
              r.dropped = true;
              r.vy = 0.5;
              r.statusTag = 'DROPPED';
              r.rulingSummary = 'FELL';
              if (r.participant.isHuman) {
                this.sound.playBuzzer();
                this.triggerBanner('TRAPDOOR DROPPED', 'bad');
                this.spawnBurst(r.x, -0.2, r.z, 0xf97316, 16, 3.8);
              }
            }
          });
          this.emitHudSnapshot();
        }
      }
    }

    // Smoothly animate hinge doors
    const hk = 1 - Math.exp(-12 * dt);
    for (const slot of this.tmSlots) {
      slot.hingeAngle += (slot.targetHinge - slot.hingeAngle) * hk;
      slot.pivot.rotation.z = slot.hingeAngle;
    }

    if (this.tmWaveElapsedMs >= this.tmWaveDurationMs && this.elapsedMs < ROUND_DURATION_MS - 2500) {
      this.startTrapdoorWave(this.tmWaveIdx + 1);
      this.emitHudSnapshot();
    }
  }

  private findTrapdoorSlot(x: number, z: number): number {
    let best = -1;
    let bestDist = 1.05;
    for (let i = 0; i < this.tmSlots.length; i++) {
      const s = this.tmSlots[i];
      const d = Math.hypot(x - s.baseX, z - s.baseZ);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  private stepHotPotato(_dt: number, dtMs: number): void {
    this.hpFuseRemainingMs -= dtMs;
    if (this.hpTagCooldownMs > 0) this.hpTagCooldownMs = Math.max(0, this.hpTagCooldownMs - dtMs);

    // Faster fuse pulse & beeps during final 5.0s
    const urgency01 = this.hpFuseRemainingMs < 5000 ? 1 - Math.max(0, this.hpFuseRemainingMs / 5000) : 0;
    if (this.hpBombRig) {
      const pulseFreq = 6 + urgency01 * 24;
      this.hpBombRig.fuseTipMat.emissiveIntensity =
        1.6 + Math.abs(Math.sin(this.elapsedMs * 0.001 * pulseFreq)) * (2.0 + urgency01 * 2.5);
      const ringScale = this.hpTagCooldownMs > 0 ? 1.15 : 0.96 + Math.sin(this.elapsedMs * 0.01) * 0.05;
      this.hpBombRig.pulseRing.scale.setScalar(ringScale);
      this.hpBombRig.pulseRingMat.color.setHex(this.hpTagCooldownMs > 0 ? 0xeceff4 : 0xef4444);
      this.hpBombRig.pulseRingMat.opacity = this.hpTagCooldownMs > 0 ? 0.72 : 0.35 + urgency01 * 0.45;
    }

    if (this.hpFuseRemainingMs < 5000 && this.hpFuseRemainingMs > 0) {
      const step = Math.floor(this.hpFuseRemainingMs / 420);
      if (step !== this.hpLastBeepStep) {
        this.hpLastBeepStep = step;
        this.sound.playFuseBeep(urgency01);
      }
    }

    // Check bomb collision transfer (dist < 0.78, 0.6s tag-back cooldown)
    const carrier = this.runners[this.hpCarrierIdx];
    for (let i = 0; i < this.runners.length; i++) {
      if (i === this.hpCarrierIdx) continue;
      const target = this.runners[i];
      if (canTransferBomb(carrier, target, this.hpTagCooldownMs)) {
        this.hpCarrierIdx = i;
        this.hpTagCooldownMs = BOMB_TAG_COOLDOWN_MS;
        this.attachBombToRunner(i);
        this.sound.playTagPass();
        this.spawnBurst(target.x, 1.1, target.z, 0xfb923c, 10, 3.0);
        this.hitstopMs = 35;
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.25);
        if (target.participant.isHuman) {
          this.triggerBanner('YOU HAVE THE BOMB', 'bad');
        } else if (carrier.participant.isHuman) {
          this.triggerBanner('BOMB PASSED', 'ok');
        }
        this.emitHudSnapshot();
        break;
      }
    }

    // Fuse detonation every 15s
    if (this.hpFuseRemainingMs <= 0) {
      const detonated = this.runners[this.hpCarrierIdx];
      this.sound.playDetonation();
      this.spawnBurst(detonated.x, 0.9, detonated.z, 0xef4444, 26, 5.2);
      this.spawnBurst(detonated.x, 0.9, detonated.z, 0xfacc15, 14, 3.6);
      this.hitstopMs = 60;
      this.shakeTrauma = 1.0;

      this.runners.forEach((r, idx) => {
        if (idx === this.hpCarrierIdx) {
          r.statusTag = 'DETONATED';
          r.rulingSummary = 'DETONATED';
          r.hitFlashMs = 350;
          if (r.participant.isHuman) {
            this.triggerBanner('DETONATED — 0 PTS', 'bad');
          }
        } else {
          r.roundRaw += 60;
          r.statusTag = 'SURVIVED +60';
          r.rulingSummary = 'SURVIVED';
          if (r.participant.isHuman) {
            this.triggerBanner('SURVIVED FUSE +60', 'ok');
          }
        }
      });

      // Arm Fuse #2 if time remains
      this.hpFuseNum++;
      this.hpFuseRemainingMs = 15000;
      this.hpLastBeepStep = -1;
      this.hpTagCooldownMs = 900;
      this.hpCarrierIdx = seededInitialCarrier(this.roundSeed, this.hpFuseNum);
      this.attachBombToRunner(this.hpCarrierIdx);
      this.emitHudSnapshot();
    }
  }

  private syncRunnerMeshes(dt: number): void {
    for (const r of this.runners) {
      r.rig.group.position.set(r.x, r.y, r.z);
      r.rig.group.rotation.y = r.facing;

      const bob = Math.abs(Math.sin(r.stride)) * 0.06;
      r.rig.torsoGroup.position.y = 0.14 + bob;
      const swing = Math.sin(r.stride) * 0.16;
      r.rig.leftFoot.position.z = swing;
      r.rig.rightFoot.position.z = -swing;

      // Subtle squash/flash feedback
      const flash = r.hitFlashMs > 0;
      r.rig.bodyMat.emissive.setHex(flash ? 0xef4444 : 0x000000);
      r.rig.bodyMat.emissiveIntensity = flash ? 1.4 : 0;

      // Hide shadow when fallen into pit
      r.rig.shadowMesh.visible = !r.dropped;
      r.rig.ringMesh.visible = !r.dropped;

      // Slight lean into movement velocity
      const tiltTarget = Math.min(0.18, Math.hypot(r.vx, r.vz) * 0.028);
      r.rig.torsoGroup.rotation.x += (tiltTarget - r.rig.torsoGroup.rotation.x) * Math.min(1, dt * 12);
    }
  }

  private updateParticles(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _mat4.makeScale(0, 0, 0);
        this.particleMesh.setMatrixAt(i, _mat4);
        continue;
      }
      p.vy -= 9.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = (1 - p.life / p.maxLife) * p.scale;
      _pos.set(p.x, p.y, p.z);
      _quat.identity();
      _scale.setScalar(Math.max(0.01, s));
      _mat4.compose(_pos, _quat, _scale);
      this.particleMesh.setMatrixAt(i, _mat4);
      this.particleMesh.setColorAt(i, p.color);
    }
    if (dirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private finishRound(): void {
    this.mode = 'frozen';
    this.emitHudSnapshot();

    const results = new Map<
      string,
      { rawDelta: number; submittedAtMs: number; ruling: string; payloadSummary: string }
    >();
    for (const r of this.runners) {
      results.set(r.participant.id, {
        rawDelta: r.roundRaw,
        submittedAtMs: r.submittedAtMs > 0 ? r.submittedAtMs : Math.round(ROUND_DURATION_MS),
        ruling: r.rulingSummary === 'READY' ? `${r.roundRaw >= 0 ? '+' : ''}${r.roundRaw} PTS` : r.rulingSummary,
        payloadSummary: `${this.activeGameId}:s${r.seatIndex}`,
      });
    }
    this.callbacks.onRoundComplete({ results });
  }

  private emitHudSnapshot(): void {
    const timeRemainingMs = Math.max(0, ROUND_DURATION_MS - this.elapsedMs);
    const seats: LiveSeatHud[] = this.runners.map((r) => ({
      id: r.participant.id,
      handle: r.participant.handle,
      seatIndex: r.seatIndex,
      tintHex: SEAT_TINTS[r.seatIndex].hex,
      isHuman: r.participant.isHuman,
      isBot: r.participant.isBot,
      roundRaw: r.roundRaw,
      totalWeighted: r.participant.totalWeightedScore,
      globalRank: r.participant.globalRank,
      statusTag: r.statusTag,
      hasBomb: this.activeGameId === 'hot_potato' && r.seatIndex === this.hpCarrierIdx,
      lockedPad: r.lockedPad,
    }));

    const snapshot: ArenaHudSnapshot = {
      gameId: this.activeGameId,
      timeRemainingMs,
      phaseLabel: 'ACTIVE ROUND',
      cueTitle: '',
      cueDetail: '',
      cueAccentHex: '#38BDF8',
      waveIndex: 1,
      waveTotal: 1,
      waveProgress: 0,
      seats,
      bannerFlash: this.bannerFlash,
    };

    if (this.activeGameId === 'circuit_breaker' && this.cbSpec) {
      snapshot.phaseLabel = `TICK ${this.cbTickIdx + 1}`;
      snapshot.cueTitle = this.cbSpec.targetLabel;
      snapshot.cueDetail =
        this.cbSpec.mode === 'FREEZE'
          ? 'Do not move until next tick'
          : this.cbSpec.mode === 'INK'
            ? 'Match font ink color, ignore the word'
            : 'Stand on pad with highest voltage';
      snapshot.cueAccentHex = this.cbSpec.targetColorHex;
      snapshot.waveIndex = this.cbTickIdx + 1;
      snapshot.waveTotal = 8;
      snapshot.waveProgress = Math.min(1, this.cbTickElapsedMs / this.cbTickDurationMs);
      snapshot.circuitCue = {
        mode: this.cbSpec.mode,
        targetLabel: this.cbSpec.targetLabel,
        targetColorHex: this.cbSpec.targetColorHex,
        tickRemainingMs: Math.max(0, this.cbTickDurationMs - this.cbTickElapsedMs),
      };
    } else if (this.activeGameId === 'bottle_chime' && this.bcSpec) {
      const listening = this.bcCueStep < 4;
      snapshot.phaseLabel = listening ? 'REFERENCE AUDIO' : 'SPRINT TO PAD';
      snapshot.cueTitle =
        this.bcCueStep === 0
          ? `REF ${Math.round(this.bcSpec.targetHz)} HZ`
          : this.bcCueStep >= 1 && this.bcCueStep <= 3
            ? `BOTTLE ${this.bcCueStep}: ${Math.round(this.bcSpec.bottlesHz[this.bcCueStep - 1])} HZ`
            : 'MATCH REFERENCE CHIME';
      snapshot.cueDetail = listening
        ? 'Watch liquid level & listen to striker'
        : 'Move to pad 1, 2, or 3 (or press 1/2/3)';
      snapshot.cueAccentHex = '#EAB308';
      snapshot.waveIndex = this.bcWaveIdx + 1;
      snapshot.waveTotal = 4;
      snapshot.waveProgress = Math.min(1, this.bcWaveElapsedMs / this.bcWaveDurationMs);
      snapshot.pitchBar = {
        targetHz: this.bcSpec.targetHz,
        bottlesHz: [...this.bcSpec.bottlesHz],
        activeIndex: this.bcCueStep === 0 ? -1 : this.bcCueStep >= 1 && this.bcCueStep <= 3 ? this.bcCueStep - 1 : -2,
      };
    } else if (this.activeGameId === 'ebb_flow' && this.efSpec) {
      snapshot.phaseLabel = this.efSpec.mode === 'ARROWS' ? 'CYAN CUE' : 'AMBER CUE';
      snapshot.cueTitle =
        this.efSpec.mode === 'ARROWS' ? 'FOLLOW ARROWS' : 'FOLLOW DRIFT';
      snapshot.cueDetail =
        this.efSpec.mode === 'ARROWS'
          ? 'Enter the lane arrows point toward'
          : 'Enter the lane the swarm drifts toward';
      snapshot.cueAccentHex = this.efSpec.mode === 'ARROWS' ? '#38BDF8' : '#EAB308';
      snapshot.waveIndex = this.efCueIdx + 1;
      snapshot.waveTotal = 12;
      snapshot.waveProgress = Math.min(1, this.efCueElapsedMs / this.efSpec.intervalMs);
      snapshot.ebbCue = {
        mode: this.efSpec.mode,
        arrowDir: this.efSpec.arrowDir,
        driftDir: this.efSpec.driftDir,
        intervalMs: this.efSpec.intervalMs,
      };
    } else if (this.activeGameId === 'trapdoor_memory' && this.tmSpec) {
      snapshot.phaseLabel = this.tmPhase.toUpperCase();
      snapshot.cueTitle = `FIND ${this.tmSpec.targetIcon.toUpperCase()}`;
      snapshot.cueDetail =
        this.tmPhase === 'reveal'
          ? 'Memorize matching tile positions'
          : this.tmPhase === 'swap'
            ? 'Track the moving hatches'
            : this.tmPhase === 'sprint'
              ? 'Stand on a safe target tile before drop'
              : 'Non-target hatches opening';
      snapshot.cueAccentHex = '#FB923C';
      snapshot.waveIndex = this.tmWaveIdx + 1;
      snapshot.waveTotal = 3;
      snapshot.waveProgress = Math.min(1, this.tmWaveElapsedMs / this.tmWaveDurationMs);
      snapshot.trapdoorCue = {
        targetIcon: this.tmSpec.targetIcon,
        phase: this.tmPhase,
      };
    } else if (this.activeGameId === 'hot_potato') {
      const carrier = this.runners[this.hpCarrierIdx];
      snapshot.phaseLabel = `FUSE ${this.hpFuseNum + 1} OF 2`;
      snapshot.cueTitle = carrier?.participant.isHuman ? 'PASS THE BOMB' : 'AVOID CARRIER';
      snapshot.cueDetail = `Carrier: ${carrier?.participant.handle ?? '—'} · +10% speed`;
      snapshot.cueAccentHex = this.hpFuseRemainingMs < 5000 ? '#EF4444' : '#F87171';
      snapshot.waveIndex = this.hpFuseNum + 1;
      snapshot.waveTotal = 2;
      snapshot.waveProgress = 1 - Math.max(0, this.hpFuseRemainingMs / 15000);
      snapshot.fuseBar = {
        fuseNumber: this.hpFuseNum + 1,
        fuseRemainingMs: Math.max(0, this.hpFuseRemainingMs),
        carrierSeatIndex: this.hpCarrierIdx,
      };
    }

    this.callbacks.onHudUpdate(snapshot);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.clearGroup(this.arenaGroup);
    this.clearGroup(this.runnersGroup);
    this.clearSpotLights();
    this.shadowTex.dispose();
    this.crateTex.dispose();
    this.magmaTex.dispose();
    Object.values(this.floorTextures).forEach((t) => t.dispose());
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
