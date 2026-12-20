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
  BOTTLE_COLORS,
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
  drawCircuitPadCanvas,
  drawLaneSignTexture,
  drawTrapdoorIconCanvas,
} from './textures';
import {
  GAME_SPEC_MAP,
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
  eliminated: boolean;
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
  // [01] Circuit Breaker (fast-paced reverse-rule tapping gauntlet)
  private cbTickIdx = 0;
  private cbTickElapsedMs = 0;
  private cbTickDurationMs = 3200;
  private cbSpec: CircuitTickSpec | null = null;
  private cbFlipped = false;
  private cbHumanChoice: number | null = null;
  private cbHumanResult: 'pending' | 'ok' | 'bad' | 'held' | 'breach' = 'pending';
  private cbHumanStreak = 0;
  private cbLastReactionMs: number | null = null;
  private cbBotTapTimers: number[] = [];
  private cbBotDone: boolean[] = [];
  private cbBotStreaks: number[] = [0, 0, 0, 0];
  private cbFlipFlashMs = 0;
  private cbBreachFlashMs = 0;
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

  // [02] Bottle Chime (3-round covered colored bottle picker, no confirm needed!)
  private bcWaveIdx = 0;
  private bcTotalRounds = 3;
  private bcWaveElapsedMs = 0;
  private bcSpec: BottleWaveSpec | null = null;
  private bcBottles: BottleRig[] = [];
  private bcStrikerPivot: THREE.Group | null = null;
  private bcRefRingMat: THREE.MeshStandardMaterial | null = null;
  private bcPhase: 'playing_bottles' | 'covering' | 'playing_target' | 'selecting' | 'reveal' =
    'playing_bottles';
  private bcBottleStep = -1; // -1 none, 0, 1, 2
  private bcSelectedBottle: number | null = null; // null = empty initially; current bottle IS your choice!
  private bcHumanPickTimeMs = Infinity;
  private bcWinnerIdx: number | null = null;
  private bcBotPickTimers: number[] = [];
  private bcBotChoices: (number | null)[] = [];
  private bcBotPicked: boolean[] = [false, false, false, false];
  private bcSelectStartMs = 0;
  private bcSelectWindowMs = 8000;
  private bcRevealStartMs = 0;
  private bcTargetPlayed = false;
  private bcCoversY = 3.8;

  // [03] Ebb & Flow (60s elimination)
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

  // [04] Trapdoor Memory (reshuffled each round, 3->4->5->6->7->8 per flash, 4 flashes, elimination)
  private tmWaveIdx = 0;
  private tmWaveElapsedMs = 0;
  private tmWaveDurationMs = 14400;
  private tmBeatMs = 1600;
  private tmSpec: TrapdoorWaveSpec | null = null;
  private tmPrevIcons: TrapdoorWaveSpec['icons'] | undefined = undefined;
  private tmPhase: 'reveal' | 'sprint' | 'drop' = 'reveal';
  private tmRevealBeat = -1; // 0..3
  private tmRevealShown = false;
  private tmSlots: {
    pivot: THREE.Group;
    baseX: number;
    baseZ: number;
    x: number;
    z: number;
    icon: string;
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    hingeAngle: number;
    targetHinge: number;
  }[] = [];
  private tmDroppedSounded = false;

  // [05] Hot Potato (elimination)
  private hpBombRig: BombRig | null = null;
  private hpCarrierIdx = 0;
  private hpFuseNum = 0;
  private hpFuseDurationMs = 15000;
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
      if (this.activeGameId === 'bottle_chime' && this.bcPhase === 'selecting') {
        if (key === ' ' || key === 'arrowright') {
          this.cycleBottleSelection();
          return;
        }
      }
      if (this.activeGameId === 'circuit_breaker') {
        if (key === '1' || key === 'q') {
          this.tapCircuitPad(0);
          return;
        }
        if (key === '2' || key === 'w') {
          this.tapCircuitPad(1);
          return;
        }
        if (key === '3' || key === 'a') {
          this.tapCircuitPad(2);
          return;
        }
        if (key === '4' || key === 's') {
          this.tapCircuitPad(3);
          return;
        }
      }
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

  private getRoundDurationMs(): number {
    return GAME_SPEC_MAP[this.activeGameId].roundDurationMs;
  }

  private getActiveRunners(): SimRunner[] {
    return this.runners.filter((r) => !r.eliminated);
  }

  public setVirtualMove(dx: number, dz: number): void {
    this.virtualMove.x = Math.max(-1, Math.min(1, dx));
    this.virtualMove.z = Math.max(-1, Math.min(1, dz));
  }

  public triggerActionLock(): void {
    if (this.mode === 'playing') {
      if (this.activeGameId === 'bottle_chime' && this.bcPhase === 'selecting') {
        this.cycleBottleSelection();
        return;
      }
      this.pendingLockAction = true;
    }
  }

  public triggerQuickPad(index: number): void {
    if (this.mode === 'playing') this.pendingQuickPad = index;
  }

  public tapCircuitPad(padIndex: number): void {
    if (this.mode !== 'playing' || this.activeGameId !== 'circuit_breaker' || !this.cbSpec) return;
    if (this.cbHumanResult !== 'pending') return;
    const human = this.runners.find((r) => r.participant.isHuman);
    if (!human) return;

    const reactionMs = Math.max(40, Math.round(this.cbTickElapsedMs));
    const activeMode = this.cbFlipped && this.cbSpec.flippedMode ? this.cbSpec.flippedMode : this.cbSpec.mode;
    const res = scoreCircuitTick(
      this.cbSpec,
      padIndex,
      activeMode === 'FREEZE',
      reactionMs,
      this.cbHumanStreak,
      this.cbFlipped,
    );

    this.cbHumanChoice = padIndex;
    this.cbLastReactionMs = reactionMs;
    this.cbHumanStreak = res.nextStreak;
    human.roundRaw += res.delta;
    human.statusTag = res.delta > 0 ? `${res.ruling} +${res.delta}` : `${res.ruling} ${res.delta}`;
    human.rulingSummary = human.statusTag;
    human.submittedAtMs = Math.round(this.elapsedMs);

    const coord = this.cbPadCoords[padIndex];
    if (res.delta > 0) {
      this.cbHumanResult = 'ok';
      this.sound.playStreakChime(this.cbHumanStreak);
      this.triggerBanner(
        this.cbHumanStreak >= 2
          ? `LOCKED +${res.delta} · x${this.cbHumanStreak} STREAK!`
          : `LOCKED +${res.delta} (${reactionMs}ms)`,
        'ok',
      );
      this.spawnBurst(coord.x, 0.35, coord.z, 0x4ade80, 14, 3.8);
      this.refreshCircuitPads('ok', padIndex);
    } else {
      this.cbHumanResult = activeMode === 'FREEZE' ? 'breach' : 'bad';
      this.cbBreachFlashMs = 450;
      this.hitstopMs = 40;
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.72);
      this.sound.playBuzzer();
      this.triggerBanner(
        activeMode === 'FREEZE' ? `FREEZE BREACH ${res.delta}!` : `WRONG TAP ${res.delta}!`,
        'bad',
      );
      this.spawnBurst(coord.x, 0.35, coord.z, 0xef4444, 18, 4.4);
      this.refreshCircuitPads('bad', padIndex);
    }
    this.emitHudSnapshot();
  }

  public cycleBottleSelection(): void {
    if (this.mode !== 'playing' || this.activeGameId !== 'bottle_chime') return;
    if (this.bcPhase !== 'selecting' || this.bcWinnerIdx !== null) return;
    this.bcSelectedBottle = this.bcSelectedBottle === null ? 0 : (this.bcSelectedBottle + 1) % 3;
    this.bcHumanPickTimeMs = Math.max(0, this.bcWaveElapsedMs - this.bcSelectStartMs);
    const human = this.runners.find((r) => r.participant.isHuman);
    if (human) {
      human.statusTag = `${BOTTLE_COLORS[this.bcSelectedBottle].name.toUpperCase()}`;
    }
    this.sound.playTick(false);
    this.emitHudSnapshot();
  }

  public confirmBottleSelection(): void {
    // No manual confirm needed anymore — the bottle on your box IS your choice!
    this.cycleBottleSelection();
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
    const isCb = gameId === 'circuit_breaker';
    const baseH = this.computeCameraHeight(w, h) + (isCb ? 3.2 : 0);
    const zShift = isCb ? 1.55 : 0;
    this.camera.position.set(0, baseH, zShift);
    this.camera.lookAt(0, 0, zShift);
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
        eliminated: false,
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
    this.cbFlipped = false;
    this.cbHumanChoice = null;
    this.cbHumanResult = 'pending';
    this.cbHumanStreak = 0;
    this.cbLastReactionMs = null;
    this.cbBotStreaks = [0, 0, 0, 0];
    this.cbFlipFlashMs = 0;
    this.cbBreachFlashMs = 0;
    this.cbSpec = generateCircuitTick(seed, 0, 0);
    this.cbTickDurationMs = this.cbSpec.durationMs;
    this.initCircuitBotTimers();
    this.refreshCircuitPads('none');
  }

  private initCircuitBotTimers(): void {
    this.cbBotDone = this.runners.map((r) => r.participant.isHuman);
    this.cbBotTapTimers = this.runners.map((r) => {
      if (r.participant.isHuman) return Infinity;
      const rng = mulberry32(deriveSeed(this.roundSeed, 'cb-bt', this.cbTickIdx, r.seatIndex));
      return 650 + (1 - r.participant.skillRating * 0.5) * 900 + rng() * 550;
    });
  }

  private refreshCircuitPads(highlight: 'none' | 'active' | 'ok' | 'bad', flashIdx = -1): void {
    if (!this.cbSpec) return;
    const mode = this.cbFlipped && this.cbSpec.flippedMode ? this.cbSpec.flippedMode : this.cbSpec.mode;
    this.cbPadCanvases.forEach((pad, idx) => {
      const p = this.cbSpec!.pads[idx];
      const h = flashIdx === idx ? highlight : mode === 'FREEZE' && highlight !== 'none' ? highlight : 'none';
      drawCircuitPadCanvas(pad.ctx, mode, p.value, p.word, p.inkHex, h);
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

    // 3 Vividly colored glass bottles with opaque matte steel covers
    const bottleX = [-2.8, 0, 2.8];
    this.bcWaveIdx = 0;
    this.bcWaveElapsedMs = 0;
    this.bcPhase = 'playing_bottles';
    this.bcBottleStep = -1;
    this.bcSelectedBottle = null;
    this.bcHumanPickTimeMs = Infinity;
    this.bcWinnerIdx = null;
    this.bcBotPicked = [false, false, false, false];
    this.bcTargetPlayed = false;
    this.bcCoversY = 3.8;
    this.bcSpec = generateBottleWave(seed, 0);

    bottleX.forEach((bx, idx) => {
      const hz = this.bcSpec!.bottlesHz[idx];
      const norm = (hz - 330) / (830.61 - 330);
      const rig = createBottleRig(
        Math.max(0, Math.min(1, norm)),
        BOTTLE_COLORS[idx].hex,
        this.isSoftwareGl,
      );
      rig.group.position.set(bx, 0.45, -2.1);
      this.arenaGroup.add(rig.group);
      this.bcBottles.push(rig);

      if (!this.isSoftwareGl) {
        const spot = new THREE.SpotLight(0xfff4d6, 12, 14, Math.PI / 7, 0.6, 1.5);
        spot.position.set(bx, 6.2, -1.0);
        spot.target.position.set(bx, 0.6, -2.1);
        this.scene.add(spot.target);
        this.scene.add(spot);
        this.stageSpotLights.push(spot);
      }

      // Colored floor accent ring beneath each bottle pedestal
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.56, 0.72, 28),
        new THREE.MeshBasicMaterial({
          color: BOTTLE_COLORS[idx].num,
          transparent: true,
          opacity: 0.75,
        }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.set(bx, 0.46, -2.1);
      this.arenaGroup.add(halo);
    });

    // Swinging cylinder striker arm anchored on north rail
    const pivot = new THREE.Group();
    pivot.position.set(0, 1.9, -0.9);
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

    // Position runners cleanly in listening arc in front of the stage
    this.runners.forEach((r, i) => {
      r.x = -2.2 + i * 1.45;
      r.z = 1.05;
      r.facing = Math.PI;
      r.statusTag = 'LISTEN';
    });
  }

  private refreshBottleVisualsForWave(): void {
    if (!this.bcSpec) return;
    this.bcBottles.forEach((b, i) => {
      const hz = this.bcSpec!.bottlesHz[i];
      const norm = Math.max(0, Math.min(1, (hz - 330) / (830.61 - 330)));
      const h = 0.28 + (1 - norm) * 0.62;
      b.liquidMesh.scale.y = h / 0.55;
      b.liquidMesh.position.y = h * 0.5 + 0.04;
      b.neckRingMat.emissiveIntensity = 0.45;
      b.coverMesh.position.y = 3.8;
      b.coverMesh.visible = false;
    });
    this.bcCoversY = 3.8;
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

    // 4x4 grid of 16 recessed hinging tile hatches (no shuffling; 4 random reveal flashes)
    this.tmWaveIdx = 0;
    this.tmWaveElapsedMs = 0;
    this.tmPhase = 'reveal';
    this.tmRevealBeat = -1;
    this.tmRevealShown = false;
    this.tmDroppedSounded = false;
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
      // Start all hatches shuttered until each random flash reveals 3 squares
      drawTrapdoorIconCanvas(ctx, 'hidden');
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
        icon: this.tmSpec.icons[idx],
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
      r.eliminated = false;
    });

    this.tmPrevIcons = [...this.tmSpec.icons];
    this.runners.forEach((r) => {
      if (!r.eliminated) {
        r.statusTag = 'WATCH';
      }
    });
  }

  private startTrapdoorWave(waveIdx: number): void {
    this.tmWaveIdx = waveIdx;
    this.tmWaveElapsedMs = 0;
    this.tmPhase = 'reveal';
    this.tmRevealBeat = -1;
    this.tmRevealShown = false;
    this.tmDroppedSounded = false;
    // Escalate tempo slightly each round as flash count climbs 3 -> 4 -> 5 -> 6 -> 7 -> 8
    this.tmBeatMs = Math.max(1150, 1600 - waveIdx * 80);
    this.tmWaveDurationMs = this.tmBeatMs * 4 + 5000 + 2200;
    this.tmSpec = generateTrapdoorWave(this.roundSeed, waveIdx, this.tmPrevIcons);
    this.tmPrevIcons = [...this.tmSpec.icons];

    this.tmSlots.forEach((slot, idx) => {
      slot.hingeAngle = 0;
      slot.targetHinge = 0;
      slot.pivot.position.set(slot.baseX - 0.85, 0, slot.baseZ);
      slot.pivot.rotation.z = 0;
      slot.icon = this.tmSpec!.icons[idx];
      drawTrapdoorIconCanvas(slot.ctx, 'hidden');
      slot.tex.needsUpdate = true;
    });

    this.runners.forEach((r) => {
      if (!r.eliminated) {
        r.statusTag = 'WATCH';
      }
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
    this.hpFuseDurationMs = 15000;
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
    const isCb = this.activeGameId === 'circuit_breaker';
    const baseH =
      this.computeCameraHeight(
        this.renderer.domElement.clientWidth || 1440,
        this.renderer.domElement.clientHeight || 900,
      ) + (isCb ? 3.2 : 0);
    const zShift = isCb ? 1.55 : 0;
    if (this.shakeTrauma > 0.001) {
      const mag = this.shakeTrauma * this.shakeTrauma * 0.55;
      const ox = Math.sin(this.elapsedMs * 0.09) * mag;
      const oz = Math.cos(this.elapsedMs * 0.11) * mag;
      this.camera.position.set(ox, baseH, zShift + oz);
      this.camera.lookAt(ox * 0.4, 0, zShift + oz * 0.4);
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.4);
    } else {
      this.camera.position.set(0, baseH, zShift);
      this.camera.lookAt(0, 0, zShift);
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
    const roundDur = this.getRoundDurationMs();
    const remainingMs = Math.max(0, roundDur - this.elapsedMs);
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
    if (this.mode === 'playing') {
      this.stepRunnerMovement(dt, dtMs);
    }

    // Clear one-shot actions
    this.pendingLockAction = false;
    this.pendingQuickPad = null;

    // Check round deadline
    if (this.mode === 'playing' && this.elapsedMs >= roundDur) {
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
      if (r.eliminated) continue;
      if (this.activeGameId === 'bottle_chime' || this.activeGameId === 'circuit_breaker') continue;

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
        if (this.runners[i].eliminated || this.runners[j].eliminated) continue;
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
    } else if (this.activeGameId === 'bottle_chime') {
      return { x: 0, z: 0 };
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
          const chooseSafe = rng() < 0.48 + skill * 0.42;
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
      if (!carrier || carrier.eliminated) return { x: 0, z: 0 };
      if (r.seatIndex === this.hpCarrierIdx) {
        // Chase nearest non-eliminated runner
        let best: SimRunner | null = null;
        let bestD = Infinity;
        for (const o of this.runners) {
          if (o.seatIndex === r.seatIndex || o.eliminated) continue;
          const d = Math.hypot(o.x - r.x, o.z - r.z);
          if (d < bestD) {
            bestD = d;
            best = o;
          }
        }
        if (!best) return { x: 0, z: 0 };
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
    if (this.cbFlipFlashMs > 0) this.cbFlipFlashMs = Math.max(0, this.cbFlipFlashMs - dtMs);
    if (this.cbBreachFlashMs > 0) this.cbBreachFlashMs = Math.max(0, this.cbBreachFlashMs - dtMs);
    if (!this.cbSpec) return;

    // Trigger dramatic mid-round rule flip!
    if (
      !this.cbFlipped &&
      this.cbSpec.flipAtFraction !== null &&
      this.cbTickElapsedMs >= this.cbTickDurationMs * this.cbSpec.flipAtFraction
    ) {
      this.cbFlipped = true;
      this.cbFlipFlashMs = 700;
      this.hitstopMs = 30;
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.55);
      this.sound.playRuleFlip();
      this.triggerBanner(`RULE FLIP! ${this.cbSpec.flippedTargetLabel ?? ''}`, 'warn');
      this.refreshCircuitPads('none');
      this.emitHudSnapshot();
    }

    // Bots tap deterministically during the micro-tick
    const activeMode = this.cbFlipped && this.cbSpec.flippedMode ? this.cbSpec.flippedMode : this.cbSpec.mode;
    const validIdx =
      this.cbFlipped && this.cbSpec.flippedValidPadIndex !== undefined
        ? this.cbSpec.flippedValidPadIndex
        : this.cbSpec.validPadIndex;

    for (const r of this.runners) {
      if (r.participant.isHuman || this.cbBotDone[r.seatIndex]) continue;
      if (this.cbTickElapsedMs >= this.cbBotTapTimers[r.seatIndex]) {
        this.cbBotDone[r.seatIndex] = true;
        const rng = mulberry32(deriveSeed(this.roundSeed, 'cb-ai', this.cbTickIdx, r.seatIndex));
        if (activeMode === 'FREEZE') {
          const twitch = rng() > 0.52 + r.participant.skillRating * 0.42;
          const res = scoreCircuitTick(this.cbSpec, twitch ? 0 : -1, twitch, 800, this.cbBotStreaks[r.seatIndex], this.cbFlipped);
          this.cbBotStreaks[r.seatIndex] = res.nextStreak;
          if (twitch) {
            r.roundRaw += res.delta;
            r.statusTag = 'BREACH';
          } else {
            r.roundRaw += res.delta;
            r.statusTag = 'HELD';
          }
        } else {
          const ok = rng() < 0.44 + r.participant.skillRating * 0.46;
          const choice = ok ? validIdx : (validIdx + 1) % 4;
          const res = scoreCircuitTick(this.cbSpec, choice, false, this.cbTickElapsedMs, this.cbBotStreaks[r.seatIndex], this.cbFlipped);
          this.cbBotStreaks[r.seatIndex] = res.nextStreak;
          r.roundRaw += res.delta;
          r.statusTag = ok ? `LOCK +${res.delta}` : 'WRONG';
        }
      }
    }

    if (this.cbTickElapsedMs >= this.cbTickDurationMs) {
      // Score human at tick boundary if they haven't tapped yet
      const human = this.runners.find((r) => r.participant.isHuman);
      if (human && this.cbHumanResult === 'pending') {
        const res = scoreCircuitTick(
          this.cbSpec,
          -1,
          false,
          this.cbTickDurationMs,
          this.cbHumanStreak,
          this.cbFlipped,
        );
        this.cbHumanStreak = res.nextStreak;
        human.roundRaw += res.delta;
        human.statusTag = res.delta > 0 ? `${res.ruling} +${res.delta}` : `${res.ruling} ${res.delta}`;
        human.rulingSummary = human.statusTag;
        if (res.delta > 0) {
          this.cbHumanResult = 'held';
          this.sound.playStreakChime(this.cbHumanStreak);
          this.triggerBanner(`FREEZE HELD +${res.delta}!`, 'ok');
        } else {
          this.cbHumanResult = 'bad';
          this.cbBreachFlashMs = 350;
          this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.45);
          this.sound.playBuzzer();
          this.triggerBanner(`TIMEOUT ${res.delta}`, 'bad');
        }
      }

      // Advance to next rapid-fire micro-tick
      this.cbTickIdx++;
      this.cbTickElapsedMs = 0;
      this.cbFlipped = false;
      this.cbHumanChoice = null;
      this.cbHumanResult = 'pending';
      this.cbSpec = generateCircuitTick(this.roundSeed, this.cbTickIdx, this.elapsedMs);
      this.cbTickDurationMs = this.cbSpec.durationMs;
      this.initCircuitBotTimers();
      this.refreshCircuitPads('none');
      this.emitHudSnapshot();
    }
  }

  private stepBottleChime(dt: number, dtMs: number): void {
    this.bcWaveElapsedMs += dtMs;
    if (!this.bcSpec) return;

    const t = this.bcWaveElapsedMs;
    let targetAngle = 0;
    let targetCoverY = 3.8;
    let showCovers = false;

    if (this.bcPhase === 'playing_bottles') {
      let step = 0;
      if (t < 850) {
        step = 0;
        targetAngle = 0.72;
      } else if (t < 1700) {
        step = 1;
        targetAngle = 0;
      } else if (t < 2550) {
        step = 2;
        targetAngle = -0.72;
      } else {
        this.bcPhase = 'covering';
        this.bcBottleStep = -1;
        this.sound.playTick(false);
        this.emitHudSnapshot();
      }
      if (this.bcPhase === 'playing_bottles' && step !== this.bcBottleStep) {
        this.bcBottleStep = step;
        this.bcBottles.forEach((b) => (b.neckRingMat.emissiveIntensity = 0.25));
        const activeBottle = this.bcBottles[step];
        if (activeBottle) {
          activeBottle.neckRingMat.emissiveIntensity = 2.8;
          this.sound.playBottleChime(this.bcSpec.bottlesHz[step], false);
          this.spawnBurst(
            activeBottle.group.position.x,
            1.7,
            -2.1,
            BOTTLE_COLORS[step].num,
            8,
            2.0,
          );
        }
        this.emitHudSnapshot();
      }
    } else if (this.bcPhase === 'covering') {
      showCovers = true;
      targetCoverY = 0;
      if (t >= 3400) {
        this.bcPhase = 'playing_target';
        this.bcTargetPlayed = false;
        this.bcBottles.forEach((b) => (b.neckRingMat.emissiveIntensity = 0.25));
        this.emitHudSnapshot();
      }
    } else if (this.bcPhase === 'playing_target') {
      showCovers = true;
      targetCoverY = 0;
      if (!this.bcTargetPlayed) {
        this.bcTargetPlayed = true;
        this.sound.playBottleChime(this.bcSpec.targetHz, true);
        if (this.bcRefRingMat) this.bcRefRingMat.emissiveIntensity = 2.8;
      }
      if (t >= 4400) {
        this.bcPhase = 'selecting';
        this.bcSelectStartMs = t;
        this.bcSelectedBottle = null; // Box MUST start empty!
        this.bcHumanPickTimeMs = Infinity;
        this.bcWinnerIdx = null;
        if (this.bcRefRingMat) this.bcRefRingMat.emissiveIntensity = 0.3;

        // Deterministic bot choices & timestamps (no confirm button — whatever is in each box counts!)
        this.bcBotPicked = [false, false, false, false];
        this.bcBotChoices = this.runners.map((r) => {
          if (r.participant.isHuman) return null;
          const rng = mulberry32(deriveSeed(this.roundSeed, 'bc-err', this.bcWaveIdx, r.seatIndex));
          const ok = rng() < 0.38 + r.participant.skillRating * 0.44;
          return ok ? this.bcSpec!.correctIndex : (this.bcSpec!.correctIndex + 1 + (r.seatIndex % 2)) % 3;
        });
        this.bcBotPickTimers = this.runners.map((r) => {
          if (r.participant.isHuman) return Infinity;
          const rng = mulberry32(deriveSeed(this.roundSeed, 'bc-bot', this.bcWaveIdx, r.seatIndex));
          return 2200 + (1 - r.participant.skillRating * 0.5) * 2600 + rng() * 1400;
        });
        this.runners.forEach((r) => {
          r.statusTag = 'EMPTY';
        });
        this.emitHudSnapshot();
      }
    } else if (this.bcPhase === 'selecting') {
      showCovers = true;
      targetCoverY = 0;
      const selElapsed = t - this.bcSelectStartMs;

      // Mark bots as having placed a bottle inside their box (without revealing color)
      for (const r of this.runners) {
        if (r.participant.isHuman) {
          this.bcBotPicked[r.seatIndex] = this.bcSelectedBottle !== null;
        } else if (!this.bcBotPicked[r.seatIndex] && selElapsed >= this.bcBotPickTimers[r.seatIndex]) {
          this.bcBotPicked[r.seatIndex] = true;
          r.statusTag = 'SET';
        }
      }

      // Auto-resolve when timer ends — NO confirm button! The bottle currently in your box IS your choice!
      if (selElapsed >= this.bcSelectWindowMs) {
        let bestSeat: number | null = null;
        let bestTime = Infinity;
        for (const r of this.runners) {
          const choice = r.participant.isHuman ? this.bcSelectedBottle : this.bcBotChoices[r.seatIndex];
          const pickTime = r.participant.isHuman ? this.bcHumanPickTimeMs : this.bcBotPickTimers[r.seatIndex];
          if (choice === this.bcSpec.correctIndex && pickTime < bestTime) {
            bestTime = pickTime;
            bestSeat = r.seatIndex;
          }
        }

        this.bcWinnerIdx = bestSeat;
        this.bcPhase = 'reveal';
        this.bcRevealStartMs = t;

        if (bestSeat !== null) {
          const winner = this.runners[bestSeat];
          winner.roundRaw += 1;
          winner.statusTag = 'WON +1';
          winner.rulingSummary = `R${this.bcWaveIdx + 1} +1`;
          winner.submittedAtMs = Math.round(this.elapsedMs);
          if (winner.participant.isHuman) {
            this.sound.playStreakChime(2);
            this.triggerBanner('FASTEST MATCH — YOU WIN +1 PT!', 'ok');
          } else {
            this.sound.playBuzzer();
            this.triggerBanner(`${winner.participant.handle} WON ROUND ${this.bcWaveIdx + 1}`, 'warn');
          }
          const winBottle = this.bcBottles[this.bcSpec.correctIndex];
          if (winBottle) {
            this.spawnBurst(
              winBottle.group.position.x,
              1.6,
              -2.1,
              BOTTLE_COLORS[this.bcSpec.correctIndex].num,
              14,
              2.8,
            );
          }
        } else {
          this.sound.playBuzzer();
          this.triggerBanner(
            `NO WINNER · ${BOTTLE_COLORS[this.bcSpec.correctIndex].name.toUpperCase()}`,
            'info',
          );
        }
        this.emitHudSnapshot();
      }
    } else if (this.bcPhase === 'reveal') {
      showCovers = true;
      targetCoverY = 3.8;
      const winBottle = this.bcBottles[this.bcSpec.correctIndex];
      if (winBottle) winBottle.neckRingMat.emissiveIntensity = 3.0;

      if (t - this.bcRevealStartMs >= 2200) {
        if (this.bcWaveIdx + 1 >= this.bcTotalRounds) {
          this.finishRound();
          return;
        }
        this.bcWaveIdx++;
        this.bcWaveElapsedMs = 0;
        this.bcPhase = 'playing_bottles';
        this.bcBottleStep = -1;
        this.bcSelectedBottle = null;
        this.bcHumanPickTimeMs = Infinity;
        this.bcWinnerIdx = null;
        this.bcBotPicked = [false, false, false, false];
        this.bcTargetPlayed = false;
        this.bcSpec = generateBottleWave(this.roundSeed, this.bcWaveIdx);
        this.refreshBottleVisualsForWave();
        this.runners.forEach((r) => {
          r.statusTag = 'LISTEN';
        });
        this.emitHudSnapshot();
      }
    }

    // Smoothly animate striker arm & opaque steel bottle covers
    if (this.bcStrikerPivot) {
      const k = 1 - Math.exp(-14 * dt);
      this.bcStrikerPivot.rotation.y += (targetAngle - this.bcStrikerPivot.rotation.y) * k;
    }
    const ck = 1 - Math.exp(-10 * dt);
    this.bcCoversY += (targetCoverY - this.bcCoversY) * ck;
    this.bcBottles.forEach((b) => {
      b.coverMesh.visible = showCovers;
      b.coverMesh.position.y = this.bcCoversY;
    });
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
      const prevDir = this.efSpec.correctDir;
      this.runners.forEach((r) => {
        if (r.eliminated) return;
        const lane = laneFromPosition(r, 1.55);
        const ok = lane === prevDir;
        if (ok) {
          r.roundRaw += 20;
          r.statusTag = 'SAFE +20';
          r.rulingSummary = `${this.efCueIdx + 1} CUE`;
          if (r.participant.isHuman) {
            this.sound.playLockIn();
            this.triggerBanner(`LANE ${lane} +20`, 'ok');
            this.spawnBurst(r.x, 0.3, r.z, activeHex, 8, 2.5);
          }
        } else {
          r.eliminated = true;
          r.dropped = true;
          r.vy = -1.2;
          r.statusTag = 'ELIMINATED';
          r.rulingSummary = `OUT W${this.efCueIdx + 1}`;
          r.submittedAtMs = Math.round(this.elapsedMs);
          this.spawnBurst(r.x, 0.35, r.z, 0xef4444, 16, 3.6);
          if (r.participant.isHuman) {
            this.sound.playBuzzer();
            this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.65);
            this.triggerBanner(`ELIMINATED — NEED ${prevDir}`, 'bad');
          }
        }
      });

      const correctMat = this.efBayLights[prevDir];
      if (correctMat) {
        correctMat.color.setHex(0x4ade80);
        correctMat.opacity = 0.85;
      }

      const active = this.getActiveRunners();
      if (active.length <= 1) {
        if (active.length === 1) {
          active[0].roundRaw += 40;
          active[0].statusTag = 'WINNER +40';
          active[0].rulingSummary = 'LAST STANDING';
          this.triggerBanner(`${active[0].participant.handle} WINS ROUND!`, 'ok');
        }
        this.emitHudSnapshot();
        this.finishRound();
        return;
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
    const speed = 2.6 + Math.min(2.6, (this.elapsedMs / 56000) * 2.6);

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
    const revealEndMs = this.tmBeatMs * 4;
    const sprintEndMs = revealEndMs + 5000;
    if (t < revealEndMs) {
      // 4 sequential random reveal beats flashing `flashCount` (3 -> 4 -> 5 -> 6 -> 7 -> 8) squares!
      this.tmPhase = 'reveal';
      const beat = Math.min(3, Math.floor(t / this.tmBeatMs));
      const localMs = t - beat * this.tmBeatMs;
      const shouldShow = localMs < this.tmBeatMs * 0.72;

      if (beat !== this.tmRevealBeat || shouldShow !== this.tmRevealShown) {
        this.tmRevealBeat = beat;
        this.tmRevealShown = shouldShow;
        const batchSet = new Set(shouldShow ? this.tmSpec.revealBatches[beat] : []);
        this.tmSlots.forEach((slot, idx) => {
          drawTrapdoorIconCanvas(slot.ctx, batchSet.has(idx) ? this.tmSpec!.icons[idx] : 'hidden');
          slot.tex.needsUpdate = true;
        });
        if (shouldShow) {
          this.sound.playTick(false);
        }
        this.emitHudSnapshot();
      }
    } else if (t < sprintEndMs) {
      // Show target object on the board and let players sprint to a matching square!
      if (this.tmPhase === 'reveal') {
        this.tmPhase = 'sprint';
        this.tmSlots.forEach((slot) => {
          drawTrapdoorIconCanvas(slot.ctx, 'hidden');
          slot.tex.needsUpdate = true;
        });
        this.sound.playTick(true);
        this.triggerBanner(`FIND ${this.tmSpec.targetIcon.toUpperCase()}!`, 'warn');
        this.emitHudSnapshot();
      }
    } else {
      if (this.tmPhase !== 'drop') {
        this.tmPhase = 'drop';
        if (!this.tmDroppedSounded) {
          this.tmDroppedSounded = true;
          this.sound.playHatchSlam();
          this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.65);

          // Reveal all 16 faces and hinge open all non-target hatches
          const safeSet = new Set(this.tmSpec.safeSlots);
          this.tmSlots.forEach((slot, idx) => {
            drawTrapdoorIconCanvas(slot.ctx, this.tmSpec!.icons[idx]);
            slot.tex.needsUpdate = true;
            if (!safeSet.has(idx)) {
              slot.targetHinge = -Math.PI * 0.52;
            }
          });

          // Evaluate active runners; off-target runners fall & are eliminated
          this.runners.forEach((r) => {
            if (r.eliminated) return;
            const slotIdx = this.findTrapdoorSlot(r.x, r.z);
            if (slotIdx !== -1 && safeSet.has(slotIdx)) {
              r.roundRaw += 50;
              r.statusTag = 'SAFE +50';
              r.rulingSummary = 'SURVIVED';
              if (r.participant.isHuman) {
                this.sound.playStreakChime(this.tmWaveIdx + 1);
                this.triggerBanner('SAFE HATCH +50', 'ok');
                this.spawnBurst(r.x, 0.25, r.z, 0x4ade80, 12, 3.2);
              }
            } else {
              r.dropped = true;
              r.eliminated = true;
              r.vy = 0.5;
              r.statusTag = 'ELIMINATED';
              r.rulingSummary = `DROPPED W${this.tmWaveIdx + 1}`;
              r.submittedAtMs = Math.round(this.elapsedMs);
              if (r.participant.isHuman) {
                this.sound.playBuzzer();
                this.triggerBanner('FELL OFF — ELIMINATED', 'bad');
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

    if (this.tmWaveElapsedMs >= this.tmWaveDurationMs) {
      const active = this.getActiveRunners();
      if (active.length <= 1 || this.tmWaveIdx >= 5) {
        if (active.length === 1) {
          active[0].roundRaw += 40;
          active[0].statusTag = 'WINNER +40';
          active[0].rulingSummary = 'LAST STANDING';
        }
        this.emitHudSnapshot();
        this.finishRound();
        return;
      }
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

    // Check bomb collision transfer strictly among active (non-eliminated) runners
    const carrier = this.runners[this.hpCarrierIdx];
    if (carrier && !carrier.eliminated) {
      for (let i = 0; i < this.runners.length; i++) {
        if (i === this.hpCarrierIdx) continue;
        const target = this.runners[i];
        if (target.eliminated) continue;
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
    }

    // Fuse detonation eliminates the carrier!
    if (this.hpFuseRemainingMs <= 0) {
      const detonated = this.runners[this.hpCarrierIdx];
      this.sound.playDetonation();
      if (detonated) {
        this.spawnBurst(detonated.x, 0.9, detonated.z, 0xef4444, 26, 5.2);
        this.spawnBurst(detonated.x, 0.9, detonated.z, 0xfacc15, 14, 3.6);
      }
      this.hitstopMs = 60;
      this.shakeTrauma = 1.0;

      // Detach bomb from eliminated carrier
      if (this.hpBombRig && this.hpBombRig.group.parent) {
        this.hpBombRig.group.parent.remove(this.hpBombRig.group);
      }

      this.runners.forEach((r, idx) => {
        if (r.eliminated) return;
        if (idx === this.hpCarrierIdx) {
          r.eliminated = true;
          r.statusTag = 'ELIMINATED';
          r.rulingSummary = `ELIMINATED F${this.hpFuseNum + 1}`;
          r.submittedAtMs = Math.round(this.elapsedMs);
          r.hitFlashMs = 350;
          if (r.participant.isHuman) {
            this.triggerBanner('BLOWN UP — ELIMINATED', 'bad');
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

      const survivors = this.getActiveRunners();
      if (survivors.length <= 1) {
        if (survivors.length === 1) {
          survivors[0].roundRaw += 40;
          survivors[0].statusTag = 'WINNER +40';
          survivors[0].rulingSummary = 'LAST STANDING';
          this.triggerBanner(`${survivors[0].participant.handle} WINS!`, 'ok');
        }
        this.emitHudSnapshot();
        this.finishRound();
        return;
      }

      // Arm next fuse (escalating: 15s -> 12s -> 10s) on a surviving runner
      this.hpFuseNum++;
      const durations = [15000, 12000, 10000];
      this.hpFuseDurationMs = durations[Math.min(durations.length - 1, this.hpFuseNum)];
      this.hpFuseRemainingMs = this.hpFuseDurationMs;
      this.hpLastBeepStep = -1;
      this.hpTagCooldownMs = 900;
      const pick = seededInitialCarrier(this.roundSeed, this.hpFuseNum) % survivors.length;
      this.hpCarrierIdx = survivors[pick].seatIndex;
      this.attachBombToRunner(this.hpCarrierIdx);
      this.emitHudSnapshot();
    }
  }

  private syncRunnerMeshes(dt: number): void {
    for (const r of this.runners) {
      const hideCompletely = r.eliminated && !r.dropped;
      r.rig.group.visible = !hideCompletely;
      if (hideCompletely) continue;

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
    if (this.mode === 'frozen') return;
    this.mode = 'frozen';
    this.emitHudSnapshot();

    const roundDur = this.getRoundDurationMs();
    const results = new Map<
      string,
      { rawDelta: number; submittedAtMs: number; ruling: string; payloadSummary: string }
    >();
    for (const r of this.runners) {
      results.set(r.participant.id, {
        rawDelta: r.roundRaw,
        submittedAtMs: r.submittedAtMs > 0 ? r.submittedAtMs : Math.round(roundDur),
        ruling: r.rulingSummary === 'READY' ? `${r.roundRaw >= 0 ? '+' : ''}${r.roundRaw} PTS` : r.rulingSummary,
        payloadSummary: `${this.activeGameId}:s${r.seatIndex}`,
      });
    }
    this.callbacks.onRoundComplete({ results });
  }

  private emitHudSnapshot(): void {
    const roundDur = this.getRoundDurationMs();
    const timeRemainingMs = Math.max(0, roundDur - this.elapsedMs);
    const survivorsLeft = this.getActiveRunners().length;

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
      hasBomb: this.activeGameId === 'hot_potato' && !r.eliminated && r.seatIndex === this.hpCarrierIdx,
      eliminated: r.eliminated,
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
      const activeMode = this.cbFlipped && this.cbSpec.flippedMode ? this.cbSpec.flippedMode : this.cbSpec.mode;
      const activeLabel = this.cbFlipped && this.cbSpec.flippedTargetLabel ? this.cbSpec.flippedTargetLabel : this.cbSpec.targetLabel;
      const activeColor = this.cbFlipped && this.cbSpec.flippedTargetColorHex ? this.cbSpec.flippedTargetColorHex : this.cbSpec.targetColorHex;
      const validIdx =
        this.cbFlipped && this.cbSpec.flippedValidPadIndex !== undefined
          ? this.cbSpec.flippedValidPadIndex
          : this.cbSpec.validPadIndex;

      snapshot.phaseLabel = `TICK ${this.cbTickIdx + 1}${this.cbHumanStreak >= 2 ? ` · x${this.cbHumanStreak}` : ''}`;
      snapshot.cueTitle = activeLabel;
      snapshot.cueDetail =
        activeMode === 'FREEZE'
          ? 'DO NOT TAP — hold still to survive!'
          : activeMode === 'INK'
            ? 'Tap font INK color · Ignore the word!'
            : activeMode === 'WORD'
              ? 'Tap the WORD text · Ignore ink color!'
              : activeMode === 'LOWEST'
                ? 'REVERSE! Tap the LOWEST voltage!'
                : 'Tap the HIGHEST voltage!';
      snapshot.cueAccentHex = activeColor;
      snapshot.waveIndex = this.cbTickIdx + 1;
      snapshot.waveTotal = 18;
      snapshot.waveProgress = Math.min(1, this.cbTickElapsedMs / this.cbTickDurationMs);
      snapshot.intensityFlash =
        this.cbBreachFlashMs > 0
          ? 'breach'
          : this.cbFlipFlashMs > 0
            ? 'flip'
            : activeMode === 'FREEZE'
              ? 'freeze'
              : timeRemainingMs <= 5000
                ? 'urgent'
                : null;
      snapshot.circuitCue = {
        mode: activeMode,
        targetLabel: activeLabel,
        targetColorHex: activeColor,
        tickRemainingMs: Math.max(0, this.cbTickDurationMs - this.cbTickElapsedMs),
        tickDurationMs: this.cbTickDurationMs,
        flipped: this.cbFlipped,
        streak: this.cbHumanStreak,
        lastReactionMs: this.cbLastReactionMs,
        humanChoice: this.cbHumanChoice,
        humanResult: this.cbHumanResult,
        validPadIndex: this.cbHumanResult !== 'pending' ? validIdx : -1,
        pads: this.cbSpec.pads.map((p, index) => ({ index, ...p })),
      };
    } else if (this.activeGameId === 'bottle_chime' && this.bcSpec) {
      const winner = this.bcWinnerIdx !== null ? this.runners[this.bcWinnerIdx] : null;
      const selElapsed = this.bcPhase === 'selecting' ? this.bcWaveElapsedMs - this.bcSelectStartMs : 0;
      const selRemaining = Math.max(0, this.bcSelectWindowMs - selElapsed);
      snapshot.phaseLabel = `ROUND ${this.bcWaveIdx + 1}/${this.bcTotalRounds}`;
      if (this.bcPhase === 'playing_bottles') {
        snapshot.cueTitle =
          this.bcBottleStep >= 0
            ? `BOTTLE ${this.bcBottleStep + 1} · ${BOTTLE_COLORS[this.bcBottleStep].name.toUpperCase()}`
            : 'LISTEN TO BOTTLES';
        snapshot.cueDetail = 'Watch colors & remember each note';
      } else if (this.bcPhase === 'covering') {
        snapshot.cueTitle = 'COVERING BOTTLES';
        snapshot.cueDetail = 'Concealing all 3 bottles before target note';
      } else if (this.bcPhase === 'playing_target') {
        snapshot.cueTitle = 'TARGET NOTE';
        snapshot.cueDetail = 'Listen closely while bottles are covered';
      } else if (this.bcPhase === 'selecting') {
        snapshot.cueTitle = 'PICK YOUR BOTTLE';
        snapshot.cueDetail = 'Bottle in your box auto-locks at 0.0s';
      } else {
        snapshot.cueTitle = winner ? `${winner.participant.handle} +1 PT` : 'REVEAL';
        snapshot.cueDetail = `Answer: ${BOTTLE_COLORS[this.bcSpec.correctIndex].name} bottle`;
      }
      snapshot.cueAccentHex = '#EAB308';
      snapshot.waveIndex = this.bcWaveIdx + 1;
      snapshot.waveTotal = this.bcTotalRounds;
      snapshot.waveProgress =
        this.bcPhase === 'selecting'
          ? Math.min(1, selElapsed / this.bcSelectWindowMs)
          : Math.min(1, this.bcWaveElapsedMs / 12400);
      snapshot.bottleSelection = {
        phase: this.bcPhase,
        roundNumber: this.bcWaveIdx + 1,
        totalRounds: this.bcTotalRounds,
        bottlesColors: BOTTLE_COLORS.map((c) => c.hex),
        bottlesNames: BOTTLE_COLORS.map((c) => c.name),
        selectedIndex: this.bcSelectedBottle,
        selectRemainingMs: selRemaining,
        selectWindowMs: this.bcSelectWindowMs,
        winnerHandle: winner?.participant.handle ?? null,
        revealCorrectIndex: this.bcPhase === 'reveal' ? this.bcSpec.correctIndex : null,
        targetHz: this.bcSpec.targetHz,
        seatPicked: [...this.bcBotPicked],
      };
    } else if (this.activeGameId === 'ebb_flow' && this.efSpec) {
      snapshot.phaseLabel = `${survivorsLeft} LEFT · ${this.efSpec.mode === 'ARROWS' ? 'CYAN' : 'AMBER'}`;
      snapshot.cueTitle =
        this.efSpec.mode === 'ARROWS' ? 'FOLLOW ARROWS' : 'FOLLOW DRIFT';
      snapshot.cueDetail =
        this.efSpec.mode === 'ARROWS'
          ? `Elimination · Reach lane arrows point (${survivorsLeft} alive)`
          : `Elimination · Reach lane swarm drifts (${survivorsLeft} alive)`;
      snapshot.cueAccentHex = this.efSpec.mode === 'ARROWS' ? '#38BDF8' : '#EAB308';
      snapshot.waveIndex = this.efCueIdx + 1;
      snapshot.waveTotal = 18;
      snapshot.waveProgress = Math.min(1, this.efCueElapsedMs / this.efSpec.intervalMs);
      snapshot.intensityFlash = timeRemainingMs <= 5000 ? 'urgent' : null;
      snapshot.ebbCue = {
        mode: this.efSpec.mode,
        arrowDir: this.efSpec.arrowDir,
        driftDir: this.efSpec.driftDir,
        intervalMs: this.efSpec.intervalMs,
        survivorsLeft,
      };
    } else if (this.activeGameId === 'trapdoor_memory' && this.tmSpec) {
      if (this.tmPhase === 'reveal') {
        const beatNum = Math.max(1, this.tmRevealBeat + 1);
        snapshot.phaseLabel = `R${this.tmWaveIdx + 1} · ${this.tmSpec.flashCount} TILES`;
        snapshot.cueTitle = `MEMORIZE (${beatNum}/4)`;
        snapshot.cueDetail = `Reshuffled! ${this.tmSpec.flashCount} squares per flash · ${survivorsLeft} alive`;
      } else if (this.tmPhase === 'sprint') {
        snapshot.phaseLabel = 'RUN TO TARGET';
        snapshot.cueTitle = `FIND ${this.tmSpec.targetIcon.toUpperCase()}`;
        snapshot.cueDetail = `Stand on a matching square or fall! (${survivorsLeft} alive)`;
      } else {
        snapshot.phaseLabel = 'HATCHES OPEN';
        snapshot.cueTitle = `TARGET: ${this.tmSpec.targetIcon.toUpperCase()}`;
        snapshot.cueDetail = `${survivorsLeft} survivor${survivorsLeft === 1 ? '' : 's'} remaining`;
      }
      snapshot.cueAccentHex = '#FB923C';
      snapshot.waveIndex = this.tmWaveIdx + 1;
      snapshot.waveTotal = 6;
      snapshot.waveProgress = Math.min(1, this.tmWaveElapsedMs / this.tmWaveDurationMs);
      snapshot.trapdoorCue = {
        targetIcon: this.tmPhase === 'reveal' ? null : this.tmSpec.targetIcon,
        phase: this.tmPhase,
        revealBeat: Math.max(1, this.tmRevealBeat + 1),
        flashCount: this.tmSpec.flashCount,
        waveNumber: this.tmWaveIdx + 1,
      };
    } else if (this.activeGameId === 'hot_potato') {
      const carrier = this.runners[this.hpCarrierIdx];
      snapshot.phaseLabel = `FUSE ${this.hpFuseNum + 1} · ${survivorsLeft} LEFT`;
      snapshot.cueTitle = carrier?.participant.isHuman ? 'PASS THE BOMB' : 'AVOID CARRIER';
      snapshot.cueDetail = `Carrier: ${carrier?.participant.handle ?? '—'} · Detonation eliminates!`;
      snapshot.cueAccentHex = this.hpFuseRemainingMs < 5000 ? '#EF4444' : '#F87171';
      snapshot.waveIndex = this.hpFuseNum + 1;
      snapshot.waveTotal = 3;
      snapshot.waveProgress = 1 - Math.max(0, this.hpFuseRemainingMs / this.hpFuseDurationMs);
      snapshot.intensityFlash = this.hpFuseRemainingMs < 5000 ? 'urgent' : null;
      snapshot.fuseBar = {
        fuseNumber: this.hpFuseNum + 1,
        fuseRemainingMs: Math.max(0, this.hpFuseRemainingMs),
        carrierSeatIndex: this.hpCarrierIdx,
        survivorsLeft,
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
