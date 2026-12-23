"""Prepare the optional seven-day transcript seek for managed Hermes gateways.

Run with the gateway's Python and pass a fresh staging directory. Never modifies
the checkout. Only the reviewed Hermes 1.0.6 and 1.0.8 builds are supported.
"""
import hashlib
from pathlib import Path
import sys

SUPPORTED = {
    '87eb46e133a15e6e716b34d7b426b2abc9cadde1ccb7240981623f7d2174d573',
    'c23cf86d4d99e485a1f18f57351d06663848f9725b1f32878d9fd6e6d81aa8ff',
}

SEEK = '''
def _heard_start(store, target, since):
    """Skip only an archive-only prefix, within the authorised read snapshot.

    Display order can differ from timestamp order. A replacement can also
    occupy an earlier slot, so use the lower bound across originals and copies.
    Durable id zero means the segment pager uses the supplied slot directly.
    """
    holder = store.messages._store.holder()
    first, last = holder._read_one(
        "SELECT MIN(CASE WHEN timestamp >= ? THEN MIN(id, COALESCE(display_order,id)) END), "
        "MAX(MAX(id, COALESCE(display_order,id))) FROM messages "
        "WHERE session_id = ? AND (active = 1 OR compacted = 1)",
        (since, target))
    if first is None:
        return (last, 0) if last else None
    # Include the preceding owner turn to preserve the source binding for a
    # reply crossing the boundary. The connector filters its text before send.
    previous = holder._read_one(
        "SELECT MAX(display_order) FROM messages WHERE session_id = ? AND role = 'user' "
        "AND (active = 1 OR compacted = 1) AND display_order < ?", (target, first))[0]
    return (max(0, (previous or first) - 1), 0)


'''


def prepare(src):
    if hashlib.sha256(src.encode()).hexdigest() not in SUPPORTED:
        raise ValueError('Unreviewed Hermes gateway version')
    def change(old, new):
        nonlocal src
        if src.count(old) != 1:
            raise ValueError(old)
        src = src.replace(old, new)
    change("'order', 'inline_images'})", "'order', 'inline_images', 'heard_window'})")
    change('def read_page(store,', SEEK + 'def read_page(store,')
    change('inline_images=False, lineage=None, whole=None):',
           'inline_images=False, lineage=None, whole=None, heard_window=False):')
    change('    through = 0\n    while True:', '''    through = 0
    if heard_window and after is None and not latest and whole is False:
        import time
        after = _heard_start(store, target, time.time() - 7 * 86400)
        through = after[0] if after else 0
    while True:''')
    change('binding, held, limit, *, profile_home, inline_images):',
           'binding, held, limit, *, profile_home, inline_images, heard_window=False):')
    change('profile_home=profile_home, inline_images=inline_images)',
           'profile_home=profile_home, inline_images=inline_images, heard_window=heard_window)')
    change('    binding = (ref.session_id, subagent_id, order)', '''    heard_window = params.get('heard_window', False)
    if type(heard_window) is not bool or (heard_window and (subagent_id is not None or order != 'oldest')):
        raise AuthorityRefusal('invalid_params')
    binding = (ref.session_id, subagent_id, order)''')
    change('profile_home=authority.profile_id, inline_images=inline_images)}',
           'profile_home=authority.profile_id, inline_images=inline_images, heard_window=heard_window)}')
    return src


def prepare_contract():
    source = Path('tui_gateway/contracts/canonical_stored_reads.py')
    original = source.read_bytes()
    if hashlib.sha256(original).hexdigest() != '1f97c595d59064ff5ea04892565a6f171ff053347bf3352e72e47e87ae8f0a42':
        raise ValueError('Unreviewed Hermes transcript contract')
    patched = original.replace(b'inline_images: bool = False',
                               b'inline_images: bool = False\n    heard_window: bool = False')
    compile(patched, str(source), 'exec')
    (dest / 'contract-original.py').write_bytes(original)
    (dest / 'contract.py').write_bytes(patched)


if __name__ == '__main__':
    source = Path('gateway/session_stored_reads.py')
    dest = Path(sys.argv[1])
    dest.mkdir(mode=0o700)
    compiled = prepare(source.read_text())
    compile(compiled, str(source), 'exec')
    (dest / 'original.py').write_bytes(source.read_bytes())
    (dest / 'window.py').write_text(compiled)
    prepare_contract()
    print('Staged', hashlib.sha256(compiled.encode()).hexdigest())

