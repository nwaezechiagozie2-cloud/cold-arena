import * as THREE from 'three';
import type { AssetId } from './types';

export interface RunnerRig {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  visorMat: THREE.MeshStandardMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  bombSocket: THREE.Object3D;
  leftFoot: THREE.Mesh;
  rightFoot: THREE.Mesh;
  torsoGroup: THREE.Group;
  shadowMesh: THREE.Mesh;
}

export interface BombRig {
  group: THREE.Group;
  fuseTipMat: THREE.MeshStandardMaterial;
  shellMat: THREE.MeshStandardMaterial;
  pulseRing: THREE.Mesh;
  pulseRingMat: THREE.MeshBasicMaterial;
}

export interface BottleRig {
  group: THREE.Group;
  glassMat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial;
  liquidMesh: THREE.Mesh;
  liquidMat: THREE.MeshStandardMaterial;
  neckRingMat: THREE.MeshStandardMaterial;
  coverMesh: THREE.Group;
  colorHex: string;
}

/**
 * Normalized bottom-center (0, 0, 0) composite runner rig.
 * Tagged with userData.assetId = 'runner' so /models/runner.glb can replace it seamlessly.
 */
export function createRunnerRig(
  seatColorHex: string,
  shadowTex: THREE.CanvasTexture,
  isHuman: boolean,
): RunnerRig {
  const group = new THREE.Group();
  group.userData.assetId = 'runner' satisfies AssetId;

  const bodyColor = new THREE.Color(seatColorHex);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.42,
    metalness: 0.15,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1b2029,
    roughness: 0.72,
    metalness: 0.35,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x0b0e14,
    roughness: 0.12,
    metalness: 0.85,
    emissive: bodyColor.clone().multiplyScalar(0.35),
    emissiveIntensity: 0.9,
  });

  // Ground contact shadow disc
  const shadowMesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.52, 24),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    }),
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.018;
  group.add(shadowMesh);

  // Subtle floor seat ring so top-down identity reads instantaneously
  const ringMat = new THREE.MeshBasicMaterial({
    color: bodyColor,
    transparent: true,
    opacity: isHuman ? 0.92 : 0.48,
    depthWrite: false,
  });
  const ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.4, isHuman ? 0.54 : 0.48, 32),
    ringMat,
  );
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.028;
  group.add(ringMesh);

  // Human directional chevron marker ahead of ring
  if (isHuman) {
    const marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.24, 3),
      new THREE.MeshBasicMaterial({ color: 0xeceff4 }),
    );
    marker.rotation.x = Math.PI / 2;
    marker.position.set(0, 0.032, 0.64);
    group.add(marker);
  }

  // Feet (stride animation)
  const footGeo = new THREE.BoxGeometry(0.18, 0.14, 0.28);
  const leftFoot = new THREE.Mesh(footGeo, trimMat);
  leftFoot.position.set(-0.14, 0.07, 0);
  leftFoot.castShadow = true;
  group.add(leftFoot);

  const rightFoot = new THREE.Mesh(footGeo, trimMat);
  rightFoot.position.set(0.14, 0.07, 0);
  rightFoot.castShadow = true;
  group.add(rightFoot);

  // Torso group for bob/squash/lean
  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.14;
  group.add(torsoGroup);

  // Main capsule hull (r=0.33)
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.44, 6, 16), bodyMat);
  hull.position.y = 0.5;
  hull.castShadow = true;
  hull.receiveShadow = true;
  torsoGroup.add(hull);

  // Shoulder harness collar (contrast dark matte metal)
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.16, 16), trimMat);
  collar.position.y = 0.52;
  collar.castShadow = true;
  torsoGroup.add(collar);

  // Dorsal pack / spine fin (3-part silhouette readability from 90° top-down)
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.2), trimMat);
  pack.position.set(0, 0.52, -0.24);
  pack.castShadow = true;
  torsoGroup.add(pack);

  // High-gloss visor facing +Z
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.2), visorMat);
  visor.position.set(0, 0.72, 0.22);
  torsoGroup.add(visor);

  // Helmet crown cap for crisp top-down contrast
  const crown = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.08, 12),
    new THREE.MeshStandardMaterial({ color: 0xeceff4, roughness: 0.3, metalness: 0.2 }),
  );
  crown.position.y = 0.98;
  torsoGroup.add(crown);

  // Carrier socket for Hot Potato bomb attachment
  const bombSocket = new THREE.Object3D();
  bombSocket.position.set(0, 1.48, 0);
  torsoGroup.add(bombSocket);

  return {
    group,
    bodyMat,
    visorMat,
    ringMesh,
    ringMat,
    bombSocket,
    leftFoot,
    rightFoot,
    torsoGroup,
    shadowMesh,
  };
}

/**
 * Composite cast-iron bomb sphere with braided fuse & pulsing crimson tip.
 * Tagged with userData.assetId = 'bomb'.
 */
export function createBombRig(): BombRig {
  const group = new THREE.Group();
  group.userData.assetId = 'bomb' satisfies AssetId;

  const shellMat = new THREE.MeshStandardMaterial({
    color: 0x16181e,
    roughness: 0.42,
    metalness: 0.78,
  });

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 16), shellMat);
  shell.position.y = 0.32;
  shell.castShadow = true;
  group.add(shell);

  // Hazard band around equator
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(0.315, 0.032, 8, 24),
    new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.5, metalness: 0.2 }),
  );
  band.rotation.x = Math.PI / 2;
  band.position.y = 0.32;
  group.add(band);

  // Collar nozzle
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.14, 0.12, 12),
    new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.35, metalness: 0.8 }),
  );
  collar.position.y = 0.64;
  group.add(collar);

  // Curved braided fuse (TubeGeometry)
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 0.68, 0),
    new THREE.Vector3(0.14, 0.88, 0.04),
    new THREE.Vector3(0.24, 0.84, 0.1),
  );
  const fuse = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 10, 0.032, 6, false),
    new THREE.MeshStandardMaterial({ color: 0x9b8061, roughness: 0.9, metalness: 0.0 }),
  );
  group.add(fuse);

  // Pulsing emissive crimson spark tip
  const fuseTipMat = new THREE.MeshStandardMaterial({
    color: 0xff5a36,
    emissive: 0xef4444,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), fuseTipMat);
  tip.position.set(0.24, 0.84, 0.1);
  group.add(tip);

  // Ground warning radius pulse (dist < 0.78 tag reach)
  const pulseRingMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const pulseRing = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.78, 36), pulseRingMat);
  pulseRing.rotation.x = -Math.PI / 2;
  pulseRing.position.y = -1.42; // relative to bombSocket (y=1.48 => sits near floor y=0.06)
  group.add(pulseRing);

  return { group, fuseTipMat, shellMat, pulseRing, pulseRingMat };
}

/**
 * Exact 1x1x1 composite cargo crate with corner steel bumpers.
 * Tagged with userData.assetId = 'crate'.
 */
export function createCrateMesh(crateTex: THREE.CanvasTexture): THREE.Group {
  const group = new THREE.Group();
  group.userData.assetId = 'crate' satisfies AssetId;

  const coreMat = new THREE.MeshStandardMaterial({
    map: crateTex,
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.12,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x262b35,
    roughness: 0.36,
    metalness: 0.82,
  });

  const core = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.94, 0.94), coreMat);
  core.position.y = 0.49;
  core.castShadow = true;
  core.receiveShadow = true;
  group.add(core);

  // Top beveled cap plate for sharp aerial silhouette
  const cap = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 1.0), steelMat);
  cap.position.y = 0.96;
  cap.castShadow = true;
  group.add(cap);

  // Base skid plate
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.06, 1.0), steelMat);
  base.position.y = 0.03;
  group.add(base);

  // Corner bumper rails
  const postGeo = new THREE.BoxGeometry(0.1, 0.96, 0.1);
  [
    [-0.45, -0.45],
    [0.45, -0.45],
    [-0.45, 0.45],
    [0.45, 0.45],
  ].forEach(([px, pz]) => {
    const post = new THREE.Mesh(postGeo, steelMat);
    post.position.set(px, 0.49, pz);
    group.add(post);
  });

  return group;
}

/**
 * Translucent glass bottle rig with liquid level representing resonant pitch.
 * Tagged with userData.assetId = 'bottle'.
 */
export function createBottleRig(
  pitchNormalized01: number,
  accentHex: string,
  isSoftwareGl: boolean,
): BottleRig {
  const group = new THREE.Group();
  group.userData.assetId = 'bottle' satisfies AssetId;

  // Lathe silhouette for real glass bottle profile
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.32, 0.0),
    new THREE.Vector2(0.35, 0.14),
    new THREE.Vector2(0.35, 0.85),
    new THREE.Vector2(0.28, 1.08),
    new THREE.Vector2(0.14, 1.24),
    new THREE.Vector2(0.14, 1.56),
    new THREE.Vector2(0.18, 1.6),
    new THREE.Vector2(0.12, 1.64),
  ];
  const latheGeo = new THREE.LatheGeometry(pts, 20);

  const tintColor = new THREE.Color(accentHex);
  const glassMat = isSoftwareGl
    ? new THREE.MeshStandardMaterial({
        color: tintColor,
        emissive: tintColor.clone().multiplyScalar(0.28),
        roughness: 0.14,
        metalness: 0.18,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    : new THREE.MeshPhysicalMaterial({
        color: tintColor,
        emissive: tintColor.clone().multiplyScalar(0.18),
        roughness: 0.08,
        metalness: 0.0,
        transmission: 0.65,
        thickness: 0.45,
        ior: 1.5,
        clearcoat: 1.0,
        attenuationColor: tintColor,
        attenuationDistance: 1.2,
        depthWrite: false,
      });

  const bottleMesh = new THREE.Mesh(latheGeo, glassMat);
  bottleMesh.renderOrder = 2;
  bottleMesh.castShadow = !isSoftwareGl;
  group.add(bottleMesh);

  // Inner liquid column height corresponds visually to pitch
  const liquidH = 0.28 + (1 - pitchNormalized01) * 0.62;
  const liquidMat = new THREE.MeshStandardMaterial({
    color: tintColor,
    emissive: tintColor,
    emissiveIntensity: 0.55,
    roughness: 0.2,
    metalness: 0.05,
  });
  const liquidMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, liquidH, 18),
    liquidMat,
  );
  liquidMesh.position.y = liquidH * 0.5 + 0.04;
  liquidMesh.renderOrder = 1;
  group.add(liquidMesh);

  // Colored collar ring around neck
  const neckRingMat = new THREE.MeshStandardMaterial({
    color: tintColor,
    emissive: tintColor,
    emissiveIntensity: 0.45,
    roughness: 0.25,
    metalness: 0.8,
  });
  const neckRing = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.042, 8, 20), neckRingMat);
  neckRing.rotation.x = Math.PI / 2;
  neckRing.position.y = 1.48;
  group.add(neckRing);

  // Weighted dark marble pedestal base
  const ped = new THREE.Mesh(
    new THREE.CylinderGeometry(0.44, 0.48, 0.1, 20),
    new THREE.MeshStandardMaterial({ color: 0x1b1f27, roughness: 0.55, metalness: 0.4 }),
  );
  ped.position.y = -0.05;
  group.add(ped);

  // Opaque matte steel cover hood (starts raised at y=3.6; slides down to y=0 to conceal bottle!)
  const coverMesh = new THREE.Group();
  const hoodMat = new THREE.MeshStandardMaterial({
    color: 0x1f242e,
    roughness: 0.46,
    metalness: 0.72,
  });
  const hoodBody = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.48, 1.78, 22), hoodMat);
  hoodBody.position.y = 0.89;
  hoodBody.castShadow = !isSoftwareGl;
  coverMesh.add(hoodBody);

  const hoodCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 0.12, 22),
    new THREE.MeshStandardMaterial({ color: 0x353d4d, roughness: 0.35, metalness: 0.82 }),
  );
  hoodCap.position.y = 1.78;
  coverMesh.add(hoodCap);

  const knob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.16, 0.2, 14),
    new THREE.MeshStandardMaterial({ color: 0x7e8796, roughness: 0.3, metalness: 0.85 }),
  );
  knob.position.y = 1.92;
  coverMesh.add(knob);

  coverMesh.position.y = 3.8;
  coverMesh.visible = false;
  coverMesh.renderOrder = 5;
  group.add(coverMesh);

  return { group, glassMat, liquidMesh, liquidMat, neckRingMat, coverMesh, colorHex: accentHex };
}
