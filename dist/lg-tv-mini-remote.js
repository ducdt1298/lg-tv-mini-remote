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
 * The touchpad is the one thing that does not go through webostv, which has no
 * action for the TV's pointer. A small custom integration that ships with the
 * card, lg_tv_mini_remote, moves the pointer over webostv's own connection to
 * the TV. While it is loaded the card draws a touchpad under the keys; without
 * it the card is what it was.
 *
 * Text typed on the phone's own keyboard goes to the TV through webostv.command
 * and the TV's input method service, which writes into whatever text field is
 * open on the TV.
 *
 * Plain DOM by design: no build step, no bundler, and nothing fetched from
 * outside, which Home Assistant's content security policy would block. Colours
 * come from Home Assistant's own CSS custom properties, so the card follows the
 * active theme.
 */

const VERSION = "1.7.1";

const CARD_TYPE = "lg-tv-mini-remote";

// The integration that moves the TV's pointer, and the prefix of its
// websocket commands. The touchpad is only offered while it is loaded.
const BACKEND = "lg_tv_mini_remote";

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

// A touch on the touchpad that lifts within this time, having moved less than
// TAP_SLOP pixels, is a tap, and clicks. Until it is known not to be one, the
// pointer stays put, so a tap clicks exactly where the pointer was.
//
// A finger that is still there after this time, and has stayed within
// STILL_SLOP pixels, is holding: from then on it steers, pressing the arrow
// key of whichever way it is pushed. Half a second is well clear of a slow
// tap, and it is the wait phones have taught people for a long press.
const TAP_MS = 500;
const TAP_SLOP = 10;
const STILL_SLOP = 6;

// Pointer acceleration, from the finger's speed in pixels per millisecond.
// Slow strokes move the TV's pointer GAIN_MIN pixels per pixel of finger
// travel, for aiming at a small target; from SPEED_FULL on it is GAIN_MAX, so
// the far side of the TV is one flick away.
const GAIN_MIN = 1.5;
const GAIN_MAX = 8;
const SPEED_SLOW = 0.05;
const SPEED_FULL = 0.95;

// Two-finger travel, in pixels, per scroll step. webOS scrolls a long way for
// each step, so one step per pixel would fling the page.
const SCROLL_PX = 120;

// The strip down the touchpad's right edge, for the thumb of the hand that
// holds the phone. It presses the arrow keys rather than scrolling, because
// many TV apps, YouTube among them, take no scrolling from the pointer and
// move with the arrow keys only.
//
// It works like a spring-loaded joystick whose centre is where the thumb
// landed: pushed past ARROW_DEAD pixels from there, it presses Down (or Up) at
// once, then again every ARROW_REPEAT_MS for as long as it is held there. Let
// go, or bring the thumb back, and it stops. So a nudge is one step, and a
// long list is one held push.
//
// The pace is the same however far the push goes: a steady beat is what lets
// a hand count the steps with the eyes on the TV. One press every 0.8 s leaves
// time to see each step land before the next, and is slower than a TV app can
// move its focus, YouTube's included, so the TV never falls behind and stops
// the moment the thumb lets go. Two a second was too quick to follow.
//
// A push is let go at ARROW_RELEASE, short of where it began, so a thumb that
// trembles at the edge of the dead zone does not press twice.
const ARROW_DEAD = 12;
const ARROW_RELEASE = 6;
const ARROW_REPEAT_MS = 800;

// Steering, by holding still anywhere on the touchpad and then pushing, is the
// same joystick in four directions, for a thumb that cannot look for the
// strip. Its centre is where the finger first touched, and stays there: going
// back the other way means passing back through it, as on a real joystick.
// A push changes axis only once it leans STEER_AXIS times as far the other
// way, so a slanted push does not press a key next to the one meant.
const STEER_AXIS = 1.4;

// Pointer traffic waits while the connection to Home Assistant still has more
// than this many bytes unsent. A slow link then carries fewer, larger moves
// instead of a backlog that keeps the pointer going after the finger stops.
const MAX_BUFFERED = 4096;

// The most one pointer message may carry, as the backend checks it.
const MAX_DELTA = 4000;

// Air mouse: the pointer follows where the top of the phone points, held like
// a remote, screen up. The phone's own sensors report that direction as two
// angles: alpha, turning left and right, and beta, tilting up and down.
//
// TV pixels per degree of turn: AIR_GAIN times between AIR_BOOST_MIN, for a
// slow turn that aims, and AIR_BOOST_MAX, reached at AIR_SPEED_FULL degrees a
// second, for a quick one across the screen.
const AIR_GAIN = 50;
const AIR_BOOST_MIN = 0.3;
const AIR_BOOST_MAX = 1.5;
const AIR_SPEED_FULL = 45;

// Turns slower than this many degrees a second are a hand holding still, and
// the tremor of one: they leave the pointer where it is.
const AIR_DEADZONE = 1.5;

// Past this tilt the phone points at the ceiling or the floor, where its
// turning angle swings wildly: the pointer waits until it comes back.
const AIR_MAX_PITCH = 80;

// How long after a finger lifts off the touchpad the pointer still ignores
// the phone: a tap rocks the phone, and the click must land where it aimed.
const AIR_SETTLE_MS = 200;

// The air mouse turns itself off after this long without a move, so a phone
// put down and picked up again later does not send the pointer flying.
const AIR_IDLE_MS = 60000;

// After the arrow keys were used, something on the TV has the focus, and a
// pointer that came back at the first tremble would take it away. So the
// pointer waits for a turn of this many degrees, made within about
// AIR_WAKE_SECONDS: slower wandering of the hand is forgotten as it goes.
const AIR_WAKE_DEGREES = 8;
const AIR_WAKE_SECONDS = 1;

// How long after turning on the phone has to have reported a direction before
// the card concludes it has no motion sensor to give.
const AIR_FIRST_READING_MS = 1500;

// The TV's input method: what the keyboard sheet sends through webostv.command.
// insertText with replace clears the text field open on the TV and writes the
// text in its place; sendEnterKey then submits it, as the TV's own keyboard
// does.
const IME_INSERT = "com.webos.service.ime/insertText";
const IME_ENTER = "com.webos.service.ime/sendEnterKey";

// How long a message on the touchpad stays.
const NOTICE_MS = 4000;

// The touchpad's words, in Home Assistant's language where the card has it.
const TOUCHPAD_TEXT = {
  en: {
    label: "Touchpad",
    move: "Drag one finger to move the pointer",
    click: "Tap to click",
    steer: "Hold still, then push: arrow keys",
    scroll: "Strip: up, down · Two fingers: scroll",
    air: "Air mouse",
    airGuide: "Air mouse: point the phone at the TV",
    airDenied: "Motion sensor access was not allowed",
    airNoSensor: "This device reports no motion sensor",
    sheetHint: "Point at the TV · Tap: click · Hold and push: arrows",
    close: "Close",
    keyboard: "Keyboard",
    done: "Done",
  },
  vi: {
    label: "Touchpad",
    move: "Kéo một ngón để di chuột",
    click: "Chạm để click",
    steer: "Giữ yên rồi kéo: phím mũi tên",
    scroll: "Thanh phải: lên xuống · Hai ngón: cuộn",
    air: "Chuột bay",
    airGuide: "Chuột bay: chỉ điện thoại về phía TV",
    airDenied: "Chưa được cấp quyền cảm biến chuyển động",
    airNoSensor: "Máy này không có cảm biến chuyển động",
    sheetHint: "Chỉ về TV · Chạm: click · Giữ rồi kéo: mũi tên",
    close: "Đóng",
    keyboard: "Bàn phím",
    done: "Xong",
  },
};

// Kept in the browser once the touchpad has been touched on this device. From
// then on the guide is not shown again: read once, it is only in the way. The
// number goes up when a gesture is added, which nothing else on the touchpad
// tells of, so that everyone sees the guide once more.
const GUIDE_SEEN_KEY = "lg-tv-mini-remote:touchpad-guide-seen-2";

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

// The keys along the bottom of the air mouse's sheet, left to right: what is
// still wanted while pointing, without going back to the card.
// "keyboard" is not a key of the TV's: it opens the keyboard sheet.
const SHEET_KEYS = ["power", "home", "back", "keyboard", "volume_down", "volume_up"];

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

  /* The touchpad, under the keys: as wide as the card and three quarters as
     tall, a third taller than the TV's own shape, so a thumb has room to
     travel. touch-action: none hands every touch on it to the touchpad: the
     page does not scroll from here, and two fingers scroll the TV instead of
     zooming.

     A fine grid of dots covers it: the texture of a surface meant to be slid
     across, so it does not read as an empty box. Words stay out of the
     middle, where every stroke goes, except for the guide shown until the
     touchpad is first touched on a device. */
  .surface {
    position: relative;
    overflow: hidden;
    aspect-ratio: 4 / 3;
    min-height: 186px;
    box-sizing: border-box;
    border: 1px solid var(--divider-color, #ccc);
    border-radius: 16px;
    background-color: var(--secondary-background-color, rgba(0, 0, 0, 0.05));
    background-image: radial-gradient(
      circle,
      color-mix(in srgb, var(--primary-text-color) 22%, transparent) 1px,
      transparent 1.5px
    );
    background-size: 16px 16px;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
    transition: background-color 120ms ease, opacity 120ms ease;
  }

  .surface.flash {
    background-color: color-mix(in srgb, var(--primary-text-color) 12%,
      var(--secondary-background-color, transparent));
  }

  /* Dimmed and inert with the keys while the TV is off, and out of the way
     entirely: touches go through it, strip and switch included, to the page
     behind, so a thumb that lands on it scrolls the dashboard as anywhere
     else. */
  .surface.off {
    opacity: 0.4;
    touch-action: auto;
  }

  .surface.off,
  .surface.off * {
    pointer-events: none;
  }

  /* What the area is, in its corner, once the guide has gone, on the
     touchpad's own colour so the dots stop at its edge. */
  .label {
    position: absolute;
    top: 6px;
    left: 8px;
    padding: 2px 6px 2px 4px;
    border-radius: 8px;
    background-color: inherit;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.75rem;
    color: var(--secondary-text-color);
    pointer-events: none;
    transition: opacity 300ms ease;
    --mdc-icon-size: 16px;
  }

  .surface.guided .label {
    opacity: 0;
  }

  /* The gestures, over the middle until the first touch on this device. */
  /* Over the strip too: it goes at the first touch anyway. */
  .guide {
    position: absolute;
    z-index: 2;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
    background: color-mix(in srgb, var(--card-background-color, #fff) 75%, transparent);
    pointer-events: none;
    transition: opacity 300ms ease;
  }

  .guide.gone {
    opacity: 0;
  }

  .guide-rows {
    display: grid;
    grid-template-columns: auto auto;
    align-items: center;
    gap: 8px 12px;
    font-size: 0.9rem;
    color: var(--primary-text-color);
    --mdc-icon-size: 22px;
  }

  .guide-rows ha-icon {
    color: var(--secondary-text-color);
  }

  /* A soft dot under each finger while it is down, so the touchpad is seen
     to follow the finger. Placed with a transform as the finger moves. */
  .finger {
    position: absolute;
    top: 0;
    left: 0;
    width: 44px;
    height: 44px;
    margin: -22px 0 0 -22px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--primary-color) 28%, transparent);
    pointer-events: none;
    will-change: transform;
    animation: finger-in 120ms ease-out;
  }

  /* Four arrows around the point a steering finger pushes from; the one being
     pressed is lit. Placed with a transform, like the dots. */
  .compass {
    position: absolute;
    top: 0;
    left: 0;
    width: 148px;
    height: 148px;
    margin: -74px 0 0 -74px;
    border-radius: 50%;
    box-sizing: border-box;
    border: 1px solid var(--divider-color, #ccc);
    background: color-mix(in srgb, var(--card-background-color, #fff) 80%, transparent);
    color: var(--secondary-text-color);
    pointer-events: none;
    will-change: transform;
    animation: finger-in 120ms ease-out;
    --mdc-icon-size: 32px;
  }

  .compass ha-icon {
    position: absolute;
    top: 58px;
    left: 58px;
    width: 32px;
    height: 32px;
    border-radius: 50%;
  }

  .compass .up { top: 6px; }
  .compass .down { top: 110px; }
  .compass .left { left: 6px; }
  .compass .right { left: 110px; }

  .compass ha-icon.on {
    background: var(--primary-color);
    color: var(--text-primary-color, #fff);
  }

  /* The strip: a track down the touchpad's right edge, where the thumb of the
     hand holding the phone reaches. Dragging along it presses Down, or Up,
     once per step; its grip follows the thumb and springs back to the middle
     when let go. */
  /* What reacts to the thumb is 40px wide; what is drawn, the track below, is
     a slimmer 24px down its middle, so the strip takes little of the
     touchpad's look and none of its reach. */
  .strip {
    position: absolute;
    z-index: 1;
    /* The whole height of the touchpad, inset as far as the side. */
    top: 8px;
    bottom: 8px;
    right: 4px;
    width: 40px;
  }

  .strip::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 8px;
    right: 8px;
    border-radius: 12px;
    /* Solid, so the touchpad's dots stop at its edge. */
    background: color-mix(in srgb, var(--primary-text-color) 12%,
      var(--secondary-background-color, #f0f0f0));
  }

  .strip-thumb {
    position: absolute;
    left: 10px;
    right: 10px;
    top: 50%;
    height: 48px;
    margin-top: -24px;
    border-radius: 10px;
    background: var(--card-background-color, #fff);
    border: 1px solid var(--divider-color, #ccc);
    box-sizing: border-box;
    transition: transform 200ms ease;
  }

  /* A line across the grip, like the ridges of a wheel. */
  .strip-thumb::after {
    content: "";
    position: absolute;
    left: 25%;
    right: 25%;
    top: 50%;
    border-top: 2px solid var(--secondary-text-color);
    border-radius: 1px;
  }

  .strip.dragging .strip-thumb {
    transition: none;
  }

  @keyframes finger-in {
    from {
      opacity: 0;
      scale: 0.5;
    }
  }

  /* The air mouse's switch: a small round key in the touchpad's bottom left
     corner, out of the way of strokes and of the strip on the right. Turning
     the air mouse on opens its own full-screen sheet, so the switch is needed
     once per use, not held. Above the guide, so it works from the start. The
     touchpad ignores touches that start on it. */
  .air {
    position: absolute;
    z-index: 3;
    left: 8px;
    bottom: 8px;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--card-background-color, #fff);
    --mdc-icon-size: 22px;
  }

  /* On: the switch is filled, and the touchpad's edge takes the same colour,
     so a pointer that follows the phone is never a surprise. */
  .air.on {
    background: var(--primary-color);
    border-color: var(--primary-color);
    color: var(--text-primary-color, #fff);
  }

  .surface.air-on {
    border-color: var(--primary-color);
  }

  /* A short message near the bottom edge, such as a refused sensor, above the
     round keys in the corner so they do not cover its start. */
  .notice {
    position: absolute;
    left: 12px;
    right: 52px;
    bottom: 56px;
    padding: 6px 10px;
    border-radius: 8px;
    text-align: center;
    font-size: 0.8rem;
    color: var(--primary-text-color);
    background: var(--card-background-color, #fff);
    pointer-events: none;
  }

  /* The air mouse's sheet covers the whole screen. A modal <dialog> is drawn
     in the browser's top layer, above everything on the page, so nothing on
     the dashboard around the card can clip it. */
  .sheet {
    position: fixed;
    inset: 0;
    width: auto;
    height: auto;
    max-width: none;
    max-height: none;
    margin: 0;
    border: none;
    box-sizing: border-box;
    padding: env(safe-area-inset-top) env(safe-area-inset-right)
      env(safe-area-inset-bottom) env(safe-area-inset-left);
    background: var(--primary-background-color, #fafafa);
    color: var(--primary-text-color);
    overscroll-behavior: none;
  }

  .sheet:focus {
    outline: none;
  }

  .sheet[open] {
    display: flex;
    flex-direction: column;
  }

  .sheet::backdrop {
    background: var(--primary-background-color, #fafafa);
  }

  .sheet-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 8px 0 16px;
    color: var(--primary-color);
    --mdc-icon-size: 26px;
  }

  .sheet-heading {
    flex: 1;
    min-width: 0;
  }

  .sheet-title {
    font-size: 1.15rem;
    color: var(--primary-text-color);
  }

  .sheet-hint {
    font-size: 0.8rem;
    color: var(--secondary-text-color);
  }

  .sheet-close {
    width: 48px;
    height: 48px;
    border: none;
    border-radius: 50%;
    background: transparent;
  }

  /* All the rest of the screen is the touchpad, in the air mouse's colour. */
  .sheet-pad {
    flex: 1;
    aspect-ratio: auto;
    min-height: 0;
    margin: 12px 16px;
    border-color: var(--primary-color);
  }

  .sheet-keys {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 10px;
    padding: 0 16px 16px;
  }

  .sheet-keys button {
    height: 60px;
    border-radius: 999px;
    --mdc-icon-size: 28px;
  }

  /* The keyboard key: the air mouse's neighbour, or in its place where the
     device has no air mouse. */
  .kbd {
    position: absolute;
    z-index: 3;
    left: 8px;
    bottom: 8px;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--card-background-color, #fff);
    --mdc-icon-size: 22px;
  }

  .air + .kbd {
    left: 56px;
  }

  /* The keyboard sheet: the phone's keyboard takes the bottom of the screen,
     so the field and Done sit at the top, under the bar. */
  .type-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
  }

  /* 16px or more, or iOS zooms the page in when the field takes the focus. */
  .type-field {
    height: 56px;
    box-sizing: border-box;
    padding: 0 14px;
    border: 2px solid var(--primary-color);
    border-radius: 14px;
    outline: none;
    background: var(--card-background-color, #fff);
    color: var(--primary-text-color);
    font: inherit;
    font-size: 1.1rem;
  }

  .type-done {
    height: 52px;
    gap: 8px;
    border: none;
    border-radius: 999px;
    background: var(--primary-color);
    color: var(--text-primary-color, #fff);
    font-size: 1rem;
    --mdc-icon-size: 22px;
  }

  @media (prefers-reduced-motion: reduce) {
    .surface,
    .label,
    .guide { transition: none; }
    .finger,
    .compass { animation: none; }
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
    // Whether the touchpad's backend is loaded, and so the touchpad drawn.
    this._touchpad = false;
    // The touchpad, or null when there is none.
    this._surface = null;
    // The fingers on the touchpad: pointerId -> where and when last seen.
    this._fingers = new Map();
    // The thumb on a strip, or null: { id, strip, thumb, reach, ... }.
    this._strip = null;
    // The stroke in progress, from the first finger down to the last one up.
    this._stroke = null;
    // Whether the arrow keys, from the strip or by steering, were used since
    // the pointer last moved. A tap is then OK, for what they left focused.
    this._arrowed = false;
    // Pointer travel not yet sent, in the TV's pixels and in scroll steps.
    // Fractions are kept, so slow strokes add up instead of being rounded away.
    this._travel = { move: { x: 0, y: 0 }, scroll: { x: 0, y: 0 } };
    // The animation frame that will send it, or 0.
    this._frame = 0;
    // The air mouse while it is on, or null: { last, holdUntil, idle, ... }.
    this._air = null;
    // The air mouse's full-screen sheet, and its keys as { key, node }.
    this._sheet = null;
    // The keyboard sheet, over the dashboard or over the air mouse's.
    this._typeSheet = null;
    this._sheetNodes = [];
    this._onOrientation = (ev) => this._airMove(ev);
    this._onVisibility = () => {
      if (document.hidden) this._airOff();
    };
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
    // A card taken off the page mid-hold must not keep turning the volume up,
    // nor mid-stroke, or with the air mouse on, keep moving the pointer.
    this._release();
    this._endStroke();
    this._airOff();
    if (this._typeSheet?.open) this._typeSheet.close();
  }

  getCardSize() {
    // The touchpad is about five rows of 50 pixels on a phone.
    return (this._config?.name ? 6 : 5) + (this._touchpad ? 5 : 0);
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
   * Draw the card once per configuration, and once more when the touchpad's
   * backend turns out to be loaded.
   *
   * The keys never change, only whether they are live, and _sync flips that
   * in place. Rebuilding on every hass update would throw away a key while a
   * finger is holding it.
   */
  _render() {
    this._release();
    this._endStroke();
    this._airOff();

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
        ${this._touchpad ? this._surfaceMarkup() : ""}
      </ha-card>
      ${this._touchpad && this._airAvailable() ? this._sheetMarkup() : ""}
      ${this._touchpad ? this._typeSheetMarkup() : ""}`;

    this._nodes.clear();
    for (const key of KEYS) {
      const node = this.shadowRoot.querySelector(`button[data-key="${key.id}"]`);
      this._nodes.set(key.id, node);
      this._bind(node, key);
    }

    this._surface = this.shadowRoot.querySelector("ha-card .surface");
    if (this._surface) this._bindSurface(this._surface);
    this.shadowRoot.querySelector(".air")?.addEventListener("click", () => this._toggleAir());

    // The keyboard sheet, opened from the touchpad's key or the air mouse's.
    this._typeSheet = this.shadowRoot.querySelector("dialog.type-sheet");
    if (this._typeSheet) {
      for (const key of this.shadowRoot.querySelectorAll(".kbd, .sheet-keys .keyboard")) {
        key.addEventListener("click", () => this._openTyping());
      }
      this._typeSheet.querySelector(".type-close").addEventListener("click", () => this._typeSheet.close());
      this._typeSheet.querySelector(".type-form").addEventListener("submit", (ev) => {
        ev.preventDefault();
        this._sendTyping();
      });
    }

    // The air mouse's sheet: its own tap area and its own copies of a few keys.
    this._sheet = this.shadowRoot.querySelector("dialog.air-sheet");
    this._sheetNodes = [];
    if (this._sheet) {
      this._bindSurface(this._sheet.querySelector(".sheet-pad"));
      for (const node of this._sheet.querySelectorAll("button[data-sheet-key]")) {
        const key = KEYS.find((candidate) => candidate.id === node.dataset.sheetKey);
        this._sheetNodes.push({ key, node });
        this._bind(node, key);
      }
      this._sheet.querySelector(".sheet-close").addEventListener("click", () => this._airOff());
      // Escape, or the phone's back gesture where it closes dialogs.
      this._sheet.addEventListener("close", () => this._airOff());
    }

    this._shown = null;
    this._sync();
  }

  /**
   * The touchpad: the label in its corner, the guide over it while this
   * device has not touched it yet, and under it the air mouse's switch where
   * the phone has the sensors for it. Every word here is a constant.
   */
  _surfaceMarkup() {
    const text = this._text();
    const air = this._airAvailable();
    const guide = this._guideSeen()
      ? ""
      : `<div class="guide">
          <div class="guide-rows">
            <ha-icon icon="mdi:gesture-swipe"></ha-icon><span>${text.move}</span>
            <ha-icon icon="mdi:gesture-tap"></ha-icon><span>${text.click}</span>
            <ha-icon icon="mdi:gesture-tap-hold"></ha-icon><span>${text.steer}</span>
            <ha-icon icon="mdi:gesture-swipe-vertical"></ha-icon><span>${text.scroll}</span>
            ${air ? `<ha-icon icon="mdi:cellphone-wireless"></ha-icon><span>${text.airGuide}</span>` : ""}
          </div>
        </div>`;
    const airSwitch = air
      ? `<button type="button" class="air" aria-pressed="false"
          aria-label="${text.air}" title="${text.air}">
          <ha-icon icon="mdi:cellphone-wireless"></ha-icon>
        </button>`
      : "";
    const keyboard = `<button type="button" class="kbd"
        aria-label="${text.keyboard}" title="${text.keyboard}">
        <ha-icon icon="mdi:keyboard-outline"></ha-icon>
      </button>`;
    return `<div class="surface${guide ? " guided" : ""}"
        title="${text.move}. ${text.click}. ${text.steer}. ${text.scroll}.">
      <div class="label"><ha-icon icon="mdi:gesture-swipe"></ha-icon>${text.label}</div>
      <div class="strip" aria-hidden="true"><div class="strip-thumb"></div></div>
      ${guide}
      ${airSwitch}${keyboard}
    </div>`;
  }

  /**
   * The air mouse's sheet, over the whole screen while the air mouse is on.
   *
   * The eyes are on the TV, not the phone, so the whole screen is the
   * touchpad: a tap anywhere clicks, and there is no small target to find.
   * Along the bottom, within reach of the thumb, are the few keys still
   * wanted while pointing: power, Home, Back and the volume.
   */
  _sheetMarkup() {
    const text = this._text();
    return `<dialog class="sheet air-sheet" aria-label="${text.air}" tabindex="-1">
      <div class="sheet-bar">
        <ha-icon icon="mdi:cellphone-wireless"></ha-icon>
        <div class="sheet-heading">
          <div class="sheet-title">${text.air}</div>
          <div class="sheet-hint">${text.sheetHint}</div>
        </div>
        <button type="button" class="sheet-close" aria-label="${text.close}" title="${text.close}">
          <ha-icon icon="mdi:close"></ha-icon>
        </button>
      </div>
      <div class="surface sheet-pad"><div class="strip" aria-hidden="true"><div class="strip-thumb"></div></div></div>
      <div class="sheet-keys">
        ${SHEET_KEYS.map((id) => this._sheetKey(KEYS.find((key) => key.id === id) ?? this._keyboardKey())).join("")}
      </div>
    </dialog>`;
  }

  /** The keyboard key of the air mouse's sheet, which opens the keyboard. */
  _keyboardKey() {
    return { id: "keyboard", icon: "mdi:keyboard-outline", label: this._text().keyboard };
  }

  /**
   * The keyboard sheet, over the whole screen, with a field for the phone's
   * keyboard and Done, which sends what was typed to the TV. Nothing else:
   * the phone's keyboard takes half the screen, and what is left is for
   * seeing what was typed.
   */
  _typeSheetMarkup() {
    const text = this._text();
    return `<dialog class="sheet type-sheet" aria-label="${text.keyboard}">
      <div class="sheet-bar">
        <ha-icon icon="mdi:keyboard-outline"></ha-icon>
        <div class="sheet-heading"><div class="sheet-title">${text.keyboard}</div></div>
        <button type="button" class="sheet-close type-close" aria-label="${text.close}" title="${text.close}">
          <ha-icon icon="mdi:close"></ha-icon>
        </button>
      </div>
      <form class="type-form">
        <input class="type-field" type="text" enterkeyhint="done" autocomplete="off"
          autocapitalize="off" spellcheck="false" aria-label="${text.keyboard}">
        <button type="submit" class="type-done">
          <ha-icon icon="mdi:keyboard-return"></ha-icon>${text.done}
        </button>
      </form>
    </dialog>`;
  }

  /** A key of the sheet: the same key as on the card, drawn larger. */
  _sheetKey(key) {
    if (key.id === "keyboard") {
      return `<button type="button" class="keyboard" aria-label="${key.label}" title="${key.label}">
        <ha-icon icon="${key.icon}"></ha-icon>
      </button>`;
    }
    return `<button type="button" class="${key.id}" data-sheet-key="${key.id}"
      aria-label="${key.label}" title="${key.label}">
      <ha-icon icon="${key.icon}"></ha-icon>
    </button>`;
  }

  /**
   * Whether this is a phone or tablet that may report which way it points. A
   * desktop browser has the event too, but nothing ever fires it.
   */
  _airAvailable() {
    return (
      "DeviceOrientationEvent" in window &&
      window.matchMedia?.("(pointer: coarse)").matches === true
    );
  }

  /** The touchpad's words in Home Assistant's language, or English. */
  _text() {
    const language = this._hass?.locale?.language ?? this._hass?.language ?? "en";
    return TOUCHPAD_TEXT[language.split("-")[0]] ?? TOUCHPAD_TEXT.en;
  }

  /**
   * Whether the touchpad was touched on this device before. Where the browser
   * keeps nothing, the guide is left out rather than shown every time.
   */
  _guideSeen() {
    try {
      return localStorage.getItem(GUIDE_SEEN_KEY) === "1";
    } catch {
      return true;
    }
  }

  /** Fade the guide out for good, at the first touch. */
  _dismissGuide(surface) {
    const guide = surface.querySelector(".guide");
    if (!guide) return;
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, "1");
    } catch {
      // Not kept: the guide comes back with the next page load.
    }
    surface.classList.remove("guided");
    guide.classList.add("gone");
    setTimeout(() => guide.remove(), 300);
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

    // The backend is loaded at Home Assistant's start, so this changes once,
    // on the first hass the card is given, and after a restart that added or
    // removed it.
    const touchpad = !!this._hass.config?.components?.includes(BACKEND);
    if (touchpad !== this._touchpad) {
      this._touchpad = touchpad;
      this._render();
      return;
    }

    const exists = !!this._hass.states[this._config.entity];
    const on = this._isOn();
    const shown = `${exists}:${on}`;
    if (shown === this._shown) return;
    this._shown = shown;

    for (const key of KEYS) {
      const node = this._nodes.get(key.id);
      node.disabled = key.power ? !exists : !on;
    }
    for (const { key, node } of this._sheetNodes) {
      node.disabled = key.power ? !exists : !on;
    }

    // The touchpad and the air mouse's switch are dimmed and inert with the
    // keys, and a stroke the TV went off under ends there.
    if (this._surface) {
      this._surface.classList.toggle("off", !on);
      const air = this.shadowRoot.querySelector(".air");
      if (air) air.disabled = !on;
      for (const key of this.shadowRoot.querySelectorAll(".kbd, .sheet-keys .keyboard")) {
        key.disabled = !on;
      }
      if (!on && this._typeSheet?.open) this._typeSheet.close();
      if (!on) {
        this._arrowed = false;
        this._endStroke();
        this._airOff();
      }
    }

    const label = on ? "Turn off" : "Turn on";
    const powers = [
      this._nodes.get("power"),
      ...this._sheetNodes.filter(({ key }) => key.power).map(({ node }) => node),
    ];
    for (const power of powers) {
      power.classList.toggle("on", on);
      power.setAttribute("aria-label", label);
      power.title = label;
    }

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
    // vibration motor, so a press is felt even with eyes on the TV. A press
    // that repeats one already felt passes no haptic.
    if (haptic) window.dispatchEvent(new CustomEvent("haptic", { detail: haptic }));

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

  /**
   * Wire the touchpad, with the gestures of a laptop's: one finger moves the
   * pointer, a tap clicks, two fingers scroll. And one that a laptop's has
   * not: a finger that holds still and is then pushed presses the arrow keys.
   *
   * Unlike the keys, it acts from the first touch: a touchpad that waited to
   * see whether a stroke was meant to scroll the page would lag behind every
   * finger. So a page is not scrolled from the touchpad, only from around it.
   */
  _bindSurface(surface) {
    surface.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      if (!this._isOn()) return;
      // The air mouse's switch sits on the touchpad but is a key of its own.
      // Checked before the capture below, which would take its click away.
      if (ev.composedPath().some((node) => node.classList?.contains("air") || node.classList?.contains("kbd"))) return;
      // Every move of this finger comes here, even past the touchpad's edge.
      surface.setPointerCapture(ev.pointerId);
      this._dismissGuide(surface);
      this._airIdle();

      const strip = ev.composedPath().find((node) => node.classList?.contains("strip"));
      if (strip) {
        if (!this._strip) this._startStrip(ev, strip);
        return;
      }

      // Measured at each touch: the page may have scrolled since the last.
      const box = surface.getBoundingClientRect();
      const dot = document.createElement("span");
      dot.className = "finger";
      surface.append(dot);
      const finger = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp, dot, box };
      this._fingers.set(ev.pointerId, finger);
      this._placeDot(finger);

      if (this._fingers.size === 1) {
        const stroke = {
          id: ev.pointerId,
          t0: ev.timeStamp,
          x0: ev.clientX,
          y0: ev.clientY,
          // Past the tap's limits, so the pointer follows the finger.
          moving: false,
          // Two fingers went down.
          scroll: false,
          // Travel while it could still be a tap, sent once it is not.
          held: { x: 0, y: 0 },
          // Has not left the spot it landed on, so it may yet be holding.
          still: true,
          // The joystick, once it held long enough: see _startSteer.
          steer: null,
          timer: 0,
        };
        // A finger that holds still sends no events, hence the timer.
        stroke.timer = setTimeout(() => this._startSteer(stroke), TAP_MS);
        this._stroke = stroke;
      } else if (this._stroke && !this._stroke.steer) {
        // A second finger makes the rest of the stroke a scroll. Fingers seldom
        // lift together, and the last one up must not throw the pointer. While
        // steering, it is the edge of a hand, and nothing.
        clearTimeout(this._stroke.timer);
        this._stroke.scroll = true;
      }
    });

    surface.addEventListener("pointermove", (ev) => {
      if (this._strip?.id === ev.pointerId) {
        this._moveStrip(ev);
        return;
      }
      const finger = this._fingers.get(ev.pointerId);
      const stroke = this._stroke;
      if (!finger || !stroke) return;
      const dx = ev.clientX - finger.x;
      const dy = ev.clientY - finger.y;
      const speed = Math.hypot(dx, dy) / Math.max(ev.timeStamp - finger.t, 1);
      finger.x = ev.clientX;
      finger.y = ev.clientY;
      finger.t = ev.timeStamp;
      this._placeDot(finger);

      if (stroke.steer) {
        if (ev.pointerId === stroke.id) this._moveSteer(stroke.steer, finger);
        return;
      }

      if (stroke.scroll) {
        // The fingers' midpoint moves by this finger's share. What is under
        // the pointer follows the fingers, as a page does on the phone itself.
        if (this._fingers.size < 2) return;
        const share = this._fingers.size * SCROLL_PX;
        this._addTravel("scroll", dx / share, dy / share);
        return;
      }

      const gain = this._gain(speed);
      if (stroke.moving) {
        this._addTravel("move", dx * gain, dy * gain);
        return;
      }

      stroke.held.x += dx * gain;
      stroke.held.y += dy * gain;
      const far = Math.hypot(ev.clientX - stroke.x0, ev.clientY - stroke.y0);
      if (stroke.still && far > STILL_SLOP) {
        // It moved: this stroke is the pointer's to its end, pauses included.
        stroke.still = false;
        clearTimeout(stroke.timer);
      }
      if (far > TAP_SLOP || (!stroke.still && ev.timeStamp - stroke.t0 >= TAP_MS)) {
        stroke.moving = true;
        this._addTravel("move", stroke.held.x, stroke.held.y);
      }
    });

    const lift = (ev) => {
      if (this._strip?.id === ev.pointerId) {
        this._endStrip();
        return;
      }
      const finger = this._fingers.get(ev.pointerId);
      if (!finger) return;
      finger.dot.remove();
      this._fingers.delete(ev.pointerId);

      const stroke = this._stroke;
      if (stroke?.steer && ev.pointerId === stroke.id) this._endSteer(stroke.steer);
      if (this._fingers.size > 0 || !stroke) return;
      clearTimeout(stroke.timer);
      // The phone rocks as the finger lifts: the air mouse waits for it to settle.
      if (this._air) this._air.holdUntil = performance.now() + AIR_SETTLE_MS;
      const tap =
        ev.type === "pointerup" &&
        !stroke.moving &&
        !stroke.scroll &&
        !stroke.steer &&
        ev.timeStamp - stroke.t0 < TAP_MS;
      this._stroke = null;
      if (tap) this._tap(surface);
    };
    surface.addEventListener("pointerup", lift);
    surface.addEventListener("pointercancel", lift);
    surface.addEventListener("lostpointercapture", lift);

    // touch-action: none should keep the page still on its own. Cancelling the
    // touch's moves as well covers a WebView that pans regardless.
    surface.addEventListener(
      "touchmove",
      (ev) => {
        // An off TV leaves the page its own scrolling.
        if (this._isOn()) ev.preventDefault();
      },
      { passive: false }
    );
    surface.addEventListener("contextmenu", (ev) => ev.preventDefault());
  }

  /** Put a finger's dot where the finger is, relative to the touchpad. */
  _placeDot(finger) {
    const x = finger.x - finger.box.left;
    const y = finger.y - finger.box.top;
    finger.dot.style.transform = `translate(${x}px, ${y}px)`;
  }

  /**
   * A finger held still long enough: from here to its end this stroke steers.
   *
   * The phone vibrates, because the eyes are on the TV: that one tick is what
   * says the next push presses arrow keys instead of moving the pointer.
   * Where the finger first touched is the centre it is pushed from, for all
   * of the stroke.
   */
  _startSteer(stroke) {
    const finger = this._fingers.get(stroke.id);
    if (this._stroke !== stroke || !finger || !this._isOn()) return;

    const compass = document.createElement("div");
    compass.className = "compass";
    compass.innerHTML = ["up", "down", "left", "right"]
      .map((dir) => `<ha-icon class="${dir}" icon="mdi:chevron-${dir}"></ha-icon>`)
      .join("");
    // Under the finger's own dot.
    finger.dot.before(compass);

    stroke.steer = { node: compass, compass, x0: stroke.x0, y0: stroke.y0, dir: null, timer: 0 };
    this._placeDot({ x: stroke.x0, y: stroke.y0, box: finger.box, dot: compass });
    // The finger may have crept a few pixels while it held.
    this._moveSteer(stroke.steer, finger);
    window.dispatchEvent(new CustomEvent("haptic", { detail: "medium" }));
  }

  /** The steering finger moves: work out which way it pushes. */
  _moveSteer(steer, finger) {
    const x = finger.x - steer.x0;
    const y = finger.y - steer.y0;

    const across = Math.abs(x);
    const along = Math.abs(y);
    let sideways = across > along;
    if (steer.dir === "left" || steer.dir === "right") sideways = across * STEER_AXIS > along;
    else if (steer.dir) sideways = across > along * STEER_AXIS;

    const push = sideways ? across : along;
    let dir = null;
    if (push >= (steer.dir ? ARROW_RELEASE : ARROW_DEAD)) {
      if (sideways) dir = x > 0 ? "right" : "left";
      else dir = y > 0 ? "down" : "up";
    }

    for (const icon of steer.compass.children) {
      icon.classList.toggle("on", icon.classList.contains(dir));
    }
    this._pushArrow(steer, dir);
  }

  /** The steering finger lifts: the presses stop. */
  _endSteer(steer) {
    this._pushArrow(steer, null);
    steer.compass.remove();
  }

  /**
   * Point a joystick, the strip or a steering finger, at an arrow key, or at
   * nothing. A new direction presses at once and starts the repeats; nothing
   * stops them.
   */
  _pushArrow(stick, dir) {
    if (dir === stick.dir) return;
    stick.dir = dir;
    clearTimeout(stick.timer);
    if (dir) this._pressArrow(stick);
  }

  /**
   * Press the key a joystick points at, and come back for the next press
   * ARROW_REPEAT_MS later. A repeat that finds the TV
   * still busy with an earlier press is skipped, so that letting go stops the
   * TV too.
   *
   * No press vibrates the phone: the TV itself shows it, and a tick for each
   * was a rattle.
   */
  _pressArrow(stick, repeat = false) {
    if (!repeat || this._queued === 0) {
      this._arrowed = true;
      this._press(PAD_KEYS.find((key) => key.id === stick.dir), stick.node, null);
    }
    this._airIdle();
    stick.timer = setTimeout(() => this._pressArrow(stick, true), ARROW_REPEAT_MS);
  }

  /** A thumb lands on the strip. */
  _startStrip(ev, strip) {
    const thumb = strip.querySelector(".strip-thumb");
    // How far the grip may follow before it reaches an end of the track.
    const reach = Math.max(0, (strip.clientHeight - thumb.offsetHeight) / 2);
    this._strip = { id: ev.pointerId, node: strip, thumb, reach, y0: ev.clientY, dir: null, timer: 0 };
    strip.classList.add("dragging");
  }

  /**
   * The thumb moves along the strip: the grip follows it, and past ARROW_DEAD
   * from where it landed it pushes. Coming back to ARROW_RELEASE stops the
   * presses.
   */
  _moveStrip(ev) {
    const drag = this._strip;
    const push = ev.clientY - drag.y0;
    const offset = Math.max(-drag.reach, Math.min(drag.reach, push));
    drag.thumb.style.transform = `translateY(${offset}px)`;

    const far = Math.abs(push);
    const dir = far < (drag.dir ? ARROW_RELEASE : ARROW_DEAD) ? null : push > 0 ? "down" : "up";
    this._pushArrow(drag, dir);
  }

  /** The thumb lifts: the presses stop and the grip springs back. */
  _endStrip() {
    const drag = this._strip;
    if (!drag) return;
    this._strip = null;
    this._pushArrow(drag, null);
    drag.node.classList.remove("dragging");
    drag.thumb.style.transform = "";
    if (this._air) this._air.holdUntil = performance.now() + AIR_SETTLE_MS;
  }

  /** Drop the stroke in progress, and whatever of it is not sent yet. */
  _endStroke() {
    this._endStrip();
    clearTimeout(this._stroke?.timer);
    if (this._stroke?.steer) this._endSteer(this._stroke.steer);
    for (const finger of this._fingers.values()) finger.dot.remove();
    this._fingers.clear();
    this._stroke = null;
    this._dropTravel();
  }

  /**
   * Turn the air mouse on or off, from its switch.
   *
   * iOS asks the person once whether the page may read the motion sensors,
   * and only from inside a tap, so the question is the first thing the tap
   * does. Android and others answer by simply sending the readings.
   */
  async _toggleAir() {
    if (this._air) {
      this._airOff();
      return;
    }
    if (!this._isOn()) return;

    const ask = window.DeviceOrientationEvent?.requestPermission;
    if (typeof ask === "function") {
      let answer;
      try {
        answer = await ask.call(window.DeviceOrientationEvent);
      } catch {
        answer = "denied";
      }
      if (answer !== "granted") {
        this._notice(this._text().airDenied);
        return;
      }
    }
    this._airOn();
  }

  _airOn() {
    const button = this.shadowRoot.querySelector(".air");
    if (!button || this._air) return;

    this._air = {
      // The last reading: { alpha, beta, t }.
      last: null,
      // Readings before this time move nothing: a finger was on the touchpad.
      holdUntil: 0,
      // How far the phone has turned while the pointer waits after the arrow
      // keys, in degrees: see AIR_WAKE_DEGREES.
      wander: { x: 0, y: 0 },
      idle: 0,
      firstReading: 0,
      seen: false,
    };
    window.addEventListener("deviceorientation", this._onOrientation);
    document.addEventListener("visibilitychange", this._onVisibility);

    // A phone with nothing to report turns it straight off again, saying so.
    this._air.firstReading = setTimeout(() => {
      if (this._air && !this._air.seen) {
        this._airOff();
        this._notice(this._text().airNoSensor);
      }
    }, AIR_FIRST_READING_MS);
    this._airIdle();

    button.classList.add("on");
    button.setAttribute("aria-pressed", "true");
    this._surface.classList.add("air-on");
    if (this._sheet && !this._sheet.open) {
      this._sheet.showModal();
      // The sheet itself takes the focus, not its first key: that would ring
      // the close key every time the sheet opens.
      this._sheet.focus();
    }
    window.dispatchEvent(new CustomEvent("haptic", { detail: "light" }));
  }

  _airOff() {
    const air = this._air;
    if (!air) return;
    this._air = null;
    clearTimeout(air.idle);
    clearTimeout(air.firstReading);
    window.removeEventListener("deviceorientation", this._onOrientation);
    document.removeEventListener("visibilitychange", this._onVisibility);

    const button = this.shadowRoot.querySelector(".air");
    button?.classList.remove("on");
    button?.setAttribute("aria-pressed", "false");
    this._surface?.classList.remove("air-on");

    // Off means the sheet goes too, and any touch on it ends with it.
    this._endStroke();
    if (this._sheet?.open) this._sheet.close();
  }

  /** Start the idle countdown again: the air mouse is in use. */
  _airIdle() {
    if (!this._air) return;
    clearTimeout(this._air.idle);
    this._air.idle = setTimeout(() => this._airOff(), AIR_IDLE_MS);
  }

  /**
   * One reading of where the phone points: move the pointer by how far it
   * turned since the last one.
   *
   * alpha and beta are the direction of the phone's top edge, as compass
   * heading and elevation, so their changes are the turn itself. A turn
   * across the TV at a steep tilt sweeps less than its change in alpha
   * says, hence the cosine.
   */
  _airMove(ev) {
    const air = this._air;
    if (!air || ev.alpha == null || ev.beta == null) return;
    air.seen = true;

    const now = performance.now();
    const last = air.last;
    air.last = { alpha: ev.alpha, beta: ev.beta, t: now };
    if (!last) return;
    // While the keyboard sheet is up the phone is held to type, not to point,
    // and the time spent typing is use, not idleness.
    if (this._typeSheet?.open) {
      this._airIdle();
      return;
    }
    // A finger on the touchpad holds the pointer still, so a tap clicks where
    // the phone aimed; its own strokes still move the pointer.
    if (this._fingers.size > 0 || this._strip || now < air.holdUntil) {
      air.wander = { x: 0, y: 0 };
      return;
    }
    if (Math.abs(ev.beta) > AIR_MAX_PITCH) return;

    let turn = ev.alpha - last.alpha;
    if (turn > 180) turn -= 360;
    else if (turn < -180) turn += 360;
    turn *= Math.cos((ev.beta * Math.PI) / 180);
    const tilt = ev.beta - last.beta;

    const seconds = Math.max(now - last.t, 1) / 1000;
    if (this._arrowed) {
      const kept = Math.exp(-seconds / AIR_WAKE_SECONDS);
      air.wander.x = air.wander.x * kept + turn;
      air.wander.y = air.wander.y * kept + tilt;
      if (Math.hypot(air.wander.x, air.wander.y) < AIR_WAKE_DEGREES) return;
    }

    const speed = Math.hypot(turn, tilt) / seconds;
    if (speed < AIR_DEADZONE) return;

    // Turning left raises alpha and moves the pointer left; tilting up raises
    // beta and moves it up, which is towards smaller y on the screen.
    const gain = AIR_GAIN * Math.min(AIR_BOOST_MAX, AIR_BOOST_MIN + speed / AIR_SPEED_FULL);
    this._addTravel("move", -turn * gain, -tilt * gain);
    this._airIdle();
  }

  /**
   * Open the keyboard sheet, empty, with the phone's keyboard up.
   *
   * The field takes the focus inside the tap that opened the sheet: iOS shows
   * its keyboard only for a focus that a tap asked for.
   */
  _openTyping() {
    const sheet = this._typeSheet;
    if (!sheet || sheet.open || !this._isOn()) return;
    const field = sheet.querySelector(".type-field");
    field.value = "";
    sheet.showModal();
    field.focus();
  }

  /**
   * Done: write what was typed into the text field open on the TV, in place
   * of what it held, and submit it. Nothing typed just closes the sheet.
   *
   * The sheet closes at once, before the TV answers: it has shown what it was
   * for, and a failure is Home Assistant's own toast, in the integration's
   * words.
   */
  async _sendTyping() {
    const sheet = this._typeSheet;
    const text = sheet.querySelector(".type-field").value;
    sheet.close();
    if (!text || !this._hass) return;

    const entity_id = this._config.entity;
    const command = (name, payload) =>
      this._hass.callService("webostv", "command", { entity_id, command: name, ...(payload ? { payload } : {}) });
    try {
      await command(IME_INSERT, { text, replace: true });
      await command(IME_ENTER);
    } catch (err) {
      console.warn(`${CARD_TYPE}: typing failed`, err);
    }
  }

  /** Show a short message along the bottom of the touchpad. */
  _notice(message) {
    const surface = this._surface;
    if (!surface) return;
    surface.querySelector(".notice")?.remove();
    const notice = document.createElement("div");
    notice.className = "notice";
    notice.setAttribute("role", "status");
    notice.textContent = message;
    surface.append(notice);
    setTimeout(() => notice.remove(), NOTICE_MS);
  }

  /**
   * How many of the TV's pixels one pixel of finger travel is worth, at a
   * finger speed in pixels per millisecond. Eased in, so a moderate stroke is
   * still easy to stop on target.
   */
  _gain(speed) {
    const t = Math.min(1, Math.max(0, (speed - SPEED_SLOW) / (SPEED_FULL - SPEED_SLOW)));
    return GAIN_MIN + (GAIN_MAX - GAIN_MIN) * t ** 1.4;
  }

  /** Gather pointer travel, to be sent with the next frame. */
  _addTravel(kind, x, y) {
    // The pointer is back in use: a tap clicks where it is again.
    this._arrowed = false;
    const travel = this._travel[kind];
    travel.x += x;
    travel.y += y;
    if (!this._frame) this._frame = requestAnimationFrame(() => this._sendTravel());
  }

  /**
   * Send the travel gathered since the last frame, in whole pixels and steps;
   * the fractions wait for the next.
   *
   * At most one move a frame: the finger is sampled faster than that on many
   * phones, and the TV redraws its pointer no faster. `force` sends even into
   * a backed-up connection, for the travel a click has to come after.
   */
  _sendTravel(force = false) {
    cancelAnimationFrame(this._frame);
    this._frame = 0;

    const socket = this._hass?.connection?.socket;
    if (!force && socket && socket.bufferedAmount > MAX_BUFFERED) {
      this._frame = requestAnimationFrame(() => this._sendTravel());
      return;
    }

    // More than MAX_DELTA is past the edge of any TV screen anyway, and the
    // backend would refuse the whole message.
    const clamp = (value) => Math.max(-MAX_DELTA, Math.min(MAX_DELTA, value));
    for (const kind of ["move", "scroll"]) {
      const travel = this._travel[kind];
      const dx = Math.round(travel.x);
      const dy = Math.round(travel.y);
      if (!dx && !dy) continue;
      travel.x -= dx;
      travel.y -= dy;
      this._sendPointer({ type: `${BACKEND}/${kind}`, dx: clamp(dx), dy: clamp(dy) });
    }
  }

  /** Forget travel not yet sent: the stroke it belonged to is over. */
  _dropTravel() {
    cancelAnimationFrame(this._frame);
    this._frame = 0;
    this._travel = { move: { x: 0, y: 0 }, scroll: { x: 0, y: 0 } };
  }

  /**
   * Send a move or a scroll without waiting for an answer: there is none
   * unless it failed, and by then the finger has moved on.
   */
  _sendPointer(message) {
    try {
      this._hass.connection.sendMessage({ ...message, entity_id: this._config.entity });
    } catch {
      // The connection to Home Assistant is down. This travel is lost, and the
      // finger's next move tries again.
    }
  }

  /**
   * A tap: click where the pointer is, or, when the arrow keys were the last
   * to move, press OK on what they left focused. The pointer is then still
   * somewhere else, and clicking there would open the wrong thing.
   */
  _tap(surface) {
    if (this._arrowed) this._press(PAD_KEYS.find((key) => key.id === "ok"), surface, "light");
    else this._click(surface);
  }

  /** Click where the pointer is, after all the travel before the tap. */
  _click(surface) {
    this._sendTravel(true);
    this._flash(surface);
    window.dispatchEvent(new CustomEvent("haptic", { detail: "light" }));

    const message = { type: `${BACKEND}/click`, entity_id: this._config.entity };
    let sent;
    try {
      sent = this._hass.connection.sendMessagePromise(message);
    } catch (err) {
      sent = Promise.reject(err);
    }
    // Most often the TV was turned off a moment ago, which the card shows
    // anyway by closing the touchpad.
    sent.catch((err) => console.warn(`${CARD_TYPE}: click failed`, err));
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
