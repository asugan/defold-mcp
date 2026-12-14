"""Window-local input for a single validated dmengine request. No XTEST events."""
import json
import select
import sys
from contextlib import contextmanager
from time import monotonic

try:
    from Xlib import X, XK, display
    from Xlib.ext import res
    from Xlib.protocol import event
except ImportError:
    sys.exit('Game input requires Python 3 with python-xlib (including Xlib.ext.res).')


class GameWindow:
    def __init__(self, pid, xid):
        self.pid = pid
        self.d = display.Display()
        if not self.d.has_extension(res.extname) or self.d.res_query_version().server_minor < 2:
            raise RuntimeError('Input requires X-Resource 1.2 for local window ownership checks.')
        self.window = self.d.create_resource_object('window', xid)
        self.root = self.d.screen().root
        self.window.change_attributes(event_mask=X.FocusChangeMask | X.StructureNotifyMask)
        self.deadline = monotonic() + 38
        self.position = (0, 0)

    @contextmanager
    def checked(self, releasing=False):
        # Keep ownership/focus checks and delivery atomic with respect to other X
        # clients. Never sleep or wait for the parent while holding the server.
        self.d.grab_server()
        try:
            ids = self.d.res_query_client_ids([{'client': self.window.id, 'mask': res.LocalClientPIDMask}]).ids
            if len(ids) != 1 or ids[0].value != [self.pid]:
                raise RuntimeError('Cannot verify dmengine ownership of the X11 window.')
            if not releasing:
                self.check_focus()
                if select.select([sys.stdin], [], [], 0)[0]:
                    raise RuntimeError('Input cancelled.')
                if monotonic() >= self.deadline:
                    raise RuntimeError('Game input timed out.')
            yield
        finally:
            self.d.ungrab_server()
            self.d.flush()

    def check_focus(self):
        if self.d.get_input_focus().focus != self.window:
            raise RuntimeError('Game window is not focused.')
        while self.d.pending_events():
            if self.d.next_event().type in (X.FocusOut, X.UnmapNotify, X.DestroyNotify):
                raise RuntimeError('Game window lost focus or closed.')
        if self.window.get_attributes().map_state != X.IsViewable:
            raise RuntimeError('Game window is not visible.')

    def validate(self, step):
        if step['type'] == 'key':
            key = step['key']
            name = {'ENTER': 'Return', 'BACKSPACE': 'BackSpace', 'SPACE': 'space'}.get(key, key.title())
            code = self.d.keysym_to_keycode(XK.string_to_keysym(name))
            if not code:
                raise ValueError(f'No keycode for {key} in this X11 keymap.')
            return code
        if step['type'] in ('click', 'drag'):
            points = [step] if step['type'] == 'click' else [step['from'], step['to']]
            for p in points:
                self.check_point(p['x'], p['y'])

    def check_point(self, x, y):
        geometry = self.window.get_geometry()
        if not (0 <= x < geometry.width and 0 <= y < geometry.height):
            raise ValueError(f'Point ({x}, {y}) outside {geometry.width}x{geometry.height} game window.')
        # ImageMagick may crop partially off-screen windows. Never guess the offset.
        origin = self.root.translate_coords(self.window, 0, 0)
        screen = self.root.get_geometry()
        if (origin.x < 0 or origin.y < 0 or origin.x + geometry.width > screen.width
                or origin.y + geometry.height > screen.height):
            raise RuntimeError('Move the entire game window on-screen before sending input.')
        # Hit-test through any WM frames before a strictly window-relative warp.
        w = self.root
        while w != self.window:
            hit = w.translate_coords(self.window, x, y)
            if not hit.same_screen or not hit.child:
                raise RuntimeError('Game point is covered or off-screen.')
            w = hit.child
        if self.window.translate_coords(self.window, x, y).child:
            raise RuntimeError('Game point is covered by a child window.')

    def move(self, x, y):
        # GLFW polls the real pointer (synthetic MotionNotify alone is ignored).
        if self.window.query_pointer().mask & 0x1f00:
            raise RuntimeError('A physical pointer button is already held.')
        # Refuse an existing pointer grab; suppress motion delivery elsewhere.
        if self.window.grab_pointer(False, 0, X.GrabModeAsync, X.GrabModeAsync,
                                    X.NONE, X.NONE, X.CurrentTime) != X.GrabSuccess:
            raise RuntimeError('Cannot safely target the game pointer.')
        try:
            self.window.warp_pointer(x, y)
            pointer = self.window.query_pointer()
            if (pointer.win_x, pointer.win_y) != (x, y):
                raise RuntimeError('Display refused game-relative pointer movement.')
        finally:
            self.d.ungrab_pointer(X.CurrentTime)
        self.position = (x, y)

    def send(self, kind, detail):
        x, y = self.position
        origin = self.root.translate_coords(self.window, x, y)
        # NoEventMask, no propagation: only the original owning client receives
        # this event. A release must never follow focus into a different window.
        self.window.send_event(kind(time=X.CurrentTime, root=self.root, window=self.window,
                                    child=X.NONE, root_x=origin.x, root_y=origin.y,
                                    event_x=x, event_y=y, detail=detail, same_screen=1,
                                    state=X.Button1Mask if kind == event.ButtonRelease else 0))

    def wait(self, seconds, drag=None):
        start = monotonic()
        while True:
            remaining = start + seconds - monotonic()
            select.select([sys.stdin, self.d], [], [], max(0, min(remaining, 0.016)))
            with self.checked():
                fraction = min(1, (monotonic() - start) / seconds)
                if drag:
                    a, b = drag['from'], drag['to']
                    x, y = (round(a[k] + (b[k] - a[k]) * fraction) for k in ('x', 'y'))
                    self.check_point(x, y)
                    self.move(x, y)
                if fraction == 1:
                    return

    def play(self, step):
        kind = step['type']
        seconds = step.get('durationMs', 60) / 1000
        if kind == 'wait':
            return self.wait(seconds)
        pressed = False
        try:
            with self.checked():
                keycode = self.validate(step)
                if kind == 'key':
                    down, up, detail = event.KeyPress, event.KeyRelease, keycode
                else:
                    point = step if kind == 'click' else step['from']
                    self.move(point['x'], point['y'])
                    down, up, detail = event.ButtonPress, event.ButtonRelease, 1
                self.send(down, detail)
                pressed = True
            self.wait(seconds, step if kind == 'drag' else None)
        finally:
            if pressed:
                with self.checked(releasing=True):
                    self.send(up, detail)
        # Defold polls input once per frame; separate consecutive presses.
        self.wait(0.035)


def main():
    completed = index = 0
    try:
        pid, xid, payload = sys.argv[1:]
        game = GameWindow(int(pid), int(xid, 16))
        steps = json.loads(payload)
        for index, step in enumerate(steps):
            with game.checked():
                game.validate(step)
        for index, step in enumerate(steps):
            game.play(step)
            completed += 1
        return {'completedSteps': completed}
    except Exception as exc:
        return {'completedSteps': completed, 'failedStepIndex': index, 'reason': str(exc) or type(exc).__name__}


if __name__ == '__main__':
    print(json.dumps(main()))
