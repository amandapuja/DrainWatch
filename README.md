# DrainWatch 4.0 — Observatorium Drainase

**Ruang kerja riset untuk pemantauan drainase Bojongsoang dan Bandung Raya.** Versi 4 menata ulang UI menjadi observatorium lapangan dengan desain editorial, peta skema orisinal, dan jalur kerja terpisah untuk gambar, YOLO, IoT dan server. Situs tidak mengasumsikan ada sensor terpasang atau menampilkan angka keselamatan yang dibuat-buat.

[Website produksi](https://drainwatch-delta.vercel.app/) · [Repositori](https://github.com/amandapuja/DrainWatch)

> **Batas penggunaan:** prototipe riset; bukan layanan peringatan banjir resmi. Foto tanpa acuan tidak menentukan kedalaman air atau luas wilayah genangan fisik. Model umum bukan model banjir terkalibrasi. Gunakan otoritas setempat untuk keputusan keselamatan.

## Penggunaan website

| Halaman | Kemampuan |
|---|---|
| Ringkasan | Model cuaca Open-Meteo, prakiraan hujan per jam, status foto dan node browser, grafik konsep DAS Citarum (bukan peta aktual) |
| Analisis foto | Unggah foto lokal, hitung persentase piksel kandidat air/area anotasi, overlay, kalibrasi panjang dengan acuan pada bidang yang sama; hasil citra divalidasi pengguna |
| Deteksi YOLO | Web Worker inferensi objek umum dengan model YOLO, kandidat objek dan confidence dari keluaran model, tanpa server Python; perlu unduh aset model saat pertama digunakan |
| Sensor IoT | Web Serial untuk ESP32 USB, MQTT WSS yang dikonfigurasi operator, riwayat lokal, data usang, impor/ekspor dan simulasi eksplisit. Tidak ada broker publik default atau kontrol pompa fisik |
| Server terhubung | FastAPI + SQLite + MQTT/HTTP dan worker YOLOv8 Python tetap tersedia jika tim membutuhkan backend persisten/terpercaya |

### Foto dan pengukuran

1. Buka **Analisis foto**, pilih gambar (tidak diunggah ke server). Model segmentasi umum bila tersedia menandai kandidat air; periksa secara visual dan gunakan anotasi/manual ROI jika perlu.
2. Luas dihitung sebagai piksel mask dibagi piksel yang dianalisis. Ini **bukan** luas banjir sebenarnya dalam m² atau kedalaman sungai. Bayangan, pantulan, air normal dan permukaan basah dapat membingungkan model.
3. Jika memakai kalibrasi, pilih referensi ukuran diketahui yang tampak pada bidang dan perspektif sama. Hasil hanya perkiraan panjang yang terlihat. Jangan pakai ukuran foto tanpa acuan untuk keselamatan.
4. Tab **Deteksi YOLO** mengenali kategori objek dari model umum, bukan otomatis sampah, sedimentasi, sumbatan atau risiko banjir. Model kustom untuk kelas drainase memerlukan data latih dan evaluasi terpisah.

### IoT langsung di website

- Chrome/Edge desktop dengan HTTPS, ESP32, kabel USB data dan izin Web Serial: gunakan panduan firmware [WEB_SERIAL.md](iot_firmware/WEB_SERIAL.md). Firmware harus dikalibrasi terhadap kedalaman saluran aktual. Tidak ada pengukuran jika perangkat belum mengirim.
- Untuk sensor jaringan gunakan broker MQTT yang **mendukung WSS**, dikelola tim, TLS+autentikasi dan ACL subscribe. Masukkan URL/topik/kredensial di browser; kredensial tidak disimpan. Website tidak menyediakan broker atau sensor fisik secara otomatis. Riwayat browser lokal hilang bila data situs dibersihkan dan tidak disinkronkan lintas perangkat.
- Gunakan simulasi eksplisit hanya untuk demo; setiap sumber dicatat dan tidak dicampur dengan pengukuran perangkat.

## Menjalankan dan menguji

```bash
npm ci
npm run dev
npm test
```

Buka URL localhost yang ditampilkan (akses kamera/serial memerlukan HTTPS atau localhost dan izin pengguna). API cuaca pada Vercel memperoleh keluaran model Open-Meteo; data fisik sensor dan kamera membutuhkan perangkat. Model browser memerlukan koneksi internet saat mengunduh aset runtime/bobot; saat gagal, UI menampilkan keadaan tidak tersedia, bukan hasil fiktif. Lisensi dan dokumentasi model/fitur dapat dilihat di sumber modul dan panduan terkait. Gunakan model riset hanya sesuai lisensi.

## Backend opsional (V3 tetap kompatibel)

```bash
python -m venv .venv
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
python simulator_iot.py --seed 42 --cycles 6 --interval 2
```

Jalankan simulator pada terminal terpisah; datanya berlabel simulasi. Buka **Server terhubung** dan masukkan origin backend (kosong jika sama). Untuk worker Python di terminal lain:

```bash
python -m pip install -r cv_engine/requirements.txt
python -m cv_engine.stream_worker --demo --fps 10
python -m cv_engine.stream_worker 0 CAM-01 --model yolov8n.pt
```

Dokumentasi [backend](backend/README.md) dan [CV worker](cv_engine/README.md). Jangan ekspos backend/stream/ingest/pompa ke publik tanpa autentikasi reverse proxy, TLS, ACL per node, backup, kalibrasi, dan supervisi. Kontrol pompa fisik tidak tersedia di web langsung. Vercel serverless tidak menjalankan broker, FastAPI, SQLite persisten atau proses Python kontinu; website memakai browser worker dan koneksi langsung perangkat apabila didukung.

## Deployment

Vercel terhubung ke GitHub `main`, Framework Preset **Other**. Static HTML/CSS/JavaScript dan fungsi `api/weather`, `api/sensors` (demo), `api/health` (liveness) dirilis bersama. `vercel.json` menetapkan pembatasan kamera/mikrofon/geolokasi/serial. Aset gambar pengguna tidak dikirim ke API cuaca atau endpoint model.

## Uji dan batasan

- `npm test` untuk unit/DOM regression dan algoritme browser.
- `PYTHONPATH=backend python -m unittest discover -s backend/tests -v` untuk backend setelah pemasangan dev requirements.
- `python -m unittest discover -s cv_engine/tests -v` untuk worker Python dengan dependensi sesuai panduan.
- Uji model umum, indikator berbasis piksel, simulasi, dan pengujian kode **tidak** sama dengan validasi banjir lapangan, mAP model khusus, atau akurasi kedalaman air. Perangkat nyata, broker milik tim, kondisi cuaca dan pencahayaan lapangan memerlukan pengujian lanjut.

---
DrainWatch Research Project · Telkom University
