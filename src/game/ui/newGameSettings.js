import { UniverseConfig } from '../config/universeConfig.js';

export const MIN_NEW_GAME_SYSTEMS = 1500;
export const MAX_NEW_GAME_SYSTEMS = 5000;

/** Validate player-facing settings without restricting technical universes. */
export function newGameOptions(seed, count, random = globalThis.crypto) {
  if (
    typeof count !== 'string' ||
    !/^\d+$/.test(count) ||
    !Number.isSafeInteger(Number(count)) ||
    Number(count) < MIN_NEW_GAME_SYSTEMS ||
    Number(count) > MAX_NEW_GAME_SYSTEMS
  ) {
    throw new RangeError(
      `Enter a whole number of systems from ${MIN_NEW_GAME_SYSTEMS} to ${MAX_NEW_GAME_SYSTEMS}.`,
    );
  }
  if (typeof seed !== 'string') throw new TypeError('Seed must be text.');
  if (seed === '') {
    const values = new Uint32Array(4);
    random.getRandomValues(values);
    seed = Array.from(values, (value) =>
      value.toString(16).padStart(8, '0'),
    ).join('');
  }
  return { seed, universeConfig: { starSystemCount: Number(count) } };
}

/** Shared settings dialog for the main and paused game menus. */
export class NewGameSettings {
  constructor(
    root,
    {
      start,
      back,
      paint = () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    },
  ) {
    this.root = root;
    this.start = start;
    this.back = back;
    this.paint = paint;
    this.form = root.querySelector('form');
    this.seed = root.querySelector('#new-game-seed');
    this.count = root.querySelector('#new-game-count');
    this.status = root.querySelector('output');
    this.startButton = root.querySelector('[type="submit"]');
    this.backButton = root.querySelector('#new-game-back');
    this.busy = false;
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit();
    });
    this.backButton.addEventListener('click', () => this.close());
    this.onKeyDown = (event) => {
      if (!this.root.hidden && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  open(host, trigger) {
    if (!this.root.hidden) return;
    this.trigger = trigger;
    host.append(this.root);
    this.inert = [];
    for (
      let child = this.root;
      child.parentElement;
      child = child.parentElement
    ) {
      for (const element of child.parentElement.children) {
        if (element !== child)
          this.inert.push({ element, value: element.inert });
      }
    }
    for (const { element } of this.inert) element.inert = true;
    this.seed.value = '';
    this.count.value = String(new UniverseConfig().starSystemCount);
    this.status.textContent = '';
    this.root.hidden = false;
    this.seed.focus();
  }

  restoreInert() {
    for (const { element, value } of this.inert ?? []) element.inert = value;
    this.inert = [];
  }

  close() {
    if (this.root.hidden || this.busy) return false;
    this.root.hidden = true;
    this.restoreInert();
    this.back();
    if (this.trigger?.isConnected) this.trigger.focus();
    return true;
  }

  setStatus(message) {
    this.status.textContent = message;
  }

  async submit() {
    if (this.busy) return;
    let options;
    try {
      options = newGameOptions(this.seed.value, this.count.value);
    } catch (error) {
      this.status.textContent = error.message;
      return;
    }
    this.busy = true;
    this.startButton.disabled = true;
    this.backButton.disabled = true;
    this.seed.disabled = true;
    this.count.disabled = true;
    this.status.textContent = 'GENERATING UNIVERSE... PLEASE WAIT.';
    this.root.classList?.add('is-loading');
    try {
      await this.paint();
      await this.start(options);
      this.root.hidden = true;
      this.restoreInert();
    } catch (error) {
      console.error('Unable to start a new game:', error);
      this.status.textContent = `START FAILED: ${error.message}`;
    } finally {
      this.root.classList?.remove('is-loading');
      this.busy = false;
      this.startButton.disabled = false;
      this.backButton.disabled = false;
      this.seed.disabled = false;
      this.count.disabled = false;
    }
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.restoreInert();
    this.root.remove();
  }
}
