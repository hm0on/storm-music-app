"""Capture raw Yandex Music API responses for Rust parser tests.

Run with a venv that has `yandex-music` installed and a token file:
    python -I scripts/capture_fixtures.py /path/to/token.txt
Raw responses go to src-tauri/tests/fixtures/private/ (git-ignored); anonymised copies to
src-tauri/tests/fixtures/.
"""
import json
import sys
import time
from pathlib import Path

import requests
from yandex_music.utils.sign_request import DESKTOP_CLIENT, get_file_info_sign

API = 'https://api.music.yandex.net'
ROOT = Path(__file__).resolve().parent.parent / 'src-tauri' / 'tests' / 'fixtures'
SENSITIVE = {'login', 'uid', 'firstName', 'secondName', 'fullName', 'displayName', 'email', 'birthday',
             'phones', 'passportPhones', 'defaultEmail', 'regionCode', 'serviceAvailable', 'hostedUser',
             'userhash', 'playlistUuid', 'subscription', 'masterhub', 'req-id'}
CODECS = ['flac-mp4', 'aac-mp4', 'aac', 'he-aac-mp4', 'he-aac', 'mp3']


def scrub(v, key=None):
    if key in SENSITIVE:
        return 1 if isinstance(v, int) and not isinstance(v, bool) else ('test' if isinstance(v, str) else None)
    if isinstance(v, dict):
        return {k: scrub(x, k) for k, x in v.items()}
    if isinstance(v, list):
        return [scrub(x) for x in v]
    return v


def main(token_file):
    s = requests.Session()
    s.headers['Authorization'] = 'OAuth ' + Path(token_file).read_text().strip()

    def save(name, data, anon=None):
        (ROOT / 'private' / f'{name}.json').write_text(json.dumps(data, ensure_ascii=False, indent=1))
        (ROOT / f'{name}.json').write_text(json.dumps(anon if anon is not None else scrub(data), ensure_ascii=False, indent=1))

    acc = s.get(f'{API}/account/status').json()
    save('account_status', acc)
    uid = acc['result']['account']['uid']

    likes = s.get(f'{API}/users/{uid}/likes/tracks').json()
    likes['result']['library']['tracks'] = likes['result']['library']['tracks'][:5]
    save('likes_tracks', likes)
    ids = [f"{t['id']}:{t['albumId']}" if t.get('albumId') else t['id'] for t in likes['result']['library']['tracks']]
    save('tracks', s.post(f'{API}/tracks', data={'track-ids': ','.join(ids)}).json())

    save('search', s.get(f'{API}/search', params={'text': 'Lovi', 'type': 'all', 'page': 0}).json())

    new = s.post(f'{API}/rotor/session/new', json={'seeds': ['user:onyourwave'], 'includeTracksInResponse': True}).json()
    save('rotor_session_new', new)
    sid = new['result']['radioSessionId']
    queue = [x['track']['id'] for x in new['result']['sequence']]
    save('rotor_session_tracks', s.post(f'{API}/rotor/session/{sid}/tracks', json={'queue': queue}).json())

    tid = queue[0]
    sign = get_file_info_sign(tid, 'lossless', CODECS, 'encraw')
    fi = s.get(f'{API}/get-file-info', headers={'X-Yandex-Music-Client': DESKTOP_CLIENT}, params={
        'ts': sign.timestamp, 'trackId': tid, 'quality': 'lossless', 'codecs': ','.join(CODECS),
        'transports': 'encraw', 'sign': sign.value}).json()
    anon = json.loads(json.dumps(fi))
    info = anon['result']['downloadInfo']
    info['url'] = 'https://example.invalid/track'
    info['urls'] = ['https://example.invalid/track']
    info['key'] = '000102030405060708090a0b0c0d0e0f'
    save('get_file_info', fi, anon)
    print('saved to', ROOT, time.strftime('%H:%M:%S'))


if __name__ == '__main__':
    main(sys.argv[1])
