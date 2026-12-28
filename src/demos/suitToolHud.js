import { getGood } from '../game/resources/goodsCatalogue.js';

export class SuitToolHud {
  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'suit-tool-ui';

    this.root.innerHTML = `
      <svg
        class="suit-tool-ui__beam"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <line x1="755" y1="930" x2="500" y2="500"></line>
      </svg>

      <div class="suit-tool-ui__tool" aria-hidden="true">
        <div class="suit-tool-ui__barrel"></div>
        <div class="suit-tool-ui__body"></div>
        <div class="suit-tool-ui__display"></div>
        <div class="suit-tool-ui__grip"></div>
      </div>

      <section
        class="suit-tool-ui__inventory"
        aria-label="Suit inventory"
        hidden
      >
        <div class="suit-tool-ui__heading">
          <strong>SUIT INVENTORY</strong>
          <span class="suit-tool-ui__capacity"></span>
        </div>

        <div class="suit-tool-ui__slots"></div>

        <div class="suit-tool-ui__hint">
          [I / Y] CLOSE
        </div>
      </section>
            <section
        class="suit-tool-ui__inventory suit-tool-ui__cargo"
        aria-label="Ship cargo"
        hidden
      >
        <div class="suit-tool-ui__heading">
          <strong>SHIP CARGO</strong>
          <span class="suit-tool-ui__cargo-capacity"></span>
        </div>

        <div class="suit-tool-ui__slots suit-tool-ui__cargo-slots"></div>

        <div class="suit-tool-ui__hint">
          [B / LB] TO SHIP &nbsp; [N / RB] TO SUIT
        </div>
      </section>
    `;

    this.style = document.createElement('style');
    this.style.textContent = `
      .suit-tool-ui {
        position: fixed;
        inset: 0;
        z-index: 20;
        pointer-events: none;
        color: #d7f4f4;
        font-family: monospace;
      }

      .suit-tool-ui[hidden],
      .suit-tool-ui [hidden] {
        display: none !important;
      }

      .suit-tool-ui__beam {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        opacity: 0;
      }

      .suit-tool-ui--mining .suit-tool-ui__beam {
        opacity: 1;
      }

      .suit-tool-ui__beam line {
        stroke: #8ffff0;
        stroke-width: 3;
        filter: drop-shadow(0 0 5px #3cf9df);
        animation: suit-tool-beam 0.18s infinite alternate;
      }

      @keyframes suit-tool-beam {
        from { opacity: 0.65; }
        to { opacity: 1; }
      }

      .suit-tool-ui__tool {
        position: absolute;
        left: 75.5%;
        top: 93%;
        width: 190px;
        height: 125px;
        transform: translate(-15%, -20%) rotate(-12deg);
        transform-origin: 0 0;
      }

      .suit-tool-ui__barrel {
        position: absolute;
        left: -42px;
        top: 27px;
        width: 100px;
        height: 27px;
        background: #617c80;
        border: 4px solid #263d45;
        clip-path: polygon(0 25%, 100% 0, 100% 100%, 0 75%);
      }

      .suit-tool-ui__body {
        position: absolute;
        left: 38px;
        top: 16px;
        width: 137px;
        height: 63px;
        background: #3e6269;
        border: 4px solid #1b323c;
        clip-path: polygon(12% 0, 88% 0, 100% 28%, 93% 100%, 0 100%, 0 28%);
      }

      .suit-tool-ui__display {
        position: absolute;
        left: 92px;
        top: 26px;
        width: 40px;
        height: 12px;
        background: #5ae1c9;
        box-shadow: 0 0 7px #54d9c0;
      }

      .suit-tool-ui__grip {
        position: absolute;
        left: 105px;
        top: 70px;
        width: 37px;
        height: 63px;
        background: #29454c;
        border: 4px solid #172e35;
        transform: skewX(-10deg);
      }

      .suit-tool-ui__inventory {
        position: absolute;
        right: 3%;
        top: 18%;
        width: min(390px, 42vw);
        padding: 18px;
        box-sizing: border-box;
        border: 1px solid #527a85;
        background: rgba(3, 12, 21, 0.94);
        box-shadow: 0 0 24px rgba(0, 0, 0, 0.45);
      }

            .suit-tool-ui__cargo {
        right: calc(3% + min(390px, 42vw) + 12px);
      }

      .suit-tool-ui__cargo-slots {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }

      .suit-tool-ui__cargo-slots .suit-tool-ui__slot {
        min-height: 42px;
        padding: 5px;
      }

      .suit-tool-ui__cargo-slots .suit-tool-ui__slot-name {
        margin-bottom: 3px;
        font-size: 10px;
      }

      .suit-tool-ui__cargo-slots .suit-tool-ui__slot-quantity {
        font-size: 11px;
      }

      .suit-tool-ui__heading {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 15px;
        color: #8ef4de;
        font-size: 13px;
        letter-spacing: 0.1em;
      }

      .suit-tool-ui__slots {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 7px;
      }

      .suit-tool-ui__slot {
        min-height: 65px;
        padding: 8px;
        box-sizing: border-box;
        border: 1px solid #37545d;
        background: #091923;
        overflow-wrap: anywhere;
      }

      .suit-tool-ui__slot-name {
        display: block;
        margin-bottom: 8px;
        font-size: 11px;
      }

      .suit-tool-ui__slot-quantity {
        color: #8ef4de;
        font-size: 14px;
      }

      .suit-tool-ui__slot--empty {
        color: #526a70;
      }

      .suit-tool-ui__slot--stone {
        border-color: #85877e;
      }

      .suit-tool-ui__slot--iron {
        border-color: #a76a4e;
      }

      .suit-tool-ui__slot--crystal {
        border-color: #4ca99d;
      }

      .suit-tool-ui__slot--copper_ore {
        border-color: #c28b46;
      }

      .suit-tool-ui__slot--silicon {
        border-color: #686ca8;
      }

      .suit-tool-ui__hint {
        margin-top: 14px;
        color: #9ab5bd;
        font-size: 11px;
      }
    `;

    document.head.append(this.style);
    document.body.append(this.root);

    // The inventory remains in this UI, but the tool and beam are now 3D.
    this.root.querySelector('.suit-tool-ui__tool').style.display = 'none';
    this.root.querySelector('.suit-tool-ui__beam').style.display = 'none';

    this.inventory = this.root.querySelector(
      '.suit-tool-ui__inventory',
    );

    this.capacity = this.root.querySelector(
      '.suit-tool-ui__capacity',
    );

    this.slots = this.root.querySelector(
      '.suit-tool-ui__slots',
    );

    this.cargoPanel = this.root.querySelector(
      '.suit-tool-ui__cargo',
    );

    this.cargoCapacity = this.root.querySelector(
      '.suit-tool-ui__cargo-capacity',
    );

    this.cargoSlots = this.root.querySelector(
      '.suit-tool-ui__cargo-slots',
    );

    this.lastCargoState = '';
    this.lastInventoryState = '';
    this.root.hidden = true;
  }

  update({
    visible,
    mining,
    inventoryVisible,
    inventory,
    cargo,
    canTransferCargo,
  }) {
    this.root.hidden = !visible;

    if (!visible) return;

    this.root.classList.toggle(
      'suit-tool-ui--mining',
      Boolean(mining),
    );

    this.inventory.hidden = !inventoryVisible;
    this.cargoPanel.hidden = !inventoryVisible || !canTransferCargo;

    if (!inventoryVisible) return;

    if (canTransferCargo) {
      const cargoState = JSON.stringify(cargo.slots);

      if (cargoState !== this.lastCargoState) {
        this.lastCargoState = cargoState;

        const used = cargo.slots.filter(Boolean).length;
        this.cargoCapacity.textContent =
          `${used} / ${cargo.slotCount} SLOTS`;

        this.cargoSlots.replaceChildren();

        for (const slot of cargo.slots) {
          const element = document.createElement('div');
          element.className = 'suit-tool-ui__slot';

          const name = document.createElement('span');
          name.className = 'suit-tool-ui__slot-name';

          const quantity = document.createElement('span');
          quantity.className = 'suit-tool-ui__slot-quantity';

          if (slot) {
            element.classList.add(
              `suit-tool-ui__slot--${slot.resource}`,
            );

            name.textContent = getGood(slot.resource).name.toUpperCase();
            quantity.textContent = `${slot.quantity} UNITS`;
          } else {
            element.classList.add('suit-tool-ui__slot--empty');
            name.textContent = 'EMPTY';
            quantity.textContent = '—';
          }

          element.append(name, quantity);
          this.cargoSlots.append(element);
        }
      }
    }

    // Avoid rebuilding the panel every frame when nothing has changed.
    const state = JSON.stringify(inventory.slots);

    if (state === this.lastInventoryState) return;

    this.lastInventoryState = state;

    const used = inventory.slots.filter(Boolean).length;
    this.capacity.textContent = `${used} / ${inventory.slotCount} SLOTS`;

    this.slots.replaceChildren();

    for (const slot of inventory.slots) {
      const element = document.createElement('div');
      element.className = 'suit-tool-ui__slot';

      const name = document.createElement('span');
      name.className = 'suit-tool-ui__slot-name';

      const quantity = document.createElement('span');
      quantity.className = 'suit-tool-ui__slot-quantity';

      if (slot) {
        element.classList.add(
          `suit-tool-ui__slot--${slot.resource}`,
        );

        name.textContent = getGood(slot.resource).name.toUpperCase();
        quantity.textContent = `${slot.quantity} UNITS`;
      } else {
        element.classList.add('suit-tool-ui__slot--empty');
        name.textContent = 'EMPTY';
        quantity.textContent = '—';
      }

      element.append(name, quantity);
      this.slots.append(element);
    }
  }

  dispose() {
    this.root.remove();
    this.style.remove();
  }
}