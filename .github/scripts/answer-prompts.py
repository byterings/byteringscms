"""Drive the real CLI on a PTY so password prompts behave as they do for users."""

import errno
import json
import os
import pty
import select
import signal
import sys
import termios
import time

prompts = iter(json.loads(os.environ.pop("BYTECONTENT_SMOKE_PROMPTS")))
prompt = next(prompts, None)
stop_after = os.environ.pop("BYTECONTENT_SMOKE_STOP_AFTER", "").encode()
child, terminal = pty.fork()
if child == 0:
    attributes = termios.tcgetattr(0)
    attributes[3] &= ~termios.ECHO
    termios.tcsetattr(0, termios.TCSANOW, attributes)
    termios.tcsetwinsize(0, (40, 240))
    os.execvp(sys.argv[1], sys.argv[1:])

buffer = b""
deadline = time.monotonic() + 1200
try:
    while time.monotonic() < deadline:
        if not select.select([terminal], [], [], 1)[0]:
            continue
        try:
            chunk = os.read(terminal, 8192)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        sys.stdout.buffer.write(chunk)
        sys.stdout.buffer.flush()
        buffer = (buffer + chunk)[-32768:]
        if prompt is not None:
            if any((prompt[0] + suffix).encode() in buffer for suffix in (": ", " ")):
                os.write(terminal, (prompt[1] + "\n").encode())
                prompt = next(prompts, None)
                buffer = b""
        elif stop_after and stop_after in buffer:
            os.write(terminal, b"\x03")
            stop_after = b""
    else:
        os.killpg(child, signal.SIGKILL)
        raise SystemExit(f"Timed out waiting for prompt {prompt[0] if prompt else 'exit'}")
finally:
    os.close(terminal)
    _, status = os.waitpid(child, 0)

if prompt is not None:
    raise SystemExit(f"CLI exited before prompt {prompt[0]}")
if stop_after:
    raise SystemExit("CLI exited before the expected ready message")
sys.exit(os.waitstatus_to_exitcode(status))
