"""One TV's pointer: what the touchpad asked for, sent in order, at the TV's pace.

A finger on the touchpad yields a move every frame, and the network between
the phone and Home Assistant delivers them in bursts. Moves that pile up while
an earlier one is still going out are merged into one, because the TV only
needs to know where the finger has got to. Clicks are never merged and never
overtake a move, so a tap lands where the pointer was taken before it.
"""

from __future__ import annotations

import asyncio
from collections import deque
import logging
import math
from typing import TYPE_CHECKING

import aiohttp
from aiowebostv.exceptions import WebOsTvCommandError

from homeassistant.components.webostv.const import DOMAIN as WEBOSTV_DOMAIN
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

if TYPE_CHECKING:
    from aiowebostv import WebOsClient

_LOGGER = logging.getLogger(__name__)

# webOS moves its pointer non-linearly for large deltas, so a big move is sent
# as several of at most this many pixels.
MAX_STEP = 40

# Past this many steps a move is split no further: the steps just get longer.
MAX_STEPS = 16

# One display frame. The steps of a big move are spread across it, so a fast
# flick glides across the screen instead of jumping.
FRAME = 1 / 60

# What a dropped input socket raises: aiowebostv's own error while it knows the
# socket is gone, the transport's while it is still closing.
_SEND_ERRORS = (WebOsTvCommandError, ConnectionError, aiohttp.ClientError)


@callback
def async_get_tv(hass: HomeAssistant, entity_id: str) -> er.RegistryEntry:
    """Return entity_id's registry entry, or raise unless it is a webOS TV."""
    entity = er.async_get(hass).async_get(entity_id)
    if entity is None or entity.platform != WEBOSTV_DOMAIN:
        raise HomeAssistantError(
            f"{entity_id} is not a TV of the LG webOS TV integration."
        )
    return entity


@callback
def _async_get_client(hass: HomeAssistant, entity_id: str) -> WebOsClient:
    """Return the webostv integration's own connection to the TV.

    The pointer goes out over the input socket that connection already holds
    open for webostv.button, so nothing new is paired with the TV.
    """
    entity = async_get_tv(hass, entity_id)
    entry = (
        hass.config_entries.async_get_entry(entity.config_entry_id)
        if entity.config_entry_id
        else None
    )
    if entry is None or entry.state is not ConfigEntryState.LOADED:
        raise HomeAssistantError(f"The LG webOS TV entry of {entity_id} is not loaded.")

    # In Home Assistant 2026.7, which this was written against, runtime_data is
    # the client itself. Later versions keep a coordinator there instead, with
    # the client as its .client.
    data = entry.runtime_data
    return getattr(data, "client", data)


class Pointer:
    """The pointer of one TV."""

    def __init__(self, hass: HomeAssistant, entity_id: str) -> None:
        """Start with nothing to send."""
        self._hass = hass
        self._entity_id = entity_id
        # ["move" | "scroll", dx, dy] or ["click", future], oldest first.
        self._pending: deque[list] = deque()
        self._task: asyncio.Task[None] | None = None
        # Whether an unexpected failure has been logged already.
        self._reported = False

    @callback
    def move(self, d_x: int, d_y: int) -> None:
        """Move the pointer by so many of the TV's pixels."""
        self._add("move", d_x, d_y)

    @callback
    def scroll(self, d_x: int, d_y: int) -> None:
        """Scroll whatever is under the pointer by so many steps."""
        self._add("scroll", d_x, d_y)

    @callback
    def click(self) -> asyncio.Future[None]:
        """Click, once every move before it has been sent.

        The future resolves when the click has gone out, or fails with the
        reason it could not.
        """
        done: asyncio.Future[None] = self._hass.loop.create_future()
        self._pending.append(["click", done])
        self._start()
        return done

    @callback
    def _add(self, kind: str, d_x: int, d_y: int) -> None:
        last = self._pending[-1] if self._pending else None
        if last is not None and last[0] == kind:
            last[1] += d_x
            last[2] += d_y
        else:
            self._pending.append([kind, d_x, d_y])
        self._start()

    @callback
    def _start(self) -> None:
        # Home Assistant starts tasks eagerly: the sender runs inside
        # async_create_background_task until it first has to wait. A small move
        # or a click never has to, since writing to the TV's socket only fills
        # a buffer, so the sender is often finished before the call returns.
        # Hence done() here, rather than the sender clearing _task as it ends:
        # that would happen before _task was even set, leaving a finished task
        # in it, and nothing after the first move would ever be sent.
        if self._task is None or self._task.done():
            self._task = self._hass.async_create_background_task(
                self._run(), f"lg_tv_mini_remote pointer {self._entity_id}"
            )

    async def _run(self) -> None:
        while self._pending:
            item = self._pending.popleft()
            try:
                client = _async_get_client(self._hass, self._entity_id)
                if item[0] == "click":
                    await client.click()
                    if not item[1].done():
                        item[1].set_result(None)
                else:
                    await self._send_steps(client, item[0], item[1], item[2])
            except HomeAssistantError as err:
                self._fail(item, err)
            except _SEND_ERRORS as err:
                self._fail(
                    item,
                    HomeAssistantError(f"{self._entity_id} did not take it: {err}"),
                )
            except Exception as err:
                # Most likely a Home Assistant whose webostv keeps its client
                # somewhere else now. Said once, in full, rather than sixty
                # times a second for as long as a finger is on the touchpad.
                if not self._reported:
                    self._reported = True
                    _LOGGER.exception("The pointer of %s does not work", self._entity_id)
                self._fail(item, HomeAssistantError(f"{self._entity_id}: {err!r}"))

    async def _send_steps(
        self, client: WebOsClient, kind: str, d_x: int, d_y: int
    ) -> None:
        send = client.move if kind == "move" else client.scroll
        steps = min(MAX_STEPS, max(1, math.ceil(max(abs(d_x), abs(d_y)) / MAX_STEP)))
        sent_x = sent_y = 0
        for step in range(1, steps + 1):
            # Where the pointer should be after this step, so rounding never
            # adds up to more or less than the whole move.
            to_x = round(d_x * step / steps)
            to_y = round(d_y * step / steps)
            await send(to_x - sent_x, to_y - sent_y)
            sent_x, sent_y = to_x, to_y
            if step < steps:
                await asyncio.sleep(FRAME / steps)

    @callback
    def _fail(self, item: list, err: HomeAssistantError) -> None:
        """Give up on item, and on everything queued behind it.

        Whatever stopped this one stops the rest too, most often a TV that was
        turned off while a finger was still on the touchpad. Moves that land
        once it is back would only throw the pointer somewhere unexpected.
        """
        _LOGGER.debug("Pointer of %s: %s", self._entity_id, err)
        for dropped in (item, *self._pending):
            if dropped[0] == "click" and not dropped[1].done():
                dropped[1].set_exception(err)
        self._pending.clear()
