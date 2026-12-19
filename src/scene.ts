import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { updateFlyMesh, disposeFlyMesh } from './world/fly-mesh.ts';
import type { FlyMesh } from './world/fly-mesh.ts';
import type { BodyState, WorldPhysics } from './world/physics.ts';
import type { ParticleScentField } from './world/scent.ts';
import type { Vec3 } from './contracts.ts';
import { ensureSceneFly, ensureSceneObject } from './scene-geometry.ts';
import { RenderChannelTracker } from './runtime/render-channels.ts';
import type { CommunicationEmission } from './communication/channels.ts';
import { AdaptiveRenderQuality } from './runtime/render-quality.ts';

export type ScenePerformance = Readonly<{ renderMs: number; drawCalls: number; triangles: number; points: number; geometries: number; textures: number; particleCount: number; flyCount: number; vendor: string; renderer: string; renderQuality: string; pixelRatio: number; shadows: boolean; qualityChanges: number; qualityReason: string }>;
export type RecordedScene = { bodies: readonly BodyState[]; objects: ReturnType<WorldPhysics['objectStates']>; particles: ReturnType<ParticleScentField['particles']>; sources: ReturnType<ParticleScentField['sources']>; chemicals: readonly { id: string; color: number }[]; markers: readonly { id: string; position: Vec3; color: number }[]; communicationEmissions?: readonly CommunicationEmission[] };

/** Visualize exact current body poses and the actual mass-carrying scent parcels. */
export function createWorldScene(host: HTMLElement, world: WorldPhysics, scent: ParticleScentField, handlers: { select: (id: string) => void; place: (position: Vec3) => void; emissions?: () => readonly CommunicationEmission[] }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
  const gl = renderer.getContext(), graphicsVendor = String(gl.getParameter(gl.VENDOR)), graphicsRenderer = String(gl.getParameter(gl.RENDERER));
  const renderQuality = new AdaptiveRenderQuality(devicePixelRatio);
  renderer.setPixelRatio(renderQuality.snapshot().pixelRatio);
  renderer.setClearColor(0x111616); renderer.shadowMap.enabled = true;
  renderer.domElement.setAttribute('aria-label', '3D fly arena. Body movement comes from neural motor outputs. The visible scent parcels define the sampled concentration field.');
  renderer.domElement.setAttribute('role', 'img');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x111616, .03, .08);
  const camera = new THREE.PerspectiveCamera(38, 1, .0001, 1);
  camera.position.set(.019, .014, .021);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, .0005, 0); controls.enableDamping = false;
  controls.minDistance = .003; controls.maxDistance = .06; controls.maxPolarAngle = Math.PI / 2.05;
  scene.add(new THREE.HemisphereLight(0xcbdcbb, 0x3d493f, 2));
  const light = new THREE.DirectionalLight(0xf4e7cb, 3); light.position.set(.006, .02, .01); light.castShadow = true;
  light.shadow.camera.left = -.012; light.shadow.camera.right = .012; light.shadow.camera.top = .012; light.shadow.camera.bottom = -.012;
  light.shadow.camera.near = .001; light.shadow.camera.far = .1; light.shadow.bias = -.00003; light.shadow.mapSize.set(1024, 1024); scene.add(light);
  const floorGeometry = new THREE.PlaneGeometry(.02, .02);
  const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x202922, roughness: .95 });
  const floor = new THREE.Mesh(floorGeometry, floorMaterial); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const grid = new THREE.GridHelper(.02, 20, 0x4a5650, 0x303e32); grid.position.y = .000005;
  scene.add(grid);
  const flies = new Map<string, FlyMesh>();
  const objects = new Map<string, THREE.Mesh>();
  const sourceMarkers = new Map<string, THREE.Mesh>();
  const cueMarkers = new Map<string, THREE.Mesh>();
  const replayMarkers = new Map<string, THREE.Mesh>();
  const selectionGeometry = new THREE.RingGeometry(.0016, .00165, 64); const selectionMaterial = new THREE.MeshBasicMaterial({ color: 0xc9e9ad, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(selectionGeometry, selectionMaterial); ring.rotation.x = -Math.PI / 2; ring.visible = false; scene.add(ring);
  let selected: string | null = null, placing = false;
  const particlePositions = new Float32Array(scent.maxParticles * 3), particleColors = new Float32Array(scent.maxParticles * 3);
  const particleGeometry = new THREE.BufferGeometry(); particleGeometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3).setUsage(THREE.DynamicDrawUsage)); particleGeometry.setAttribute('color', new THREE.BufferAttribute(particleColors, 3).setUsage(THREE.DynamicDrawUsage));
  const particleMaterial = new THREE.PointsMaterial({ size: 2.8, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: .8, depthWrite: false });
  const particles = new THREE.Points(particleGeometry, particleMaterial); particles.frustumCulled = false; scene.add(particles);
  const chemicalColors = new Map<string, THREE.Color>();
  const channelTracker = new RenderChannelTracker();
  let particleCount = 0, renderMs = 0;
  const ids = new Set<string>();
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(); let pointerStart = { x: 0, y: 0 };
  renderer.domElement.addEventListener('pointerdown', e => { pointerStart = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y) > 5) return;
    const rect = renderer.domElement.getBoundingClientRect(); pointer.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1); raycaster.setFromCamera(pointer, camera);
    if (placing) { const hit = raycaster.intersectObject(floor)[0]; if (hit) handlers.place({ x: hit.point.x, y: .0001, z: hit.point.z }); return; }
    const hit = raycaster.intersectObjects([...flies.values()], true)[0];
    if (hit) { let item: THREE.Object3D | null = hit.object; while (item && !item.userData.flyId) item = item.parent; if (item?.userData.flyId) handlers.select(item.userData.flyId as string); }
  });
  let lost = false;
  const onLost = (event: Event) => { event.preventDefault(); lost = true; host.dispatchEvent(new CustomEvent('viewport-error', { detail: 'WebGL context lost. Reload to restore the reference viewport.' })); };
  renderer.domElement.addEventListener('webglcontextlost', onLost);
  const observer = new ResizeObserver(() => {
    const { width, height } = host.getBoundingClientRect();
    renderer.setSize(Math.max(width, 1), Math.max(height, 1), false);
    camera.aspect = Math.max(width, 1) / Math.max(height, 1); camera.updateProjectionMatrix();
  });
  observer.observe(host); controls.update();
  return {
    /** Operator source marker; it has no authority over body or neural state. */
    setCueMarker(id: string, position: Vec3, color: number) {
      let marker = cueMarkers.get(id);
      if (!marker) { marker = new THREE.Mesh(new THREE.SphereGeometry(.00015, 10, 6), new THREE.MeshBasicMaterial({ color })); cueMarkers.set(id, marker); scene.add(marker); }
      marker.position.set(position.x, position.y, position.z);
    },
    cueSnapshot() { return [...cueMarkers].map(([id, mesh]) => ({ id, position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }, color: (mesh.material as THREE.MeshBasicMaterial).color.getHex() })); },
    removeCueMarker(id: string) { const marker = cueMarkers.get(id); if (marker) { scene.remove(marker); marker.geometry.dispose(); (marker.material as THREE.Material).dispose(); cueMarkers.delete(id); } },
    select(id: string | null) { selected = id; },
    setPlacing(value: boolean) { placing = value; renderer.domElement.style.cursor = value ? 'crosshair' : 'grab'; controls.enableRotate = !value; },
    focus(id: string) { const state = world.bodySnapshot(id); controls.target.set(state.position.x, .0007, state.position.z); camera.position.set(state.position.x + .0045, .004, state.position.z + .005); controls.update(); },
    /** Change only raster resolution/shadows. The caller supplies measured actual
     * drawing fps; no simulation clock, neural fidelity or replay order is touched. */
    adaptRendering(nowMs: number, actualFps: number | null, active: boolean) {
      const previous = renderQuality.snapshot(), next = renderQuality.observe({ nowMs, actualFps, active });
      if (next.pixelRatio !== previous.pixelRatio) renderer.setPixelRatio(next.pixelRatio);
      if (next.shadows !== previous.shadows) { renderer.shadowMap.enabled = next.shadows; light.castShadow = next.shadows; }
      return next;
    },
    /** CPU scene synchronization/submission time; GPU execution is asynchronous. Counts include the shadow pass when enabled. */
    performance(): ScenePerformance { const quality = renderQuality.snapshot(); return { renderMs, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, points: renderer.info.render.points, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, particleCount, flyCount: flies.size, vendor: graphicsVendor, renderer: graphicsRenderer, renderQuality: quality.quality, pixelRatio: renderer.getPixelRatio(), shadows: renderer.shadowMap.enabled, qualityChanges: quality.changes, qualityReason: quality.reason }; },
    render(recorded?: RecordedScene) {
      if (lost) return false;
      const started = performance.now();
      for (const mesh of cueMarkers.values()) mesh.visible = !recorded;
      for (const mesh of replayMarkers.values()) mesh.visible = false;
      for (const marker of recorded ? recorded.markers : []) {
        let mesh = replayMarkers.get(marker.id);
        if (!mesh) { mesh = new THREE.Mesh(new THREE.SphereGeometry(.00015, 10, 6), new THREE.MeshBasicMaterial({ color: marker.color })); replayMarkers.set(marker.id, mesh); scene.add(mesh); }
        (mesh.material as THREE.MeshBasicMaterial).color.setHex(marker.color);
        mesh.visible = true; mesh.position.set(marker.position.x, marker.position.y, marker.position.z);
      }
      const bodies = recorded ? recorded.bodies : world.bodies(); ids.clear(); for (const body of bodies) ids.add(body.fly.id);
      for (const [id, mesh] of flies) if (!ids.has(id)) { scene.remove(mesh); disposeFlyMesh(mesh); flies.delete(id); }
      for (const body of bodies) {
        const mesh = ensureSceneFly(flies, scene, body.fly);
        updateFlyMesh(mesh, body);
        const flash = (recorded ? recorded.communicationEmissions : handlers.emissions?.())?.find(emission => emission.sender === body.fly.id)?.flash ?? 0;
        const membrane = mesh.getObjectByName('Left wing membrane') as THREE.Mesh | undefined;
        if (membrane) (membrane.material as THREE.MeshPhysicalMaterial).opacity = .32 + .6 * Math.min(1, Math.max(0, flash));
      }
      ring.visible = selected !== null && ids.has(selected);
      if (ring.visible && selected) { const body = bodies.find(body => body.fly.id === selected)!; ring.position.set(body.position.x, .00002, body.position.z); }
      const objectStates = recorded ? recorded.objects : world.objectStates(); ids.clear(); for (const object of objectStates) ids.add(object.id);
      for (const [id, mesh] of objects) if (!ids.has(id)) { scene.remove(mesh); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); objects.delete(id); }
      for (const object of objectStates) {
        const mesh = ensureSceneObject(objects, scene, object);
        mesh.position.set(object.position.x, object.position.y, object.position.z); mesh.quaternion.set(object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w);
      }
      const changes = channelTracker.observe(recorded, { palette: scent.chemicalVersion, particles: scent.particleVersion, sources: scent.sourceVersion });
      if (changes.palette) {
        for (const chemical of recorded ? recorded.chemicals : scent.chemicals()) {
          let color = chemicalColors.get(chemical.id); if (!color) { color = new THREE.Color(); chemicalColors.set(chemical.id, color); } color.setHex(chemical.color);
        }
      }
      if (changes.particles) {
        if (recorded) {
          particleCount = Math.min(recorded.particles.length, particlePositions.length / 3);
          for (let i = 0; i < particleCount; i++) {
            const parcel = recorded.particles[i]!, at = i * 3, color = chemicalColors.get(parcel.chemical);
            particlePositions[at] = parcel.position.x; particlePositions[at + 1] = parcel.position.y; particlePositions[at + 2] = parcel.position.z;
            particleColors[at] = color?.r ?? 1; particleColors[at + 1] = color?.g ?? 1; particleColors[at + 2] = color?.b ?? 1;
          }
        } else particleCount = scent.writeParticleBuffers(particlePositions, particleColors, chemicalColors);
        particleGeometry.setDrawRange(0, particleCount);
        for (const name of ['position', 'color'] as const) {
          const attribute = particleGeometry.getAttribute(name) as THREE.BufferAttribute;
          attribute.clearUpdateRanges(); if (particleCount > 0) { attribute.addUpdateRange(0, particleCount * 3); attribute.needsUpdate = true; }
        }
      }
      if (changes.sources) {
        const sources = recorded ? recorded.sources : scent.sources(); ids.clear(); for (const source of sources) ids.add(source.id);
        for (const [id, mesh] of sourceMarkers) if (!ids.has(id)) { scene.remove(mesh); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); sourceMarkers.delete(id); }
        for (const source of sources) {
          let mesh = sourceMarkers.get(source.id);
          if (!mesh) { mesh = new THREE.Mesh(new THREE.SphereGeometry(.00015, 10, 8), new THREE.MeshBasicMaterial()); sourceMarkers.set(source.id, mesh); scene.add(mesh); }
          (mesh.material as THREE.MeshBasicMaterial).color.copy(chemicalColors.get(source.chemical) ?? new THREE.Color(0xcccccc));
          mesh.position.set(source.position.x, source.position.y, source.position.z);
        }
      }
      renderer.render(scene, camera); renderMs = performance.now() - started; return renderer.info.render.calls > 0;
    },
    dispose() {
      observer.disconnect(); controls.dispose(); for (const mesh of flies.values()) disposeFlyMesh(mesh);
      for (const mesh of [...objects.values(), ...sourceMarkers.values(), ...cueMarkers.values(), ...replayMarkers.values()]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
      floorGeometry.dispose(); floorMaterial.dispose(); selectionGeometry.dispose(); selectionMaterial.dispose(); particleGeometry.dispose(); particleMaterial.dispose(); grid.geometry.dispose(); (grid.material as THREE.Material).dispose(); renderer.dispose();
    }
  };
}
