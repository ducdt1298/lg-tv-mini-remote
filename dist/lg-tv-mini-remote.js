/**
 * LG TV mini remote — the handful of keys a webOS TV is actually driven with.
 *
 * A full remote card draws every key on the remote: channels, colours, the
 * number pad, inputs, sound outputs. In a room view that is a whole column for
 * a TV whose day-to-day use is power, volume, the arrows, OK, Back and Home.
 * This card draws those ten keys and nothing else, small enough to sit among
 * the room's other cards instead of on a dashboard of its own.
 *
 * Every key goes through the LG webOS TV integration that already owns the TV:
 * webostv.button for the arrows, OK, Back and Home; media_player.volume_up and
 * volume_down for volume; media_player.turn_on and turn_off for power. None of
 * them is administrator-only, so the card works for everyone in the house.
 *
 * Turning a webOS TV on is the one thing the integration cannot do by itself:
 * the TV's websocket is down while it is off. media_player.turn_on only fires
 * the integration's "turn on" device trigger, and an automation on that trigger
 * sends the Wake-on-LAN packet. The card goes through turn_on rather than
 * sending the packet itself, so that automation stays the one place where the
 * MAC and the broadcast address live.
 *
 * Plain DOM by design: no build step, no bundler, and nothing fetched from
 * outside, which Home Assistant's content security policy would block. Colours
 * come from Home Assistant's own CSS custom properties, so the card follows the
 * active theme.
 */

const VERSION = "1.1.0";

const CARD_TYPE = "lg-tv-mini-remote";

// States in which the TV is not listening. webostv refuses every command but
// turn_off while the TV is off, so these keys are drawn dimmed and inert
// rather than left to fail with an error toast. Power stays live: it is the
// key that turns the TV on.
const OFF_STATES = ["off", "standby", "unavailable", "unknown"];

// A press held longer than this starts repeating, like the real remote. Until
// then nothing is sent: a thumb that lands on the card to scroll the view must
// not move the TV's cursor, so a tap only counts once the finger lifts.
const HOLD_MS = 400;

// The gap between repeats. Each repeat also waits for the previous call to come
// back, so a slow TV is never sent a backlog it would still be working through
// after the key is let go.
const REPEAT_MS = 180;

// How long a pressed key stays lit. Long enough to see on a phone, short enough
// not to lag behind three quick taps on an arrow.
const FLASH_MS = 180;

// Taps queued behind a slow call before further ones are dropped. A tap that
// lands seconds late, after the person has looked away, is worse than one that
// does not land at all.
const MAX_QUEUED = 3;

// How long after a held key is let go its trailing click is ignored. The click
// a browser fires on release would otherwise send one press more than was held.
const SWALLOW_MS = 600;

/**
 * The keys, in the order they are drawn and a screen reader meets them: the
 * round pad of arrows and OK, then power, Home and Back down one column, then
 * the volume rocker beside them.
 *
 * `button` is a webostv.button name, `service` a media_player service, and
 * `repeat` marks the keys that keep going while held.
 */
const PAD_KEYS = [
  { id: "up", icon: "mdi:chevron-up", label: "Up", button: "UP", repeat: true },
  { id: "left", icon: "mdi:chevron-left", label: "Left", button: "LEFT", repeat: true },
  { id: "ok", text: "OK", label: "OK", button: "ENTER" },
  { id: "right", icon: "mdi:chevron-right", label: "Right", button: "RIGHT", repeat: true },
  { id: "down", icon: "mdi:chevron-down", label: "Down", button: "DOWN", repeat: true },
];

const SIDE_KEYS = [
  { id: "power", icon: "mdi:power", label: "Turn on", power: true },
  { id: "home", icon: "mdi:home-outline", label: "Home", button: "HOME" },
  { id: "back", icon: "mdi:arrow-u-left-top", label: "Back", button: "BACK" },
];

const VOLUME_KEYS = [
  { id: "volume_up", icon: "mdi:plus", label: "Volume up", service: "volume_up", repeat: true },
  { id: "volume_down", icon: "mdi:minus", label: "Volume down", service: "volume_down", repeat: true },
];

const KEYS = [...PAD_KEYS, ...SIDE_KEYS, ...VOLUME_KEYS];

const STYLES = `
  :host { display: block; height: 100%; }

  ha-card {
    height: 100%;
    padding: 16px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  /* The same heading as Home Assistant's own cards, so a remote with a name
     lines up with the cards around it. */
  .title {
    font-size: var(--ha-card-header-font-size, 1.5rem);
    font-weight: normal;
    color: var(--ha-card-header-color, var(--primary-text-color));
    margin: 0 0 -4px;
    line-height: 1.2;
  }

  /* Laid out like the remote in the hand: the round pad on the left, and to
     its right a column of power, Home and Back beside the volume rocker. */
  .body {
    display: flex;
    gap: 16px;
  }

  /* The arrows and OK as the round pad of the real remote: a ring cut into
     four quarters, with OK in the middle. It is pressed most and often blind,
     so it gets the most room.

     Each arrow is a square the size of the whole pad, clipped to its quarter.
     The clip also decides hit-testing, so a touch lands on the quarter it is
     drawn in, and the pad's own round overflow cuts off the corners. */
  .dpad {
    position: relative;
    flex: none;
    align-self: center;
    width: 58%;
    aspect-ratio: 1;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1px solid var(--divider-color, #ccc);
    overflow: hidden;
    background: var(--card-background-color, #fff);
  }

  /* The cuts between the quarters, drawn over the arrows and never in the
     way of a touch. They stop at OK's edge: OK is dimmed with the arrows
     while the TV is off, and the cuts would show through it. */
  .dpad::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
    -webkit-mask: radial-gradient(circle closest-side, transparent 40%, #000 40%);
    mask: radial-gradient(circle closest-side, transparent 40%, #000 40%);
    --line: var(--divider-color, #ccc);
    background:
      linear-gradient(45deg, transparent calc(50% - 0.5px), var(--line) calc(50% - 0.5px),
        var(--line) calc(50% + 0.5px), transparent calc(50% + 0.5px)),
      linear-gradient(-45deg, transparent calc(50% - 0.5px), var(--line) calc(50% - 0.5px),
        var(--line) calc(50% + 0.5px), transparent calc(50% + 0.5px));
  }

  /* OK covers the inner 40%, so the ring is 30% of the pad wide and each
     arrow's icon sits halfway across it: 15% in from the edge, less half the
     30px icon. Percentage padding is taken from the pad's width. */
  .dpad .arrow {
    position: absolute;
    inset: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    transition: background-color 90ms ease, opacity 120ms ease;
    --mdc-icon-size: 30px;
  }

  .dpad .up {
    clip-path: polygon(50% 50%, 0 0, 100% 0);
    align-items: flex-start;
    padding-top: calc(15% - 15px);
  }

  .dpad .right {
    clip-path: polygon(50% 50%, 100% 0, 100% 100%);
    justify-content: flex-end;
    padding-right: calc(15% - 15px);
  }

  .dpad .down {
    clip-path: polygon(50% 50%, 100% 100%, 0 100%);
    align-items: flex-end;
    padding-bottom: calc(15% - 15px);
  }

  .dpad .left {
    clip-path: polygon(50% 50%, 0 100%, 0 0);
    justify-content: flex-start;
    padding-left: calc(15% - 15px);
  }

  .dpad .ok {
    position: absolute;
    z-index: 2;
    inset: 30%;
    border-radius: 50%;
  }

  /* A quarter of a ring that shrinks towards the middle reads as a glitch,
     so a pressed arrow lights its quarter instead. */
  .dpad .arrow:not(:disabled):active,
  .dpad .arrow.flash {
    transform: none;
    filter: none;
    background: color-mix(in srgb, var(--primary-text-color) 12%, transparent);
  }

  /* The focus ring would be clipped away with the rest of the square. */
  .dpad .arrow:focus-visible {
    outline: none;
    background: color-mix(in srgb, var(--primary-color) 24%, transparent);
  }

  /* Two columns as tall as the pad: power, Home and Back as round keys down
     the first, the volume rocker filling the second. */
  .side {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: repeat(3, minmax(48px, 1fr));
    gap: 8px;
  }

  .side > button {
    grid-column: 1;
    border-radius: 999px;
  }

  /* One long key cut in two, + on top, like the rocker on the remote. */
  .volume {
    grid-column: 2;
    grid-row: 1 / span 3;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--divider-color, #ccc);
    border-radius: 999px;
    overflow: hidden;
  }

  .volume button {
    flex: 1;
    border: none;
    border-radius: 0;
    background: transparent;
    transition: background-color 90ms ease, opacity 120ms ease;
  }

  .volume .volume_down {
    border-top: 1px solid var(--divider-color, #ccc);
  }

  /* Same as the arrows: half a capsule that shrinks reads as a glitch. */
  .volume button:not(:disabled):active,
  .volume button.flash {
    transform: none;
    filter: none;
    background: color-mix(in srgb, var(--primary-text-color) 12%, transparent);
  }

  .volume button:focus-visible {
    outline: none;
    background: color-mix(in srgb, var(--primary-color) 24%, transparent);
  }

  button {
    font: inherit;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: 0;
    border-radius: 12px;
    cursor: pointer;
    border: 1px solid var(--divider-color, #ccc);
    background: var(--card-background-color, #fff);
    color: var(--primary-text-color);
    transition: transform 90ms ease, filter 90ms ease, opacity 120ms ease;
    --mdc-icon-size: 26px;

    /* A remote is held down and slid across, not selected. Without these a
       long press on a phone selects the icon or opens the callout menu. */
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
  }

  .ok {
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.05));
  }

  /* Power is the one key that tells you something: lit while the TV is on, in
     the colour Home Assistant gives a media player that is on. */
  .power.on {
    color: var(--state-media_player-active-color, var(--light-blue-color, #03a9f4));
  }

  button:not(:disabled):active,
  button.flash {
    transform: scale(0.96);
    filter: brightness(1.25);
  }

  button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  button:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    button { transition: none; }
    button:not(:disabled):active,
    button.flash { transform: none; }
  }

  .warning {
    padding: 8px 10px;
    border-radius: 8px;
    font-size: 0.85rem;
    line-height: 1.35;
    color: var(--warning-color, #ffa600);
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.05));
  }
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Escape a value for interpolation into markup. */
function esc(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
        '"': "&quot;",
      })[character]
  );
}

class LgTvMiniRemote extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = null;
    this._hass = null;
    // key id -> its <button>
    this._nodes = new Map();
    // The key being held down, or null: { key, node, timer, repeating }.
    this._hold = null;
    // The trailing click of a held key, to be ignored: { node, until }.
    this._swallow = null;
    // Calls are sent one at a time and in order, so three quick taps on an
    // arrow arrive as three moves rather than racing each other.
    this._queue = Promise.resolve();
    this._queued = 0;
    // What _sync last drew, so the stream of hass updates touches the DOM
    // only when the TV actually changes between on, off and missing.
    this._shown = null;
  }

  /**
   * Validate the card's configuration.
   *
   * Throwing here is what makes Home Assistant show its own error card. A
   * remote that renders but talks to nothing looks like a broken TV rather
   * than a broken configuration.
   */
  setConfig(config) {
    if (!config || typeof config !== "object") {
      throw new Error("Configuration is missing.");
    }

    const entity = config.entity;
    if (typeof entity !== "string" || !entity.startsWith("media_player.")) {
      throw new Error(
        "entity is required and must be the TV's media_player from the LG " +
          "webOS TV integration, for example media_player.living_room_tv."
      );
    }

    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._sync();
  }

  disconnectedCallback() {
    // A card taken off the page mid-hold must not keep turning the volume up.
    this._release();
  }

  getCardSize() {
    return this._config?.name ? 6 : 5;
  }

  /** Sizing for a sections view, where cards are placed on a 12-column grid. */
  getGridOptions() {
    // "auto" takes the card's own height, so the keys are never stretched.
    // Below nine columns the keys beside the pad get too narrow to hit.
    return { columns: 12, rows: "auto", min_columns: 9 };
  }

  /** The visual editor: which TV, and an optional heading. */
  static getConfigForm() {
    return {
      schema: [
        {
          name: "entity",
          required: true,
          selector: {
            entity: {
              filter: [{ domain: "media_player", integration: "webostv" }],
            },
          },
        },
        { name: "name", selector: { text: {} } },
      ],
    };
  }

  static getStubConfig(hass) {
    const webos = Object.values(hass?.entities ?? {}).find(
      (entry) =>
        entry.platform === "webostv" &&
        entry.entity_id.startsWith("media_player.")
    );
    const anyPlayer = Object.keys(hass?.states ?? {}).find((id) =>
      id.startsWith("media_player.")
    );
    return {
      type: `custom:${CARD_TYPE}`,
      entity: webos?.entity_id ?? anyPlayer ?? "",
    };
  }

  /**
   * Draw the card once per configuration.
   *
   * The keys never change, only whether they are live, and _sync flips that
   * in place. Rebuilding on every hass update would throw away a key while a
   * finger is holding it.
   */
  _render() {
    this._release();

    const { name } = this._config;
    this.shadowRoot.innerHTML = `<style>${STYLES}</style>
      <ha-card>
        ${name ? `<h1 class="title">${esc(name)}</h1>` : ""}
        <div class="warning" role="alert" hidden></div>
        <div class="body">
          <div class="dpad">${PAD_KEYS.map((key) => this._key(key)).join("")}</div>
          <div class="side">
            ${SIDE_KEYS.map((key) => this._key(key)).join("")}
            <div class="volume">${VOLUME_KEYS.map((key) => this._key(key)).join("")}</div>
          </div>
        </div>
      </ha-card>`;

    this._nodes.clear();
    for (const key of KEYS) {
      const node = this.shadowRoot.querySelector(`button[data-key="${key.id}"]`);
      this._nodes.set(key.id, node);
      this._bind(node, key);
    }

    this._shown = null;
    this._sync();
  }

  _key(key) {
    // A real <button>, so it is reachable by keyboard and announced as a
    // button, and Enter and Space come for free. Everything interpolated here
    // is a constant from KEYS, never configuration.
    const classes = key.icon && PAD_KEYS.includes(key) ? `arrow ${key.id}` : key.id;
    return `<button type="button" class="${classes}" data-key="${key.id}"
      aria-label="${key.label}" title="${key.label}">
      ${key.icon ? `<ha-icon icon="${key.icon}"></ha-icon>` : key.text}
    </button>`;
  }

  /** Whether the TV is on, from Home Assistant's point of view. */
  _isOn() {
    const stateObj = this._hass?.states?.[this._config?.entity];
    return !!stateObj && !OFF_STATES.includes(stateObj.state);
  }

  /** Bring the keys in line with the TV's state. */
  _sync() {
    if (!this._config || this._nodes.size === 0 || !this._hass) return;

    const exists = !!this._hass.states[this._config.entity];
    const on = this._isOn();
    const shown = `${exists}:${on}`;
    if (shown === this._shown) return;
    this._shown = shown;

    for (const key of KEYS) {
      const node = this._nodes.get(key.id);
      node.disabled = key.power ? !exists : !on;
    }

    const power = this._nodes.get("power");
    const label = on ? "Turn off" : "Turn on";
    power.classList.toggle("on", on);
    power.setAttribute("aria-label", label);
    power.title = label;

    const warning = this.shadowRoot.querySelector(".warning");
    warning.hidden = exists;
    warning.textContent = exists
      ? ""
      : `${this._config.entity} does not exist. Pick the TV again in the card's settings.`;

    // The TV went off under a held key: stop repeating into nothing.
    if (!on) this._release();
  }

  /**
   * Wire one key.
   *
   * Every key sends on click, which a browser only fires for a press that was
   * not turned into a scroll. Keys that repeat also watch the pointer: held
   * past HOLD_MS, they start sending on their own and keep going until the
   * finger lifts, slides off, or turns the press into a scroll.
   */
  _bind(node, key) {
    node.addEventListener("click", () => {
      const swallow = this._swallow;
      if (swallow && swallow.node === node && performance.now() < swallow.until) {
        this._swallow = null;
        return;
      }
      this._press(key, node, "light");
    });

    if (!key.repeat) return;

    node.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || node.disabled) return;
      this._release();
      const hold = { key, node, timer: null, repeating: false };
      hold.timer = setTimeout(() => this._repeat(hold), HOLD_MS);
      this._hold = hold;
    });

    const end = () => {
      if (this._hold?.node === node) this._release();
    };
    node.addEventListener("pointerup", end);
    node.addEventListener("pointercancel", end);
    node.addEventListener("pointerleave", end);

    // A long press on a phone opens a context menu, which would also end the
    // hold the moment it started.
    node.addEventListener("contextmenu", (ev) => ev.preventDefault());
  }

  /** Keep sending a held key until it is let go. */
  async _repeat(hold) {
    if (this._hold !== hold) return;
    hold.repeating = true;

    let haptic = "light";
    while (this._hold === hold && !hold.node.disabled) {
      const started = performance.now();
      const ok = await this._press(hold.key, hold.node, haptic);
      if (!ok) break;
      haptic = "selection";
      const wait = REPEAT_MS - (performance.now() - started);
      if (wait > 0) await sleep(wait);
    }

    // A failed call ends the repeat, but the finger may still be down.
    if (this._hold === hold) this._release();
  }

  /** Stop a held key, if one is held. */
  _release() {
    const hold = this._hold;
    if (!hold) return;
    clearTimeout(hold.timer);
    if (hold.repeating) {
      this._swallow = { node: hold.node, until: performance.now() + SWALLOW_MS };
    }
    this._hold = null;
  }

  /**
   * Queue one press. Resolves to false only when the call failed, which is
   * what ends a repeat; a press dropped from a full queue is not a failure.
   */
  _press(key, node, haptic) {
    if (node.disabled || !this._hass) return Promise.resolve(false);
    if (this._queued >= MAX_QUEUED) return Promise.resolve(true);

    this._queued += 1;
    const run = this._queue
      .then(() => this._call(key, node, haptic))
      .finally(() => {
        this._queued -= 1;
      });
    this._queue = run.catch(() => {});
    return run;
  }

  async _call(key, node, haptic) {
    const hass = this._hass;
    const entity_id = this._config.entity;

    this._flash(node);
    // Home Assistant's companion apps turn this into a tap of the phone's
    // vibration motor, so a press is felt even with eyes on the TV.
    window.dispatchEvent(new CustomEvent("haptic", { detail: haptic }));

    try {
      if (key.button) {
        await hass.callService("webostv", "button", { entity_id, button: key.button });
      } else if (key.service) {
        await hass.callService("media_player", key.service, { entity_id });
      } else {
        await hass.callService(
          "media_player",
          this._isOn() ? "turn_off" : "turn_on",
          { entity_id }
        );
      }
      return true;
    } catch (err) {
      // Home Assistant has already shown the failure as a toast, in the
      // integration's own translated words, and buzzed the phone for it. A
      // second message inside the card would only change its height.
      console.warn(`${CARD_TYPE}: ${key.label} failed`, err);
      return false;
    }
  }

  _flash(node) {
    clearTimeout(node._flashTimer);
    node.classList.add("flash");
    node._flashTimer = setTimeout(() => node.classList.remove("flash"), FLASH_MS);
  }
}

customElements.define(CARD_TYPE, LgTvMiniRemote);

window.customCards = window.customCards || [];
window.customCards.push({
  type: CARD_TYPE,
  name: "LG TV mini remote",
  description:
    "Power, volume, the arrows, OK, Back and Home for an LG webOS TV, small " +
    "enough to sit in a room view instead of a dashboard of its own.",
  preview: true,
  documentationURL: "https://github.com/ducdt1298/lg-tv-mini-remote",
});

// Which version is loaded, because a stale Lovelace resource is cached hard and
// looks exactly like a card that did not get the fix.
console.info(
  `%c LG-TV-MINI-REMOTE %c ${VERSION} `,
  "color: #fff; background: #a50034; font-weight: 700;",
  "color: #a50034; background: #fff; font-weight: 700;"
);
