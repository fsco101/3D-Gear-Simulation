/**
 * Renderer, camera, orbit controls, lighting, floor and resize handling.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private readonly floor: THREE.Mesh;
  private readonly plate: THREE.Mesh;

  constructor(private readonly container: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene.background = new THREE.Color(0x15181d);
    this.scene.fog = new THREE.Fog(0x15181d, 25, 60);

    // Image-based lighting gives the metal something to reflect.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;

    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x2a2520, 0.6));
    this.sun.position.set(6, 10, 9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight(0x88aaff, 0.8);
    rim.position.set(-8, 4, -6);
    this.scene.add(rim);

    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.9 }),
    );
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    // Mounting plate behind the gears (scaled to fit on layout()).
    this.plate = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x3a4049, metalness: 0.3, roughness: 0.6 }),
    );
    this.plate.receiveShadow = true;
    this.plate.castShadow = true;
    this.scene.add(this.plate);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 50;
    this.camera.position.set(1.5, 2.5, 12);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  /**
   * Fit floor, plate, shadows and camera to the gear pair.
   * @param halfWidth half the horizontal extent of the pair (centred at x = 0)
   * @param maxRadius largest tip radius
   * @param plateZ    z of the plate's front face
   */
  layout(halfWidth: number, maxRadius: number, plateZ: number, plateDepth: number) {
    this.floor.position.y = -maxRadius - 0.6;
    // Plate stands on the floor and reaches a little above the bigger gear.
    this.plate.scale.set(halfWidth * 2 + 1.2, maxRadius * 2 + 1.2, plateDepth);
    this.plate.position.set(0, this.floor.position.y + this.plate.scale.y / 2, plateZ - plateDepth / 2);

    const s = this.sun.shadow.camera;
    const ext = halfWidth + 2;
    s.left = -ext; s.right = ext; s.top = ext; s.bottom = -ext;
    s.near = 0.5; s.far = 40;
    s.updateProjectionMatrix();

    // Move the camera along its current view direction so everything fits.
    const radius = Math.hypot(halfWidth + 0.6, maxRadius + 0.6);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hFov = Math.atan(Math.tan(vFov) * this.camera.aspect);
    const dist = (radius / Math.sin(Math.min(vFov, hFov))) * 1.05;
    this.controls.target.set(0, 0, 0);
    const dir = this.camera.position.clone().normalize();
    this.camera.position.copy(dir.multiplyScalar(dist));
    this.controls.update();
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
