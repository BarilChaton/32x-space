import { ENVIRONMENT_STATES } from './environmentManager.js';

/** Coordinates overlapping environments without owning a loop or renderer. */
export class TransitionManager {
  constructor(environments) {
    this.environments = environments;
    this.inProgress = false;
  }

  /**
   * Prepares and activates the destination before transferring existing entities.
   * The source remains active. Applications may unload it after the transfer.
   */
  async transition({ source, destination, entities, frame, signal }) {
    if (this.inProgress)
      throw new Error('A transition is already in progress.');
    if (source === destination)
      throw new Error('Transition endpoints must differ.');
    if (this.environments.get(source).state !== ENVIRONMENT_STATES.ACTIVE) {
      throw new Error('Source environment must be active.');
    }
    if (
      !Array.isArray(entities) ||
      entities.some(
        (entity) =>
          this.environments.entityOwners.get(entity)?.record.id !== source,
      )
    )
      throw new Error('All transferred entities must belong to the source.');
    const destinationRecord = this.environments.get(destination);
    const previouslyLoaded =
      destinationRecord.state !== ENVIRONMENT_STATES.UNLOADED &&
      destinationRecord.state !== ENVIRONMENT_STATES.FAILED;
    this.inProgress = true;
    try {
      await this.environments.prepare(destination, { signal });
      await this.environments.activate(destination, { signal });
      if (signal?.aborted) {
        throw new DOMException('Transition was cancelled.', 'AbortError');
      }
      if (this.environments.get(source).state !== ENVIRONMENT_STATES.ACTIVE) {
        throw new Error('Source environment is no longer active.');
      }
      this.environments.transfer(entities, destination, { frame });
      return destinationRecord;
    } catch (error) {
      if (!previouslyLoaded && destinationRecord.scope?.persistent.size === 0) {
        try {
          this.environments.unload(destination);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            'Transition failed and destination cleanup failed.',
          );
        }
      }
      throw error;
    } finally {
      this.inProgress = false;
    }
  }
}
