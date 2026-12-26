# DrainWatch 3.0 — Urban Water Intelligence

**Prototipe pemantauan drainase untuk Bojongsoang, Dayeuhkolot, Baleendah, dan Bandung Raya.**

DrainWatch memadukan visualisasi kondisi saluran, telemetri IoT, model cuaca Open-Meteo, dan eksperimen proyeksi level air. Versi 3.0 memisahkan **data lapangan** dari **simulasi**, sehingga demonstrasi tidak pernah dianggap pengukuran, akurasi AI, atau peringatan banjir sungguhan.

> **Batas penggunaan:** prototipe riset, bukan sistem peringatan resmi. Belum ada validasi lapangan atau metrik akurasi model khusus drainase. Jangan memakai dasbor ini sebagai dasar tunggal tindakan keselamatan; ikuti informasi otoritas setempat.

## Fitur yang dapat digunakan

| Modul | Implementasi v3 |
|---|---|
| Dasbor | Monitoring terpisah, status koneksi, filter sumber, data usang, riwayat per sensor, grafik tren, ekspor CSV |
| Simulasi | 15 node contoh, skenario hujan/pembersihan/pompa virtual, peta skematis, kamera ilustrasi; berlabel demo |
| Computer vision lokal | Kamera depan/belakang, file foto/video lokal, Sobel, gerak, heatmap nontermal, grid relatif, snapshot; COCO-SSD opsional untuk objek umum (bukan model drainase) |
| Worker YOLOv8 | Inferensi Python untuk kamera atau rekaman; mode model umum/kustom, ROI, union bounding boxes, metadata, latensi terukur, JPEG/WebSocket; mode demo eksplisit |
| IoT | ESP32 ultrasonik, MQTT/HTTP, sumber data eksplisit, validasi payload, riwayat SQLite, data usang dan metrik opsional `null` |
| Cuaca | Open-Meteo model numerical weather, timestamp aktual, laju hujan sesuai interval, prakiraan 72 jam API; jika gagal ditandai tidak tersedia |
| Proyeksi | Tren linear eksperimental dari minimal 3 sampel satu sumber dalam 10 s, horizon 15/30/60 menit; tidak ada probabilitas, LSTM, atau akurasi yang dibuat-buat |
| Keamanan | Pompa fisik default OFF dan tidak otomatis; token ingest jarak jauh, CORS terbatas, kontrol manual opsional dan terautentikasi, kamera lokal diminta pengguna |

## 1 · Demo web cepat

```bash
npm install
npm run dev
```

Buka URL lokal yang ditampilkan. Dasbor simulasi bisa digunakan tanpa perangkat. Cuaca memerlukan internet. Tombol **Aktifkan AI Objek (COCO)** mengunduh dependensi model umum yang dipin ke versi tertentu; inferensi file/kamera dilakukan di browser. Akses kamera memerlukan HTTPS atau localhost dan izin pengguna. Kamera tidak mulai otomatis. Jangan menyamakan kandidat botol/cangkir dengan sampah atau penyumbatan aktual.

## 2 · Hubungkan backend dan simulator

Dari root repository:

```bash
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Buka <http://127.0.0.1:8000>, pilih **Data Lapangan**, klik **Hubungkan** (alamat backend dapat dikosongkan untuk server yang sama). Tidak ada data sampai device/simulator mengirim sampel. Di terminal lain:

```bash
python simulator_iot.py --seed 42 --cycles 6 --interval 2
```

Sampel simulator diberi `source=simulated` dan tidak dianggap sensor terpasang. Untuk ESP32 nyata, konfigurasikan ID unik, kedalaman fisik saluran, Wi-Fi, broker dan kalibrasi berdasarkan panduan [backend](backend/README.md). Parameter tidak terukur tetap `null`. `source=live` adalah deklarasi device, belum membuktikan sensor lolos validasi lapangan.

Jika tidak memakai MQTT, set `MQTT_ENABLED=false`. Untuk Docker: `docker compose up --build`, atur token sesuai [backend/README.md](backend/README.md). Dashboard/backend demo sebaiknya lokal atau di jaringan operator yang dipercaya; **jangan mengekspos stream kamera, ingest atau kontrol fisik langsung ke internet**. Untuk produksi diperlukan TLS, reverse proxy dengan autentikasi pembaca, MQTT credential/ACL tiap node, retensi/backup, kalibrasi dan pengujian keamanan.

## 3 · Worker computer vision

```bash
python -m pip install -r cv_engine/requirements.txt
# Demo sintetis, tanpa bobot model atau perangkat kamera:
python -m cv_engine.stream_worker --demo --fps 10
# Inferensi YOLOv8 umum, memakai kamera perangkat 0:
python -m cv_engine.stream_worker 0 CAM-01 --model yolov8n.pt
```

Jalankan setelah backend serta Data Lapangan terhubung. Mode umum hanya mengidentifikasi kandidat kelas terbatas. Untuk kelas drainase khusus, sediakan model yang dilatih/dievaluasi dan ROI terkalibrasi; bobot serta dataset belum termasuk repo. Detail opsi, sumber, label dan batasan: [cv_engine/README.md](cv_engine/README.md). Worker tidak mengganti kamera yang gagal dengan demo tanpa persetujuan mode.

## 4 · Arsitektur dan deployment

```text
 ESP32 / simulator ── MQTT / HTTP ── FastAPI ── SQLite
                                          │
 Kamera / rekaman ── worker YOLO ── WS ────┤
                                          ├── REST + WebSocket ── Data Lapangan
 Open-Meteo ── API serverless / fallback ───┴── Weather HUD
                                                 │
                                    Demo web (terpisah/sintetis)
```

Vercel: import repo, pilih branch `upgrade/drainwatch-v3` untuk preview dan Framework Preset **Other**. Serverless `/api/weather`, `/api/sensors` (simulasi), `/api/health` tersedia. Vercel frontend statis **tidak menjalankan** broker, FastAPI persisten, SQLite, CV worker, ESP32, atau WebSocket backend; hubungkan backend HTTPS yang dikelola terpisah dengan origin frontend terdaftar. Tidak ada deployment produksi otomatis dari upgrade ini. Konfigurasi kamera same-origin; mikrofon/geolokasi tidak diperlukan.

`GET /api/weather` mengambil data numerical weather model, bukan sensor hujan setempat; jika API tidak tersedia, tidak ada angka pengganti. `/api/sensors` fixture demo. `/api/v1/sensors`, `history`, `risk`, `/ws/telemetry`, `/ws/video_feed` berada di backend FastAPI. Swagger: `/docs`.

```text
api/             Vercel functions
backend/         FastAPI, validasi, MQTT, SQLite, risk trend, pengujian
cv_engine/       YOLO worker, ROI, test
css/, js/        Dashboard demo dan data lapangan (frontend statis)
iot_firmware/    ESP32 Arduino dan MicroPython
frontend/        Komponen React contoh/eksperimen (bukan entrypoint)
tests/           Node regression tests
index.html       Entry point utama
docker-compose.yml  Backend lokal + broker
```

## 5 · Verifikasi pengembangan

```bash
npm test
python -m pip install -r backend/requirements-dev.txt
# Linux/macOS
PYTHONPATH=backend python -m unittest discover -s backend/tests -v
# Windows PowerShell
# $env:PYTHONPATH='backend'; python -m unittest discover -s backend/tests -v
python -m unittest discover -s cv_engine/tests -v
```

Pengujian software mencakup label data, weather model dan satuan, stale timestamps, validasi sensor, riwayat SQLite, tren, WebSocket, geometri ROI, overlap, mode demo, dan pemisahan antarmuka. Tes dengan data sintetis/mocks bukan pengukuran kinerja lapangan. Uji berikut masih diperlukan sebelum produksi: broker fisik, ESP32, kamera + bobot nyata, kalibrasi tinggi air, mAP/precision/recall dari dataset drainase berlabel, keandalan jaringan, serta keamanan dan kesiapan operasional. Simulasi pompa bukan perintah ke perangkat fisik; tidak ada klaim efektivitas mitigasi banjir.

---

DrainWatch Resilience Team · Telkom University
