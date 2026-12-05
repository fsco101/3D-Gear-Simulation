/**
 * Renderer, camera, orbit controls, lighting, floor, HTML labels and resize
 * handling. Camera moves are eased.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { approach } from '../gears/motion';

/** Three-quarter view from the front, slightly above. */
const DEFAULT_VIEW_DIR = new THREE.Vector3(0.55, 0.45, 1).normalize();
const CAMERA_EASE = 0.3; // s

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly labels: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 1, 0.1, 300);
  readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight(0xfff4e8, 2.4);
  private readonly floor: THREE.Mesh;
  private cameraGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private home = { pos: new THREE.Vector3(), target: new THREE.Vector3() };

  constructor(private readonly container: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.localClippingEnabled = true; // for the cut-away housing
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'label-layer';
    container.appendChild(this.labels.domElement);

    this.scene.background = new THREE.Color(0x14171c);
    this.scene.fog = new THREE.Fog(0x14171c, 45, 110);

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;

    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x2a2520, 0.45));
    this.sun.position.set(8, 16, 14);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight(0x9ab8ff, 1.0);
    rim.position.set(-10, 6, -6);
    this.scene.add(rim);

    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(80, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x1d2025, roughness: 0.92 }),
    );
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 80;
    this.controls.addEventListener('start', () => (this.cameraGoal = null));

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  /** Frame a bounding box: floor under it, shadows over it, camera on it. */
  frame(box: THREE.Box3) {
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    this.floor.position.y = box.min.y - 0.4;

    const ext = size.length() / 2 + 1;
    const s = this.sun.shadow.camera;
    s.left = -ext;
    s.right = ext;
    s.top = ext;
    s.bottom = -ext;
    s.near = 1;
    s.far = 80;
    s.updateProjectionMatrix();
    this.sun.target.position.copy(centre);
    this.sun.position.copy(centre).add(new THREE.Vector3(8, 16, 14));

    const radius = size.length() / 2;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hFov = Math.atan(Math.tan(vFov) * this.camera.aspect);
    const dist = (radius / Math.sin(Math.min(vFov, hFov))) * 0.72;
    this.home = { pos: centre.clone().addScaledVector(DEFAULT_VIEW_DIR, dist), target: centre.clone() };
    this.camera.position.copy(this.home.pos);
    this.controls.target.copy(this.home.target);
    this.controls.update();
  }

  /** Ease back to the starting view. */
  resetView() {
    this.cameraGoal = { pos: this.home.pos.clone(), target: this.home.target.clone() };
  }

  /** Ease the camera to look at a point from the current direction, closer. */
  focus(point: THREE.Vector3, distance: number) {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.cameraGoal = { pos: point.clone().addScaledVector(dir, distance), target: point.clone() };
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number) {
    if (this.cameraGoal) {
      const ease = (v: THREE.Vector3, g: THREE.Vector3) =>
        v.set(approach(v.x, g.x, dt, CAMERA_EASE), approach(v.y, g.y, dt, CAMERA_EASE), approach(v.z, g.z, dt, CAMERA_EASE));
      ease(this.camera.position, this.cameraGoal.pos);
      ease(this.controls.target, this.cameraGoal.target);
      if (this.camera.position.distanceTo(this.cameraGoal.pos) < 1e-3) this.cameraGoal = null;
    }
    this.controls.update(dt);
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
