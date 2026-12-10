# MakerQueue

A self-hosted print queue for 3D models. Paste a link, the model lands in your queue, drag it through **In queue → Printing → Printed**, and preview the 3D file right in the browser.

- **Sites:** MakerWorld, Printables, Thingiverse, Thangs, Cults3D (any other link works too, with a title you can edit)
- **Print profiles:** for MakerWorld models, pick which print profile you want (when adding, from a collection, or later), with its print time, filament per colour, printer, nozzle and per-plate breakdown
- **Print stats:** time and filament on every card and per column/person; sliced 3MF files you upload show their own stats, STL files show size and volume
- **People:** choose who each print is for from your existing people, and switch the board to **By person** to see one lane per person (drag a card to another lane to reassign it)
- **Download:** get the model file straight from MakerQueue (card or item panel)
- **Collections tab:** browse your MakerWorld collections (or any public one you pin) and add models with their profile and person
- **3D preview:** STL, OBJ and 3MF, including MakerWorld/Bambu Studio multi-plate 3MF projects
- **Auto-download of model files:** MakerWorld (3MF, needs your token), Printables (STL), Thingiverse (needs an app token). For Thangs and Cults3D, drop the file onto the item.
- Drag and drop, search, filter by site, quantity / "for who" / notes per item, light and dark theme, mobile friendly
- Everything (queue, settings, files, thumbnails) is stored in one folder: `./data`

## Run it

```bash
docker compose up -d --build
```

Then open `http://<your-server-ip>:8080`. To use another port, change the left side of `8080:8080` in `docker-compose.yml`.

Update after changing the code: `docker compose up -d --build` again. Your data in `./data` is kept.

Without compose:

```bash
docker build -t makerqueue .
docker run -d --name makerqueue --restart unless-stopped -p 8080:8080 -v "$PWD/data:/data" makerqueue
```

If you use ufw, allow the port on the interfaces you reach it from, for example `sudo ufw allow in on wt0 to any port 8080 proto tcp` for NetBird and `sudo ufw allow from 192.168.1.0/24 to any port 8080 proto tcp` for your LAN. Note that Docker's published ports can bypass ufw, so if you only want NetBird/LAN access, set `ports: - "<host-ip>:8080:8080"` with the IP you want to listen on.

## Connect MakerWorld

1. Log in at makerworld.com in your browser.
2. Open dev tools (F12) → Application (Chrome) / Storage (Firefox) → Cookies → `https://makerworld.com`.
3. Copy the value of the `token` cookie and paste it in **Settings** in MakerQueue (or set `MAKERWORLD_TOKEN` in `docker-compose.yml`).

The token lets MakerQueue list your collections and download the 3MF of the print profile you linked (`…#profileId-123` in the link picks a specific profile; otherwise it uses the default one). Tokens expire after a few months; paste a new one when collections stop loading. Public collections work without a token: paste a collection link in the Collections tab and click **Pin**.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | Port inside the container |
| `DATA_DIR` | `/data` | Where the queue and files are stored |
| `MAKERWORLD_TOKEN` | – | MakerWorld token (instead of Settings) |
| `MAKERWORLD_UID` | – | Your numeric MakerWorld user id, only if collections say they can't read it from your token |
| `THINGIVERSE_TOKEN` | – | Thingiverse app token (instead of Settings) |
| `AUTH_USER` / `AUTH_PASS` | – | Turns on a browser login prompt |
| `MAX_FILE_MB` | `300` | Largest model file it will download or accept |

## Good to know

- MakerWorld, Printables and Thingiverse don't have official public APIs for this; MakerQueue uses the same endpoints their websites use, so a site change can break one part. When that happens the item is still added, and you'll see the reason on the item. You can always upload the file by hand.
- Thingiverse, Thangs and Cults3D sit behind Cloudflare. From a home connection the title and picture normally load; if they're blocked you get a title made from the link, which you can edit.
- Printables sometimes asks for a human check before a download (`turnstile_verification_failed`). Wait a bit and press **Re-download files**, or upload the STL yourself.
- Back up by copying the `data` folder.

## Project layout

```
server/index.js     Express server and API
server/sources.js   Link detection, metadata and file download per site
server/store.js     JSON storage in DATA_DIR
public/             Front-end (no build step): app.js, viewer.js (three.js), app.css
```
