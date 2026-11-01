# LG TV mini remote

The keys an LG webOS TV is actually driven with — power, volume, the arrows,
OK, Back and Home — as one small card that sits in a room view.

![The card, with the TV on](docs/card.png)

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

## Requirements

The [LG webOS TV](https://www.home-assistant.io/integrations/webostv/)
integration, with the TV paired. Every key goes through it: the card talks to
nothing else.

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

HACS registers the Lovelace resource for you.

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

A tap sends once, when the finger lifts. Nothing is sent on touch-down, so a
thumb that lands on the card to scroll the page does not move the TV's cursor.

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

## Troubleshooting

| What you see | What it means |
| ------------ | ------------- |
| *Custom element doesn't exist* | The resource is not registered, or the browser is holding an old cache. Hard-reload, and check the console banner. |
| *… does not exist. Pick the TV again …* inside the card | The `entity` in the card's configuration is not a known entity. Renaming the TV's entity does not update dashboards. |
| Power does nothing while the TV is off | The Wake-on-LAN automation is missing, disabled or pointed at the wrong MAC or broadcast address, or **Turn on via Wi-Fi** is off on the TV. Run the automation's action by hand to tell which. |
| An error toast on every press | The TV is on but the integration has lost it, often because the TV changed IP address. Reserve an address for it on the router, then **Reconfigure** the integration entry. |

## Licence

MIT.
