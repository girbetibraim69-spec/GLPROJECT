import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  computeScrollProgress,
  evaluateRobotPose,
  evaluateBlinkScaleY,
  getNovaRailState,
  clamp,
  lerp,
} from '/nova-robot-core.js';

function detectSoftwareWebGL() {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createRoundedRectShape(width, height, radius) {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

function createRoundedRectHole(width, height, radius) {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const path = new THREE.Path();
  path.moveTo(-hw + r, -hh);
  path.lineTo(hw - r, -hh);
  path.quadraticCurveTo(hw, -hh, hw, -hh + r);
  path.lineTo(hw, hh - r);
  path.quadraticCurveTo(hw, hh, hw - r, hh);
  path.lineTo(-hw + r, hh);
  path.quadraticCurveTo(-hw, hh, -hw, hh - r);
  path.lineTo(-hw, -hh + r);
  path.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return path;
}

function remapExtrudeUVsToBounds(geometry) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const sizeX = Math.max(1e-5, box.max.x - box.min.x);
  const sizeY = Math.max(1e-5, box.max.y - box.min.y);
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) - box.min.x) / sizeX;
    const v = (pos.getY(i) - box.min.y) / sizeY;
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

function createConicRingTexture(maxAnisotropy) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const cx = 256;
  const cy = 256;

  if (typeof ctx.createConicGradient === 'function') {
    const grad = ctx.createConicGradient((200 * Math.PI) / 180, cx, cy);
    grad.addColorStop(0.0, '#ff3d8b');
    grad.addColorStop(0.18, '#ff5a5f');
    grad.addColorStop(0.36, '#ff8a3d');
    grad.addColorStop(0.5, '#ffb347');
    grad.addColorStop(0.68, '#ff8a3d');
    grad.addColorStop(0.84, '#ff5a5f');
    grad.addColorStop(1.0, '#ff3d8b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 512, 512);
    grad.addColorStop(0, '#ffb347');
    grad.addColorStop(0.35, '#ff8a3d');
    grad.addColorStop(0.68, '#ff5a5f');
    grad.addColorStop(1, '#ff3d8b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy || 1);
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 122);
  grad.addColorStop(0, 'rgba(20, 20, 20, 0.34)');
  grad.addColorStop(0.55, 'rgba(20, 20, 20, 0.14)');
  grad.addColorStop(1, 'rgba(20, 20, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class NovaRobotController {
  constructor() {
    this.mounted = false;
    this.active = false;
    this.paused = false;
    this.isSoftwareGl = false;
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.envRT = null;
    this.frameId = 0;
    this.clock = null;
    this.elapsedSec = 0;

    // Smoothed animation states
    this.smoothedP = 0;
    this.targetPointerX = 0;
    this.targetPointerY = 0;
    this.smoothedPointerX = 0;
    this.smoothedPointerY = 0;

    // Face canvas states
    this.faceCanvas = null;
    this.faceCtx = null;
    this.faceTexture = null;
    this.quoteMode = false;
    this.faceFadeAlpha = 1;
    this.nextBlinkAt = 3.2;
    this.blinkStartAt = -1;
    this.lastSectionIndex = -1;

    // Scene node references
    this.robotRoot = null;
    this.headGroup = null;
    this.leftArmGroup = null;
    this.rightArmGroup = null;
    this.leftForearmGroup = null;
    this.rightForearmGroup = null;
    this.lookTarget = new THREE.Vector3(0, 0.55, 0);

    // Event handler bindings
    this._onResize = this._handleResize.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onContextLost = this._handleContextLost.bind(this);
    this._onContextRestored = this._handleContextRestored.bind(this);
    this._tick = this._loopTick.bind(this);

    this._disposables = {
      geometries: [],
      materials: [],
      textures: [],
    };
  }

  _trackGeo(g) {
    this._disposables.geometries.push(g);
    return g;
  }

  _trackMat(m) {
    this._disposables.materials.push(m);
    return m;
  }

  _trackTex(t) {
    this._disposables.textures.push(t);
    return t;
  }

  mount(canvasEl) {
    if (!canvasEl) return false;
    if (this.mounted && this.canvas === canvasEl) {
      this.setActive(true);
      return true;
    }
    this.unmount();

    this.canvas = canvasEl;
    this.isSoftwareGl = detectSoftwareWebGL();

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !this.isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      console.warn('[NovaRobot] WebGL unavailable:', err);
      return false;
    }

    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();

    // Studio RoomEnvironment PMREM
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = 0.9;
    }
    roomEnv.dispose();
    pmrem.dispose();

    // Camera (30 deg FOV)
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 100);
    this.renderer.setSize(width, height, false);

    this._setupLights();
    this._buildFaceCanvas();
    this._buildRobotAndPedestal();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.clock = new THREE.Clock();
    this.elapsedSec = 0;
    this.smoothedP = this._readTargetProgress();
    this.quoteMode = this.smoothedP > 1.55;
    this.faceFadeAlpha = 1;
    this._drawFaceCanvas(1);

    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
    window.addEventListener('resize', this._onResize, { passive: true });
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });

    this.mounted = true;
    this.setActive(true);
    return true;
  }

  _setupLights() {
    // Hemisphere: sky #fff6ee, ground #d9d2c8, intensity 0.7
    const hemi = new THREE.HemisphereLight(0xfff6ee, 0xd9d2c8, 0.7);
    this.scene.add(hemi);

    // Key: directional #fff3e6 at 1.7 from (-3, 5, 4), 1024px shadow radius 6 bias -0.0005
    const key = new THREE.DirectionalLight(0xfff3e6, 1.7);
    key.position.set(-3, 5, 4);
    if (!this.isSoftwareGl) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.radius = 6;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
      key.shadow.camera.near = 1;
      key.shadow.camera.far = 16;
      key.shadow.camera.left = -4;
      key.shadow.camera.right = 4;
      key.shadow.camera.top = 4;
      key.shadow.camera.bottom = -4;
    }
    this.scene.add(key);

    // Rim: directional #fff0e6 at 1.2 from (4, 2, -4)
    const rim = new THREE.DirectionalLight(0xfff0e6, 1.2);
    rim.position.set(4, 2, -4);
    this.scene.add(rim);

    // Warm Fill: point light #ff9a6a at 2.2 from (-3.2, 1.2, 0.6), range 6
    const fill = new THREE.PointLight(0xff9a6a, 2.2, 6);
    fill.position.set(-3.2, 1.2, 0.6);
    this.scene.add(fill);
  }

  _buildFaceCanvas() {
    this.faceCanvas = document.createElement('canvas');
    this.faceCanvas.width = 512;
    this.faceCanvas.height = 512;
    this.faceCtx = this.faceCanvas.getContext('2d');
    this.faceTexture = this._trackTex(new THREE.CanvasTexture(this.faceCanvas));
    this.faceTexture.colorSpace = THREE.SRGBColorSpace;
    this.faceTexture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
  }

  _drawFaceCanvas(blinkScaleY = 1) {
    const ctx = this.faceCtx;
    if (!ctx) return;

    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, 512, 512);

    ctx.save();
    ctx.globalAlpha = clamp(this.faceFadeAlpha, 0, 1);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
    ctx.shadowBlur = 18;

    if (this.quoteMode) {
      ctx.font = '900 560px "Arial Black", "Impact", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('“', 256, 400);
    } else {
      const sy = clamp(blinkScaleY, 0.1, 1);
      // Left eye at (196, 262) radius 30 x 38
      ctx.save();
      ctx.translate(196, 262);
      ctx.scale(1, sy);
      ctx.beginPath();
      ctx.ellipse(0, 0, 30, 38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Right eye at (316, 252) radius 30 x 38
      ctx.save();
      ctx.translate(316, 252);
      ctx.scale(1, sy);
      ctx.beginPath();
      ctx.ellipse(0, 0, 30, 38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
    if (this.faceTexture) {
      this.faceTexture.needsUpdate = true;
    }
  }

  _buildRobotAndPedestal() {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy() || 1;
    const ringTex = this._trackTex(createConicRingTexture(maxAniso));
    const contactShadowTex = this._trackTex(createContactShadowTexture());

    // Materials matching spec exactly
    const matShell = this._trackMat(new THREE.MeshPhysicalMaterial({
      color: 0xeeebe6,
      roughness: 0.38,
      metalness: 0.02,
      clearcoat: 0.45,
      clearcoatRoughness: 0.3,
    }));
    const matShellLight = this._trackMat(new THREE.MeshPhysicalMaterial({
      color: 0xf8f6f2,
      roughness: 0.34,
      metalness: 0.02,
      clearcoat: 0.45,
      clearcoatRoughness: 0.3,
    }));
    const matDark = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0x1b1b1f,
      roughness: 0.55,
      metalness: 0.3,
    }));
    const matDeepDark = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0x0f0f12,
      roughness: 0.62,
      metalness: 0.25,
    }));
    const matPedestal = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0x2a2928,
      roughness: 0.9,
      metalness: 0.05,
    }));
    const matRing = this._trackMat(new THREE.MeshPhysicalMaterial({
      map: ringTex,
      emissive: 0xffffff,
      emissiveMap: ringTex,
      emissiveIntensity: 0.22,
      roughness: 0.5,
      metalness: 0.05,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
    }));
    const matScreen = this._trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x09090b,
      roughness: 0.12,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      emissive: 0xffffff,
      emissiveMap: this.faceTexture,
      emissiveIntensity: 1.6,
    }));

    const castShadow = !this.isSoftwareGl;

    // Robot Root Group
    this.robotRoot = new THREE.Group();
    this.scene.add(this.robotRoot);

    // ===== HEAD (pivots at y = 0.78, head center at +0.78 above pivot) =====
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.78, 0);
    this.robotRoot.add(this.headGroup);

    const headCenterY = 0.78;

    // Skull: RoundedBox 1.5 x 1.42 x 1.3, radius 0.2
    const skullGeo = this._trackGeo(new RoundedBoxGeometry(1.5, 1.42, 1.3, 4, 0.2));
    const skull = new THREE.Mesh(skullGeo, matShell);
    skull.position.set(0, headCenterY, 0);
    skull.castShadow = castShadow;
    skull.receiveShadow = castShadow;
    this.headGroup.add(skull);

    // Dark back block: 1.28 x 1.14 x 0.9 set back
    const backGeo = this._trackGeo(new RoundedBoxGeometry(1.28, 1.14, 0.9, 3, 0.12));
    const backBlock = new THREE.Mesh(backGeo, matDark);
    backBlock.position.set(0, headCenterY + 0.02, -0.34);
    backBlock.castShadow = castShadow;
    this.headGroup.add(backBlock);

    // Scatter 26 tiny dark circuit bars across back and top of back block (InstancedMesh)
    const barGeo = this._trackGeo(new THREE.BoxGeometry(0.16, 0.04, 0.04));
    const circuitBars = new THREE.InstancedMesh(barGeo, matDeepDark, 26);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 26; i++) {
      const seed = (i * 73.137) % 1;
      const seed2 = (i * 41.913) % 1;
      if (i < 16) {
        // Back face circuits
        dummy.position.set(
          -0.48 + (i % 4) * 0.32 + (seed - 0.5) * 0.08,
          headCenterY - 0.36 + Math.floor(i / 4) * 0.24 + (seed2 - 0.5) * 0.05,
          -0.8
        );
        dummy.rotation.set(0, 0, seed > 0.5 ? 0 : Math.PI / 2);
        dummy.scale.set(0.65 + seed * 0.85, 0.85, 0.85);
      } else {
        // Top face circuits
        const k = i - 16;
        dummy.position.set(
          -0.44 + (k % 5) * 0.22,
          headCenterY + 0.6,
          -0.55 + Math.floor(k / 5) * 0.28 + (seed - 0.5) * 0.06
        );
        dummy.rotation.set(0, seed2 > 0.5 ? 0 : Math.PI / 2, 0);
        dummy.scale.set(0.7 + seed * 0.7, 0.8, 0.9);
      }
      dummy.updateMatrix();
      circuitBars.setMatrixAt(i, dummy.matrix);
    }
    circuitBars.instanceMatrix.needsUpdate = true;
    circuitBars.computeBoundingSphere();
    this.headGroup.add(circuitBars);

    // Face ring: extruded rounded-rect frame outer 1.5 x 1.44 r 0.3, inner 1.08 x 1.02 r 0.2, depth 0.1, bevel 0.03 at z 0.6
    const ringShape = createRoundedRectShape(1.5, 1.44, 0.3);
    ringShape.holes.push(createRoundedRectHole(1.08, 1.02, 0.2));
    const ringGeo = this._trackGeo(new THREE.ExtrudeGeometry(ringShape, {
      depth: 0.1,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 3,
      curveSegments: 16,
    }));
    remapExtrudeUVsToBounds(ringGeo);
    const faceRing = new THREE.Mesh(ringGeo, matRing);
    faceRing.position.set(0, headCenterY, 0.6);
    faceRing.castShadow = castShadow;
    this.headGroup.add(faceRing);

    // Inner shell-light bezel at z = 0.62
    const bezelShape = createRoundedRectShape(1.12, 1.06, 0.22);
    bezelShape.holes.push(createRoundedRectHole(0.92, 0.86, 0.16));
    const bezelGeo = this._trackGeo(new THREE.ExtrudeGeometry(bezelShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
      curveSegments: 14,
    }));
    const bezel = new THREE.Mesh(bezelGeo, matShellLight);
    bezel.position.set(0, headCenterY, 0.62);
    this.headGroup.add(bezel);

    // Face screen: rounded plate 0.9 x 0.84 at z = 0.66
    const screenShape = createRoundedRectShape(0.9, 0.84, 0.15);
    const screenGeo = this._trackGeo(new THREE.ShapeGeometry(screenShape, 16));
    remapExtrudeUVsToBounds(screenGeo);
    const screenMesh = new THREE.Mesh(screenGeo, matScreen);
    screenMesh.position.set(0, headCenterY, 0.665);
    this.headGroup.add(screenMesh);

    // Ears: cylinder r = 0.22 on both sides + caps
    const earGeo = this._trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 24));
    const earCapGeo = this._trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 20));
    [-1, 1].forEach((side) => {
      const ear = new THREE.Mesh(earGeo, matDark);
      ear.rotation.z = Math.PI / 2;
      ear.position.set(side * 0.78, headCenterY, -0.02);
      ear.castShadow = castShadow;
      this.headGroup.add(ear);

      const cap = new THREE.Mesh(earCapGeo, matShellLight);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(side * 0.86, headCenterY, -0.02);
      this.headGroup.add(cap);
    });

    // Right-side dark half-torus cable looping down
    const cableGeo = this._trackGeo(new THREE.TorusGeometry(0.22, 0.036, 12, 24, Math.PI));
    const cable = new THREE.Mesh(cableGeo, matDeepDark);
    cable.position.set(0.86, headCenterY - 0.18, -0.04);
    cable.rotation.z = Math.PI;
    cable.rotation.y = Math.PI / 2;
    this.headGroup.add(cable);

    // ===== NECK =====
    const neckGeo = this._trackGeo(new THREE.CylinderGeometry(0.22, 0.26, 0.28, 20));
    const neck = new THREE.Mesh(neckGeo, matDark);
    neck.position.set(0, 0.69, 0);
    neck.castShadow = castShadow;
    this.robotRoot.add(neck);

    // ===== TORSO (RoundedBox 1.22 x 1.12 x 0.92, r 0.24) =====
    const torsoGeo = this._trackGeo(new RoundedBoxGeometry(1.22, 1.12, 0.92, 4, 0.24));
    const torso = new THREE.Mesh(torsoGeo, matShell);
    torso.position.set(0, 0.04, 0);
    torso.castShadow = castShadow;
    torso.receiveShadow = castShadow;
    this.robotRoot.add(torso);

    // Shell-light chest-top slab
    const chestSlabGeo = this._trackGeo(new RoundedBoxGeometry(0.92, 0.34, 0.18, 3, 0.06));
    const chestSlab = new THREE.Mesh(chestSlabGeo, matShellLight);
    chestSlab.position.set(0, 0.34, 0.42);
    chestSlab.castShadow = castShadow;
    this.robotRoot.add(chestSlab);

    // Three small emissive chest LEDs: #ff8a3d, #ff5a5f, #ff3d8b
    const ledColors = [0xff8a3d, 0xff5a5f, 0xff3d8b];
    const ledGeo = this._trackGeo(new THREE.SphereGeometry(0.036, 14, 14));
    ledColors.forEach((hex, idx) => {
      const ledMat = this._trackMat(new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 1.5,
        roughness: 0.2,
      }));
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(-0.14 + idx * 0.14, 0.34, 0.515);
      this.robotRoot.add(led);
    });

    // Two dark vertical slots with dark half-torus lips above them
    const slotGeo = this._trackGeo(new THREE.BoxGeometry(0.08, 0.34, 0.06));
    const lipGeo = this._trackGeo(new THREE.TorusGeometry(0.065, 0.022, 10, 18, Math.PI));
    [-0.22, 0.22].forEach((xPos) => {
      const slot = new THREE.Mesh(slotGeo, matDeepDark);
      slot.position.set(xPos, -0.06, 0.45);
      this.robotRoot.add(slot);

      const lip = new THREE.Mesh(lipGeo, matDark);
      lip.position.set(xPos, 0.12, 0.46);
      this.robotRoot.add(lip);
    });

    // Dark pelvis
    const pelvisGeo = this._trackGeo(new RoundedBoxGeometry(0.86, 0.26, 0.68, 3, 0.08));
    const pelvis = new THREE.Mesh(pelvisGeo, matDark);
    pelvis.position.set(0, -0.62, 0);
    pelvis.castShadow = castShadow;
    this.robotRoot.add(pelvis);

    // ===== ARMS =====
    const shoulderBallGeo = this._trackGeo(new THREE.SphereGeometry(0.17, 18, 18));
    const upperArmGeo = this._trackGeo(new RoundedBoxGeometry(0.28, 0.46, 0.28, 3, 0.08));
    const elbowBallGeo = this._trackGeo(new THREE.SphereGeometry(0.13, 16, 16));
    const forearmGeo = this._trackGeo(new RoundedBoxGeometry(0.26, 0.38, 0.26, 3, 0.08));
    const handGeo = this._trackGeo(new RoundedBoxGeometry(0.24, 0.22, 0.26, 3, 0.06));
    const thumbGeo = this._trackGeo(new RoundedBoxGeometry(0.09, 0.14, 0.1, 2, 0.03));

    [-1, 1].forEach((side) => {
      const armGroup = new THREE.Group();
      armGroup.position.set(side * 0.72, 0.34, 0);
      armGroup.rotation.z = side * 0.16;
      this.robotRoot.add(armGroup);

      const shBall = new THREE.Mesh(shoulderBallGeo, matDark);
      armGroup.add(shBall);

      const upperArm = new THREE.Mesh(upperArmGeo, matShell);
      upperArm.position.set(0, -0.28, 0);
      upperArm.castShadow = castShadow;
      armGroup.add(upperArm);

      const elbow = new THREE.Mesh(elbowBallGeo, matDark);
      elbow.position.set(0, -0.54, 0);
      armGroup.add(elbow);

      const forearmGroup = new THREE.Group();
      forearmGroup.position.set(0, -0.54, 0);
      forearmGroup.rotation.x = -0.35;
      armGroup.add(forearmGroup);

      const forearm = new THREE.Mesh(forearmGeo, matShell);
      forearm.position.set(0, -0.22, 0);
      forearm.castShadow = castShadow;
      forearmGroup.add(forearm);

      const hand = new THREE.Mesh(handGeo, matShellLight);
      hand.position.set(0, -0.46, 0.02);
      hand.castShadow = castShadow;
      forearmGroup.add(hand);

      const thumb = new THREE.Mesh(thumbGeo, matShellLight);
      thumb.position.set(-side * 0.12, -0.44, 0.12);
      thumb.rotation.z = side * 0.35;
      forearmGroup.add(thumb);

      if (side === -1) {
        this.leftArmGroup = armGroup;
        this.leftForearmGroup = forearmGroup;
      } else {
        this.rightArmGroup = armGroup;
        this.rightForearmGroup = forearmGroup;
      }
    });

    // ===== LEGS =====
    const hipBallGeo = this._trackGeo(new THREE.SphereGeometry(0.16, 16, 16));
    const legGeo = this._trackGeo(new RoundedBoxGeometry(0.32, 0.56, 0.34, 3, 0.09));
    const ankleGeo = this._trackGeo(new THREE.CylinderGeometry(0.12, 0.13, 0.14, 16));
    const footGeo = this._trackGeo(new RoundedBoxGeometry(0.36, 0.18, 0.52, 3, 0.06));

    [-0.28, 0.28].forEach((xPos) => {
      const hip = new THREE.Mesh(hipBallGeo, matDark);
      hip.position.set(xPos, -0.76, 0);
      this.robotRoot.add(hip);

      const leg = new THREE.Mesh(legGeo, matShell);
      leg.position.set(xPos, -1.06, 0);
      leg.castShadow = castShadow;
      leg.receiveShadow = castShadow;
      this.robotRoot.add(leg);

      const ankle = new THREE.Mesh(ankleGeo, matDark);
      ankle.position.set(xPos, -1.36, 0);
      this.robotRoot.add(ankle);

      const foot = new THREE.Mesh(footGeo, matShellLight);
      foot.position.set(xPos, -1.42, 0.08);
      foot.castShadow = castShadow;
      foot.receiveShadow = castShadow;
      this.robotRoot.add(foot);
    });

    // ===== PEDESTAL (1.7 x 1.6 x 1.7 box under feet at y = -2.22) =====
    const pedestalGeo = this._trackGeo(new RoundedBoxGeometry(1.7, 1.6, 1.7, 3, 0.04));
    const pedestal = new THREE.Mesh(pedestalGeo, matPedestal);
    pedestal.position.set(0, -2.31, 0);
    pedestal.receiveShadow = true;
    this.scene.add(pedestal);

    // Soft contact shadow directly under feet on top of pedestal (y = -1.505)
    const contactGeo = this._trackGeo(new THREE.PlaneGeometry(1.35, 1.35));
    const contactMat = this._trackMat(new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    }));
    const contactShadow = new THREE.Mesh(contactGeo, contactMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, -1.505, 0.04);
    this.scene.add(contactShadow);
  }

  _readTargetProgress() {
    const docHeight = Math.max(
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0
    );
    return computeScrollProgress(window.scrollY || 0, window.innerHeight || 900, docHeight);
  }

  _handleResize() {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  }

  _handlePointerMove(ev) {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.targetPointerX = clamp((ev.clientX / w) * 2 - 1, -1, 1);
    this.targetPointerY = clamp((ev.clientY / h) * 2 - 1, -1, 1);
  }

  _handleContextLost(ev) {
    ev.preventDefault();
    this.paused = true;
    this._cancelScheduledFrame();
  }

  _handleContextRestored() {
    this.paused = false;
    if (this.active) this._scheduleNextFrame(false);
  }

  _cancelScheduledFrame() {
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.frameId = 0;
    }
  }

  _afterDraw(cb) {
    if (!this.renderer) return;
    const gl = this.renderer.getContext();
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 85);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (!this.active || this.paused) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  _scheduleNextFrame(afterRender = true) {
    this._cancelScheduledFrame();
    if (!this.active || this.paused) return;
    if (this.isSoftwareGl && afterRender) {
      this._afterDraw(this._tick);
    } else {
      this.frameId = requestAnimationFrame(this._tick);
    }
  }

  _updateRailUI(sectionIndex) {
    if (sectionIndex === this.lastSectionIndex) return;
    this.lastSectionIndex = sectionIndex;
    const railState = getNovaRailState(sectionIndex);
    const pill = document.getElementById('nova-rail-floating');
    const lbl = document.getElementById('nova-rail-label');
    if (pill) {
      pill.style.top = `${railState.topPercent}%`;
    }
    if (lbl) {
      lbl.textContent = railState.label;
    }
  }

  _loopTick() {
    if (!this.active || this.paused || !this.renderer || !this.scene || !this.camera) return;

    const rawDelta = this.clock ? this.clock.getDelta() : 0.016;
    const delta = clamp(rawDelta, 0.001, 0.12);
    this.elapsedSec += delta;

    // Frame-rate normalized smoothing (~8% per 60fps frame for scroll, ~6% for pointer)
    const scrollAlpha = 1 - Math.pow(1 - 0.08, delta * 60);
    const ptrAlpha = 1 - Math.pow(1 - 0.06, delta * 60);

    const targetP = this._readTargetProgress();
    this.smoothedP = lerp(this.smoothedP, targetP, scrollAlpha);
    this.smoothedPointerX = lerp(this.smoothedPointerX, this.targetPointerX, ptrAlpha);
    this.smoothedPointerY = lerp(this.smoothedPointerY, this.targetPointerY, ptrAlpha);

    const pose = evaluateRobotPose({
      progress: this.smoothedP,
      viewportWidth: window.innerWidth || 1440,
      pointerX: this.smoothedPointerX,
      pointerY: this.smoothedPointerY,
      elapsedSec: this.elapsedSec,
    });

    // Camera placement
    this.camera.position.set(pose.camX, pose.camY, pose.camZ);
    this.lookTarget.set(0, pose.lookY, 0);
    this.camera.lookAt(this.lookTarget);

    // Body + Head + Arms kinematics
    if (this.robotRoot) {
      this.robotRoot.position.y = pose.bodyY;
      this.robotRoot.rotation.y = pose.bodyYaw;
    }
    if (this.headGroup) {
      this.headGroup.rotation.set(pose.headPitch, pose.headYaw, pose.headRoll);
    }
    if (this.leftArmGroup && this.rightArmGroup) {
      this.leftArmGroup.rotation.x = pose.leftShoulderSwing;
      this.rightArmGroup.rotation.x = pose.rightShoulderSwing;
    }
    if (this.leftForearmGroup && this.rightForearmGroup) {
      this.leftForearmGroup.rotation.x = -0.35 + pose.leftForearmSwing;
      this.rightForearmGroup.rotation.x = -0.35 + pose.rightForearmSwing;
    }

    // Face screen: Eyes blink vs Quote mode transition
    let needsFaceRedraw = false;
    if (pose.quoteMode !== this.quoteMode) {
      this.quoteMode = pose.quoteMode;
      this.faceFadeAlpha = 0.05;
      needsFaceRedraw = true;
    }
    if (this.faceFadeAlpha < 1) {
      this.faceFadeAlpha = Math.min(1, this.faceFadeAlpha + 0.05 * Math.max(1, delta * 60));
      needsFaceRedraw = true;
    }

    let blinkScaleY = 1;
    if (!this.quoteMode) {
      if (this.blinkStartAt < 0 && this.elapsedSec >= this.nextBlinkAt) {
        this.blinkStartAt = this.elapsedSec;
      }
      if (this.blinkStartAt >= 0) {
        const blinkElapsed = this.elapsedSec - this.blinkStartAt;
        if (blinkElapsed <= 0.18) {
          blinkScaleY = evaluateBlinkScaleY(blinkElapsed, 0.18);
          needsFaceRedraw = true;
        } else {
          this.blinkStartAt = -1;
          this.nextBlinkAt = this.elapsedSec + 2.5 + Math.random() * 3.0;
          blinkScaleY = 1;
          needsFaceRedraw = true;
        }
      }
    }

    if (needsFaceRedraw) {
      this._drawFaceCanvas(blinkScaleY);
    }

    this._updateRailUI(pose.sectionIndex);
    this.renderer.render(this.scene, this.camera);
    this._scheduleNextFrame(true);
  }

  setActive(isActive) {
    this.active = Boolean(isActive);
    if (!this.mounted) return;
    if (this.active && !this.paused) {
      if (this.clock) this.clock.getDelta();
      this._handleResize();
      this._loopTick();
    } else {
      this._cancelScheduledFrame();
    }
  }

  getDebugState() {
    return {
      mounted: this.mounted,
      active: this.active,
      isSoftwareGl: this.isSoftwareGl,
      smoothedP: Number(this.smoothedP.toFixed(3)),
      quoteMode: this.quoteMode,
      sectionIndex: this.lastSectionIndex,
      camZ: this.camera ? Number(this.camera.position.z.toFixed(2)) : 0,
      camY: this.camera ? Number(this.camera.position.y.toFixed(2)) : 0,
    };
  }

  unmount() {
    this.active = false;
    this.mounted = false;
    this._cancelScheduledFrame();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('pointermove', this._onPointerMove);
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
    }
    this._disposables.geometries.forEach((g) => g.dispose());
    this._disposables.materials.forEach((m) => m.dispose());
    this._disposables.textures.forEach((t) => t.dispose());
    this._disposables = { geometries: [], materials: [], textures: [] };
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this.scene = null;
    this.camera = null;
    this.canvas = null;
  }
}

const controller = new NovaRobotController();

window.GLNovaRobot = {
  mount(canvasEl) {
    return controller.mount(canvasEl || document.getElementById('nova-robot-canvas'));
  },
  setActive(flag) {
    controller.setActive(flag);
  },
  unmount() {
    controller.unmount();
  },
  getDebugState() {
    return controller.getDebugState();
  },
};

// Auto-mount immediately if Nova theme was already applied before this module resolved
if (document.documentElement.classList.contains('ui-theme-nova')) {
  const pubView = document.getElementById('public-landing-view');
  const isPubVisible = pubView && !pubView.classList.contains('hidden');
  if (isPubVisible) {
    window.GLNovaRobot.mount();
  }
}
