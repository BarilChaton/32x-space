import * as THREE from 'three';
import { createGameShipMesh, generateGameShipDesign } from '../ships/gameShip.js';
import { ROUTE_DOCKING_SECONDS } from '../economy/stationTradeRoute.js';
import { stationDockingClearanceIssue } from '../stations/stationShipClearance.js';
import {
  planStationTradeRoute,
  sampleStationTradeRoute,
  stationRouteIsClear,
  StationTradeRoutePathError,
} from './stationTradeRoutePath.js';

/** Keeps the waiting ship clear of the station structure and docking gates. */
export const DEFAULT_HOLDING_ALTITUDE_METRES = 500;
export const DEFAULT_ROUTE_SAFETY_MARGIN_METRES = 20_000;

/**
 * Draws the background route trader in its own system. This is a read-only view:
 * the pose derives entirely from the trader and the current station visuals.
 */
export class StationTradeRouteVisual {
  constructor(
    demo,
    {
      holdingAltitudeMetres = DEFAULT_HOLDING_ALTITUDE_METRES,
      safetyMarginMetres = DEFAULT_ROUTE_SAFETY_MARGIN_METRES,
      getTrader = () => demo.stationTradeRoute,
    } = {},
  ) {
    if (!Number.isFinite(safetyMarginMetres) || safetyMarginMetres < 0) {
      throw new TypeError('Route safety margin must be non-negative metres');
    }
    this.demo = demo;
    this.getTrader = getTrader;
    this.scene = demo.engine.scene;
    this.holdingAltitudeMetres = holdingAltitudeMetres;
    this.safetyMarginMetres = safetyMarginMetres;
    this.model = null;
    this.pathError = null;
  }

  /** Call after the station visuals have been positioned for this frame. */
  update(alpha = 1) {
    const trader = this.getTrader();
    const systemId = this.demo.travel.navigation.currentSystemId;
    if (
      !trader ||
      trader.traderJump?.jump ||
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
    let to = this.getEndpoint(
      homeward ? sourceStationId : destinationStationId,
      alpha,
    );
    if (!from || (!to && trader.dockingPhase === 'travel')) {
      if (this.model) this.model.visible = false;
      return;
    }
    if (!to) to = from;

    if (this.model?.name !== trader.id) this.createModel(trader.id);

    const start = from.centre.clone().add(from.offset);
    const end = to.centre.clone().add(to.offset);
    let position = start.clone();
    let heading = end.clone().sub(start).normalize();
    if (heading.lengthSq() === 0) heading.set(0, 0, -1);
    let docking = null;
    let obstacles;
    try {
      obstacles = this.getObstacles(alpha);
      if (trader.dockingPhase === 'travel') {
        const path = planStationTradeRoute(start, end, obstacles);
        const progress = THREE.MathUtils.smootherstep(
          trader.elapsedSeconds / trader.travelSeconds,
          0,
          1,
        );
        ({ position, direction: heading } = sampleStationTradeRoute(
          path,
          progress,
        ));
      } else if (!stationRouteIsClear([position], obstacles)) {
        throw new StationTradeRoutePathError(
          'The station holding point is inside a celestial safety margin',
        );
      }

      if (['approach', 'docked', 'departure'].includes(trader.dockingPhase)) {
        const station = from.station;
        const bay =
          station.bays?.find((item) => item.id === trader.bayId) ??
          station.layout?.ports.find((item) => item.id === trader.bayId);
        if (!bay)
          throw new Error('Route trader bay is unavailable for rendering');
        const issue = stationDockingClearanceIssue(station, {
          ...bay, gateHeight: bay.gateHeight ?? station.dockingGateHeight,
        }, this.modelHalfExtents, {
          dockHeight: this.dockHeight,
          offset: this.modelOffset,
          approachStart: start.clone().sub(station.group.position)
            .applyQuaternion(station.group.quaternion.clone().invert()),
        });
        if (issue) throw new StationTradeRoutePathError(issue);
        const pad = new THREE.Vector3(...bay.position);
        const entry = pad
          .clone()
          .add(
            new THREE.Vector3(
              0,
              (bay.gateHeight ?? station.dockingGateHeight) + 80,
              0,
            ),
          );
        const dock = pad.clone().add(new THREE.Vector3(0, this.dockHeight, 0));
        entry
          .applyQuaternion(station.group.quaternion)
          .add(station.group.position);
        dock
          .applyQuaternion(station.group.quaternion)
          .add(station.group.position);
        if (!stationRouteIsClear([start, entry, dock], obstacles)) {
          throw new StationTradeRoutePathError(
            'The docking path intersects a celestial safety margin',
          );
        }
        const progress =
          trader.dockingPhase === 'docked'
            ? 1
            : trader.dockingPhase === 'approach'
              ? trader.elapsedSeconds / ROUTE_DOCKING_SECONDS
              : 1 - trader.elapsedSeconds / ROUTE_DOCKING_SECONDS;
        const t = THREE.MathUtils.clamp(progress, 0, 1);
        if (t < 0.5)
          position.lerp(entry, THREE.MathUtils.smootherstep(t, 0, 0.5));
        else
          position
            .copy(entry)
            .lerp(dock, THREE.MathUtils.smootherstep(t, 0.5, 1));
        docking = { station, t };
      }
    } catch (error) {
      if (!(error instanceof StationTradeRoutePathError)) throw error;
      if (this.pathError !== error.message) {
        console.warn(`Route trader visual unavailable: ${error.message}`);
        this.pathError = error.message;
      }
      this.model.visible = false;
      return;
    }
    this.pathError = null;
    const up = position.clone().sub(from.centre).normalize();
    const rotation = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(new THREE.Vector3(), heading, up),
    );
    if (docking) {
      rotation.slerp(
        docking.station.group.quaternion,
        THREE.MathUtils.smootherstep(docking.t, 0, 0.5),
      );
    }
    this.model.position.copy(position);
    this.model.quaternion.copy(rotation);
    this.model.visible = true;
  }

  getObstacles(alpha) {
    const record = this.demo.travel.currentPresentation;
    const time = record.elapsed ?? 0;
    const bodies = record.presentation.safetyBodies(time, time);
    return bodies.map((body) => {
      const centre =
        body.id === this.demo.activeBodyId && this.demo.planetEntity != null
          ? this.demo.getRenderBodyPosition(body.id, alpha)
          : body.position.toVector3().add(record.presentation.group.position);
      const radius = body.radiusMetres + this.safetyMarginMetres;
      if (
        !centre ||
        ![centre.x, centre.y, centre.z].every(Number.isFinite) ||
        !Number.isFinite(body.radiusMetres) ||
        body.radiusMetres <= 0 ||
        !Number.isFinite(radius)
      ) {
        throw new StationTradeRoutePathError(
          `Celestial body ${body.id} is unavailable`,
        );
      }
      return {
        id: body.id,
        centre,
        radius,
      };
    });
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
    offset.add(
      new THREE.Vector3(0, this.holdingAltitudeMetres, 0).applyQuaternion(
        station.group.quaternion,
      ),
    );
    return { centre, offset, station };
  }

  createModel(id) {
    this.clear();
    const catalogue = this.demo.travel.universe.assetCatalogue ?? [];
    const design = generateGameShipDesign(`${this.demo.travel.universe.seed}:${id}`, {
      family: 'hauler',
      assetCatalogue: catalogue,
    });
    this.model = createGameShipMesh(design, catalogue);
    const bounds = new THREE.Box3().setFromObject(this.model, Boolean(design.exterior));
    this.dockHeight = -bounds.min.y + 0.1;
    this.modelHalfExtents = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    this.modelOffset = bounds.getCenter(new THREE.Vector3());
    this.model.name = id;
    this.scene.add(this.model);
  }

  clear() {
    this.pathError = null;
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
