import * as THREE from 'three';
import { createShipMesh, generateShipDesign } from '../ships/shipGenerator.js';

/** Keeps the waiting ship clear of the station structure and docking gates. */
export const DEFAULT_HOLDING_ALTITUDE_METRES = 500;
const HEADING_SAMPLE = 1e-4;

/**
 * Draws the background route trader in its own system. This is a read-only view:
 * the pose derives entirely from the trader and the current station visuals.
 */
export class StationTradeRouteVisual {
  constructor(
    demo,
    { holdingAltitudeMetres = DEFAULT_HOLDING_ALTITUDE_METRES } = {},
  ) {
    this.demo = demo;
    this.scene = demo.engine.scene;
    this.holdingAltitudeMetres = holdingAltitudeMetres;
    this.model = null;
  }

  /** Call after the station visuals have been positioned for this frame. */
  update(alpha = 1) {
    const trader = this.demo.stationTradeRoute;
    const systemId = this.demo.travel.navigation.currentSystemId;
    if (
      !trader ||
      trader.route.systemId !== systemId ||
      this.demo.travel.currentPresentation?.system.id !== systemId
    ) {
      this.clear();
      return;
    }

    const { sourceStationId, destinationStationId } = trader.route;
    const homeward = trader.phase === 'selling' || trader.phase === 'returning';
    const from = this.getEndpoint(
      homeward ? destinationStationId : sourceStationId,
      alpha,
    );
    const to = this.getEndpoint(
      homeward ? sourceStationId : destinationStationId,
      alpha,
    );
    if (!from || !to) {
      if (this.model) this.model.visible = false;
      return;
    }

    if (this.model?.name !== trader.id) this.createModel(trader.id);

    // Dockside phases wait at the start of the next leg.
    const progress =
      trader.phase === 'outbound' || trader.phase === 'returning'
        ? THREE.MathUtils.clamp(
            trader.elapsedSeconds / trader.travelSeconds,
            0,
            1,
          )
        : 0;
    const position = getRoutePoint(from, to, progress);
    const sample = Math.min(progress, 1 - HEADING_SAMPLE);
    const heading = getRoutePoint(from, to, sample + HEADING_SAMPLE, false).sub(
      getRoutePoint(from, to, sample, false),
    );
    const up = position
      .clone()
      .sub(from.centre.clone().lerp(to.centre, progress));

    this.model.position.copy(position);
    this.model.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().lookAt(new THREE.Vector3(), heading, up.normalize()),
    );
    this.model.visible = true;
  }

  getEndpoint(stationId, alpha) {
    const station =
      this.demo.starterStation?.id === stationId
        ? this.demo.starterStation
        : this.demo.stationVisuals?.visuals.find(
            (visual) => visual.id === stationId,
          );
    if (!station) return null;
    const centre = this.demo.getRenderBodyPosition(station.bodyId, alpha);
    if (!centre) return null;
    const offset = station.group.position.clone().sub(centre);
    offset.setLength(offset.length() + this.holdingAltitudeMetres);
    return { centre, offset };
  }

  createModel(id) {
    this.clear();
    this.model = createShipMesh(
      generateShipDesign(`${this.demo.travel.universe.seed}:${id}`, {
        family: 'hauler',
      }),
    );
    this.model.name = id;
    this.scene.add(this.model);
  }

  clear() {
    if (!this.model) return;
    const resources = new Set();
    this.model.traverse((object) => {
      if (object.geometry) resources.add(object.geometry);
      if (object.material) resources.add(object.material);
    });
    for (const resource of resources) resource.dispose();
    this.scene.remove(this.model);
    this.model = null;
  }

  dispose() {
    this.clear();
  }
}

/**
 * Interpolates body centres and, separately, the offsets around them. Stations
 * sharing a body are therefore joined by an arc rather than a chord through it.
 */
function getRoutePoint(from, to, progress, eased = true) {
  // Smootherstep gives a slow, visible departure and arrival.
  const t = eased ? THREE.MathUtils.smootherstep(progress, 0, 1) : progress;
  const turn = new THREE.Quaternion().setFromUnitVectors(
    from.offset.clone().normalize(),
    to.offset.clone().normalize(),
  );
  const radius = THREE.MathUtils.lerp(
    from.offset.length(),
    to.offset.length(),
    t,
  );
  return from.offset
    .clone()
    .applyQuaternion(new THREE.Quaternion().slerp(turn, t))
    .setLength(radius)
    .add(from.centre.clone().lerp(to.centre, t));
}
