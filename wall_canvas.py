"""Persist one Canvas Studio channel privately. Invoked by HA shell_command only."""
import base64
import fcntl
import json
import os
from pathlib import Path
import sys


def save(channel, revision, *chunks):
    if channel != 'canvas_studio' or len(chunks) != 6 or any(len(c) > 60000 for c in chunks):
        return 1
    data = ''.join(chunks)
    board = json.loads(base64.b64decode(data, validate=True)) if data else {'operations': []}
    if not isinstance(board, dict) or not isinstance(board.get('operations'), list):
        return 1
    image = board.get('baseImage')
    if image is not None and (not isinstance(image, str) or not image.startswith('data:image/png;base64,')):
        return 1
    path = Path(__file__).with_name('.wall-canvas.json')
    os.umask(0o077)
    with path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        current = json.loads(path.read_bytes())['revision'] if path.exists() else 0
        if str(current) != revision:
            return 2  # Another screen saved first. Don't overwrite it.
        output = dict(revision=current + 1, operations=board['operations'], baseImage=image)
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(output, ensure_ascii=False, allow_nan=False))
        tmp.replace(path)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(save(*sys.argv[1:]))
    except (ValueError, TypeError, RecursionError):
        sys.exit(1)
