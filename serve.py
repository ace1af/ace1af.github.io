"""Server locale per il sito: doppio clic oppure  python serve.py
- aggiorna data/tracks.json (aggiorna-brani.py) all'avvio
- supporta le richieste Range, così nel player si può scorrere nei brani
- apre da solo http://localhost:8000
"""
import http.server
import os
import re
import runpy
import socketserver
import threading
import webbrowser

PORT = 8000
ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript',
                      '.json': 'application/json', '.mp3': 'audio/mpeg',
                      '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
                      '.flac': 'audio/flac'}

    def end_headers(self):
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def send_head(self):
        rng = self.headers.get('Range')
        path = self.translate_path(self.path)
        if not rng or not os.path.isfile(path):
            return super().send_head()
        m = re.match(r'bytes=(\d*)-(\d*)', rng)
        size = os.path.getsize(path)
        if not m:
            return super().send_head()
        start, end = m.group(1), m.group(2)
        if start == '':
            start, end = max(0, size - int(end or 0)), size - 1
        else:
            start, end = int(start), int(end) if end else size - 1
        end = min(end, size - 1)
        if start > end:
            self.send_response(416)
            self.send_header('Content-Range', f'bytes */{size}')
            self.end_headers()
            return None
        f = open(path, 'rb')
        f.seek(start)
        self.send_response(206)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Length', str(end - start + 1))
        self.end_headers()
        self._remaining = end - start + 1
        return f

    def copyfile(self, source, outputfile):
        left = getattr(self, '_remaining', None)
        if left is None:
            return super().copyfile(source, outputfile)
        try:
            while left > 0:
                chunk = source.read(min(64 * 1024, left))
                if not chunk:
                    break
                outputfile.write(chunk)
                left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *a):
        pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = False   # su Windows "True" permetterebbe a due server di prendersi la stessa porta


if __name__ == '__main__':
    try:
        runpy.run_path(os.path.join(ROOT, 'aggiorna-brani.py'), run_name='__main__')
    except Exception as e:
        print('aggiorna-brani.py non riuscito:', e)
    for port in range(PORT, PORT + 10):   # se la 8000 è occupata prova 8001, 8002…
        try:
            httpd = Server(('127.0.0.1', port), Handler)
            break
        except OSError:
            continue
    else:
        raise SystemExit(f'Nessuna porta libera tra {PORT} e {PORT + 9}')
    url = f'http://localhost:{port}'
    with httpd:
        print(f'Sito attivo su {url}  (chiudi questa finestra o premi Ctrl+C per fermarlo)')
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
