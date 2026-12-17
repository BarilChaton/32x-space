import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import { InstancedMeshManager } from '../engine/rendering/instancedMeshManager.js';
import { SeededRandom } from '../engine/procedural/index.js';
import { ReferenceFrameSystem } from '../engine/coordinates/referenceFrameSystem.js';

const GENERATOR_ID = 'demo.low-poly-variant';
const PALETTE = [0x45c8d8, 0x78f3cd, 0x5d89e8, 0xc28ce8, 0xf2bd69];

/** Demonstrates resource reuse, procedural caching and batched rendering. */
export class ResourceDemo {
  static async create(engine, controls) {
    const registry = engine.proceduralAssets;
    if (!registry.generators.has(GENERATOR_ID)) {
      registry.register(GENERATOR_ID, '1', ({ seed, parameters }) => {
        const random = new SeededRandom(seed);
        const geometry = new THREE.IcosahedronGeometry(
          parameters.radius,
          parameters.detail,
        );
        const positions = geometry.getAttribute('position');
        for (let index = 0; index < positions.count; index += 1) {
          const distortion =
            1 + random.float(-parameters.distortion, parameters.distortion);
          positions.setXYZ(
            index,
            positions.getX(index) * distortion,
            positions.getY(index) * distortion,
            positions.getZ(index) * distortion,
          );
        }
        geometry.computeVertexNormals();
        return geometry;
      });
    }

    const leases = [];
    try {
      const variants = await Promise.all(
        Array.from({ length: 8 }, async (_, index) => {
          const lease = await registry.generate(
            GENERATOR_ID,
            `resource-test-${index}`,
            {
              radius: 0.75 + (index % 3) * 0.12,
              distortion: 0.12 + (index % 4) * 0.025,
              detail: index % 2,
            },
          );
          leases.push(lease);
          return lease.asset;
        }),
      );
      return new ResourceDemo(engine, controls, variants, leases);
    } catch (error) {
      for (const lease of leases) lease.release();
      throw error;
    }
  }

  constructor(engine, controls, geometries, leases) {
    this.engine = engine;
    this.world = engine.world;
    this.controls = controls;
    this.geometries = geometries;
    this.leases = leases;
    this.instances = [];
    this.dynamicEntities = [];
    this.statsElapsed = 0;
    this.disposed = false;
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      flatShading: true,
      roughness: 1,
      metalness: 0,
    });

    this.frames = this.world.addSystem(new ReferenceFrameSystem(this.world));
    this.anchor = this.world.createEntity('Resource test reference frame');
    this.world.addComponent(this.anchor, new TransformComponent());
    this.entity = this.world.createEntity('Resource test scene');
    this.world.addComponent(this.entity, new TransformComponent());
    this.frames.attach(this.entity, this.anchor, {
      position: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
    });
    this.root = new THREE.Group();
    this.world.addComponent(this.entity, new MeshRendererComponent(this.root));

    this.root.add(new THREE.HemisphereLight(0xbdeeff, 0x14202c, 1.4));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2);
    keyLight.position.set(-5, 8, 5);
    this.root.add(keyLight);

    const random = new SeededRandom('resource-demo-layout');
    this.instances = geometries.map((geometry, index) => {
      const manager = new InstancedMeshManager({
        geometry,
        material: this.material,
        parent: this.root,
        resourceManager: engine.resourceManager,
        capacity: 720,
        name: `Procedural variant ${index + 1}`,
      });
      for (let instance = 0; instance < 700; instance += 1) {
        manager.addInstance({
          position: new THREE.Vector3(
            random.float(-55, 55),
            random.float(-32, 32),
            random.float(-150, -8),
          ),
          rotation: new THREE.Quaternion().setFromEuler(
            new THREE.Euler(
              random.float(0, Math.PI * 2),
              random.float(0, Math.PI * 2),
              random.float(0, Math.PI * 2),
            ),
          ),
          scale: new THREE.Vector3().setScalar(random.float(0.55, 1.4)),
          color: PALETTE[random.integer(0, PALETTE.length - 1)],
        });
      }
      return manager;
    });
    this.engine.camera.position.set(0, 0, 6);
    this.engine.camera.quaternion.identity();
    this.toggleDynamic = () => this.setDynamic(!this.dynamicEntities.length);
    this.controls.toggleDynamic.addEventListener('click', this.toggleDynamic);
    this.updateStats();
  }

  setDynamic(enabled) {
    if (enabled) {
      const random = new SeededRandom('resource-demo-dynamic-batch');
      for (let index = 0; index < 64; index += 1) {
        const entity = this.world.createEntity(`Dynamic resource ${index + 1}`);
        const mesh = new THREE.Mesh(this.geometries[0], this.material);
        const position = new THREE.Vector3(
          random.float(-20, 20),
          random.float(-12, 12),
          random.float(-22, -8),
        );
        const transform = new TransformComponent({ position });
        transform.rotation.setFromEuler(
          new THREE.Euler(
            random.float(0, Math.PI * 2),
            random.float(0, Math.PI * 2),
            random.float(0, Math.PI * 2),
          ),
        );
        this.world.addComponent(entity, transform);
        this.world.addComponent(entity, new MeshRendererComponent(mesh));
        this.dynamicEntities.push(entity);
      }
    } else {
      for (const entity of this.dynamicEntities)
        this.world.destroyEntity(entity);
      this.dynamicEntities.length = 0;
    }
    this.controls.toggleDynamic.textContent = enabled
      ? 'REMOVE 64 DYNAMIC OBJECTS'
      : 'ADD 64 DYNAMIC OBJECTS';
  }

  update(delta) {
    this.statsElapsed += delta;
    if (this.statsElapsed < 0.25) return;
    this.statsElapsed = 0;
    this.updateStats();
  }

  updateStats() {
    const renderer = this.engine.renderer.renderer;
    const activeInstances =
      this.instances.reduce((total, manager) => total + manager.count, 0) +
      this.dynamicEntities.length;
    const cachedAssets =
      this.engine.assetManager.getStats().cachedAssets +
      this.engine.proceduralAssets.getStats().cachedAssets;
    const activeAssets =
      this.engine.assetManager.getStats().activeAssets +
      this.engine.proceduralAssets.getStats().activeAssets;
    const { resources } = this.engine.resourceManager.getStats();
    this.controls.stats.textContent = [
      `ACTIVE ASSETS ${activeAssets}`,
      `ACTIVE INSTANCES ${activeInstances}`,
      `CACHED RESOURCES ${resources} / CACHE ENTRIES ${cachedAssets}`,
      `DRAW CALLS ${renderer.info.render.calls}`,
      `TRIANGLES ${renderer.info.render.triangles}`,
      this.engine.fpsCounter.fps === null
        ? 'FPS --'
        : `FPS ${this.engine.fpsCounter.fps}`,
    ].join('\n');
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.controls.toggleDynamic.removeEventListener(
      'click',
      this.toggleDynamic,
    );
    this.setDynamic(false);
    for (const manager of this.instances) manager.dispose();
    this.instances.length = 0;
    this.world.destroyEntity(this.entity);
    this.world.destroyEntity(this.anchor);
    this.world.removeSystem(this.frames);
    for (const lease of this.leases) lease.release();
    this.leases.length = 0;
    this.controls.stats.textContent = '';
  }
}
