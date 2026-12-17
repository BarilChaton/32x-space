/** Coordinates distance-based LOD changes while retaining visible old detail. */
export class LODManager {
  constructor({
    thresholds,
    hysteresis = 0,
    maxTransitionsPerFrame = 2,
    release = () => {},
    onError = () => {},
  } = {}) {
    if (
      !Array.isArray(thresholds) ||
      thresholds.some(
        (threshold, index) =>
          !Number.isFinite(threshold) ||
          threshold <= 0 ||
          (index > 0 && threshold <= thresholds[index - 1]),
      )
    ) {
      throw new TypeError(
        'LOD thresholds must be positive and strictly increasing.',
      );
    }
    if (!Number.isFinite(hysteresis) || hysteresis < 0) {
      throw new RangeError('LOD hysteresis must be nonnegative and finite.');
    }
    if (
      !Number.isInteger(maxTransitionsPerFrame) ||
      maxTransitionsPerFrame < 1
    ) {
      throw new RangeError('LOD transition budget must be a positive integer.');
    }
    if (typeof release !== 'function' || typeof onError !== 'function') {
      throw new TypeError('LOD cleanup and error handlers must be functions.');
    }
    this.thresholds = thresholds.slice();
    this.hysteresis = hysteresis;
    this.maxTransitionsPerFrame = maxTransitionsPerFrame;
    this.levels = new Map();
    this.requests = new Map();
    this.inFlight = new Map();
    this.errors = new Map();
    this.releaseValue = release;
    this.onError = onError;
    this.sequence = 0;
    this.isDisposed = false;
  }

  /** Selects a level, retaining the current level within its hysteresis band. */
  selectLevel(distance, currentLevel = null) {
    if (!Number.isFinite(distance) || distance < 0) {
      throw new RangeError('LOD distance must be nonnegative and finite.');
    }
    const maximum = this.thresholds.length;
    if (!Number.isInteger(currentLevel) || currentLevel === null) {
      return this.thresholds.findIndex((threshold) => distance <= threshold) < 0
        ? maximum
        : this.thresholds.findIndex((threshold) => distance <= threshold);
    }
    if (currentLevel < 0 || currentLevel > maximum) {
      throw new RangeError(
        'Current LOD level is outside the configured range.',
      );
    }
    let level = currentLevel;
    while (
      level < maximum &&
      distance > this.thresholds[level] + this.hysteresis
    ) {
      level += 1;
    }
    while (
      level > 0 &&
      distance < this.thresholds[level - 1] - this.hysteresis
    ) {
      level -= 1;
    }
    return level;
  }

  /** Registers already-visible detail as the current level without replacement. */
  adopt(id, level, value) {
    this.assertActive();
    if (
      id === undefined ||
      !Number.isInteger(level) ||
      level < 0 ||
      level > this.thresholds.length ||
      value === undefined ||
      this.levels.has(id)
    ) {
      throw new TypeError('Initial LOD level must be valid and unique.');
    }
    this.levels.set(id, { level, value });
    return value;
  }

  /**
   * Queues an LOD replacement. create() builds new detail before replace()
   * publishes it; release() is called only after the replacement is visible.
   */
  request(id, distance, { create, replace, release = this.releaseValue } = {}) {
    this.assertActive();
    if (
      id === undefined ||
      typeof create !== 'function' ||
      typeof replace !== 'function'
    ) {
      throw new TypeError(
        'LOD requests require an ID, create and replace callbacks.',
      );
    }
    const current = this.levels.get(id);
    const level = this.selectLevel(distance, current?.level ?? null);
    const active = this.inFlight.get(id);
    if (current?.level === level) {
      const pending = this.requests.get(id);
      if (pending) {
        pending.controller.abort();
        this.requests.delete(id);
      }
      if (active) {
        active.controller.abort();
        this.inFlight.delete(id);
      }
      return level;
    }
    if (active?.level === level) return level;
    if (active) {
      active.controller.abort();
      this.inFlight.delete(id);
    }
    const existing = this.requests.get(id);
    if (existing?.level === level) return level;
    this.errors.delete(id);
    existing?.controller.abort();
    this.requests.set(id, {
      id,
      level,
      create,
      replace,
      release,
      sequence: ++this.sequence,
      controller: new AbortController(),
    });
    return level;
  }

  /** Starts only the configured number of replacement builds this frame. */
  update(maxTransitions = this.maxTransitionsPerFrame) {
    this.assertActive();
    if (!Number.isInteger(maxTransitions) || maxTransitions < 0) {
      throw new RangeError('LOD frame budget must be a nonnegative integer.');
    }
    const requests = [...this.requests.values()]
      .sort((a, b) => a.sequence - b.sequence)
      .slice(0, maxTransitions);
    for (const request of requests) {
      if (this.requests.get(request.id) !== request) continue;
      this.requests.delete(request.id);
      this.inFlight.set(request.id, request);
      this.transition(request);
    }
    return requests.length;
  }

  async transition(request) {
    const previous = this.levels.get(request.id) ?? null;
    let replacement;
    let published = false;
    try {
      replacement = await request.create(request.level, {
        signal: request.controller.signal,
        id: request.id,
      });
      if (
        request.controller.signal.aborted ||
        this.isDisposed ||
        this.inFlight.get(request.id) !== request
      ) {
        if (replacement !== undefined) request.release(replacement);
        return;
      }
      const replaceResult = request.replace(
        replacement,
        previous?.value ?? null,
        {
          id: request.id,
          level: request.level,
          previousLevel: previous?.level ?? null,
        },
      );
      if (replaceResult && typeof replaceResult.then === 'function') {
        throw new TypeError('LOD replacement must publish synchronously.');
      }
      this.levels.set(request.id, { level: request.level, value: replacement });
      published = true;
      if (previous) request.release(previous.value);
    } catch (error) {
      if (
        !published &&
        replacement !== undefined &&
        replacement !== previous?.value
      ) {
        request.release(replacement);
      }
      if (!request.controller.signal.aborted) {
        this.errors.set(request.id, error);
        try {
          this.onError({ id: request.id, level: request.level, error });
        } catch (handlerError) {
          this.errors.set(
            request.id,
            new AggregateError(
              [error, handlerError],
              `LOD transition and its error handler failed for "${request.id}".`,
            ),
          );
        }
      }
    } finally {
      if (this.inFlight.get(request.id) === request) {
        this.inFlight.delete(request.id);
      }
    }
  }

  getLevel(id) {
    return this.levels.get(id)?.level ?? null;
  }

  get(id) {
    return this.levels.get(id)?.value;
  }

  unload(id, release = null) {
    const request = this.requests.get(id);
    const active = this.inFlight.get(id);
    request?.controller.abort();
    active?.controller.abort();
    this.requests.delete(id);
    this.inFlight.delete(id);
    const current = this.levels.get(id);
    if (!current) return false;
    this.levels.delete(id);
    this.errors.delete(id);
    (release ?? request?.release ?? this.releaseValue)(current.value);
    return true;
  }

  dispose(release = null) {
    if (this.isDisposed) return;
    for (const request of this.requests.values()) request.controller.abort();
    for (const request of this.inFlight.values()) request.controller.abort();
    this.requests.clear();
    this.inFlight.clear();
    const errors = [];
    for (const [id, current] of this.levels) {
      try {
        (release ?? this.releaseValue)(current.value, id, current.level);
      } catch (error) {
        errors.push(error);
      }
    }
    this.levels.clear();
    this.errors.clear();
    this.isDisposed = true;
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more LOD resources failed to release.',
      );
    }
  }

  assertActive() {
    if (this.isDisposed) throw new Error('LOD manager is disposed.');
  }
}
