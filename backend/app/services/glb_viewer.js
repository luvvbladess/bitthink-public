import {
  AmbientLight, Box3, DirectionalLight, LoadingManager, PerspectiveCamera,
  PMREMGenerator, Scene, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

async function openModel() {
  const stage = document.querySelector('#stage');
  const status = document.querySelector('#status');
  const manager = new LoadingManager();
  manager.setURLModifier(url => {
    if (/^(data:|blob:)/.test(url)) return url;
    throw new Error('Внешний ресурс недоступен в самостоятельном холсте');
  });
  const encoded = document.querySelector('#model').textContent.trim();
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const { scene: model, parser } = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer, '');
  const bounds = new Box3().setFromObject(model);
  if (bounds.isEmpty()) throw new Error('Нет видимой геометрии');
  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3()).length() || 1;
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', 'Интерактивная 3D-модель');
  stage.append(renderer.domElement);
  const scene = new Scene();
  scene.add(model, new AmbientLight(0xffffff, 0.6));
  const key = new DirectionalLight(0xffffff, 2.2);
  key.position.set(1, 2, 1);
  scene.add(key);
  const pmrem = new PMREMGenerator(renderer);
  const environment = new RoomEnvironment();
  scene.environment = pmrem.fromScene(environment, 0.04).texture;
  environment.dispose();
  pmrem.dispose();
  const camera = new PerspectiveCamera(38, 1, size / 1000, size * 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  const parts = [];
  model.traverse(object => {
    const node = parser.associations.get(object)?.nodes;
    if (node !== undefined && parser.json.nodes[node]?.mesh !== undefined) parts.push(object);
  });
  const slider = document.querySelector('#parts');
  slider.max = slider.value = parts.length;
  slider.disabled = parts.length < 2;
  const draw = () => renderer.render(scene, camera);
  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw();
  }
  function reset() {
    controls.target.copy(center);
    const distance = size * Math.max(1.45, 1.15 / camera.aspect);
    camera.position.copy(center).add(new Vector3(1, 0.68, 1).normalize().multiplyScalar(distance));
    controls.update();
    draw();
  }
  slider.oninput = () => {
    parts.forEach((part, index) => { part.visible = index < Number(slider.value); });
    status.textContent = `${slider.value} из ${parts.length} частей`;
    draw();
  };
  controls.addEventListener('change', draw);
  controls.listenToKeyEvents(renderer.domElement);
  document.querySelector('#reset').onclick = reset;
  new ResizeObserver(resize).observe(stage);
  resize();
  reset();
  status.textContent = `GLB · ${parts.length} частей`;
  document.body.dataset.ready = 'true';
}

openModel().catch(() => {
  document.querySelector('#status').textContent = 'Холст не смог открыть GLB. Модель доступна для скачивания.';
  document.body.dataset.ready = 'error';
});
