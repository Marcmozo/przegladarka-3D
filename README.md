# Przeglądarka 3D

Przeglądarka plików **STEP, FBX, GLB, OBJ i 3MF, także w paczce ZIP z teksturami**, która działa w całości w oknie strony. Otwierane modele zostają na urządzeniu i nie są nigdzie wysyłane. Z zewnątrz strona pobiera tylko krój pisma z Google Fonts, a bez niego używa systemowego.

- obracanie modelu, lista części, animacje postaci z kośćmi, oś i skala w milimetrach
- materiały: szkło, lustro, stal, złoto, lakier i inne, a w GLB i 3MF także materiały PBR z pliku
- tryb **Render**: śledzenie promieni z odszumianiem siecią neuronową, głębią ostrości i poświatą, w dowolnej rozdzielczości, z limitem próbek albo zadanym poziomem szumu
- grawitacja: obrócony obiekt opada i kładzie się na podłodze
- 12 wnętrz HDRI z cieniami w podglądzie, tło studyjne, kratka ze skalą
- ustawienia i scena zapamiętywane w przeglądarce, osobno na każdym urządzeniu

*A browser-based STEP, FBX, GLB, OBJ, 3MF and ZIP viewer with a path-traced render mode. Files stay on your device. Interface in Polish.*

## Uruchomienie

Nie trzeba niczego budować ani instalować. Potrzebny jest tylko serwer plików, bo strona otwarta wprost z dysku nie wczyta modułów:

    python3 -m http.server 8000

Potem otwórz `http://localhost:8000`. Przeglądarka musi obsługiwać WebGL 2.

## GitHub Pages

Wgraj zawartość tego folderu, a nie sam plik ZIP, bo GitHub go nie rozpakuje. `index.html` musi leżeć na samej górze repozytorium.

W repozytorium: **Settings → Pages → Deploy from a branch**, gałąź `main`, folder `/ (root)`. Po chwili strona będzie pod adresem `https://<login>.github.io/<repozytorium>/`.

## Pliki

| Plik | Do czego służy |
|---|---|
| `index.html`, `style.css`, `app.js` | strona i cała obsługa |
| `gltf.js`, `weld.js`, `step-worker.js` | wczytywanie modeli |
| `glass.js`, `mirror.js`, `lens.js`, `shade.js` | szkło, odbicia, ostrość i cienie w podglądzie |
| `gravity.js` | opadanie obiektu na podłogę |
| `denoise.js`, `clean.js`, `net.js`, `noise.js` | render: odszumianie i pomiar szumu |
| `bloom.js`, `parts.js`, `memory.js`, `rescue.js` | render: poświata, praca w częściach, pamięć, wznawianie |
| `grid.js`, `studio.js` | podłoże i tło |
| `awake.js`, `awake-media.js` | ekran nie gaśnie podczas renderu |
| `hdri/`, `samples/`, `img/` | oświetlenie, przykładowe modele, obrazy |
| `oidn/` | wagi sieci do odszumiania |
| `lib/` | biblioteki |

Pliki `.txt` w `hdri/`, `samples/` i `oidn/` to dane programu, a nie notatki. Nie zmieniaj ich nazw.

## Biblioteki i licencje

Pełne teksty licencji są w folderze `licencje/`, dla OCCT w `lib/occt/`, a dla sieci odszumiającej w `oidn/`.

| Składnik | Licencja |
|---|---|
| three.js r183 (zmienione `3MFLoader.js` i `TransformControls.js`) | MIT |
| three-mesh-bvh, three-gpu-pathtracer 0.0.24 (zmieniony) | MIT |
| occt-import-js 0.0.23, Open CASCADE | LGPL 2.1 |
| Draco, Basis Universal, wagi Intel Open Image Denoise | Apache 2.0 |
| meshoptimizer, fflate, ktx-parse, zstddec, NoSleep.js | MIT |
| MikkTSpace | zlib |
| Wnętrza HDRI z Poly Haven, robot (Tomás Laulhé) | CC0 |
| `samples/as1.txt` | plik testowy z repozytorium occt-import-js |

Zmiany w bibliotekach są opisane po polsku w komentarzach „zmiana względem oryginału”.
