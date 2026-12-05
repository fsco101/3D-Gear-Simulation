/**
 * Renderer, camera, orbit controls, lighting, floor, gearbox housing plate
 * with bearing bosses, and resize handling. Camera moves are eased.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { approach } from '../gears/motion';

/** Three-quarter view: shows the helical teeth and the depth of the gears. */
const DEFAULT_VIEW_DIR = new THREE.Vector3(0.5, 0.38, 1).normalize();
const CAMERA_EASE = 0.3; // s

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
  readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight(0xfff4e8, 2.4);
  private readonly floor: THREE.Mesh;
  private readonly plate: THREE.Mesh;
  private readonly housingMat = new THREE.MeshStandardMaterial({ color: 0x4b5159, metalness: 0.25, roughness: 0.78 });
  private readonly bearingMat = new THREE.MeshStandardMaterial({ color: 0x3a3e44, metalness: 0.85, roughness: 0.3 });
  private readonly bosses = new THREE.Group();
  /** Where the camera is easing to, if anywhere. */
  private cameraGoal: THREE.Vector3 | null = null;
  private fitDistance = 10;
  private framed = false;

  constructor(private readonly container: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene.background = new THREE.Color(0x14171c);
    this.scene.fog = new THREE.Fog(0x14171c, 25, 60);

    // Image-based lighting: polished steel needs something to reflect.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;

    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x2a2520, 0.45));
    this.sun.position.set(6, 10, 9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.015;
    this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight(0x9ab8ff, 1.0);
    rim.position.set(-8, 5, -4);
    this.scene.add(rim);

    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x1d2025, roughness: 0.92 }),
    );
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    // Gearbox housing wall (cast aluminium) behind the gears.
    this.plate = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.housingMat);
    this.plate.receiveShadow = true;
    this.plate.castShadow = true;
    this.scene.add(this.plate, this.bosses);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 50;
    // The user taking the camera cancels any automatic move.
    this.controls.addEventListener('start', () => (this.cameraGoal = null));
    this.camera.position.copy(DEFAULT_VIEW_DIR).multiplyScalar(10);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  /**
   * Fit floor, housing, shadows and camera to the gear pair (centred at x = 0).
   * The first call frames the view; later calls only ease the camera out if
   * the gears no longer fit, so changing gears never makes the view jump.
   */
  layout(halfWidth: number, maxRadius: number, plateZ: number, plateDepth: number) {
    this.floor.position.y = -maxRadius - 0.6;
    this.plate.scale.set(halfWidth * 2 + 1.2, maxRadius * 2 + 1.2, plateDepth);
    this.plate.position.set(0, this.floor.position.y + this.plate.scale.y / 2, plateZ - plateDepth / 2);

    const s = this.sun.shadow.camera;
    const ext = halfWidth + 2;
    s.left = -ext;
    s.right = ext;
    s.top = ext;
    s.bottom = -ext;
    s.near = 0.5;
    s.far = 40;
    s.updateProjectionMatrix();

    const radius = Math.hypot(halfWidth + 0.6, maxRadius + 0.6);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hFov = Math.atan(Math.tan(vFov) * this.camera.aspect);
    this.fitDistance = (radius / Math.sin(Math.min(vFov, hFov))) * 1.05;

    if (!this.framed) {
      this.framed = true;
      this.camera.position.copy(DEFAULT_VIEW_DIR).multiplyScalar(this.fitDistance);
      this.controls.update();
    } else if (this.camera.position.distanceTo(this.controls.target) < this.fitDistance * 0.98) {
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.cameraGoal = dir.multiplyScalar(this.fitDistance).add(this.controls.target);
    }
  }

  /** Ease back to the default three-quarter view. */
  resetView() {
    this.controls.target.set(0, 0, 0);
    this.cameraGoal = DEFAULT_VIEW_DIR.clone().multiplyScalar(this.fitDistance);
  }

  /** Bearing bosses on the housing wall, one per shaft. */
  setShafts(shafts: { x: number; radius: number }[], plateZ: number) {
    for (const c of [...this.bosses.children]) {
      (c as THREE.Mesh).geometry.dispose();
      c.removeFromParent();
    }
    const depth = 0.28;
    for (const { x, radius } of shafts) {
      const boss = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 2.3, radius * 2.5, depth, 48).rotateX(Math.PI / 2),
        this.housingMat,
      );
      boss.position.set(x, 0, plateZ + depth / 2);
      const bearing = new THREE.Mesh(new THREE.RingGeometry(radius * 1.02, radius * 1.75, 48), this.bearingMat);
      bearing.position.set(x, 0, plateZ + depth + 0.002);
      for (const m of [boss, bearing]) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      this.bosses.add(boss, bearing);
    }
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number) {
    if (this.cameraGoal) {
      const p = this.camera.position;
      p.set(
        approach(p.x, this.cameraGoal.x, dt, CAMERA_EASE),
        approach(p.y, this.cameraGoal.y, dt, CAMERA_EASE),
        approach(p.z, this.cameraGoal.z, dt, CAMERA_EASE),
      );
      if (p.distanceTo(this.cameraGoal) < 1e-3) this.cameraGoal = null;
    }
    this.controls.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
