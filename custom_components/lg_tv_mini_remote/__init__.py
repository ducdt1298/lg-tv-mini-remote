"""Backend of the LG TV mini remote card: the TV's pointer, from a phone.

webOS has a pointer of its own, the one the Magic Remote moves, and takes
moves, clicks and scrolls for it on the input socket that the LG webOS TV
integration already holds open for its button action. The integration offers
no action for the pointer, though, so a dashboard cannot reach it. This adds
three websocket commands for the card's touchpad and sends them over that same
connection: nothing new is paired with the TV, and the touchpad works wherever
the dashboard does, at home or away.

Websocket commands rather than actions, because a finger on the touchpad
yields some sixty moves a second, and every action call is also fired on the
event bus. A move here is not even answered: the card sends the next one
without waiting for the last.

Set up from configuration.yaml with a bare `lg_tv_mini_remote:`. It takes no
options: the card says which TV every command is for.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import Unauthorized
import homeassistant.helpers.config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .pointer import Pointer, async_get_tv

DOMAIN = "lg_tv_mini_remote"

CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)

# Far more than one frame of the fastest flick. Anything beyond it is a broken
# client, not a finger.
MAX_DELTA = 4000

_DELTA = vol.All(vol.Coerce(int), vol.Range(min=-MAX_DELTA, max=MAX_DELTA))
_TV = {vol.Required("entity_id"): cv.entity_id}


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the touchpad's websocket commands."""
    hass.data[DOMAIN] = {}
    websocket_api.async_register_command(hass, ws_move)
    websocket_api.async_register_command(hass, ws_scroll)
    websocket_api.async_register_command(hass, ws_click)
    return True


@callback
def _pointer(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, entity_id: str
) -> Pointer:
    """Return entity_id's pointer, for a user allowed to control the TV."""
    if not connection.user.permissions.check_entity(entity_id, POLICY_CONTROL):
        raise Unauthorized(entity_id=entity_id, permission=POLICY_CONTROL)
    pointers: dict[str, Pointer] = hass.data[DOMAIN]
    if (pointer := pointers.get(entity_id)) is None:
        async_get_tv(hass, entity_id)
        pointer = pointers[entity_id] = Pointer(hass, entity_id)
    return pointer


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move",
        **_TV,
        vol.Required("dx"): _DELTA,
        vol.Required("dy"): _DELTA,
    }
)
@callback
def ws_move(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Move the pointer by dx, dy of the TV's pixels. Answered only on error."""
    _pointer(hass, connection, msg["entity_id"]).move(msg["dx"], msg["dy"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/scroll",
        **_TV,
        vol.Required("dx"): _DELTA,
        vol.Required("dy"): _DELTA,
    }
)
@callback
def ws_scroll(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Scroll under the pointer by dx, dy steps. Answered only on error."""
    _pointer(hass, connection, msg["entity_id"]).scroll(msg["dx"], msg["dy"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/click", **_TV})
@websocket_api.async_response
async def ws_click(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Click where the pointer is, after every move sent before it.

    Answered once the click has gone out to the TV, so the card can tell a tap
    that did nothing from one that was lost.
    """
    await _pointer(hass, connection, msg["entity_id"]).click()
    connection.send_result(msg["id"])
