import * as THREE from 'three';
import { SeededRandom } from '../../engine/procedural/index.js';
import { TransformComponent } from '../../engine/ecs/components.js';
import { VehicleCollisionComponent } from '../../engine/controllers/flightSystem.js';
import {
  generateStationLayout,
  StationPortReservations,
} from './stationLayout.js';

/**
 * First procedural station exterior.
 *
 * The station is generated from a stable seed and exists in the
 * starting system near the initially selected planet or moon.
 */
export class StarterStationVisual {
  constructor(
    demo,
    {
      systemId,
      bodyId,
      seed,
      layoutVersion = 4,
    },
  ) {
    this.demo = demo;
    this.systemId = systemId;
    this.bodyId = bodyId;

    this.id = `starter-station:${systemId}:${bodyId}`;
    this.name = 'STARTER STATION';

    const random = new SeededRandom(
      `${seed}:${this.id}:station-v1`,
    );

    this.group = new THREE.Group();
    this.group.name = this.id;
    this.group.visible = false;

    const hullColours = [
      0x71858c,
      0x8a8275,
      0x687d79,
      0x777589,
    ];

    const hullColour =
      hullColours[Math.floor(random.float() * hullColours.length)];

    this.materials = [
      new THREE.MeshBasicMaterial({ color: hullColour }),
      new THREE.MeshBasicMaterial({ color: 0x293d49 }),
      new THREE.MeshBasicMaterial({ color: 0x79d9cc }),
    ];

    const [hull, dark, lights] = this.materials;

    this.geometries = [];

    // Local boxes used to build physics colliders near the player.
    this.solidParts = [];
    this.colliderEntities = new Map();

    const addBox = (size, position, material = hull) => {
      const geometry = new THREE.BoxGeometry(...size);
      this.geometries.push(geometry);

      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...position);
      this.group.add(mesh);

      // Light panels are visual details, not solid modules.
      if (material !== lights) {
        this.solidParts.push({
          position: new THREE.Vector3(...position),
          halfExtents: new THREE.Vector3(...size).multiplyScalar(0.5),
        });
      }

      return mesh;
    };

    // Central station body.
    const coreWidth = random.float(70, 95);
    const coreHeight = random.float(35, 50);
    const coreLength = random.float(75, 110);

    addBox(
      [coreWidth, coreHeight, coreLength],
      [0, 0, 0],
    );

    // Upper operations section overlaps the core.
    addBox(
      [coreWidth * 0.55, 25, coreLength * 0.5],
      [0, coreHeight / 2 + 10, 0],
      dark,
    );

    // Four connected arms and end modules.
    const armLength = random.float(45, 70);
    const armWidth = 14;
    const overlap = 3;

    for (const side of [-1, 1]) {
      const armCentreX =
        side * (coreWidth / 2 + armLength / 2 - overlap);

      addBox(
        [armLength, 12, armWidth],
        [armCentreX, 0, 0],
        dark,
      );

      const moduleX =
        side * (coreWidth / 2 + armLength - overlap);

      addBox(
        [32, 24, 40],
        [moduleX, 0, 0],
      );

      // Small illuminated panel on each module.
      addBox(
        [20, 3, 10],
        [moduleX, 12, -8],
        lights,
      );
    }

    // Front and rear structures overlap the core.
    for (const side of [-1, 1]) {
      const armCentreZ =
        side * (coreLength / 2 + armLength / 2 - overlap);

      addBox(
        [armWidth, 12, armLength],
        [0, 0, armCentreZ],
        dark,
      );

      const moduleZ =
        side * (coreLength / 2 + armLength - overlap);

      addBox(
        [42, 22, 32],
        [0, 0, moduleZ],
      );

      addBox(
        [14, 3, 18],
        [0, 11, moduleZ],
        lights,
      );
    }

    // Open hangar above the solid core. The gate lies in the X/Z plane;
    // docking approaches from above along the station's local Y axis.
    this.dockingOffset = new THREE.Vector3(
      0,
      coreHeight / 2 + 60,
      0,
    );

    this.dockingGateHeight = 75;

    const padY = this.dockingOffset.y;
    const gateY = padY + this.dockingGateHeight;

    // Generate the larger station around the existing hangar.
    // The separate seed keeps the original hangar and cargo layout stable.
    this.layout = generateStationLayout({
      seed,
      stationId: this.id,
      primaryPadY: padY,
      version: layoutVersion,
    });

    this.portReservations =
      new StationPortReservations(this.layout.ports);

    this.primaryPortId = this.layout.ports[0].id;

    // Build four exterior districts and their connecting structures.
    // They are solid, but their interiors are not walkable yet.
    for (const district of this.layout.districts) {
      addBox(
        district.bridgeSize,
        district.bridgePosition,
        dark,
      );

      addBox(
        district.size,
        district.position,
      );

      const [x, y, z] = district.position;
      const [width, height, length] = district.size;

      if (this.layout.version < 3) {
        // Preserve the exact appearance of older saves.
        addBox(
          [
            width * 0.3,
            height * 0.3,
            length * 0.4,
          ],
          [
            x + width * 0.3,
            y + height * 0.65,
            z,
          ],
          dark,
        );
      } else if (district.role === 'habitation') {
        // Two residential towers.
        for (const side of [-1, 1]) {
          addBox(
            [
              width * 0.22,
              height * 0.9,
              length * 0.25,
            ],
            [
              x + side * width * 0.3,
              y + height * 0.95,
              z + length * 0.3,
            ],
          );
        }
      } else if (district.role === 'cargo') {
        // Four large storage modules.
        for (const sideX of [-1, 1]) {
          for (const sideZ of [-1, 1]) {
            addBox(
              [
                width * 0.24,
                height * 0.3,
                length * 0.24,
              ],
              [
                x + sideX * width * 0.3,
                y + height * 0.65,
                z + sideZ * length * 0.3,
              ],
              dark,
            );
          }
        }
      } else if (district.role === 'industry') {
        // Two industrial stacks with illuminated tips.
        for (const side of [-1, 1]) {
          const stackX =
            x + side * width * 0.3;

          const stackZ =
            z - length * 0.3;

          addBox(
            [
              width * 0.14,
              height * 1.1,
              length * 0.14,
            ],
            [
              stackX,
              y + height * 1.05,
              stackZ,
            ],
            dark,
          );

          addBox(
            [
              width * 0.12,
              2,
              length * 0.12,
            ],
            [
              stackX,
              y + height * 1.6 + 1.1,
              stackZ,
            ],
            lights,
          );
        }
      }
    }

    // Glowing markers show the locations reserved in the blueprint
    // for future small-ship and corvette docking facilities.
    for (const port of this.layout.ports.slice(1)) {
      const [x, y, z] = port.position;

      const markerSize =
        port.type === 'small'
          ? [24, 2, 24]
          : [44, 2, 44];

      addBox(
        markerSize,
        [x, y, z],
        lights,
      );
    }

    // Landing pad. The gate has a 120-metre-wide clear opening.
    addBox(
      [120, 4, 120],
      [0, padY - 2, 0],
      dark,
    );

    // Illuminated centre of the landing pad.
    addBox(
      [20, 1, 20],
      [0, padY + 0.55, 0],
      lights,
    );

    // Four corner supports.
    for (const x of [-65, 65]) {
      for (const z of [-65, 65]) {
        addBox(
          [10, 75, 10],
          [x, padY + 37.5, z],
        );
      }
    }

    // Two gate beams running along the Z axis.
    for (const x of [-65, 65]) {
      addBox(
        [10, 6, 140],
        [x, gateY, 0],
      );

      addBox(
        [2, 1, 120],
        [x, gateY + 3.55, 0],
        lights,
      );
    }

    // Two gate beams running along the X axis.
    for (const z of [-65, 65]) {
      addBox(
        [120, 6, 10],
        [0, gateY, z],
      );

      addBox(
        [110, 1, 2],
        [0, gateY + 3.55, z],
        lights,
      );
    }

    // Hangar walls. The docking opening remains in the roof.
    for (const x of [-62, 62]) {
      addBox(
        [4, 75, 120],
        [x, padY + 37.5, 0],
      );
    }

    if (this.layout.version < 4) {
      // Preserve the walls in existing saves.
      for (const z of [-62, 62]) {
        addBox(
          [120, 75, 4],
          [0, padY + 37.5, z],
        );
      }
    } else {
      // Back wall.
      addBox(
        [120, 75, 4],
        [0, padY + 37.5, -62],
      );

      // Split the front wall around the corridor doorway.
      for (const x of [-33, 33]) {
        addBox(
          [54, 75, 4],
          [x, padY + 37.5, 62],
        );
      }

      // Wall above the doorway.
      addBox(
        [12, 65, 4],
        [0, padY + 42.5, 62],
      );
    }

    // Roof sections leave a 64 x 64 metre opening in the centre.
    for (const x of [-46, 46]) {
      addBox(
        [28, 4, 120],
        [x, gateY, 0],
        dark,
      );
    }

    for (const z of [-46, 46]) {
      addBox(
        [64, 4, 28],
        [0, gateY, z],
        dark,
      );
    }

    // Hangar landmarks. Detail meshes are visual only;
    // the cargo crates use the station's solid colliders.
    const floorMarking = new THREE.MeshBasicMaterial({
      color: 0xe9b864,
    });

    const wallPanel = new THREE.MeshBasicMaterial({
      color: 0x425e69,
    });

    const crateMaterial = new THREE.MeshBasicMaterial({
      color: 0x947b5c,
    });

    // Register the materials so they are disposed with the station.
    this.materials.push(
      floorMarking,
      wallPanel,
      crateMaterial,
    );

    // Add a visual detail without creating a collider.
    const addDetail = (size, position, material) => {
      const geometry = new THREE.BoxGeometry(...size);

      this.geometries.push(geometry);

      const mesh = new THREE.Mesh(
        geometry,
        material,
      );

      mesh.position.set(...position);
      this.group.add(mesh);

      return mesh;
    };

    // A square around the central landing area.
    const markingY = padY + 0.1;

    for (const side of [-1, 1]) {
      addDetail(
        [1, 0.1, 50],
        [side * 25, markingY, 0],
        floorMarking,
      );

      addDetail(
        [50, 0.1, 1],
        [0, markingY, side * 25],
        floorMarking,
      );
    }

    // Panels and illuminated strips on the inside faces of the walls.
    for (const side of [-1, 1]) {
      for (const z of [-35, 0, 35]) {
        addDetail(
          [0.3, 14, 14],
          [side * 59.7, padY + 12, z],
          wallPanel,
        );

        addDetail(
          [0.2, 1, 10],
          [side * 59.4, padY + 18, z],
          lights,
        );
      }

      for (const x of [-35, 0, 35]) {
        // The centre panel on this wall would cover the doorway.
        if (
          this.layout.version >= 4 &&
          side === 1 &&
          x === 0
        ) {
          continue;
        }

        addDetail(
          [14, 14, 0.3],
          [x, padY + 12, side * 59.7],
          wallPanel,
        );

        addDetail(
          [10, 1, 0.2],
          [x, padY + 18, side * 59.4],
          lights,
        );
      }
    }

    // Use a separate random stream so cargo changes do not affect
    // the station's existing structure or colours.
    const cargoRandom = new SeededRandom(
      `${seed}:${this.id}:cargo-v1`,
    );

    // The first material is already registered above.
    // Register the two additional materials for cleanup.
    const cargoColours = [
      crateMaterial,

      new THREE.MeshBasicMaterial({
        color: 0x647d78,
      }),

      new THREE.MeshBasicMaterial({
        color: 0x6a728b,
      }),
    ];

    this.materials.push(
      ...cargoColours.slice(1),
    );

    // Safe cargo slots around the outside of the landing area.
    // The centre of the hangar stays clear for docking and boarding.
    const cargoSlots = [];

    for (const x of [-46, 46]) {
      for (const z of [-42, -28, 28, 42]) {
        cargoSlots.push({ x, z });
      }
    }

    for (const x of [-30, 30]) {
      for (const z of [-46, 46]) {
        cargoSlots.push({ x, z });
      }
    }

    // Shuffle the slots without replacement.
    // Two crates can never be assigned to the same slot.
    for (let i = cargoSlots.length - 1; i > 0; i--) {
      const j = Math.floor(
        cargoRandom.float() * (i + 1),
      );

      [cargoSlots[i], cargoSlots[j]] = [
        cargoSlots[j],
        cargoSlots[i],
      ];
    }

    // Generate between four and eight crates.
    const crateCount =
      4 + Math.floor(cargoRandom.float() * 5);

    for (const { x, z } of cargoSlots.slice(0, crateCount)) {
      const width = cargoRandom.float(4, 8);
      const height = cargoRandom.float(3, 7);
      const depth = cargoRandom.float(4, 8);

      const materialIndex = Math.floor(
        cargoRandom.float() * cargoColours.length,
      );

      const material = cargoColours[materialIndex];

      // addBox creates both the visual mesh and a solid station part.
      addBox(
        [width, height, depth],
        [x, padY + height / 2, z],
        material,
      );

      // Illuminated label on one side of the crate.
      addDetail(
        [
          Math.min(4, width - 0.4),
          0.4,
          0.1,
        ],
        [
          x,
          padY + height * 0.7,
          z + depth / 2 + 0.06,
        ],
        lights,
      );
    }

    if (this.layout.version >= 4) {
      // ── Corridor ──────────────────────────────────────
      // The clear interior is 12 metres wide.

      // Floor.
      addBox(
        [16, 3, 90],
        [0, padY - 1.5, 105],
        dark,
      );

      // Side walls.
      for (const x of [-7, 7]) {
        addBox(
          [2, 12, 86],
          [x, padY + 6, 106],
        );
      }

      // Ceiling.
      addBox(
        [16, 2, 84],
        [0, padY + 13, 106],
        dark,
      );

      // ── Concourse ─────────────────────────────────────

      // Floor.
      addBox(
        [70, 3, 80],
        [0, padY - 1.5, 190],
        dark,
      );

      // Side walls.
      for (const x of [-36, 36]) {
        addBox(
          [2, 20, 80],
          [x, padY + 10, 190],
        );
      }

      // Far wall.
      addBox(
        [70, 20, 2],
        [0, padY + 10, 231],
      );

      // Wall sections beside the corridor entrance.
      for (const x of [-20.5, 20.5]) {
        addBox(
          [29, 20, 2],
          [x, padY + 10, 149],
        );
      }

      // Wall above the entrance.
      addBox(
        [12, 8, 2],
        [0, padY + 16, 149],
      );

      // Ceiling.
      addBox(
        [72, 2, 82],
        [0, padY + 21, 190],
        dark,
      );

      // ── Visual guidance ───────────────────────────────
      // These details do not create colliders.

      // Panel above the hangar doorway.
      addDetail(
        [18, 3, 0.2],
        [0, padY + 14, 59.9],
        wallPanel,
      );

      // Illuminated strips beside the doorway.
      for (const x of [-6.5, 6.5]) {
        addDetail(
          [0.6, 8, 0.2],
          [x, padY + 5, 59.8],
          lights,
        );
      }

      // Corridor ceiling strips.
      for (const z of [75, 100, 125]) {
        addDetail(
          [8, 0.2, 1],
          [0, padY + 11.8, z],
          lights,
        );
      }

      // Concourse ceiling strips.
      for (const z of [170, 190, 210]) {
        addDetail(
          [30, 0.2, 1],
          [0, padY + 19.8, z],
          lights,
        );
      }

      // Floor line leading from the hangar to the concourse.
      addDetail(
        [1, 0.1, 85],
        [0, padY + 0.1, 105],
        floorMarking,
      );

      // Use a separate seed so corridor details do not change
      // the station layout or hangar cargo.
      const corridorRandom = new SeededRandom(
        `${seed}:${this.id}:corridor-details-v1`,
      );

      // Add a visual-only detail that is cleaned up with the station.
      const addCorridorDetail = (
        size,
        position,
        material,
      ) => {
        const detail = addDetail(
          size,
          position,
          material,
        );

        detail.name = 'corridor-detail';

        return detail;
      };

      for (const side of [-1, 1]) {
        // Overhead pipe along this side of the corridor.
        addCorridorDetail(
          [0.3, 0.3, 70],
          [side * 5.85, padY + 7.5, 106],
          dark,
        );

        // Three maintenance panels on each wall.
        for (const z of [77, 105, 133]) {
          const panelWidth =
            corridorRandom.float(3, 5);

          const panelHeight =
            corridorRandom.float(2, 3.5);

          const panelY = padY + 3.5;

          const panelMaterial =
            corridorRandom.float() < 0.5
              ? dark
              : wallPanel;

          // The back of the panel meets the wall at |x| = 6.
          // Its visible face sits inside the corridor.
          addCorridorDetail(
            [0.6, panelHeight, panelWidth],
            [side * 5.7, panelY, z],
            panelMaterial,
          );

          // Illuminated status strip on the panel.
          addCorridorDetail(
            [
              0.1,
              0.3,
              Math.min(2.4, panelWidth - 0.8),
            ],
            [
              side * 5.35,
              panelY + 0.5,
              z,
            ],
            lights,
          );

          // Small warning marker below the strip.
          addCorridorDetail(
            [0.1, 0.35, 0.4],
            [
              side * 5.35,
              panelY - 0.55,
              z - panelWidth * 0.35,
            ],
            floorMarking,
          );
        }
      }

      // Use a separate random stream so furnishings do not change
      // the station layout or hangar cargo.
      const concourseRandom = new SeededRandom(
        `${seed}:${this.id}:concourse-details-v1`,
      );

      // Select a furniture palette independently from the layout
      // and cargo random streams.
      const paletteRandom = new SeededRandom(
        `${seed}:${this.id}:concourse-palette-v1`,
      );

      const palettes = [
        [0xc9c4ae, 0xa48d79, 0xd9b876],
        [0xa8c9cd, 0x8ba2aa, 0xe1ad75],
        [0xd1b393, 0xaab8a3, 0xe7c56e],
        [0xabb7d1, 0xa5b2b5, 0xd8a98b],
      ];

      const selectedPalette = palettes[
        Math.floor(
          paletteRandom.float() * palettes.length,
        )
      ];

      const concourseFurniture = selectedPalette.map(
        (color) => new THREE.MeshBasicMaterial({ color }),
      );

      const concourseFoliage = new THREE.MeshBasicMaterial({
        color: 0x659d74,
      });

      // Ensure the materials are disposed with the station.
      this.materials.push(
        ...concourseFurniture,
        concourseFoliage,
      );

      // ── Benches ───────────────────────────────────────
      for (const x of [-19, 19]) {
        for (const z of [170, 210]) {
          const material =
            concourseRandom.float() < 0.5
              ? concourseFurniture[0]
              : concourseFurniture[1];

          // Seat surface: the top is approximately
          // 51 cm above the floor.
          addBox(
            [4, 0.12, 0.6],
            [x, padY + 0.45, z],
            material,
          );

          // Four legs support the seat.
          for (const legX of [-1.8, 1.8]) {
            for (const legZ of [-0.2, 0.2]) {
              addBox(
                [0.12, 0.39, 0.12],
                [
                  x + legX,
                  padY + 0.195,
                  z + legZ,
                ],
                material,
              );
            }
          }

          // Backrest starts at the top of the seat.
          addBox(
            [4, 0.55, 0.12],
            [x, padY + 0.785, z + 0.24],
            material,
          );
        }
      }

      // ── Storage units ─────────────────────────────────
      // Place them near the far corners, away from the walkway.

      for (const x of [-28, 28]) {
        const height = concourseRandom.float(1.8, 2.4);

        const materialIndex = Math.floor(
          concourseRandom.float() * concourseFurniture.length,
        );

        const material = concourseFurniture[materialIndex];

        addBox(
          [1.8, height, 0.75],
          [x, padY + height / 2, 219],
          material,
        );

        // Illuminated label on the front.
        addDetail(
          [1.4, 0.12, 0.1],
          [x, padY + height * 0.7, 218.575],
          lights,
        );
      }

      // ── Information boards ────────────────────────────
      // These are visual for now; active station terminals
      // and readable signs will come later.

      for (const x of [-12, 12]) {
        // Board backing against the far wall.
        addDetail(
          [3, 1.2, 0.3],
          [x, padY + 2, 229.85],
          wallPanel,
        );

        // Display strips.
        addDetail(
          [2, 0.12, 0.1],
          [x, padY + 2.25, 229.65],
          lights,
        );

        addDetail(
          [1.2, 0.1, 0.1],
          [x - 0.4, padY + 1.7, 229.65],
          floorMarking,
        );
      }

      // ── Tables ────────────────────────────────────────
      // These are solid decorative objects.

      for (const x of [-13, 13]) {
        for (const z of [180, 200]) {
          // Tabletop.
          addBox(
            [2.4, 0.12, 1.3],
            [x, padY + 0.78, z],
            concourseFurniture[0],
          );

          // Four legs.
          for (const legX of [-1, 1]) {
            for (const legZ of [-0.45, 0.45]) {
              addBox(
                [0.1, 0.72, 0.1],
                [
                  x + legX,
                  padY + 0.36,
                  z + legZ,
                ],
                concourseFurniture[1],
              );
            }
          }
        }
      }

      // ── Planters and information kiosks ───────────────

      for (const x of [-28, 28]) {
        for (const z of [170, 210]) {
          // Solid planter.
          addBox(
            [0.8, 0.65, 0.8],
            [x, padY + 0.325, z],
            concourseFurniture[2],
          );

          // Decorative foliage. This is not a resource node.
          addDetail(
            [0.6, 1.2, 0.6],
            [x, padY + 1.25, z],
            concourseFoliage,
          );
        }

        // Freestanding information kiosk.
        addBox(
          [0.9, 1.6, 0.6],
          [x, padY + 0.8, 180],
          concourseFurniture[1],
        );

        // Visual screen; interaction will be added later.
        addDetail(
          [0.7, 0.45, 0.08],
          [x, padY + 1.2, 179.66],
          lights,
        );
      }

      // ── Prototype consoles ────────────────────────────
      // The bases are solid. Services will be added later.

      for (const x of [-27, 27]) {
        // Console body: approximately waist height.
        addBox(
          [2, 1.05, 0.8],
          [x, padY + 0.525, 190],
          concourseFurniture[1],
        );

        // Illuminated top.
        addDetail(
          [1.6, 0.1, 0.5],
          [x, padY + 1.11, 190],
          lights,
        );
      }

      // ── Seeded concourse finishing details ─────────────
      // A separate stream keeps the existing layout and
      // furnishings unchanged.
      const finishRandom = new SeededRandom(
        `${seed}:${this.id}:concourse-finish-v1`,
      );

      const finishPalettes = [
        [0x385763, 0xd59a58, 0x567985],
        [0x4a5b70, 0xc98b62, 0x69818a],
        [0x405e59, 0xd0a76c, 0x668177],
        [0x555569, 0xc49874, 0x777e8e],
      ];

      const finishColours = finishPalettes[
        Math.floor(
          finishRandom.float() * finishPalettes.length,
        )
      ];

      const finishMaterials = finishColours.map(
        (color) => new THREE.MeshBasicMaterial({ color }),
      );

      // Register the new materials for cleanup.
      this.materials.push(...finishMaterials);

      const [
        ribMaterial,
        accentMaterial,
        floorPanelMaterial,
      ] = finishMaterials;

      // ── Side-wall ribs ─────────────────────────────────
      // They sit slightly in front of the walls to avoid flicker.
      for (const side of [-1, 1]) {
        for (const z of [158, 170, 182, 198, 210, 222]) {
          const ribHeight = finishRandom.float(13, 17);

          addDetail(
            [0.45, ribHeight, 0.8],
            [side * 34.68, padY + ribHeight / 2, z],
            ribMaterial,
          );

          // Two colored bands on each rib.
          for (const y of [5.0, 5.55]) {
            addDetail(
              [0.09, 0.18, 0.82],
              [side * 34.41, padY + y, z],
              accentMaterial,
            );
          }
        }
      }

      // ── Far-wall ribs ──────────────────────────────────
      for (const x of [-27, -18, 0, 18, 27]) {
        const ribHeight = finishRandom.float(13, 17);

        addDetail(
          [0.8, ribHeight, 0.45],
          [x, padY + ribHeight / 2, 229.68],
          ribMaterial,
        );

        for (const y of [5.0, 5.55]) {
          addDetail(
            [0.82, 0.18, 0.09],
            [x, padY + y, 229.41],
            accentMaterial,
          );
        }
      }

      // ── Floor plates ───────────────────────────────────
      // Visual only; slightly above the floor to avoid flicker.
      for (const x of [-8, 8]) {
        for (const z of [165, 190, 215]) {
          addDetail(
            [4, 0.04, 2.4],
            [x, padY + 0.06, z],
            floorPanelMaterial,
          );
        }
      }

      // Direction markings leave the central route open.
      for (const z of [160, 185, 210]) {
        addDetail(
          [0.65, 0.04, 2],
          [-1.4, padY + 0.06, z],
          accentMaterial,
        );

        addDetail(
          [0.65, 0.04, 2],
          [1.4, padY + 0.06, z],
          accentMaterial,
        );
      }

      // ── Market terminal canopy ─────────────────────────
      // Frames the existing left-hand interactive console.
      // Its position and interaction radius stay unchanged.
      for (const x of [-28.3, -25.7]) {
        addDetail(
          [0.18, 2.7, 0.18],
          [x, padY + 1.35, 190.48],
          ribMaterial,
        );
      }

      addDetail(
        [3, 0.18, 1.05],
        [-27, padY + 2.75, 190.1],
        accentMaterial,
      );

      // Screen backing.
      addDetail(
        [1.3, 0.55, 0.15],
        [-27, padY + 1.95, 190.48],
        ribMaterial,
      );

      // Screen face.
      addDetail(
        [1.05, 0.3, 0.08],
        [-27, padY + 1.98, 190.35],
        lights,
      );

      // ── Corner cargo ───────────────────────────────────
      // These crates are solid and stay away from the centre.
      for (const side of [-1, 1]) {
        const crateHeight = finishRandom.float(0.9, 1.4);

        addBox(
          [1.1, crateHeight, 1.1],
          [
            side * 32,
            padY + crateHeight / 2,
            225,
          ],
          ribMaterial,
        );

        addBox(
          [0.8, 0.8, 0.8],
          [side * 30.9, padY + 0.4, 225],
          accentMaterial,
        );
      }
    }

    this.demo.engine.scene.add(this.group);

    // A simple on-screen marker to make the first station easier to find.
    this.label = document.createElement('div');
    this.label.textContent = this.name;

    Object.assign(this.label.style, {
      position: 'fixed',
      zIndex: '10',
      padding: '4px 7px',
      color: '#bdf8e8',
      background: 'rgba(3, 12, 21, 0.85)',
      borderLeft: '2px solid #78e2c9',
      font: '11px monospace',
      pointerEvents: 'none',
      whiteSpace: 'nowrap',
    });

    this.label.hidden = true;
    document.body.append(this.label);

    this.projected = new THREE.Vector3();
  }

  /**
 * Returns the station's offset from its planet in system axes.
 * The same calculation is used by visuals and flight assistance.
 */
  getOffsetAt(time) {
    const travel = this.demo.travel;
    const record = travel.currentPresentation;

    if (
      !record ||
      travel.navigation.currentSystemId !== this.systemId
    ) {
      return null;
    }

    const presentation = record.presentation;
    const body = presentation.destination(this.bodyId, time);

    const starId = record.solarSystem.stars[0]?.id;
    const star = starId
      ? presentation.destination(starId, time)
      : null;

    if (!body || !star || !Number.isFinite(body.radiusMetres)) {
      return null;
    }

    const towardStar = star.position
      .relativeTo(body.position)
      .normalize();

    if (towardStar.lengthSq() < 0.5) return null;

    const reference =
      Math.abs(towardStar.y) < 0.9
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);

    const tangent = new THREE.Vector3()
      .crossVectors(towardStar, reference)
      .normalize();

    return towardStar
      .multiplyScalar(body.radiusMetres + 100_000)
      .addScaledVector(tangent, 2_000);
  }

  updateColliders() {
    const demo = this.demo;
    const world = demo.engine.world;
    const record = demo.travel.currentPresentation;

    if (
      !demo.physics ||
      !record ||
      demo.travel.navigation.currentSystemId !== this.systemId
    ) {
      this.clearColliders();
      return;
    }

    const bodyPosition = demo.getBodyPosition(this.bodyId);
    const offset = this.getOffsetAt(record.elapsed ?? 0);

    const ship = world.getComponent(
      demo.travel.flight.entity,
      TransformComponent,
    );

    const shipCollision = world.getComponent(
      demo.travel.flight.entity,
      VehicleCollisionComponent,
    );

    if (!bodyPosition || !offset || !ship || !shipCollision) {
      this.clearColliders();
      return;
    }

    const centre = bodyPosition.clone().add(offset);
    const distance = ship.position.distanceTo(centre);

    // Keep station colliders active only near the player.
    if (distance > 3_000) {
      this.clearColliders();
      return;
    }

    // Use oriented-box bounds, not a bounding sphere: a docked ship's
    // sphere overlaps the pad even though its hull has clearance.
    const shipBounds = new THREE.Box3()
      .setFromCenterAndSize(
        new THREE.Vector3(),
        shipCollision.halfExtents.clone().multiplyScalar(2),
      )
      .applyMatrix4(
        new THREE.Matrix4().compose(
          ship.position,
          ship.rotation,
          new THREE.Vector3(1, 1, 1),
        ),
      );
    const identity = new THREE.Quaternion();

    for (let index = 0; index < this.solidParts.length; index += 1) {
      const part = this.solidParts[index];
      const position = centre.clone().add(part.position);

      let entity = this.colliderEntities.get(index);

      if (entity === undefined) {
        // Do not create a collider around a ship already inside the
        // visual station. It can be created once the ship moves clear.
        const overlapsShip = shipBounds.intersectsBox(
          new THREE.Box3(
            position.clone().sub(part.halfExtents),
            position.clone().add(part.halfExtents),
          ),
        );

        if (overlapsShip) continue;

        entity = world.createEntity(
          `Station collider ${this.id}/${index}`,
        );

        const transform = world.addComponent(
          entity,
          new TransformComponent({
            position,
            rotation: identity,
          }),
        );

        try {
          demo.physics.createBox(
            entity,
            part.halfExtents,
            transform,
          );

          this.colliderEntities.set(index, entity);
        } catch (error) {
          world.destroyEntity(entity);
          throw error;
        }
      } else {
        const transform = world.getComponent(
          entity,
          TransformComponent,
        );

        transform.position.copy(position);
        transform.rotation.copy(identity);
      }
    }
  }

  clearColliders() {
    const world = this.demo.engine.world;

    for (const entity of this.colliderEntities.values()) {
      this.demo.physics?.removeCollider(entity);
      world.destroyEntity(entity);
    }

    this.colliderEntities.clear();
  }

  update(alpha = 1) {
    const travel = this.demo.travel;
    const record = travel.currentPresentation;

    if (
      !record ||
      travel.navigation.currentSystemId !== this.systemId
    ) {
      this.group.visible = false;
      this.label.hidden = true;
      return;
    }

    const time = record.elapsed ?? 0;
    const presentation = record.presentation;

    const body = presentation.destination(this.bodyId, time);
    const starId = record.solarSystem.stars[0]?.id;
    const star = starId
      ? presentation.destination(starId, time)
      : null;

    if (!body || !star || !Number.isFinite(body.radiusMetres)) {
      this.group.visible = false;
      this.label.hidden = true;
      return;
    }

    // Use the same interpolated position as the rendered planet.
    const bodyPosition = this.demo.getRenderBodyPosition(
      this.bodyId,
      alpha,
    );

    if (!bodyPosition) {
      this.group.visible = false;
      this.label.hidden = true;
      return;
    }

    const stationOffset = this.getOffsetAt(time);

    if (!stationOffset) {
      this.group.visible = false;
      this.label.hidden = true;
      return;
    }

    this.group.position
      .copy(bodyPosition)
      .add(stationOffset);

    // Keep the station visual aligned with the docked ship and player.
    const docking = this.demo.stationDocking;

    if (docking?.mode === 'docked') {
      const ship = this.demo.engine.renderSystem.getInterpolatedTransform(
        travel.flight.entity,
        alpha,
      );

      this.group.position.copy(ship.position).sub(docking.relative);
    }

    const camera = this.demo.engine.camera;
    camera.updateWorldMatrix(true, false);

    const cameraPosition = new THREE.Vector3();
    const cameraRotation = new THREE.Quaternion();

    camera.getWorldPosition(cameraPosition);
    camera.getWorldQuaternion(cameraRotation);

    const distance = this.group.position.distanceTo(cameraPosition);

    // Keep the 3D model hidden at very large distances, but keep
    // the navigation marker visible.
    this.group.visible = distance < 150_000;

    const localDirection = this.group.position
      .clone()
      .sub(cameraPosition)
      .applyQuaternion(cameraRotation.clone().invert());

    const inFront = localDirection.z < 0;

    this.projected.copy(this.group.position).project(camera);

    const onScreen =
      inFront &&
      this.projected.z >= -1 &&
      this.projected.z <= 1 &&
      Math.abs(this.projected.x) <= 0.9 &&
      Math.abs(this.projected.y) <= 0.85;

    let screenX;
    let screenY;

    if (onScreen) {
      screenX = this.projected.x;
      screenY = this.projected.y;
    } else {
      // Work out which screen edge points toward the station.
      let directionX = localDirection.x;
      let directionY = localDirection.y;

      // If it is almost directly behind us, use the bottom edge.
      if (
        Math.abs(directionX) < 0.001 &&
        Math.abs(directionY) < 0.001
      ) {
        directionY = -1;
      }

      const scale = Math.min(
        directionX === 0
          ? Infinity
          : 0.9 / Math.abs(directionX),

        directionY === 0
          ? Infinity
          : 0.8 / Math.abs(directionY),
      );

      screenX = directionX * scale;
      screenY = directionY * scale;
    }

    const x = (screenX * 0.5 + 0.5) * window.innerWidth;
    const y = (-screenY * 0.5 + 0.5) * window.innerHeight;

    const distanceText =
      distance >= 149_597_870_700
        ? `${(distance / 149_597_870_700).toFixed(2)} AU`
        : distance >= 1_000
          ? `${(distance / 1_000).toFixed(1)} KM`
          : `${Math.round(distance)} M`;

    this.label.hidden = false;
    this.label.style.left =
      `${Math.round(Math.max(8, Math.min(x, window.innerWidth - 220)))}px`;
    this.label.style.top =
      `${Math.round(Math.max(8, Math.min(y, window.innerHeight - 24)))}px`;

    this.label.textContent =
      `${this.name} / ${distanceText}${onScreen ? '' : ' / OFF-SCREEN'}`;
  }

  dispose() {
    this.clearColliders();
    this.demo.engine.scene.remove(this.group);
    this.label.remove();

    for (const geometry of this.geometries) {
      geometry.dispose();
    }

    for (const material of this.materials) {
      material.dispose();
    }
  }
}