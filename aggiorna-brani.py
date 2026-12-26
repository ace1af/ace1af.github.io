"""Aggiorna data/tracks.json in base agli audio presenti in assets/audio/.

Uso:  python aggiorna-brani.py      (lo lancia anche serve.py all'avvio)

- Brani nuovi nella cartella  -> aggiunti con titolo in stile C051 preso dal nome del file
                                 (es. "Nero Opaco (1).mp3" -> "N3R0_0PAC0"), anno dal tag
                                 dell'mp3 (o dalla data del file) e tipo "BEAT".
- Brani tolti dalla cartella  -> rimossi dall'elenco.
- Brani già presenti          -> restano come li hai scritti tu (titolo, anno, tipo, ordine).

Puoi modificare data/tracks.json a mano quando vuoi: le tue modifiche vengono conservate.
"""
import datetime
import json
import os
import re
import shutil
import subprocess

ROOT = os.path.dirname(os.path.abspath(__file__))
AUDIO = os.path.join(ROOT, 'assets', 'audio')
OUT = os.path.join(ROOT, 'data', 'tracks.json')
EXT = ('.mp3', '.m4a', '.aac', '.ogg', '.wav', '.flac')


LEET = str.maketrans({'O': '0', 'I': '1', 'E': '3', 'S': '5'})


def title_from(name):
    """Titolo in stile C051: maiuscolo, O->0 I->1 E->3 S->5, parole separate da _."""
    base = os.path.splitext(name)[0]
    base = re.sub(r'\s*\(\d+\)$', '', base)              # "OKE (1)" -> "OKE"
    base = re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', base)       # "NeroOpaco" -> "Nero Opaco"
    base = re.sub(r'(?<=\d\d)(?=[a-z])', ' ', base)         # "666one" -> "666 one"
    words = [w for w in re.split(r'[\s_\-]+', base) if w]
    return '_'.join(words).upper().translate(LEET)


def id3_year(path):
    """Anno dal tag ID3v2 (TYER/TDRC/TDAT), senza librerie esterne. None se manca."""
    try:
        with open(path, 'rb') as fh:
            head = fh.read(10)
            if head[:3] != b'ID3':
                return None
            ver = head[3]
            size = ((head[6] & 127) << 21) | ((head[7] & 127) << 14) | ((head[8] & 127) << 7) | (head[9] & 127)
            data = fh.read(size)
        i = 0
        while i + 10 <= len(data):
            fid = data[i:i + 4]
            if fid[0] == 0:
                break
            b = data[i + 4:i + 8]
            n = (((b[0] & 127) << 21) | ((b[1] & 127) << 14) | ((b[2] & 127) << 7) | (b[3] & 127)) if ver >= 4 else int.from_bytes(b, 'big')
            if fid in (b'TYER', b'TDRC', b'TORY', b'TDOR'):
                m = re.search(r'(19|20)\d\d', data[i + 11:i + 10 + n].decode('latin-1', 'ignore').replace('\x00', ''))
                if m:
                    return int(m.group(0))
            i += 10 + n
    except Exception:
        pass
    return None


def duration(path):
    """Durata in secondi se c'è mutagen o ffprobe, altrimenti 0 (la calcola il sito)."""
    try:
        from mutagen import File  # pip install mutagen (facoltativo)
        f = File(path)
        if f is not None and f.info:
            return round(f.info.length)
    except Exception:
        pass
    if shutil.which('ffprobe'):
        try:
            r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                '-of', 'csv=p=0', path], capture_output=True, text=True, timeout=20)
            return round(float(r.stdout.strip()))
        except Exception:
            pass
    return 0


def main():
    files = sorted(f for f in os.listdir(AUDIO) if f.lower().endswith(EXT) and not f.startswith('.'))
    try:
        with open(OUT, encoding='utf-8') as fh:
            old = json.load(fh)
    except (FileNotFoundError, json.JSONDecodeError):
        old = []

    kept = [t for t in old if t.get('file') in files]
    known = {t['file'] for t in kept}
    new = []
    for f in files:
        if f in known:
            continue
        p = os.path.join(AUDIO, f)
        new.append({
            'file': f,
            'title': title_from(f),
            'year': id3_year(p) or datetime.date.fromtimestamp(os.path.getmtime(p)).year,
            'dur': duration(p),
            'tag': 'BEAT',
            'repo': True,   # il sito lo mostra anche se non è ancora nel database
        })
    new.sort(key=lambda t: (-t['year'], t['title']))
    for t in kept:  # completa le durate mancanti se ora è possibile
        if not t.get('dur'):
            t['dur'] = duration(os.path.join(AUDIO, t['file']))

    result = new + kept
    removed = [t['file'] for t in old if t.get('file') not in files]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
        fh.write('\n')

    print(f'Brani: {len(result)}  (+{len(new)} nuovi, -{len(removed)} rimossi)')
    for t in new:
        print(f'  + {t["file"]}  ->  "{t["title"]}"')
    for f in removed:
        print(f'  - {f}')


if __name__ == '__main__':
    main()
