# LG TV mini remote

The keys an LG webOS TV is actually driven with — power, volume, the arrows,
OK, Back and Home — as one small card that sits in a room view, with a
touchpad under them for the TV's pointer, on a phone an air mouse that moves
it by pointing the phone, and the phone's own keyboard for typing on the TV.

![The card, with the TV on: the keys, and the touchpad under them with its Air mouse and Keyboard keys](docs/card.png)

## Why this exists

A full remote card draws every key on the remote: channels, colours, the number
pad, inputs, sound outputs, app shortcuts. That is a whole column of a
dashboard, so it usually ends up on a dashboard of its own, one navigation away
from the room the TV is in.

Day to day, a TV that mostly runs apps is driven with ten keys. This card draws
those and nothing else, laid out the way they sit under your thumb on the real
remote, so the TV can sit in its room's view next to the lights and the air
conditioner. For the rare key it leaves out, keep a full remote card on a
dashboard of its own.

Apps such as a web browser want the pointer, the one the Magic Remote moves,
rather than the arrows. With the card's small [backend](#the-touchpad)
installed, the card also draws a touchpad for that pointer, under the keys.

## Requirements

The [LG webOS TV](https://www.home-assistant.io/integrations/webostv/)
integration, with the TV paired. Every key goes through it. The touchpad also
needs the card's own backend, a small custom integration described
[below](#the-backend), which reaches the TV through that same integration's
connection.

**For the power key to turn the TV on**, an automation has to send it a
Wake-on-LAN packet. A webOS TV's websocket is down while the TV is off, so the
integration cannot wake it by itself; `media_player.turn_on` only fires the
integration's *Device is requested to turn on* trigger, and something has to
answer it:

```yaml
alias: Turn on the TV
triggers:
  - trigger: webostv.turn_on
    entity_id: media_player.living_room_tv
actions:
  - action: wake_on_lan.send_magic_packet
    data:
      mac: "aa:bb:cc:dd:ee:ff"
      broadcast_address: 192.168.1.255
```

The [Wake on LAN](https://www.home-assistant.io/integrations/wake_on_lan/)
integration has to be set up for that action to exist, and the TV has to have
**Turn on via Wi-Fi** (on some models **Mobile TV On**) enabled. Without the
automation the power key still turns the TV off.

The card deliberately does not send the packet itself. Keeping it in the
automation means the MAC and the broadcast address live in one place, and the
voice assistant, the TV's tile and this card all turn the TV on the same way.

## Installation

### HACS

1. **HACS → ⋮ → Custom repositories**
2. Repository `ducdt1298/lg-tv-mini-remote`, type **Dashboard**
3. Install, then reload the browser.

HACS registers the Lovelace resource for you. It installs the card only: the
touchpad's [backend](#the-backend) is copied by hand.

### Manually

Copy `dist/lg-tv-mini-remote.js` into `<config>/www/`, then
**Settings → Dashboards → ⋮ → Resources → Add resource**:

| | |
| --- | --- |
| URL | `/local/lg-tv-mini-remote.js?v=1` |
| Type | JavaScript module |

`/local/` is cached hard, so raise the `?v=` every time you replace the file.
The card prints its version to the browser console at startup, which is the
quickest way to tell whether the file you are looking at is the file that
loaded.

## Configuration

```yaml
type: custom:lg-tv-mini-remote
entity: media_player.living_room_tv
name: LG TV
```

| Option | Required | Description |
| ------ | :------: | ----------- |
| `type` | yes | `custom:lg-tv-mini-remote` |
| `entity` | yes | The TV's `media_player`, from the LG webOS TV integration |
| `name` | no | Card heading, in the same style as Home Assistant's own cards; omitted entirely when unset |

That is all of it. The card can also be added and edited from the dashboard
editor, which offers only webOS TVs to pick from.

## The keys

They are laid out like the remote in the hand. On the left is the round pad: a
ring cut into four arrows, with OK in the middle. Each arrow answers only to a
touch inside its own quarter of the ring. To the right are power, Home and Back
as round keys down one column, and beside them the volume rocker, + on top.
With the [touchpad's backend](#the-touchpad) loaded, the touchpad sits under
all of them.

| Key | Sends | Held down |
| --- | ----- | --------- |
| Power | `media_player.turn_off` while the TV is on, `media_player.turn_on` while it is off | — |
| Up, Down, Left, Right | `webostv.button` `UP`, `DOWN`, `LEFT`, `RIGHT` | repeats |
| OK | `webostv.button` `ENTER` | — |
| Back | `webostv.button` `BACK` | — |
| Home | `webostv.button` `HOME` | — |
| Volume − and + | `media_player.volume_down` and `volume_up` | repeats |

None of these services is administrator-only, so the card works for every user
who can see the dashboard.

### Pressing and holding

A tap on a key sends once, when the finger lifts. Nothing is sent on
touch-down, so a thumb that lands on a key to scroll the page does not press
it. (The touchpad is different: see [below](#the-touchpad).)

The arrows and volume repeat while held, like the real remote: after 0.4 s, then
about five times a second until the key is let go, slides out from under the
finger, or the press turns into a scroll. Each repeat waits for the TV to answer
the one before, so a slow TV is never left working through a backlog after the
key is released.

Taps are sent one at a time, in order. If the TV falls behind by more than three,
further taps are dropped rather than landing seconds later.

On the Home Assistant companion apps every press is also a short vibration.

### While the TV is off

Every key except power is drawn dimmed and does nothing: the integration refuses
every command but *turn off* while the TV is off, and a dimmed key says so before
the press rather than in an error afterwards. The card keeps its size either way,
so the rest of the view does not jump when the TV turns on.

Power is lit, in Home Assistant's colour for a media player that is on, while
the TV is on.

## The touchpad

Under the keys, as wide as the card and three quarters as tall, is a touchpad
for the TV's pointer, the one the Magic Remote moves. It works like a laptop's:

| Gesture | On the TV |
| ------- | --------- |
| Drag one finger | Moves the pointer. A slow stroke moves it little, for aiming at a small target; a fast one sends it across the screen. |
| Tap | Clicks where the pointer is. Right after the arrow keys were used, from the strip or by holding and pushing, it presses **OK** instead. |
| Hold still for half a second, then push | Presses the arrow key of that direction: **Up**, **Down**, **Left** or **Right**. See [below](#arrow-keys-without-looking). |
| Push the strip on the right edge | Presses **Down**, or **Up**, with the thumb of the hand holding the phone, like a spring-loaded joystick centred where the thumb landed: a nudge presses once, a push held down keeps pressing, one press every 0.8 s however far it is pushed, so the steps can be counted without looking. Let go and it stops. It does not vibrate the phone. |
| Drag two fingers | Scrolls what is under the pointer, which follows the fingers as a page does on the phone. |

The strip is there for one hand: the thumb that holds the phone reaches the
right edge, not a second finger. It is on the air mouse's sheet too. It
presses the arrow keys rather than scrolling, because many TV apps, YouTube
among them, take no scrolling from the pointer at all and move with the arrow
keys only; every app takes those. Two fingers still scroll, which suits the
home screen and the web browser.

### Arrow keys without looking

Lying back with the phone in one hand and the eyes on the TV, the strip is hard
to find, and it knows only up and down. So the arrow keys are under the finger
wherever it is: hold still anywhere on the touchpad for half a second, until
the phone vibrates once, then push.

- **It is a joystick, centred where the finger first touched.** A short push
  presses once. Held there, it keeps pressing, one press every 0.8 s however far
  it is pushed, like the strip. The centre stays put: to go the other way, push
  back across it, without lifting. Lift to stop.
- **A push may lean.** It keeps to the axis it started on until it clearly
  turns to the other, so a slanted push down does not press Right.
- **Holding and lifting without a push does nothing**, so a tap that was too
  slow is only lost, never something else.
- **A finger that moves before the half second moves the pointer**, and goes on
  doing so until it lifts, however long it pauses on the way.

After the arrow keys, what they reached has the focus while the pointer is still
somewhere else. So the next tap presses **OK** on it rather than clicking, until
the pointer moves again. The air mouse waits too: it takes a clear turn of the
phone, about 8°, to bring the pointer back, and a trembling hand does not.

<img src="docs/touchpad-arrows.png" width="390" alt="A finger held on the touchpad and pushed right: four arrows around it, the right one lit">

Unlike the keys, the touchpad acts from the first touch, so the page cannot be
scrolled from it: scroll from the keys or around the card instead. While the TV
is off it is dimmed and does nothing, like the keys, and stops claiming
touches: the page scrolls from it as from anywhere else.

It is covered in a fine grid of dots, so it reads as a surface to slide across
rather than an empty box, with *Touchpad* in its corner. A soft dot follows
each finger while it is down.

Until it is first touched on a device, the gestures, and on a phone the air
mouse, are spelled out over its middle. The first touch fades them out, and
the browser remembers: they do not come back on that device until a release
adds a gesture. To see them again, remove
`lg-tv-mini-remote:touchpad-guide-seen-2` from the site's local storage.

The touchpad's words follow the language of whoever is signed in to Home
Assistant (**Profile → Language**). They are in Vietnamese for someone who has
chosen Vietnamese, and in English for every other language. A guest who reads
English needs nothing set up beyond their own account in English. The rest of
the card has no words to translate: key names, read out by screen readers and
shown on hover, and its messages are in English.

<img src="docs/touchpad-guide.png" width="390" alt="The card on a device that has not touched the touchpad yet, with the gestures and the air mouse spelled out over it">

### Air mouse

On a phone or tablet, a small round **Air mouse** key sits in the touchpad's
bottom left corner. While it is on, the pointer follows where the phone points,
like the Magic Remote: hold the phone like a remote, screen up and its top
towards the TV, then turn it left and right and tilt it up and down. A slow
turn aims; a quick one crosses the screen.

- **The whole screen becomes the touchpad.** Turning it on opens a sheet over
  the whole screen: the eyes are on the TV while pointing, so a tap anywhere
  clicks and there is no small target to find. Along its bottom, within reach
  of the thumb, are power, Home, Back and volume − and +. ✕ at the top, or
  Escape, closes the sheet and turns the air mouse off.
- **Tap to click.** While a finger is on the sheet the pointer stops following
  the phone, and for a moment after it lifts, so a tap clicks where the phone
  was aiming rather than where the tap rocked it. Every gesture of the
  touchpad works here too: dragging, holding and pushing, two fingers.
- A hand holding still trembles. Turns slower than 1.5° a second are taken for
  that and move nothing.
- It turns itself off when the TV turns off, when the page is left or hidden,
  and after a minute without a move. A phone put down and picked up later then
  does not send the pointer flying.
- On iPhone and iPad, the first time it is turned on, iOS asks whether the
  page may use the motion sensors. If that is refused, the switch says so and
  stays off; allow it again in the browser's or the app's settings. A device
  with no motion sensor says so too.

<img src="docs/air-mouse-sheet.png" width="320" alt="The air mouse sheet: the whole screen is a touchpad, with power, Home, Back, the keyboard and the volume along the bottom">

Its feel is set by the `AIR_*` constants near the top of
`dist/lg-tv-mini-remote.js`: `AIR_GAIN` and the boosts for speed, and
`AIR_DEADZONE` for how still is still.

### Typing

Searching by arrowing round the TV's own on-screen keyboard is slow. The round
**Keyboard** key in the touchpad's bottom left corner, beside the air mouse's,
opens a sheet over the whole screen with a text field, and the phone's own
keyboard comes up with it, Vietnamese and its accents included. The air mouse's
sheet has the same key in its bottom row.

- **Open the text field on the TV first**, such as YouTube's search box: the
  text goes into whatever field is open there.
- **Type, then Done** (or the keyboard's own Done key). The whole text replaces
  what that field held, and the TV's Enter is pressed after it, which runs a
  search. Done with nothing typed just closes the sheet; so does ✕.
- Nothing is sent while typing, only at Done, so a slow link or a typo on the
  way never shows on the TV.
- While the sheet is up the air mouse rests: the phone is being held to type,
  not to point.

<img src="docs/keyboard-sheet.png" width="320" alt="The keyboard sheet: a text field holding what was typed, and Done under it">

It goes through `webostv.command` and the TV's input method service
(`com.webos.service.ime/insertText`, then `sendEnterKey`), so it needs nothing
from the backend. If nothing appears on the TV, the field there was not open,
or that app takes no text from outside; Home Assistant shows the TV's own error
if it refused.

### The backend

The LG webOS TV integration has no action for the pointer, so the card ships
with a small custom integration, `lg_tv_mini_remote`, that adds three websocket
commands: move, scroll and click. It sends them over the integration's own
connection to the TV, on the input socket that `webostv.button` already uses,
so nothing new is paired with the TV, and the touchpad works wherever the
dashboard does, at home or away. Every user who may control the TV may use it.

Until the backend is loaded the card has no touchpad and is exactly what it was
before.

HACS installs the card only, so the backend is installed by hand:

1. From the [latest release](https://github.com/ducdt1298/lg-tv-mini-remote/releases/latest),
   copy `custom_components/lg_tv_mini_remote` into `<config>/custom_components/`.
2. Add one line to `configuration.yaml`. It takes no options:

   ```yaml
   lg_tv_mini_remote:
   ```

3. Restart Home Assistant, then reload the dashboard.

Take the backend from the same release as the card, and copy it again when a
release says it changed.

It was written against Home Assistant 2026.7. It borrows the LG webOS TV
integration's connection from that integration's internals, which Home
Assistant does not promise to keep as they are. It already handles both the
layout of 2026.7 and the one on Home Assistant's development branch in December
2026, but a later release could break it. If one does, the log says so, once,
with the full error, at the first touch.

### How it sends

- A finger is sampled faster than the TV redraws its pointer, so the card sends
  at most one move a frame, with everything the finger did since the last.
  Fractions of a pixel are kept for the next frame rather than rounded away.
- While the connection to Home Assistant is backed up, moves wait and merge, so
  a slow link carries fewer, larger moves rather than a backlog that keeps the
  pointer going after the finger has stopped.
- The backend sends one TV's moves, scrolls and clicks in the order they came,
  merging moves that pile up while an earlier one is still going out. A large
  move goes to the TV as steps of at most 40 pixels spread over one frame,
  because webOS moves its pointer non-linearly for large ones.
- Until a touch has moved more than 10 pixels or lasted 0.5 s it might still be
  a tap, so the pointer waits. A tap then clicks exactly where the pointer
  was, not a few pixels off.

## Troubleshooting

| What you see | What it means |
| ------------ | ------------- |
| *Custom element doesn't exist* | The resource is not registered, or the browser is holding an old cache. Hard-reload, and check the console banner. |
| *… does not exist. Pick the TV again …* inside the card | The `entity` in the card's configuration is not a known entity. Renaming the TV's entity does not update dashboards. |
| Power does nothing while the TV is off | The Wake-on-LAN automation is missing, disabled or pointed at the wrong MAC or broadcast address, or **Turn on via Wi-Fi** is off on the TV. Run the automation's action by hand to tell which. |
| An error toast on every press | The TV is on but the integration has lost it, often because the TV changed IP address. Reserve an address for it on the router, then **Reconfigure** the integration entry. |
| No touchpad under the keys | The backend is not loaded: check for `lg_tv_mini_remote:` in `configuration.yaml` and for errors about it in the log, and restart Home Assistant after installing it. The console banner should read 1.2.0 or later. |
| The pointer moves too slowly, too fast, or scrolls the wrong way | The touchpad's feel is set by the constants near the top of `dist/lg-tv-mini-remote.js`: `GAIN_MIN` and `GAIN_MAX` for the pointer, `SCROLL_PX` for scrolling. |
| Arrow keys instead of the pointer, or the other way round | A finger that rests for half a second before it moves presses arrow keys; one that moves first moves the pointer. `TAP_MS` near the top of `dist/lg-tv-mini-remote.js` is that half second. |
| *Done* on the keyboard sheet puts nothing on the TV | Open the text field on the TV first: the text goes into the field that is open there. Some apps take no text from outside their own on-screen keyboard. |
| No *Air mouse* switch | It is shown only on touch devices, where the browser can report which way the device points. A desktop browser has no switch. |
| The air mouse drifts, or moves the wrong way | Hold the phone screen up with its top towards the TV: the pointer follows the direction of the top edge. Drift with the phone held still means `AIR_DEADZONE` is too low for that phone's sensors. |

## Licence

MIT.
